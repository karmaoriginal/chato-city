// Chato City — físicas de vehículos y colisiones 2D (plano XZ).
//
// Convenciones (ver SPEC.md):
// - Unidades = metros, suelo en y=0, el frente del vehículo apunta a +Z.
// - heading = atan2(dx, dz); avanzar integra:
//     position.x += sin(heading) * speed * dt
//     position.z += cos(heading) * speed * dt
//   Por tanto girar a la derecha (steer > 0) avanzando DISMINUYE heading
//   (el frente pasa de +Z hacia -X).
// - steeringAngle > 0 = ruedas giradas a la derecha (main.js aplica
//   steerPivot.rotation.y = -steeringAngle).
// - bodyPitch > 0 = morro arriba al acelerar (main.js aplica
//   rotation.x = -bodyPitch); bodyRoll sigue el signo de la aceleración
//   lateral con signo de heading, de modo que al girar a la derecha el
//   cuerpo se inclina hacia fuera (izquierda).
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

    // Estado público (spec).
    this.position = { x: 0, z: 0 };
    this.heading = 0;
    this.speed = 0; // m/s con signo (+ adelante, - reversa)
    this.steeringAngle = 0; // rad, + = derecha
    this.wheelSpin = 0; // rad acumulados
    this.bodyRoll = 0; // rad
    this.bodyPitch = 0; // rad
    this.rpm = 0.15; // 0..1 (ralentí)
    this.gear = 0; // 0 neutro, 1..6 adelante, -1 reversa
    this.drifting = false;

    // Estado interno para suavizados.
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
  }

  _step(dt, input) {
    const { throttle, brake, steer, handbrake } = input;
    const prevSpeed = this.speed;
    const prevHeading = this.heading;
    const absSpeed = Math.abs(this.speed);

    // ---------- Dirección ----------
    // Menos ángulo máximo a alta velocidad (si no, el carro sería ingobernable).
    const maxSteer = 0.1 + 0.52 * Math.exp(-absSpeed / 9);
    const targetSteer = steer * maxSteer;
    // La dirección entra rápido y vuelve al centro aún más rápido.
    const steerRate = Math.abs(targetSteer) > Math.abs(this.steeringAngle) ? 7 : 10;
    this.steeringAngle = approach(this.steeringAngle, targetSteer, steerRate, dt);
    if (Math.abs(this.steeringAngle) < 0.0005 && steer === 0) this.steeringAngle = 0;

    // Derrape: freno de mano a velocidad, o demanda lateral que supera el
    // agarre disponible.
    const gripLatMax = this.grip * GRAVITY * 1.05; // m/s² laterales
    const demandedLat = absSpeed > 0.1
      ? Math.abs(this.speed * this.speed / WHEELBASE * Math.tan(this.steeringAngle))
      : 0;
    this.drifting =
      (handbrake && absSpeed > 3) || (demandedLat > gripLatMax * 2.2 && absSpeed > 12);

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
      const latLimit = gripLatMax * (this.drifting ? 1.55 : 1);
      const maxRate = latLimit / absSpeed;
      headingRate = clamp(headingRate, -maxRate, maxRate);
    }
    this.heading += headingRate * dt;
    // Normaliza a [-PI, PI] para que no crezca sin fin.
    if (this.heading > Math.PI) this.heading -= Math.PI * 2;
    else if (this.heading < -Math.PI) this.heading += Math.PI * 2;

    // ---------- Longitudinal ----------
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
    accel -= this._dragK * this.speed * absSpeed;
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

    this.speed = newSpeed;
    const longAccel = dt > 0 ? (newSpeed - prevSpeed) / dt : 0;

    // ---------- Integración de posición y ruedas ----------
    // Punto medio (velocidad y rumbo medios del paso): más preciso que usar
    // solo el valor final, y coincide con la fórmula de la spec.
    const midSpeed = (prevSpeed + newSpeed) / 2;
    let midHeading = (prevHeading + this.heading) / 2;
    if (Math.abs(this.heading - prevHeading) > Math.PI) {
      // Cruce del corte -PI/PI durante el paso.
      midHeading = prevHeading + headingRate * dt * 0.5;
    }
    this.position.x += Math.sin(midHeading) * midSpeed * dt;
    this.position.z += Math.cos(midHeading) * midSpeed * dt;
    this.wheelSpin += (midSpeed / WHEEL_RADIUS) * dt;

    // ---------- Marcha y rpm ----------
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
    // Girar: la carrocería se inclina hacia fuera; en derrape, más.
    const rollGain = this.drifting ? 0.01 : 0.008;
    const targetRoll = clamp(this._latAccel * rollGain, -0.13, 0.13);
    this.bodyPitch = approach(this.bodyPitch, targetPitch, 7, dt);
    this.bodyRoll = approach(this.bodyRoll, targetRoll, 7, dt);
  }

  /**
   * Respuesta a un impacto contra un obstáculo.
   * @param {{x: number, z: number}} normal dirección de empuje del obstáculo
   *   hacia el vehículo (la que devuelve resolveCircleCollisions).
   * @param {number} severity 0..1 (0 roce, 1 golpe frontal a alta velocidad).
   * Quita la componente de velocidad que entra en el obstáculo, añade un
   * pequeño rebote proporcional a la severidad y quema velocidad por el golpe.
   * @returns {number} la nueva velocidad con signo.
   */
  applyImpact(normal, severity) {
    const sev = clamp(finiteOr(severity, 0.5), 0, 1);
    const nx = finiteOr(normal && normal.x, 0);
    const nz = finiteOr(normal && normal.z, 0);
    const nLen = Math.hypot(nx, nz);

    if (nLen < 1e-6) {
      // Sin dirección conocida: frenazo proporcional a la severidad.
      this.speed *= 1 - 0.75 * sev;
    } else {
      const ux = nx / nLen;
      const uz = nz / nLen;
      const fx = Math.sin(this.heading);
      const fz = Math.cos(this.heading);
      const vx = fx * this.speed;
      const vz = fz * this.speed;
      const vn = vx * ux + vz * uz; // < 0 si va hacia el obstáculo
      if (vn < 0) {
        // Elimina la componente entrante y rebota un poco (restitución baja:
        // un carro no rebota como una pelota).
        const restitution = 0.14 * sev;
        const rvx = vx - (1 + restitution) * vn * ux;
        const rvz = vz - (1 + restitution) * vn * uz;
        this.speed = rvx * fx + rvz * fz;
      }
      // El golpe en sí (deformación, fricción) quema velocidad siempre,
      // también en roces laterales donde vn ≈ 0.
      this.speed *= 1 - 0.38 * sev;
    }

    if (Math.abs(this.speed) < 0.05) this.speed = 0;
    // Sacudida de la carrocería: morro abajo en el golpe; el suavizado de
    // update() lo devuelve a su sitio.
    this.bodyPitch = clamp(this.bodyPitch - sev * 0.05, -0.12, 0.12);
    if (Math.abs(this.speed) <= 3) this.drifting = false;
    return this.speed;
  }
}

/**
 * Empuja un círculo fuera de cada AABB (solo plano XZ, ignora height).
 * Muta `position`. Robusto si el centro está dentro de una caja: sale por
 * la cara de menor penetración. Hace varias pasadas para esquinas donde
 * empujar fuera de una caja mete en otra.
 *
 * @param {{x: number, z: number}} position centro del círculo (se muta)
 * @param {number} radius
 * @param {Array<{minX: number, maxX: number, minZ: number, maxZ: number}>} colliders
 * @returns {{hit: boolean, normal: {x: number, z: number}, depth: number}}
 *   el impacto más profundo encontrado (normal = dirección de empuje).
 */
export function resolveCircleCollisions(position, radius, colliders) {
  const result = { hit: false, normal: { x: 0, z: 0 }, depth: 0 };
  if (!position || !colliders || colliders.length === 0) return result;
  const r = Math.max(0, finiteOr(radius, 0));

  for (let pass = 0; pass < 3; pass++) {
    let pushed = false;
    for (const box of colliders) {
      if (!box) continue;
      const closestX = clamp(position.x, box.minX, box.maxX);
      const closestZ = clamp(position.z, box.minZ, box.maxZ);
      const dx = position.x - closestX;
      const dz = position.z - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq > 1e-12) {
        // Centro fuera de la caja.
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
        const toMinX = position.x - box.minX;
        const toMaxX = box.maxX - position.x;
        const toMinZ = position.z - box.minZ;
        const toMaxZ = box.maxZ - position.z;
        const minPen = Math.min(toMinX, toMaxX, toMinZ, toMaxZ);
        const depth = minPen + r;
        let nx = 0;
        let nz = 0;
        if (minPen === toMinX) {
          nx = -1;
          position.x = box.minX - r;
        } else if (minPen === toMaxX) {
          nx = 1;
          position.x = box.maxX + r;
        } else if (minPen === toMinZ) {
          nz = -1;
          position.z = box.minZ - r;
        } else {
          nz = 1;
          position.z = box.maxZ + r;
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
