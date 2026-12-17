// Chato City — físicas de vehículos, colisiones 2D (plano XZ) y ragdoll.
// V2: derrape real con velocidad lateral, suspensión con rebote, impacto
// con rebote según ángulo, colisionadores desactivables y RagdollBody.
//
// Convenciones (ver SPEC.md / SPEC_V2.md):
// - Unidades = metros, suelo en y=0, el frente del vehículo apunta a +Z.
// - heading = atan2(dx, dz); avanzar integra:
//     position.x += sin(heading) * speed * dt
//     position.z += cos(heading) * speed * dt
//   Por tanto girar a la derecha (steer > 0) avanzando DISMINUYE heading
//   (el frente pasa de +Z hacia -X). La derecha del vehículo es el vector
//   (-cos(heading), sin(heading)) en el plano XZ.
// - steeringAngle > 0 = ruedas giradas a la derecha (main.js aplica
//   steerPivot.rotation.y = -steeringAngle).
// - bodyPitch > 0 = morro arriba al acelerar (main.js aplica
//   rotation.x = -bodyPitch); bodyRoll sigue el signo de la aceleración
//   lateral con signo de heading, de modo que al girar a la derecha el
//   cuerpo se inclina hacia fuera (izquierda).
// - lateralSpeed (V2) es la MAGNITUD del deslizamiento lateral en m/s
//   (siempre >= 0, útil para humo/sonido/derrape). El signo va en
//   signedLateralSpeed: > 0 = la velocidad apunta hacia la derecha del
//   carro, < 0 = hacia su izquierda. Al derrapar girando a la derecha el
//   morro rota pero la velocidad se queda atrás, así que
//   signedLateralSpeed < 0 y lateralSpeed > 0.
// - suspension (V2) es el desplazamiento vertical de la carrocería en
//   metros: 0 en reposo, negativo comprimida, positivo en rebote.
//   suspensionVelocity es su velocidad en m/s.
// - velocity {x,z} (V2) es el vector velocidad mundial completo
//   (longitudinal + lateral), y slipAngle el ángulo entre el morro y la
//   velocidad (rad, con el signo de signedLateralSpeed).
//
// Es matemática pura: no importa three (así también corre en Node).

const WHEEL_RADIUS = 0.35; // m, según spec
const WHEELBASE = 2.7; // m, distancia entre ejes (modelo bicicleta)
const MAX_REVERSE_SPEED = 12; // m/s, según spec
const GRAVITY = 9.81;

// Marchas hacia adelante: fracción de topSpeed a la que empieza cada marcha
// y multiplicador de par (las marchas cortas empujan más).
const GEAR_STARTS = [0, 0.15, 0.3, 0.47, 0.66, 0.86];
const GEAR_TORQUE = [1.15, 1.02, 0.9, 0.78, 0.67, 0.57];

// Suspensión: muelle-amortiguador de ~1.8 Hz, poco amortiguado para que
// rebote de forma visible sin oscilar eternamente.
const SUSP_OMEGA = Math.PI * 2 * 1.8; // rad/s
const SUSP_K = SUSP_OMEGA * SUSP_OMEGA; // rigidez (1/s²)
const SUSP_C = 2 * 0.28 * SUSP_OMEGA; // amortiguación (ratio 0.28)
const SUSP_MAX = 0.14; // m, tope de recorrido de la carrocería

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
// Suavizado exponencial independiente del framerate: acerca `current` a
// `target` con constante de tiempo 1/rate segundos.
const approach = (current, target, rate, dt) =>
  current + (target - current) * (1 - Math.exp(-rate * dt));

function finiteOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

export class VehiclePhysics {
  /**
   * @param {{topSpeed?: number, acceleration?: number, grip?: number}} [opts]
   *   topSpeed en m/s, acceleration en m/s² (empuje base del motor),
   *   grip es un multiplicador de agarre lateral/frenada (1 = normal).
   */
  constructor(opts = {}) {
    this.topSpeed = clamp(finiteOr(opts.topSpeed, 42), 5, 90);
    this.acceleration = clamp(finiteOr(opts.acceleration, 9), 1, 25);
    this.grip = clamp(finiteOr(opts.grip, 1), 0.3, 2);

    // Estado público (spec V1).
    this.position = { x: 0, z: 0 };
    this.heading = 0;
    this.speed = 0; // m/s con signo (+ adelante, - reversa), componente longitudinal
    this.steeringAngle = 0; // rad, + = derecha
    this.wheelSpin = 0; // rad acumulados
    this.bodyRoll = 0; // rad
    this.bodyPitch = 0; // rad
    this.rpm = 0.15; // 0..1 (ralentí)
    this.gear = 0; // 0 neutro, 1..6 adelante, -1 reversa
    this.drifting = false;

    // Estado público V2.
    this.lateralSpeed = 0; // m/s, magnitud del deslizamiento lateral (>= 0)
    this.signedLateralSpeed = 0; // m/s, + hacia la derecha del carro
    this.suspension = 0; // m, desplazamiento de carrocería (- comprimida)
    this.suspensionVelocity = 0; // m/s
    this.velocity = { x: 0, z: 0 }; // m/s, vector mundial completo
    this.slipAngle = 0; // rad, ángulo morro vs velocidad

    // Estado interno.
    this._lat = 0; // velocidad lateral con signo (+ derecha del carro)
    this._suspVel = 0;
    this._distance = 0; // m recorridos (fase de los baches)
    this._longAccel = 0; // aceleración longitudinal suavizada (pitch)
    this._latAccel = 0; // aceleración lateral suavizada (roll)
    this._reverseIntent = false;

    // Coeficiente aerodinámico calibrado para que, a todo gas en la última
    // marcha, el equilibrio motor/arrastre caiga justo en topSpeed: ni se
    // queda corto ni lo supera.
    const engineAtTop =
      this.acceleration * GEAR_TORQUE[GEAR_TORQUE.length - 1] * this._torqueCurve(1) * this._topEndTaper(1);
    const rolling = 0.25;
    this._dragK = Math.max(0.0004, (engineAtTop - rolling) / (this.topSpeed * this.topSpeed));
  }

  // Curva de par según rpm (0..1): floja en ralentí, pico a medio régimen,
  // cae cerca del corte.
  _torqueCurve(rpm) {
    const t = clamp((rpm - 0.12) / 0.88, 0, 1);
    return 0.72 + 0.42 * Math.sin(Math.PI * Math.pow(t, 0.85));
  }

  // El motor pierde empuje cerca de la velocidad punta (y nada más allá).
  _topEndTaper(speedFraction) {
    if (speedFraction >= 1) return 0;
    return 1 - 0.5 * speedFraction * speedFraction;
  }

  // Marcha y rpm que corresponden a una velocidad hacia adelante dada.
  _gearAndRpm(speed) {
    const frac = clamp(speed / this.topSpeed, 0, 1);
    let gear = GEAR_STARTS.length;
    for (let i = 0; i < GEAR_STARTS.length; i++) {
      const end = i + 1 < GEAR_STARTS.length ? GEAR_STARTS[i + 1] : 1;
      if (frac < end || i === GEAR_STARTS.length - 1) {
        gear = i + 1;
        const progress = clamp((frac - GEAR_STARTS[i]) / (end - GEAR_STARTS[i]), 0, 1);
        // En 1ª el régimen parte del ralentí; tras cambiar, cae a ~1/3.
        const rpm = i === 0 ? 0.18 + 0.82 * progress : 0.34 + 0.66 * progress;
        return { gear, rpm };
      }
    }
    return { gear, rpm: 1 };
  }

  // Sincroniza el estado público V2 derivado de speed/_lat/heading.
  _syncDerived() {
    this.signedLateralSpeed = this._lat;
    this.lateralSpeed = Math.abs(this._lat);
    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    const rx = -Math.cos(this.heading); // derecha del carro
    const rz = Math.sin(this.heading);
    this.velocity.x = fx * this.speed + rx * this._lat;
    this.velocity.z = fz * this.speed + rz * this._lat;
    this.slipAngle = Math.atan2(this._lat, Math.abs(this.speed) + 0.001);
    this.suspensionVelocity = this._suspVel;
  }

  /**
   * Reinicia el vehículo (respawn / entrar en un carro nuevo): posición y
   * rumbo dados, sin velocidad ni deslizamiento ni rebote residuales.
   */
  reset(position, heading) {
    if (position) {
      this.position.x = finiteOr(position.x, 0);
      this.position.z = finiteOr(position.z, 0);
    }
    this.heading = finiteOr(heading, 0);
    this.speed = 0;
    this._lat = 0;
    this.steeringAngle = 0;
    this.bodyRoll = 0;
    this.bodyPitch = 0;
    this.suspension = 0;
    this._suspVel = 0;
    this.rpm = 0.15;
    this.gear = 0;
    this.drifting = false;
    this._syncDerived();
  }

  /**
   * Impulso a la suspensión (aterrizaje, bordillo, bache grande):
   * impulse > 0 comprime (la carrocería baja y luego rebota).
   * @param {number} impulse m/s de velocidad vertical inducida aprox.
   */
  bounceSuspension(impulse) {
    const i = clamp(finiteOr(impulse, 0), -2, 2);
    this._suspVel -= i;
    this.suspension = clamp(this.suspension - Math.abs(i) * 0.02, -SUSP_MAX, SUSP_MAX);
    this._syncDerived();
  }

  /** Aterrizaje tras un salto/caída con velocidad vertical vy (m/s, signo libre). */
  land(vy) {
    this.bounceSuspension(clamp(Math.abs(finiteOr(vy, 0)) * 0.35, 0, 1.6));
  }

  /**
   * Avanza la simulación.
   * @param {number} dt segundos
   * @param {{throttle?: number, brake?: number, steer?: number, handbrake?: boolean}} input
   *   throttle/brake 0..1, steer -1 (izq) .. 1 (der).
   */
  update(dt, input = {}) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const clean = {
      throttle: clamp(finiteOr(input.throttle, 0), 0, 1),
      brake: clamp(finiteOr(input.brake, 0), 0, 1),
      steer: clamp(finiteOr(input.steer, 0), -1, 1),
      handbrake: !!input.handbrake,
    };
    // Sub-pasos de como máximo 1/120 s: estable aunque el frame sea largo.
    const total = Math.min(dt, 1);
    const steps = Math.max(1, Math.ceil(total / (1 / 120)));
    const h = total / steps;
    for (let i = 0; i < steps; i++) this._step(h, clean);
    this._syncDerived();
  }

  _step(dt, input) {
    const { throttle, brake, steer, handbrake } = input;
    const prevSpeed = this.speed;
    const prevLat = this._lat;
    const prevHeading = this.heading;
    const absSpeed = Math.abs(this.speed);
    const totalSpeed = Math.hypot(this.speed, this._lat);

    // ---------- Dirección ----------
    // Menos ángulo máximo a alta velocidad (si no, el carro sería ingobernable).
    const maxSteer = 0.1 + 0.52 * Math.exp(-absSpeed / 9);
    const targetSteer = steer * maxSteer;
    // La dirección entra rápido y vuelve al centro aún más rápido.
    const steerRate = Math.abs(targetSteer) > Math.abs(this.steeringAngle) ? 7 : 10;
    this.steeringAngle = approach(this.steeringAngle, targetSteer, steerRate, dt);
    if (Math.abs(this.steeringAngle) < 0.0005 && steer === 0) this.steeringAngle = 0;

    // Derrape: freno de mano a velocidad, demanda lateral que supera el
    // agarre, o deslizamiento lateral ya acumulado (V2).
    const gripLatMax = this.grip * GRAVITY * 1.05; // m/s² laterales
    const demandedLat = absSpeed > 0.1
      ? Math.abs(this.speed * this.speed / WHEELBASE * Math.tan(this.steeringAngle))
      : 0;
    const driftDemand =
      (handbrake && absSpeed > 3) || (demandedLat > gripLatMax * 2.2 && absSpeed > 12);
    this.drifting = driftDemand || Math.abs(this._lat) > 2.8;

    // ---------- Giro (modelo bicicleta) ----------
    // headingRate con signo: girar a la derecha avanzando lo hace negativo.
    let headingRate = 0;
    if (absSpeed > 0.01 && this.steeringAngle !== 0) {
      headingRate = -(this.speed / WHEELBASE) * Math.tan(this.steeringAngle);
      if (handbrake && absSpeed > 3) {
        // El tren trasero desliza: el morro gira mucho más.
        headingRate *= 1.75;
      }
      // El agarre limita la aceleración lateral; en derrape el límite de
      // giro es mayor (el carro rota, aunque pierde velocidad).
      const latLimit = gripLatMax * (this.drifting ? 1.4 : 1);
      const maxRate = latLimit / absSpeed;
      headingRate = clamp(headingRate, -maxRate, maxRate);
    }
    const deltaHeading = headingRate * dt;
    this.heading += deltaHeading;
    // Normaliza a [-PI, PI] para que no crezca sin fin.
    if (this.heading > Math.PI) this.heading -= Math.PI * 2;
    else if (this.heading < -Math.PI) this.heading += Math.PI * 2;

    // ---------- Velocidad lateral (V2, derrape real) ----------
    // El vector velocidad mundial no rota con el morro: al girar, se
    // descompone en el nuevo marco del carro y aparece componente lateral.
    // Con agarre normal esa componente muere enseguida (el carro sigue al
    // morro); con freno de mano el agarre lateral cae y el carro se
    // desliza de lado mientras el morro sigue rotando.
    if (deltaHeading !== 0) {
      const cosD = Math.cos(deltaHeading);
      const sinD = Math.sin(deltaHeading);
      const long = this.speed * cosD - this._lat * sinD;
      const lat = this.speed * sinD + this._lat * cosD;
      this.speed = long;
      this._lat = lat;
    }

    // ---------- Longitudinal (V1) ----------
    let accel = 0;
    this._reverseIntent = false;

    if (throttle > 0 && this.speed >= -0.5) {
      // Motor: par según marcha y régimen, con caída cerca de la punta.
      const { gear, rpm } = this._gearAndRpm(Math.max(0, this.speed));
      const frac = clamp(this.speed / this.topSpeed, 0, 1.2);
      accel +=
        throttle *
        this.acceleration *
        GEAR_TORQUE[gear - 1] *
        this._torqueCurve(rpm) *
        this._topEndTaper(frac);
    } else if (throttle > 0 && this.speed < -0.5) {
      // Acelerador yendo en reversa = frenar la reversa con fuerza.
      accel += throttle * Math.max(8, this.acceleration * 1.3);
    }

    if (brake > 0) {
      if (this.speed > 0.5) {
        // Frenada de verdad (limitada por el agarre).
        accel -= brake * Math.min(11.5 * this.grip, Math.max(8.5, this.acceleration * 1.35));
      } else {
        // Parado o casi: el freno se convierte en reversa (hasta -12 m/s).
        this._reverseIntent = true;
        const reverseFrac = clamp(-this.speed / MAX_REVERSE_SPEED, 0, 1);
        accel -= brake * this.acceleration * 0.55 * (1 - 0.45 * reverseFrac);
      }
    }

    if (handbrake && absSpeed > 0.01) {
      // Bloquea el tren trasero: frena sin llegar a reversa y, si además se
      // gira, el derrape quema velocidad extra.
      const scrub = 5.5 + (this.drifting ? Math.abs(steer) * absSpeed * 0.22 : 0);
      accel -= Math.sign(this.speed) * scrub * this.grip;
    }

    // Resistencia aerodinámica (cuadrática) y de rodadura.
    accel -= this._dragK * this.speed * Math.abs(this.speed);
    if (absSpeed > 0.01) {
      accel -= Math.sign(this.speed) * 0.25; // rodadura
      if (throttle === 0 && brake === 0 && this.speed > 0) {
        accel -= 0.55; // freno motor al soltar el acelerador
      }
    }

    let newSpeed = this.speed + accel * dt;

    // Topes duros y parada limpia (sin creep ni jitter en reposo).
    if (newSpeed < -MAX_REVERSE_SPEED) newSpeed = -MAX_REVERSE_SPEED;
    const noDrive = throttle === 0 && brake === 0;
    if (
      Math.abs(newSpeed) < 0.12 &&
      (noDrive || handbrake) &&
      Math.abs(prevSpeed) < 0.6
    ) {
      newSpeed = 0;
    }
    // El freno de mano nunca empuja a reversa (ni al revés).
    if (handbrake && throttle === 0 && brake === 0) {
      if (prevSpeed > 0 && newSpeed < 0) newSpeed = 0;
      if (prevSpeed < 0 && newSpeed > 0) newSpeed = 0;
    }
    // Frenando desde adelante, no cruzar a reversa en el mismo paso en que
    // aún se iba rápido: primero se para (la reversa entra al paso siguiente
    // ya por debajo de 0.5 m/s).
    if (brake > 0 && prevSpeed > 0.5 && newSpeed < 0) newSpeed = 0;

    // ---------- Decaimiento lateral según grip (V2) ----------
    // El neumático mata la velocidad lateral con una constante de tiempo
    // según agarre, pero la fuerza lateral máxima también limita cuánto
    // puede quitar por paso. Freno de mano = tren trasero bloqueado:
    // constante lenta y fuerza máxima baja, el deslizamiento persiste.
    if (this._lat !== 0) {
      let gripRate = handbrake ? 1.4 + 0.8 * this.grip : 8 + 5 * this.grip;
      if (totalSpeed < 1) gripRate = Math.max(gripRate, 8); // parado no desliza
      let removed = this._lat * (1 - Math.exp(-gripRate * dt));
      const maxRemoved = gripLatMax * (handbrake ? 0.5 : 1.9) * dt;
      removed = clamp(removed, -maxRemoved, maxRemoved);
      this._lat -= removed;
      // Al recuperar agarre sin freno de mano, parte del deslizamiento se
      // convierte en avance (el carro "sale" del derrape); el resto se
      // pierde en humo y calor.
      if (!handbrake && newSpeed > 0 && removed !== 0) {
        newSpeed = Math.min(this.topSpeed, newSpeed + Math.abs(removed) * 0.18);
      }
      if (Math.abs(this._lat) < 0.005 && totalSpeed < 1) this._lat = 0;
      // Tope de ángulo de deslizamiento: más allá el carro haría un trompo
      // incontrolable; el exceso se quema como fricción.
      const latCap = 0.52 * Math.hypot(newSpeed, this._lat) + 0.5;
      if (Math.abs(this._lat) > latCap) this._lat = Math.sign(this._lat) * latCap;
    }

    this.speed = newSpeed;
    const longAccel = dt > 0 ? (newSpeed - prevSpeed) / dt : 0;
    this.drifting = driftDemand || Math.abs(this._lat) > 2.8;

    // ---------- Integración de posición y ruedas ----------
    // Punto medio (velocidad y rumbo medios del paso): más preciso que usar
    // solo el valor final, y coincide con la fórmula de la spec cuando no
    // hay deslizamiento lateral. Con derrape se suma la componente lateral
    // (vector derecha del carro), así el carro se desplaza de lado.
    const midSpeed = (prevSpeed + newSpeed) / 2;
    const midLat = (prevLat + this._lat) / 2;
    let midHeading = (prevHeading + this.heading) / 2;
    if (Math.abs(this.heading - prevHeading) > Math.PI) {
      // Cruce del corte -PI/PI durante el paso.
      midHeading = prevHeading + deltaHeading * 0.5;
    }
    const fx = Math.sin(midHeading);
    const fz = Math.cos(midHeading);
    const rx = -Math.cos(midHeading);
    const rz = Math.sin(midHeading);
    this.position.x += (fx * midSpeed + rx * midLat) * dt;
    this.position.z += (fz * midSpeed + rz * midLat) * dt;
    this.wheelSpin += (midSpeed / WHEEL_RADIUS) * dt;
    this._distance += Math.hypot(midSpeed, midLat) * dt;

    // ---------- Marcha y rpm (V1) ----------
    let targetRpm;
    if (this.speed < -0.5 || this._reverseIntent) {
      this.gear = -1;
      targetRpm = 0.22 + 0.78 * clamp(-this.speed / MAX_REVERSE_SPEED, 0, 1);
      if (this._reverseIntent && this.speed >= -0.5) targetRpm = Math.max(targetRpm, 0.35);
    } else if (this.speed > 0.5 || throttle > 0) {
      const gr = this._gearAndRpm(Math.max(0, this.speed));
      this.gear = gr.gear;
      targetRpm = gr.rpm + (this.speed <= 0.5 ? throttle * 0.18 : 0);
    } else {
      this.gear = 0;
      targetRpm = 0.15; // ralentí
    }
    // El régimen sube rápido con el gas y cae de golpe al cambiar de marcha.
    this.rpm = clamp(approach(this.rpm, clamp(targetRpm, 0, 1), 9, dt), 0, 1);

    // ---------- Transferencia de peso ----------
    this._longAccel = approach(this._longAccel, longAccel, 6, dt);
    const latAccel = this.speed * headingRate; // con signo de heading
    this._latAccel = approach(this._latAccel, latAccel, 6, dt);

    // Acelerar: morro arriba (pitch +). Frenar: morro abajo (pitch -).
    const targetPitch = clamp(this._longAccel * 0.006, -0.075, 0.07);
    // Girar: la carrocería se inclina hacia fuera; en derrape, más (el
    // deslizamiento lateral empuja en el mismo sentido que el giro).
    const rollGain = this.drifting ? 0.01 : 0.008;
    const targetRoll = clamp(
      this._latAccel * rollGain + this._lat * 0.004, -0.13, 0.13);
    this.bodyPitch = approach(this.bodyPitch, targetPitch, 7, dt);
    this.bodyRoll = approach(this.bodyRoll, targetRoll, 7, dt);

    // ---------- Suspensión (V2) ----------
    // Muelle-amortiguador hacia un objetivo que incluye baches del firme
    // (fase según distancia recorrida, amplitud según velocidad) y un
    // ligero hundimiento al acelerar/frenar. Los impactos y aterrizajes
    // inyectan velocidad en _suspVel y el muelle rebota solo.
    const speedFrac = clamp(totalSpeed / 24, 0, 1);
    const bumpAmp = 0.02 * speedFrac;
    const bump =
      bumpAmp *
      (Math.sin(this._distance * 0.35) + 0.45 * Math.sin(this._distance * 0.9 + 1.3)) /
      1.45;
    const squat = -clamp(this._longAccel, -8, 8) * 0.0012;
    const target = bump + squat;
    const suspAccel = -SUSP_K * (this.suspension - target) - SUSP_C * this._suspVel;
    this._suspVel += suspAccel * dt;
    this.suspension += this._suspVel * dt;
    if (this.suspension > SUSP_MAX) { this.suspension = SUSP_MAX; this._suspVel = Math.min(this._suspVel, 0); }
    else if (this.suspension < -SUSP_MAX) { this.suspension = -SUSP_MAX; this._suspVel = Math.max(this._suspVel, 0); }
    // Reposo limpio: sin energía apreciable, a cero exacto.
    if (totalSpeed < 0.05 && Math.abs(this.suspension) < 0.0004 && Math.abs(this._suspVel) < 0.004) {
      this.suspension = 0;
      this._suspVel = 0;
    }
  }

  /**
   * Respuesta a un impacto contra un obstáculo (V2: rebote y pérdida
   * según el ángulo de incidencia).
   * @param {{x: number, z: number}} normal dirección de empuje del obstáculo
   *   hacia el vehículo (la que devuelve resolveCircleCollisions).
   * @param {number} severity 0..1 (0 roce, 1 golpe frontal a alta velocidad).
   * Descompone la velocidad completa (longitudinal + lateral) en normal y
   * tangencial al obstáculo: la normal rebota con restitución creciente
   * con la severidad y con lo frontal del golpe (con tope de velocidad de
   * rebote), la tangencial pierde más cuanto más frontal es el golpe y
   * apenas en un roce. También sacude pitch/roll y comprime la suspensión.
   * @returns {number} la nueva velocidad longitudinal con signo.
   */
  applyImpact(normal, severity) {
    const sev = clamp(finiteOr(severity, 0.5), 0, 1);
    const nx = finiteOr(normal && normal.x, 0);
    const nz = finiteOr(normal && normal.z, 0);
    const nLen = Math.hypot(nx, nz);
    this._syncDerived();
    const vx = this.velocity.x;
    const vz = this.velocity.z;
    const speedMag = Math.hypot(vx, vz);

    if (nLen < 1e-6) {
      // Sin dirección conocida: frenazo proporcional a la severidad.
      const keep = 1 - 0.75 * sev;
      this.speed *= keep;
      this._lat *= keep;
      this.bounceSuspension(sev * 0.8);
    } else {
      const ux = nx / nLen;
      const uz = nz / nLen;
      const vn = vx * ux + vz * uz; // < 0 si va hacia el obstáculo
      // 1 = golpe frontal, 0 = roce tangencial.
      const headOn = speedMag > 0.01 ? clamp(-vn / speedMag, 0, 1) : 0;

      let rvx;
      let rvz;
      if (vn < 0) {
        // Tangencial: sobrevive casi intacta en un roce, se quema en un
        // golpe frontal (deformación y fricción).
        const tangentialKeep = 1 - sev * (0.12 + 0.5 * headOn);
        const tx = (vx - vn * ux) * tangentialKeep;
        const tz = (vz - vn * uz) * tangentialKeep;
        // Normal: rebote con restitución según severidad y ángulo, con
        // tope para que un golpe a 40 m/s no salga disparado en reversa.
        const restitution = (0.08 + 0.3 * sev) * (0.45 + 0.55 * headOn);
        const bounce = Math.min(-vn * restitution, 1 + 3.5 * sev);
        rvx = tx + ux * bounce;
        rvz = tz + uz * bounce;
      } else {
        // Ya se alejaba o rozaba en paralelo: solo fricción del roce.
        const keep = 1 - 0.2 * sev * (vn > 0.5 ? 0.25 : 1);
        rvx = vx * keep;
        rvz = vz * keep;
      }

      // De vuelta al marco del carro.
      const fx = Math.sin(this.heading);
      const fz = Math.cos(this.heading);
      const rx = -Math.cos(this.heading);
      const rz = Math.sin(this.heading);
      this.speed = rvx * fx + rvz * fz;
      this._lat = rvx * rx + rvz * rz;

      // Sacudida: golpe frontal hunde el morro, golpe lateral balancea.
      const nForward = ux * fx + uz * fz;
      const nRight = ux * rx + uz * rz;
      this.bodyPitch = clamp(this.bodyPitch + sev * 0.055 * nForward, -0.12, 0.12);
      this.bodyRoll = clamp(this.bodyRoll + sev * 0.045 * nRight, -0.14, 0.14);
      // La suspensión absorbe parte del golpe y rebota en update().
      this.bounceSuspension(sev * (0.55 + 0.75 * headOn));
    }

    if (Math.abs(this.speed) < 0.05) this.speed = 0;
    if (Math.abs(this._lat) < 0.02) this._lat = 0;
    if (Math.hypot(this.speed, this._lat) <= 3) this.drifting = false;
    this._syncDerived();
    return this.speed;
  }
}

/**
 * Empuja un círculo fuera de cada AABB (solo plano XZ, ignora height).
 * Muta `position`. Robusto si el centro está dentro de una caja: sale por
 * la cara de menor penetración. Hace varias pasadas para esquinas donde
 * empujar fuera de una caja mete en otra. V2: ignora colisionadores con
 * `disabled === true` (puertas abiertas, props rotos).
 *
 * @param {{x: number, z: number}} position centro del círculo (se muta)
 * @param {number} radius
 * @param {Array<{minX: number, maxX: number, minZ: number, maxZ: number, disabled?: boolean}>} colliders
 * @returns {{hit: boolean, normal: {x: number, z: number}, depth: number}}
 *   el impacto más profundo encontrado (normal = dirección de empuje).
 */
export function resolveCircleCollisions(position, radius, colliders) {
  const result = { hit: false, normal: { x: 0, z: 0 }, depth: 0 };
  if (!position || !colliders || colliders.length === 0) return result;
  if (!Number.isFinite(position.x) || !Number.isFinite(position.z)) return result;
  const r = Math.max(0, finiteOr(radius, 0));

  for (let pass = 0; pass < 4; pass++) {
    let pushed = false;
    for (const box of colliders) {
      if (!box || box.disabled === true) continue;
      // Caja válida y normalizada (tolera min/max invertidos).
      let { minX, maxX, minZ, maxZ } = box;
      if (![minX, maxX, minZ, maxZ].every(Number.isFinite)) continue;
      if (minX > maxX) { const t = minX; minX = maxX; maxX = t; }
      if (minZ > maxZ) { const t = minZ; minZ = maxZ; maxZ = t; }

      const closestX = clamp(position.x, minX, maxX);
      const closestZ = clamp(position.z, minZ, maxZ);
      const dx = position.x - closestX;
      const dz = position.z - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq > 1e-12) {
        // Centro fuera de la caja (incluye esquinas: normal diagonal).
        const dist = Math.sqrt(distSq);
        if (dist >= r) continue;
        const depth = r - dist;
        const nx = dx / dist;
        const nz = dz / dist;
        position.x += nx * depth;
        position.z += nz * depth;
        pushed = true;
        if (depth > result.depth) {
          result.hit = true;
          result.depth = depth;
          result.normal.x = nx;
          result.normal.z = nz;
        }
      } else {
        // Centro dentro (o justo en el borde): salir por la cara más cercana.
        const toMinX = position.x - minX;
        const toMaxX = maxX - position.x;
        const toMinZ = position.z - minZ;
        const toMaxZ = maxZ - position.z;
        const minPen = Math.min(toMinX, toMaxX, toMinZ, toMaxZ);
        const depth = minPen + r;
        let nx = 0;
        let nz = 0;
        if (minPen === toMinX) {
          nx = -1;
          position.x = minX - r;
        } else if (minPen === toMaxX) {
          nx = 1;
          position.x = maxX + r;
        } else if (minPen === toMinZ) {
          nz = -1;
          position.z = minZ - r;
        } else {
          nz = 1;
          position.z = maxZ + r;
        }
        pushed = true;
        if (depth > result.depth) {
          result.hit = true;
          result.depth = depth;
          result.normal.x = nx;
          result.normal.z = nz;
        }
      }
    }
    if (!pushed) break;
  }
  return result;
}

/**
 * Limita position a [-bound, bound] en x y z (se muta).
 * @returns {boolean} true si hubo que recortar algún eje.
 */
export function clampToBounds(position, bound) {
  if (!position || !Number.isFinite(bound)) return false;
  const b = Math.abs(bound);
  let hit = false;
  if (position.x < -b) { position.x = -b; hit = true; }
  else if (position.x > b) { position.x = b; hit = true; }
  if (position.z < -b) { position.z = -b; hit = true; }
  else if (position.z > b) { position.z = b; hit = true; }
  return hit;
}

// ---------------------------------------------------------------------------
// RagdollBody (V2): puntos verlet con constraints de distancia, como
// utilidad para props.js (atropellos, golpes) o quien lo necesite.
//
// - Por defecto crea un esqueleto humanoide de 15 puntos (pelvis, chest,
//   head, shoulderL/R, elbowL/R, handL/R, hipL/R, kneeL/R, footL/R) de pie
//   sobre el origen (los pies en origin.y). Izquierda = +X (mirando a +Z).
// - update(dt) integra con paso fijo de 1/120 s (acumulador), gravedad,
//   suelo en groundY con rebote y fricción, y varias iteraciones de
//   constraints. Se duerme (settled) cuando queda quieto en el suelo.
// - applyImpulse({x,y,z}, spin) le da velocidad a todo el cuerpo; spin es
//   rad/s: un número gira sobre Y, un objeto {x,y,z} es el vector ω.
// - points: [{name, x,y,z, px,py,pz, radius, pinned}] (px.. = posición
//   anterior, de ahí sale la velocidad verlet). getPoint(name) devuelve el
//   punto vivo; center es el centroide; position la pelvis (o el primer
//   punto si el esqueleto es personalizado).
// ---------------------------------------------------------------------------

const RAGDOLL_STEP = 1 / 120;

// Esqueleto por defecto: [nombre, x, y, z, radio] para altura 1.75.
const RAGDOLL_SKELETON = [
  ['pelvis', 0, 0.98, 0, 0.16],
  ['chest', 0, 1.32, 0, 0.17],
  ['head', 0, 1.62, 0, 0.13],
  ['shoulderL', 0.22, 1.45, 0, 0.09],
  ['elbowL', 0.3, 1.16, 0, 0.07],
  ['handL', 0.34, 0.88, 0, 0.06],
  ['shoulderR', -0.22, 1.45, 0, 0.09],
  ['elbowR', -0.3, 1.16, 0, 0.07],
  ['handR', -0.34, 0.88, 0, 0.06],
  ['hipL', 0.11, 0.94, 0, 0.1],
  ['kneeL', 0.13, 0.52, 0.01, 0.08],
  ['footL', 0.13, 0.07, 0.04, 0.07],
  ['hipR', -0.11, 0.94, 0, 0.1],
  ['kneeR', -0.13, 0.52, 0.01, 0.08],
  ['footR', -0.13, 0.07, 0.04, 0.07],
];

// [a, b, rigidez] — huesos y refuerzos cruzados del torso.
const RAGDOLL_BONES = [
  ['pelvis', 'chest', 0.95],
  ['chest', 'head', 0.9],
  ['chest', 'shoulderL', 0.9],
  ['chest', 'shoulderR', 0.9],
  ['shoulderL', 'shoulderR', 0.85],
  ['head', 'shoulderL', 0.6],
  ['head', 'shoulderR', 0.6],
  ['shoulderL', 'elbowL', 0.9],
  ['elbowL', 'handL', 0.9],
  ['shoulderR', 'elbowR', 0.9],
  ['elbowR', 'handR', 0.9],
  ['pelvis', 'hipL', 0.95],
  ['pelvis', 'hipR', 0.95],
  ['hipL', 'hipR', 0.9],
  ['hipL', 'kneeL', 0.95],
  ['kneeL', 'footL', 0.95],
  ['hipR', 'kneeR', 0.95],
  ['kneeR', 'footR', 0.95],
  ['shoulderL', 'hipL', 0.7],
  ['shoulderR', 'hipR', 0.7],
  ['shoulderL', 'hipR', 0.45],
  ['shoulderR', 'hipL', 0.45],
];

export class RagdollBody {
  /**
   * @param {{position?: {x?: number, y?: number, z?: number},
   *          origin?: {x?: number, y?: number, z?: number},
   *          height?: number, gravity?: number, groundY?: number,
   *          friction?: number, restitution?: number,
   *          points?: Array, constraints?: Array}} [opts]
   *   gravity como magnitud positiva (9.81) o aceleración negativa.
   *   friction 0..1 = agarre con el suelo, restitution 0..1 = rebote.
   */
  constructor(opts = {}) {
    const origin = opts.position || opts.origin || {};
    this._origin = {
      x: finiteOr(origin.x, 0),
      y: finiteOr(origin.y, 0),
      z: finiteOr(origin.z, 0),
    };
    const g = finiteOr(opts.gravity, GRAVITY);
    this.gravity = g > 0 ? -g : g; // aceleración Y con signo
    this.groundY = finiteOr(opts.groundY, 0);
    this.friction = clamp(finiteOr(opts.friction, 0.45), 0, 1);
    this.restitution = clamp(finiteOr(opts.restitution, 0.18), 0, 1);
    this.points = [];
    this.constraints = [];
    this._byName = new Map();
    this.settled = false;
    this._accumulator = 0;
    this._stillSteps = 0;

    if (Array.isArray(opts.points) && opts.points.length > 0) {
      for (const p of opts.points) {
        this.addPoint(p.name, {
          x: this._origin.x + finiteOr(p.x, 0),
          y: this._origin.y + finiteOr(p.y, 0),
          z: this._origin.z + finiteOr(p.z, 0),
        }, p.radius);
      }
      for (const c of opts.constraints || []) {
        this.addConstraint(c.a, c.b, c.rest, c.stiffness);
      }
    } else {
      const scale = clamp(finiteOr(opts.height, 1.75), 0.5, 3) / 1.75;
      for (const [name, x, y, z, radius] of RAGDOLL_SKELETON) {
        this.addPoint(name, {
          x: this._origin.x + x * scale,
          y: this._origin.y + y * scale,
          z: this._origin.z + z * scale,
        }, radius * scale);
      }
      for (const [a, b, stiffness] of RAGDOLL_BONES) {
        this.addConstraint(a, b, undefined, stiffness);
      }
    }
  }

  /** Añade un punto; devuelve el punto (o el existente si el nombre repite). */
  addPoint(name, pos, radius) {
    if (name && this._byName.has(name)) return this._byName.get(name);
    const p = {
      name: name || `p${this.points.length}`,
      x: finiteOr(pos && pos.x, 0),
      y: finiteOr(pos && pos.y, 0),
      z: finiteOr(pos && pos.z, 0),
      px: 0, py: 0, pz: 0,
      radius: clamp(finiteOr(radius, 0.08), 0.01, 0.5),
      pinned: false,
    };
    p.px = p.x; p.py = p.y; p.pz = p.z;
    this.points.push(p);
    this._byName.set(p.name, p);
    return p;
  }

  _resolvePoint(ref) {
    if (typeof ref === 'number') return this.points[ref] || null;
    if (typeof ref === 'string') return this._byName.get(ref) || null;
    return ref && this.points.includes(ref) ? ref : null;
  }

  /** Añade una constraint de distancia entre dos puntos (nombre o índice). */
  addConstraint(a, b, rest, stiffness) {
    const pa = this._resolvePoint(a);
    const pb = this._resolvePoint(b);
    if (!pa || !pb || pa === pb) return null;
    const dist = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
    const c = {
      a: pa,
      b: pb,
      rest: Math.max(0.001, finiteOr(rest, dist)),
      stiffness: clamp(finiteOr(stiffness, 0.9), 0.01, 1),
    };
    this.constraints.push(c);
    return c;
  }

  getPoint(name) {
    return this._byName.get(name) || null;
  }

  /** Centroide de los puntos (objeto nuevo en cada acceso). */
  get center() {
    const c = { x: 0, y: 0, z: 0 };
    if (this.points.length === 0) return c;
    for (const p of this.points) { c.x += p.x; c.y += p.y; c.z += p.z; }
    c.x /= this.points.length;
    c.y /= this.points.length;
    c.z /= this.points.length;
    return c;
  }

  /** Posición de la pelvis (o del primer punto), objeto nuevo. */
  get position() {
    const p = this._byName.get('pelvis') || this.points[0];
    return p ? { x: p.x, y: p.y, z: p.z } : { x: 0, y: 0, z: 0 };
  }

  /** Velocidad máxima actual de cualquier punto (m/s). */
  get maxSpeed() {
    let max = 0;
    for (const p of this.points) {
      const v = Math.hypot(p.x - p.px, p.y - p.py, p.z - p.pz) / RAGDOLL_STEP;
      if (v > max) max = v;
    }
    return max;
  }

  /**
   * Da velocidad a todo el cuerpo (atropello, golpe, explosión).
   * @param {{x?: number, y?: number, z?: number}} velocity m/s
   * @param {number|{x?: number, y?: number, z?: number}} [spin]
   *   rad/s sobre Y si es número, o vector ω si es objeto.
   */
  applyImpulse(velocity, spin) {
    const vx = clamp(finiteOr(velocity && velocity.x, 0), -60, 60);
    const vy = clamp(finiteOr(velocity && velocity.y, 0), -60, 60);
    const vz = clamp(finiteOr(velocity && velocity.z, 0), -60, 60);
    let wx = 0; let wy = 0; let wz = 0;
    if (typeof spin === 'number' && Number.isFinite(spin)) wy = clamp(spin, -30, 30);
    else if (spin) {
      wx = clamp(finiteOr(spin.x, 0), -30, 30);
      wy = clamp(finiteOr(spin.y, 0), -30, 30);
      wz = clamp(finiteOr(spin.z, 0), -30, 30);
    }
    const c = this.center;
    for (const p of this.points) {
      if (p.pinned) continue;
      const rx = p.x - c.x;
      const ry = p.y - c.y;
      const rz = p.z - c.z;
      // v += ω × r ; en verlet la velocidad vive en (pos - prev).
      const svx = vx + (wy * rz - wz * ry);
      const svy = vy + (wz * rx - wx * rz);
      const svz = vz + (wx * ry - wy * rx);
      p.px -= svx * RAGDOLL_STEP;
      p.py -= svy * RAGDOLL_STEP;
      p.pz -= svz * RAGDOLL_STEP;
    }
    this.settled = false;
    this._stillSteps = 0;
  }

  /** Alias de applyImpulse. */
  launch(velocity, spin) {
    this.applyImpulse(velocity, spin);
  }

  /**
   * Vuelve a poner el cuerpo de pie en origin (pies en origin.y) y, si se
   * pasa velocity/spin, lo lanza de inmediato. Solo para el esqueleto por
   * defecto; con puntos personalizados recoloca el centroide en origin.
   */
  reset(origin, velocity, spin) {
    const o = origin || this._origin;
    const ox = finiteOr(o.x, 0);
    const oy = finiteOr(o.y, 0);
    const oz = finiteOr(o.z, 0);
    const isSkeleton = this._byName.has('pelvis') && this._byName.has('head');
    if (isSkeleton) {
      // Recupera la pose inicial a partir de los radios/escala guardados en
      // las posiciones relativas del esqueleto (altura inferida de head).
      const head = this._byName.get('head');
      const scale = (head.radius / 0.13) || 1;
      for (const [name, x, y, z] of RAGDOLL_SKELETON) {
        const p = this._byName.get(name);
        if (!p) continue;
        p.x = ox + x * scale;
        p.y = oy + y * scale;
        p.z = oz + z * scale;
        p.px = p.x; p.py = p.y; p.pz = p.z;
        p.pinned = false;
      }
    } else {
      const c = this.center;
      for (const p of this.points) {
        p.x += ox - c.x;
        p.y += oy - c.y;
        p.z += oz - c.z;
        p.px = p.x; p.py = p.y; p.pz = p.z;
        p.pinned = false;
      }
    }
    this._origin = { x: ox, y: oy, z: oz };
    this.settled = false;
    this._stillSteps = 0;
    this._accumulator = 0;
    if (velocity) this.applyImpulse(velocity, spin);
  }

  /** Avanza la simulación dt segundos (paso fijo interno de 1/120 s). */
  update(dt) {
    if (!Number.isFinite(dt) || dt <= 0 || this.points.length === 0) return;
    if (this.settled) return;
    this._accumulator += Math.min(dt, 0.25);
    let guard = 0;
    while (this._accumulator >= RAGDOLL_STEP && guard < 40) {
      this._step(RAGDOLL_STEP);
      this._accumulator -= RAGDOLL_STEP;
      guard++;
      if (this.settled) { this._accumulator = 0; break; }
    }
  }

  _step(h) {
    const damping = 0.9995; // resistencia del aire por sub-paso
    for (const p of this.points) {
      if (p.pinned) { p.px = p.x; p.py = p.y; p.pz = p.z; continue; }
      const vx = (p.x - p.px) * damping;
      const vy = (p.y - p.py) * damping;
      const vz = (p.z - p.pz) * damping;
      p.px = p.x; p.py = p.y; p.pz = p.z;
      p.x += vx;
      p.y += vy + this.gravity * h * h;
      p.z += vz;
    }

    // Iteraciones de constraints + suelo: el cuerpo se apoya sin hundirse
    // ni estirarse de forma visible.
    for (let iter = 0; iter < 4; iter++) {
      for (const c of this.constraints) {
        const { a, b } = c;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dz = b.z - a.z;
        let dist = Math.hypot(dx, dy, dz);
        if (dist < 1e-9) {
          // Puntos coincidentes: separa en una dirección fija, sin NaN.
          dx = 0.001; dy = 0; dz = 0; dist = 0.001;
        }
        const diff = ((dist - c.rest) / dist) * c.stiffness;
        const wa = a.pinned ? 0 : 1;
        const wb = b.pinned ? 0 : 1;
        const wSum = wa + wb;
        if (wSum === 0) continue;
        const fa = (wa / wSum) * diff;
        const fb = (wb / wSum) * diff;
        a.x += dx * fa; a.y += dy * fa; a.z += dz * fa;
        b.x -= dx * fb; b.y -= dy * fb; b.z -= dz * fb;
      }
      this._collideGround(h);
    }

    // Dormir: casi todo el cuerpo apoyado y casi sin velocidad durante un
    // rato -> quieto del todo (sin jitter ni coste).
    let grounded = 0;
    for (const p of this.points) {
      if (p.y <= this.groundY + p.radius + 0.04) grounded++;
    }
    if (grounded >= this.points.length * 0.6 && this.maxSpeed < 0.14) {
      this._stillSteps++;
      if (this._stillSteps >= 30) {
        for (const p of this.points) { p.px = p.x; p.py = p.y; p.pz = p.z; }
        this.settled = true;
      }
    } else {
      this._stillSteps = 0;
    }
  }

  _collideGround(h) {
    for (const p of this.points) {
      const floor = this.groundY + p.radius;
      if (p.y >= floor || p.pinned) continue;
      const vy = (p.y - p.py) / h;
      p.y = floor;
      // Rebote solo si cae con ganas; si no, se apoya.
      p.py = vy < -1.2 ? p.y + vy * this.restitution * h : p.y;
      // Fricción con el suelo: acerca la posición anterior a la actual.
      p.px += (p.x - p.px) * this.friction;
      p.pz += (p.z - p.pz) * this.friction;
    }
  }
}
