// Chato City — bots: tráfico con carriles/semáforos/giros y peatones con aceras.
//
// Convenciones (SPEC.md): unidades en metros, Y arriba, frente hacia +Z,
// heading = atan2(dx, dz), group.rotation.y = heading.
// Circulación por la derecha, carriles a ±4.5 m del centro de la calle:
//   sentido +Z -> x = roadX - 4.5    sentido -Z -> x = roadX + 4.5
//   sentido +X -> z = roadZ + 4.5    sentido -X -> z = roadZ - 4.5
// Peatones por aceras a 11 m del centro de la calle, cruzando por las esquinas.
//
// Sin assets ni dependencias salvo three (solo utilidades matemáticas).
// V2: peatones que reaccionan a disparos/apuntado, tráfico con claxon y
// huida, y PoliceController (persecución, embestida moderada y bust).
import * as THREE from '../lib/three.module.js';

// ---------------------------------------------------------------- utilidades
const clamp = (v, a, b) => THREE.MathUtils.clamp(v, a, b);
const lerp = (a, b, t) => a + (b - a) * t;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Diferencia angular envuelta a [-PI, PI].
function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Direcciones cardinales como vectores {x,z}. El frente es +Z.
const DIR_N = { x: 0, z: 1 };   // +Z
const DIR_S = { x: 0, z: -1 };  // -Z
const DIR_E = { x: 1, z: 0 };   // +X
const DIR_W = { x: -1, z: 0 };  // -X
const CARDINALS = [DIR_N, DIR_E, DIR_S, DIR_W];

// Derecha de quien mira en dirección d (mirando a +Z, la derecha es -X).
const rightOf = (d) => ({ x: -d.z, z: d.x });
const headingOf = (d) => Math.atan2(d.x, d.z);
const sameDir = (a, b) => a.x === b.x && a.z === b.z;

function setGroupPos(group, x, y, z) {
  if (!group || !group.position) return;
  if (typeof group.position.set === 'function') group.position.set(x, y, z);
  else { group.position.x = x; group.position.y = y; group.position.z = z; }
}

// Estima la velocidad del jugador a partir de posiciones sucesivas
// (el contexto solo trae {x,z,speed}, sin rumbo).
class VelocityTracker {
  constructor() { this.last = null; this.vx = 0; this.vz = 0; this.speed = 0; }
  update(player, dt) {
    if (!player || dt <= 0) return;
    if (this.last) {
      const dx = player.x - this.last.x, dz = player.z - this.last.z;
      if (Math.hypot(dx, dz) > 40) { this.vx = 0; this.vz = 0; } // teletransporte
      else {
        const a = clamp(dt * 7, 0, 1); // suavizado
        this.vx = lerp(this.vx, dx / dt, a);
        this.vz = lerp(this.vz, dz / dt, a);
      }
    }
    this.last = { x: player.x, z: player.z };
    this.speed = Math.hypot(this.vx, this.vz);
  }
}

// ¿La amenaza (disparos) sigue activa? `until` se compara con el reloj de
// context.time si main lo pasa; si no, con el tiempo interno del controlador.
// Sin `until`, la amenaza dura mientras main la siga pasando.
function activeThreat(context, internalTime) {
  const t = context && context.threat;
  if (!t || typeof t.x !== 'number' || typeof t.z !== 'number') return null;
  if (typeof t.until !== 'number') return t;
  const now = typeof context.time === 'number' ? context.time : internalTime;
  if (t.until > 1e11) return Date.now() < t.until ? t : null; // epoch ms
  return now < t.until ? t : null;
}

// Peatón fuera de juego: muerto o en ragdoll (en person, su userData o el
// del grupo, según quién lo marque). No se le mueve ni se le anima.
function personIgnored(person) {
  if (!person) return true;
  const g = person.group;
  return person.ragdollActive === true || person.dead === true ||
    (person.userData && (person.userData.dead === true || person.userData.ragdollActive === true)) ||
    (g && g.userData && (g.userData.dead === true || g.userData.ragdollActive === true));
}

function vehicleDisabled(vehicle) {
  return !!(vehicle && vehicle.group && vehicle.group.userData &&
    vehicle.group.userData.disabled === true);
}

// Velocidad {x,z} de un vehículo ajeno a partir de lo que exponga:
// vx/vz, userData.traffic {speed,heading} o speed+heading sueltos.
function vehicleVelocity(v) {
  if (!v) return { x: 0, z: 0 };
  if (typeof v.vx === 'number' || typeof v.vz === 'number') {
    return { x: v.vx || 0, z: v.vz || 0 };
  }
  const t = (v.userData && v.userData.traffic) ||
    (v.group && v.group.userData && v.group.userData.traffic);
  const speed = t && typeof t.speed === 'number' ? t.speed
    : (typeof v.speed === 'number' ? v.speed : 0);
  const heading = t && typeof t.heading === 'number' ? t.heading
    : (typeof v.heading === 'number' ? v.heading
      : (v.group && v.group.rotation ? v.group.rotation.y : 0));
  return { x: Math.sin(heading) * speed, z: Math.cos(heading) * speed };
}

function vehiclePos(v) {
  if (!v) return null;
  if (v.group && v.group.position) return v.group.position;
  if (typeof v.x === 'number' && typeof v.z === 'number') return v;
  return null;
}

// Sincroniza un vehículo con su estado cinemático. Si el modelo V2 trae
// updateVisual(dt, state) se usa para ruedas/dirección/balanceo (y no se
// tocan ruedas ni roll/pitch a mano, para no duplicar); si no, método V1.
function syncVehicleVisual(vehicle, pos, heading, state, dt) {
  const group = vehicle.group;
  setGroupPos(group, pos.x, 0, pos.z);
  if (group && group.rotation) {
    group.rotation.order = 'YXZ';
    group.rotation.y = heading;
  }
  if (typeof vehicle.updateVisual === 'function') {
    if (group && group.rotation) { group.rotation.x = 0; group.rotation.z = 0; }
    vehicle.updateVisual(dt || 0, {
      speed: state.speed,
      steerAngle: state.steerAngle,
      steer: state.steerAngle,
      wheelSpin: state.wheelSpin,
      bodyRoll: state.bodyRoll || 0,
      bodyPitch: state.bodyPitch || 0,
      suspension: state.suspension || 0,
    });
  } else {
    if (group && group.rotation) {
      group.rotation.z = state.bodyRoll || 0;
      group.rotation.x = state.bodyPitch || 0;
    }
    if (vehicle.wheels) {
      for (const key of ['fl', 'fr', 'rl', 'rr']) {
        const w = vehicle.wheels[key];
        if (w && w.rotation) w.rotation.x = state.wheelSpin;
      }
    }
    if (vehicle.steerPivots) {
      for (const key of ['fl', 'fr']) {
        const p = vehicle.steerPivots[key];
        if (p && p.rotation) p.rotation.y = state.steerAngle;
      }
    }
  }
  if (!vehicle.userData) vehicle.userData = {};
  if (!vehicle.userData.traffic) vehicle.userData.traffic = { speed: 0, heading: 0 };
  vehicle.userData.traffic.speed = state.speed;
  vehicle.userData.traffic.heading = heading;
  if (group) {
    if (!group.userData) group.userData = {};
    group.userData.traffic = vehicle.userData.traffic;
  }
}

// ============================================================ TRÁFICO
const TYPE_CRUISE = { // velocidad objetivo m/s [min, max] según tipo
  bus: [7.5, 9], van: [9, 10.5], pickup: [10, 12], suv: [10, 12],
  sedan: [10.5, 13], taxi: [11, 13.5], police: [11.5, 14],
  sports: [12, 14], motorcycle: [11, 14],
};
const TYPE_WHEEL_R = { bus: 0.48, van: 0.38, suv: 0.38, pickup: 0.38, motorcycle: 0.31 };

export class TrafficController {
  /**
   * @param {Array} vehicles objetos de createVehicle ya añadidos a la escena
   * @param {number[]} roadCoords coordenadas de las calles (mismo array X y Z)
   * @param {object} [opts] {seed, bound, laneOffset, spawnAvoid:{x,z,radius}}
   */
  constructor(vehicles, roadCoords, opts = {}) {
    this.vehicles = vehicles || [];
    this.roadCoords = [...(roadCoords || [0])].sort((a, b) => a - b);
    this.opts = opts;
    this.rng = mulberry32(opts.seed ?? 0xC4A70);
    this.laneOffset = opts.laneOffset ?? 4.5;
    // Borde del mapa donde se da la vuelta en U (la ciudad llega a ~505).
    this.bound = opts.bound ?? opts.worldBound ?? opts.mapBound ?? 492;
    this.bots = [];
    this.time = 0;
    this._playerVel = new VelocityTracker();
    this._nextId = 1;
    for (const v of this.vehicles) this._addVehicle(v, true);
  }

  // ------------------------------------------------------------ alta / baja
  add(vehicle) { return this._addVehicle(vehicle, false); }

  remove(vehicle) {
    const i = this.bots.findIndex((b) => b.vehicle === vehicle);
    if (i < 0) return false;
    this.bots.splice(i, 1);
    const j = this.vehicles.indexOf(vehicle);
    if (j >= 0) this.vehicles.splice(j, 1);
    return true;
  }

  _addVehicle(vehicle, initial) {
    const rng = this.rng;
    const dims = vehicle.dimensions || {};
    const type = vehicle.type || 'sedan';
    const [cMin, cMax] = TYPE_CRUISE[type] || [10, 13];
    const bot = {
      id: this._nextId++,
      vehicle,
      type,
      length: dims.length || 4.4,
      width: dims.width || 1.9,
      targetSpeed: cMin + rng() * (cMax - cMin),
      accelMax: clamp(vehicle.acceleration || 2.4, 1.2, 3.4),
      wheelRadius: TYPE_WHEEL_R[type] || 0.34,
      buffer: 1.9 + rng() * 1.1,          // distancia de seguridad al parar
      axis: 'ns', road: 0, dir: DIR_N, s: 0, // carril actual + coord. a lo largo
      pos: { x: 0, z: 0 }, heading: 0, speed: 0,
      phase: 'approach',                  // approach | turn | uturn
      maneuver: null, decided: false, committed: false,
      nextCross: null, intersection: null, dir2: null,
      turnEntryDist: 9.5, turnCap: 4.5, arc: null, arcDist: 0, arcLength: 0,
      uturnCenter: null, uturnDir: null, uturnRight: null, uturnPhi: 0, uturnStartS: 0,
      latOffset: 0, latTarget: 0, latVel: 0,
      overtaking: false, overtakeTarget: null, overtakeTime: 0, overtakeHurry: false,
      accelActual: 0, wheelSpin: 0, steerAngle: 0, headingRate: 0,
      brakeOn: false, stoppedTime: 0, reactTimer: 0, yieldTime: 0,
      lastReason: 'cruise', lastBlocking: null,
      lastGroupPos: null, estVel: { x: 0, z: 0 },
      honkCooldown: 0, honkCount: 0, panicTime: 0, wasDisabled: false,
    };
    this._spawn(bot);
    bot.speed = bot.targetSpeed * (0.45 + rng() * 0.3); // ya viene circulando
    if (!initial && this.vehicles.indexOf(vehicle) < 0) this.vehicles.push(vehicle);
    this.bots.push(bot);
    if (typeof vehicle.setBrakeLights === 'function') vehicle.setBrakeLights(false);
    if (typeof vehicle.setReverseLights === 'function') vehicle.setReverseLights(false);
    this._sync(bot, 0);
    return bot;
  }

  // Asigna carril y posición inicial repartida, sin solaparse ni nacer
  // dentro de un cruce ni encima del punto de aparición del jugador.
  _spawn(bot) {
    const rng = this.rng, roads = this.roadCoords;
    const avoid = this.opts.spawnAvoid || { x: 0, z: 0, radius: 34 };
    // Carriles posibles barajados; se reparte en rueda para dispersar.
    const lanes = [];
    for (const road of roads) {
      lanes.push({ axis: 'ns', road, dir: DIR_N }, { axis: 'ns', road, dir: DIR_S });
      lanes.push({ axis: 'ew', road, dir: DIR_E }, { axis: 'ew', road, dir: DIR_W });
    }
    for (let i = lanes.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [lanes[i], lanes[j]] = [lanes[j], lanes[i]];
    }
    let best = null, bestScore = -Infinity;
    for (let attempt = 0; attempt < 60; attempt++) {
      const lane = lanes[(this.bots.length + attempt) % lanes.length];
      // Tramo entre dos cruces consecutivos (o el central si solo hay una calle).
      const seg = roads.length > 1
        ? Math.floor(rng() * (roads.length - 1)) : 0;
      const a = roads[seg], b = roads[Math.min(seg + 1, roads.length - 1)];
      const s = roads.length > 1 ? lerp(a, b, 0.2 + rng() * 0.6) : (rng() - 0.5) * 200;
      bot.axis = lane.axis; bot.road = lane.road; bot.dir = lane.dir; bot.s = s;
      bot.latOffset = 0;
      const p = this._lanePos(bot);
      let score = 1e9;
      for (const other of this.bots) {
        const d = Math.hypot(p.x - other.pos.x, p.z - other.pos.z);
        const sameLane = other.axis === lane.axis && other.road === lane.road && sameDir(other.dir, lane.dir);
        score = Math.min(score, sameLane ? d - 14 : d);
      }
      const dAvoid = Math.hypot(p.x - avoid.x, p.z - avoid.z);
      score = Math.min(score, dAvoid - (avoid.radius || 0) + 20);
      if (score > bestScore) {
        bestScore = score;
        best = { axis: lane.axis, road: lane.road, dir: lane.dir, s, pos: p };
      }
      if (score > 22) break; // hueco de sobra
    }
    bot.axis = best.axis; bot.road = best.road; bot.dir = best.dir; bot.s = best.s;
    bot.pos = { ...best.pos };
    bot.heading = headingOf(bot.dir);
    bot.nextCross = this._nextCross(bot);
    bot.maneuver = null; bot.decided = false; bot.phase = 'approach';
  }

  // Posición sobre el carril actual (con desplazamiento lateral opcional).
  _lanePos(bot) {
    const right = rightOf(bot.dir);
    const off = this.laneOffset + bot.latOffset;
    if (bot.axis === 'ns') return { x: bot.road + right.x * off, z: bot.s };
    return { x: bot.s, z: bot.road + right.z * off };
  }

  _dirSign(bot) { return bot.axis === 'ns' ? bot.dir.z : bot.dir.x; }

  // Próxima calle transversal por delante, o null si ya salió de la cuadrícula.
  _nextCross(bot) {
    const sign = this._dirSign(bot);
    if (sign > 0) {
      for (const c of this.roadCoords) if (c > bot.s + 1) return c;
    } else {
      for (let i = this.roadCoords.length - 1; i >= 0; i--) {
        if (this.roadCoords[i] < bot.s - 1) return this.roadCoords[i];
      }
    }
    return null;
  }

  _intersectionCenter(bot) {
    if (bot.nextCross === null) return null;
    return bot.axis === 'ns'
      ? { x: bot.road, z: bot.nextCross }
      : { x: bot.nextCross, z: bot.road };
  }

  // ------------------------------------------------------------ decisiones
  // Al acercarse a un cruce elige seguir, girar a la derecha o a la izquierda.
  // Penaliza salirse de la ciudad; si seguir recto sale, a veces continúa
  // hasta el borde y da la vuelta en U.
  _decide(bot) {
    bot.decided = true;
    bot.committed = false;
    bot.yieldTime = 0;
    const center = this._intersectionCenter(bot);
    bot.intersection = center;
    if (!center) { bot.maneuver = 'uturn'; this._armUturn(bot); return; }
    const roads = this.roadCoords;
    const minRoad = roads[0], maxRoad = roads[roads.length - 1];
    const right = rightOf(bot.dir);
    const options = [
      { kind: 'straight', dir2: bot.dir, weight: 52 },
      { kind: 'right', dir2: right, weight: 27 },
      { kind: 'left', dir2: { x: -right.x, z: -right.z }, weight: 21 },
    ];
    for (const opt of options) {
      // ¿La salida abandona la cuadrícula sin más cruces?
      const exits =
        (opt.dir2.x > 0 && center.x >= maxRoad) || (opt.dir2.x < 0 && center.x <= minRoad) ||
        (opt.dir2.z > 0 && center.z >= maxRoad) || (opt.dir2.z < 0 && center.z <= minRoad);
      if (exits) opt.weight *= opt.kind === 'straight' ? 0.55 : 0.16;
      if (opt.kind === 'left' && bot.length > 8) opt.weight *= 0.5; // bus: menos izquierdas
    }
    let total = 0;
    for (const o of options) total += o.weight;
    let roll = this.rng() * total, chosen = options[0];
    for (const o of options) { roll -= o.weight; if (roll <= 0) { chosen = o; break; } }
    bot.dir2 = chosen.dir2;
    if (chosen.kind === 'straight') {
      // Si recto sale de la ciudad, tras el último cruce tocará vuelta en U.
      const exitsStraight =
        (bot.dir.x > 0 && center.x >= maxRoad) || (bot.dir.x < 0 && center.x <= minRoad) ||
        (bot.dir.z > 0 && center.z >= maxRoad) || (bot.dir.z < 0 && center.z <= minRoad);
      bot.maneuver = exitsStraight ? 'uturn' : 'straight';
      if (bot.maneuver === 'uturn') this._armUturn(bot);
    } else {
      bot.maneuver = chosen.kind;
      bot.turnEntryDist = chosen.kind === 'right' ? 9.5 : 14;
      const baseCap = chosen.kind === 'right' ? 4.7 : 5.6;
      bot.turnCap = clamp(baseCap - Math.max(0, bot.length - 4.5) * 0.14, 3.1, baseCap);
    }
  }

  _armUturn(bot) {
    const sign = this._dirSign(bot);
    bot.uturnStartS = sign * (this.bound - 6);
    bot.turnCap = 2.9;
  }

  // Curva cuadrática de Bézier entre el carril de entrada y el de salida.
  // El punto de control es la intersección de ambas líneas de carril:
  // giro a la derecha cerrado, a la izquierda amplio por el centro del cruce.
  _startTurn(bot) {
    const C = bot.intersection;
    const dir = bot.dir, right = rightOf(dir);
    const dir2 = bot.dir2, right2 = rightOf(dir2);
    const entry = bot.turnEntryDist;
    const exit = bot.maneuver === 'right' ? 9.5 : 14;
    const p0 = { ...bot.pos };
    const p1 = {
      x: C.x + right.x * this.laneOffset + (bot.maneuver === 'right' ? -dir.x : dir.x) * this.laneOffset,
      z: C.z + right.z * this.laneOffset + (bot.maneuver === 'right' ? -dir.z : dir.z) * this.laneOffset,
    };
    const p2 = {
      x: C.x + dir2.x * exit + right2.x * this.laneOffset,
      z: C.z + dir2.z * exit + right2.z * this.laneOffset,
    };
    const N = 36, pts = [], cum = [0];
    for (let i = 0; i <= N; i++) {
      const t = i / N, u = 1 - t;
      pts.push({
        x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
        z: u * u * p0.z + 2 * u * t * p1.z + t * t * p2.z,
        tx: 2 * u * (p1.x - p0.x) + 2 * t * (p2.x - p1.x),
        tz: 2 * u * (p1.z - p0.z) + 2 * t * (p2.z - p1.z),
      });
      if (i > 0) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
    }
    bot.arc = { pts, cum, p2 };
    bot.arcLength = cum[N];
    bot.arcDist = 0;
    bot.phase = 'turn';
    bot.overtaking = false; bot.latTarget = 0;
  }

  _finishTurn(bot) {
    const C = bot.intersection;
    bot.dir = bot.dir2;
    bot.axis = bot.axis === 'ns' ? 'ew' : 'ns';
    bot.road = bot.axis === 'ns' ? C.x : C.z;
    bot.s = bot.axis === 'ns' ? bot.pos.z : bot.pos.x;
    bot.latOffset = 0; bot.latTarget = 0; bot.latVel = 0;
    bot.phase = 'approach';
    bot.maneuver = null; bot.decided = false; bot.committed = false;
    bot.intersection = null; bot.arc = null;
    bot.nextCross = this._nextCross(bot);
    bot.heading = headingOf(bot.dir);
  }

  _startUturn(bot) {
    bot.phase = 'uturn';
    bot.uturnDir = bot.dir;
    bot.uturnRight = rightOf(bot.dir);
    bot.uturnPhi = 0;
    bot.uturnCenter = bot.axis === 'ns'
      ? { x: bot.road, z: bot.uturnStartS }
      : { x: bot.uturnStartS, z: bot.road };
    bot.overtaking = false; bot.latTarget = 0;
  }

  _finishUturn(bot) {
    bot.dir = { x: -bot.uturnDir.x, z: -bot.uturnDir.z };
    bot.s = bot.uturnStartS;
    bot.latOffset = 0; bot.latTarget = 0; bot.latVel = 0;
    bot.phase = 'approach';
    bot.maneuver = null; bot.decided = false; bot.committed = false;
    bot.intersection = null;
    bot.nextCross = this._nextCross(bot);
    bot.heading = headingOf(bot.dir);
  }

  // ------------------------------------------------------------ percepción
  // Candidatos a obstáculo: otros bots (con su velocidad), el jugador
  // (velocidad estimada) y los obstáculos del contexto sin duplicar
  // (main incluye los propios coches de tráfico en `obstacles`).
  _candidates(bot, context) {
    const list = [];
    const groupPos = (v) => (v.group && v.group.position) || { x: 0, z: 0 };
    for (const other of this.bots) {
      if (other === bot) continue;
      const p = groupPos(other.vehicle);
      const disabled = other.vehicle.group && other.vehicle.group.userData &&
        other.vehicle.group.userData.disabled === true;
      const vx = disabled ? other.estVel.x : Math.sin(other.heading) * other.speed;
      const vz = disabled ? other.estVel.z : Math.cos(other.heading) * other.speed;
      list.push({
        x: p.x, z: p.z, vx, vz, isBot: true, isPlayer: false, isSmall: false,
        halfWidth: other.width / 2, halfLength: other.length / 2, ref: other,
      });
    }
    const player = context.player;
    if (player) {
      const pv = this._playerVel;
      const driving = pv.speed > 9 || Math.abs(player.speed || 0) > 9;
      list.push({
        x: player.x, z: player.z, vx: pv.vx, vz: pv.vz,
        isBot: false, isPlayer: true, isSmall: !driving,
        halfWidth: driving ? 1.0 : 0.45, halfLength: driving ? 2.1 : 0.45, ref: null,
      });
    }
    for (const ob of context.obstacles || []) {
      if (!ob || typeof ob.x !== 'number') continue;
      if (Math.hypot(ob.x - bot.pos.x, ob.z - bot.pos.z) < 1.6) continue; // yo mismo
      let duplicate = false;
      for (const c of list) {
        if (Math.hypot(ob.x - c.x, ob.z - c.z) < 1.35) { duplicate = true; break; }
      }
      if (duplicate) continue;
      const r = ob.radius || 0.6;
      list.push({
        x: ob.x, z: ob.z, vx: 0, vz: 0, isBot: false, isPlayer: false,
        isSmall: r <= 0.85, halfWidth: Math.min(r * 0.72, 1.15), halfLength: r, ref: null,
      });
    }
    return list;
  }

  // ¿Hay tráfico en sentido contrario ocupando el carril de al lado?
  // (lat firmado: positivo = lado de la acera, negativo = centro/contrario)
  _oncomingLaneBlocked(bot, candidates, maxLong) {
    const f = { x: Math.sin(bot.heading), z: Math.cos(bot.heading) };
    const r = rightOf(f);
    for (const c of candidates) {
      const dx = c.x - bot.pos.x, dz = c.z - bot.pos.z;
      const long = dx * f.x + dz * f.z;
      const lat = dx * r.x + dz * r.z;
      if (long > -6 && long < maxLong && lat < -6.4 && lat > -11.6) return true;
    }
    return false;
  }

  // Adelantamiento prudente: si algo que no es un bot (jugador aparcado en
  // el carril, objeto) bloquea el paso un rato, se pasa por el centro de la
  // calzada solo si el carril contrario está libre y lejos de un cruce.
  _updateOvertake(bot, candidates, context, distCenter) {
    if (bot.phase !== 'approach') { bot.overtaking = false; bot.latTarget = 0; return; }
    const f = { x: Math.sin(bot.heading), z: Math.cos(bot.heading) };
    if (bot.overtaking) {
      bot.overtakeTime += context._dt;
      const t = bot.overtakeTarget;
      const long = t ? (t.x - bot.pos.x) * f.x + (t.z - bot.pos.z) * f.z : -99;
      const oncoming = this._oncomingLaneBlocked(bot, candidates, 52);
      bot.overtakeHurry = oncoming && long < 2; // ya al lado: terminar rápido
      const abort = (oncoming && long >= 2 && bot.latOffset > -2.2) || bot.overtakeTime > 14;
      if (long < -(bot.length / 2 + 4) || abort) {
        bot.overtaking = false;
        bot.latTarget = 0;
        bot.overtakeTarget = null;
        bot.stoppedTime = 0;
      } else {
        bot.latTarget = -4.3; // hacia el centro de la calzada
      }
      return;
    }
    bot.latTarget = 0;
    const blocking = bot.lastBlocking;
    if (!blocking || blocking.isBot) return;
    if (bot.stoppedTime < 2.6 || bot.lastReason !== 'obstacle') return;
    if (distCenter !== null && distCenter < 34) return; // nunca junto a un cruce
    // Ni si el obstáculo está pegado al cruce o hay un rojo cerca delante:
    // hay que poder volver al carril antes de la línea de stop.
    const blockingLong = (blocking.x - bot.pos.x) * f.x + (blocking.z - bot.pos.z) * f.z;
    if (distCenter !== null && distCenter - blockingLong < 30) return;
    if (distCenter !== null && distCenter < 58 &&
        typeof context.lightForAxis === 'function' &&
        context.lightForAxis(bot.axis === 'ns' ? 'ns' : 'ew') === 'red') return;
    if (this._oncomingLaneBlocked(bot, candidates, 68)) return;
    bot.overtaking = true;
    bot.overtakeTime = 0;
    bot.overtakeHurry = false;
    bot.overtakeTarget = { x: blocking.x, z: blocking.z };
    bot.latTarget = -4.3;
  }

  // Ceda el paso al girar a la izquierda: tráfico de frente que llega al
  // mismo cruce. Si el semáforo se pone rojo y el de frente se detiene,
  // el que gira despeja el cruce (como en la vida real).
  _mustYieldLeft(bot, lightState) {
    if (bot.maneuver !== 'left' || bot.phase !== 'approach' || !bot.intersection) return false;
    const C = bot.intersection;
    for (const other of this.bots) {
      if (other === bot || other.axis !== bot.axis || other.road !== bot.road) continue;
      if (!sameDir(other.dir, { x: -bot.dir.x, z: -bot.dir.z })) continue;
      const otherDist = (C.x - other.pos.x) * other.dir.x + (C.z - other.pos.z) * other.dir.z;
      if (otherDist < -6 || otherDist > 68) continue;
      if (other.speed < 0.4 && otherDist > 22) continue; // parado lejos: no bloquea
      if (lightState !== 'green' && other.speed < 1.6) continue; // despejar en rojo
      if (other.maneuver === 'left' && otherDist < 22 && bot.id < other.id) continue; // prioridad
      if (other.speed < 0.4 && bot.yieldTime > 4.5) continue; // de frente bloqueado: pasar despacio
      if (otherDist < 18 + other.speed * 3.4) return true;
    }
    return false;
  }

  // Salida del giro bloqueada por una cola: esperar antes de entrar al
  // cruce en vez de quedarse en medio bloqueándolo.
  _exitBlocked(bot) {
    if (bot.phase !== 'approach' || !bot.intersection || !bot.dir2) return false;
    if (bot.maneuver !== 'left' && bot.maneuver !== 'right') return false;
    const C = bot.intersection, dir2 = bot.dir2, right2 = rightOf(dir2);
    const laneX = C.x + right2.x * this.laneOffset;
    const laneZ = C.z + right2.z * this.laneOffset;
    for (const other of this.bots) {
      if (other === bot || other.speed > 1.6) continue;
      const relX = other.pos.x - laneX, relZ = other.pos.z - laneZ;
      const along = relX * dir2.x + relZ * dir2.z;      // desde el centro del cruce
      const lat = Math.abs(relX * right2.x + relZ * right2.z);
      if (lat < 2.2 && along > 2 && along < 34) {
        const freeSpace = along - other.length / 2;     // hueco tras la cola
        if (freeSpace < bot.length + 5) return true;
      }
    }
    return false;
  }

  // ------------------------------------------------------------ planificación
  // Velocidad deseada: crucero limitado por giro, semáforo, ceda el paso,
  // vehículo/obstáculo/peatón delante y peatones cruzando cerca del carril.
  _plan(bot, context, candidates, distCenter) {
    // Pánico por disparos cercanos: huir acelerando. Los límites de giro,
    // obstáculo y semáforo de abajo siguen mandando (no se salta rojos ni
    // atropella por huir).
    const fleeing = bot.panicTime > 0;
    let desired = fleeing
      ? Math.min(bot.targetSpeed * 1.55 + 2.5, bot.type === 'bus' ? 13 : 19.5)
      : bot.targetSpeed;
    let reason = fleeing ? 'flee' : 'cruise';
    let brakeHard = false;
    let blocking = null;

    if (bot.phase === 'turn' || bot.phase === 'uturn') {
      desired = Math.min(desired, bot.turnCap);
      reason = 'turn';
    } else if (bot.maneuver === 'left' || bot.maneuver === 'right' || bot.maneuver === 'uturn') {
      // Frenada suave y progresiva hasta la velocidad de giro.
      const distEntry = bot.maneuver === 'uturn'
        ? this._dirSign(bot) * (bot.uturnStartS - bot.s)
        : distCenter - bot.turnEntryDist;
      if (distEntry !== null && distEntry < 60) {
        const vAllow = Math.sqrt(bot.turnCap * bot.turnCap + 2 * 1.7 * Math.max(0, distEntry));
        if (vAllow < desired) { desired = vAllow; reason = 'turn'; }
      }
    } else if (distCenter !== null && distCenter > 0 && distCenter < 26) {
      desired = Math.min(desired, bot.targetSpeed * 0.92); // cautela en el cruce
    }
    if (bot.overtaking) {
      // Despacio mientras se aparta lateralmente, para no rozar lo adelantado.
      const latAbs = Math.abs(bot.latOffset);
      const cap = bot.overtakeHurry ? 6 : latAbs < 2 ? 1.7 : latAbs < 3.4 ? 2.9 : 4.2;
      desired = Math.min(desired, cap);
      reason = 'overtake';
    }

    const f = { x: Math.sin(bot.heading), z: Math.cos(bot.heading) };
    const r = rightOf(f);
    const halfLen = bot.length / 2, halfWid = bot.width / 2;

    // --- obstáculo / vehículo / jugador delante en el carril
    let bestGap = Infinity;
    for (const c of candidates) {
      const dx = c.x - bot.pos.x, dz = c.z - bot.pos.z;
      const long = dx * f.x + dz * f.z;
      const lat = Math.abs(dx * r.x + dz * r.z);
      if (long < -c.halfLength || long > 75) continue;
      const latMax = halfWid + c.halfWidth + 0.35;
      if (lat < latMax) {
        // Lo que estamos adelantando no cuenta (salvo emergencia).
        if (bot.overtaking && bot.overtakeTarget &&
            Math.hypot(c.x - bot.overtakeTarget.x, c.z - bot.overtakeTarget.z) < 3.5) {
          const gap = long - halfLen - c.halfLength;
          if (gap < 0.7 && lat < 1.3) { desired = 0; reason = 'obstacle'; blocking = c; }
          continue;
        }
        const gap = long - halfLen - c.halfLength - bot.buffer;
        if (gap < bestGap) {
          bestGap = gap;
          const leaderSpeed = Math.max(0, c.vx * f.x + c.vz * f.z);
          // Perfil de seguimiento: hueco crece con la velocidad.
          let vAllow = leaderSpeed + Math.max(0, gap - bot.speed * 0.45) * 0.55;
          if (gap <= 0) vAllow = 0;
          if (vAllow < desired) { desired = vAllow; reason = 'obstacle'; blocking = c; }
          if (gap < 3 && bot.speed > leaderSpeed + 3.5) brakeHard = true;
          // De frente por nuestro carril: frenada fuerte.
          if (c.vx * f.x + c.vz * f.z < -3 && long < 34) brakeHard = true;
        }
      } else if ((c.isSmall || c.isPlayer) && long > 3 && long < 24 && lat < 5.1) {
        // Peatón cruzando cerca del carril (aún en el carril contrario o
        // en el centro): aflojar antes de que entre en el nuestro.
        const vAllow = clamp((long - 5) * 0.55, 2.6, bot.targetSpeed);
        if (vAllow < desired) { desired = vAllow; reason = 'caution'; }
      } else if (c.isBot && long > -2 && long < 44 && lat < 17) {
        // Vehículo cruzando hacia nuestro carril (despejando el cruce tras
        // el ámbar, giro a la izquierda de frente, incorporación desde la
        // transversal): predecir si coincidiremos en el punto de conflicto
        // y aflojar para llegar cuando ya haya pasado.
        const latSigned = dx * r.x + dz * r.z;
        const velLat = c.vx * r.x + c.vz * r.z;
        if (latSigned * velLat < 0 && Math.abs(velLat) > 1.0) {
          const tEnter = Math.max(Math.abs(latSigned) - 4, 0) / Math.abs(velLat);
          const tExit = (Math.abs(latSigned) + 4) / Math.abs(velLat);
          const tUs = Math.max(long - 5, 0) / Math.max(bot.speed, bot.targetSpeed * 0.7, 4.5);
          if (tEnter < tUs + 1.0 && tExit > tUs - 1.0) {
            const vAllow = long < 9 ? 0
              : clamp((long - 8) / (tExit + 0.5), 0, bot.targetSpeed);
            if (vAllow < desired) { desired = vAllow; reason = 'caution'; blocking = blocking || c; }
            if (long < 13 && lat < 5 && bot.speed > 6) brakeHard = true;
          } else if (lat < 6.5 && long > 2 && long < 30) {
            const vAllow = clamp((long - 7) * 0.5, 2.2, bot.targetSpeed);
            if (vAllow < desired) { desired = vAllow; reason = 'caution'; }
          }
        }
      }
    }

    // --- semáforo, ceda el paso y salida bloqueada (solo en aproximación)
    let stopDist = null; // distancia al punto donde hay que parar
    const reasonBeforeStop = reason;
    if (bot.phase === 'approach' && bot.nextCross !== null && distCenter !== null) {
      const axis = bot.axis === 'ns' ? 'ns' : 'ew';
      const light = typeof context.lightForAxis === 'function'
        ? context.lightForAxis(axis) : 'green';
      const stopLineDist = distCenter - (13.6 + halfLen); // morro antes del paso de cebra
      if (light === 'red' || light === 'yellow') {
        const brakingDist = (bot.speed * bot.speed) / (2 * 3.4) + 5;
        if (bot.committed || distCenter <= 8 ||
            (stopLineDist <= 0 && bot.speed > 3.5)) {
          bot.committed = true; // ya dentro: despejar el cruce, no quedarse en medio
        } else if (light === 'red' && bot.speed > 7 && stopLineDist > 0 &&
                   stopLineDist < (bot.speed * bot.speed) / 12) {
          bot.committed = true; // demasiado cerca y rápido para parar
        } else if (light === 'yellow' && stopLineDist > 0 && stopLineDist < brakingDist) {
          bot.committed = true; // no puede parar con seguridad: sigue
        } else {
          // Parar en la línea (si reptó un poco más allá despacio, se
          // queda ahí esperando: no se salta el rojo).
          stopDist = Math.max(stopLineDist, 0);
          reason = 'light';
        }
      }
      if (stopDist === null && this._mustYieldLeft(bot, light)) {
        const dYield = distCenter - bot.turnEntryDist;
        if (dYield > -0.5) { stopDist = Math.max(0, dYield); reason = 'yield'; }
      }
      if (stopDist === null && distCenter < 46 && stopLineDist > 0 && this._exitBlocked(bot)) {
        stopDist = stopLineDist;
        reason = 'exit-blocked';
      }
      // No entrar si hay un vehículo parado cruzado en nuestra trayectoria
      // dentro del cruce (despejando o en un atasco): esperar en la línea.
      if (stopDist === null && stopLineDist > 0 && distCenter > 11 && distCenter < 44) {
        for (const c of candidates) {
          if (!c.isBot || Math.hypot(c.vx, c.vz) > 2.2) continue;
          const dx = c.x - bot.pos.x, dz = c.z - bot.pos.z;
          const long = dx * f.x + dz * f.z;
          const lat = Math.abs(dx * r.x + dz * r.z);
          if (lat < 3.4 && long > distCenter - 13 && long < distCenter + 13) {
            stopDist = stopLineDist;
            reason = 'exit-blocked';
            break;
          }
        }
      }
      // No entrar al cruce si la cola de delante no deja sitio para salir.
      if (stopDist === null && blocking && blocking.isBot && blocking.ref &&
          blocking.ref.speed < 1.2 && stopLineDist > 0 && distCenter < 40) {
        const leaderLong = (blocking.x - bot.pos.x) * f.x + (blocking.z - bot.pos.z) * f.z;
        if (leaderLong > stopLineDist && leaderLong - stopLineDist < bot.length + 4) {
          stopDist = stopLineDist;
          reason = 'exit-blocked';
        }
      }
    }
    if (stopDist !== null) {
      // Perfil que llega a 0 antes de la línea, sin reptar cruzándola.
      let vAllow = stopDist < 1.1 ? 0
        : Math.min(stopDist * 0.45, Math.sqrt(2 * 2.8 * stopDist));
      if (stopDist < 2.4 && bot.speed < 1.5) vAllow = 0;
      if (vAllow < desired) desired = vAllow;
      else reason = reasonBeforeStop; // el punto de parada aún está lejos
      if (stopDist < 6 && bot.speed > 5) brakeHard = true;
      blocking = blocking || null;
    }

    if (desired < 0.2) desired = 0;
    return { desired, reason, brakeHard, blocking };
  }

  // ------------------------------------------------------------ update
  update(dt, context = {}) {
    if (!dt || dt <= 0) return;
    const totalDt = Math.min(dt, 0.25);
    this.time += totalDt;
    this._playerVel.update(context.player, totalDt);
    context = { ...context, _dt: totalDt };
    // Subpasos para estabilidad con dt grandes.
    const steps = Math.max(1, Math.ceil(totalDt / 0.034));
    const h = totalDt / steps;
    for (let i = 0; i < steps; i++) {
      for (const bot of this.bots) this._updateBot(bot, h, context);
    }
  }

  // Al recuperar un coche que estuvo disabled (robado y abandonado), se
  // reengancha al carril más cercano según su rumbo, sin teletransportarse
  // a su carril antiguo.
  _resyncToLane(bot) {
    const group = bot.vehicle.group;
    const p = (group && group.position) || bot.pos;
    const heading = group && group.rotation ? group.rotation.y : bot.heading;
    const fx = Math.sin(heading), fz = Math.cos(heading);
    let nearest = this.roadCoords[0];
    if (Math.abs(fz) >= Math.abs(fx)) {
      bot.axis = 'ns';
      bot.dir = fz >= 0 ? DIR_N : DIR_S;
      for (const r of this.roadCoords) if (Math.abs(p.x - r) < Math.abs(p.x - nearest)) nearest = r;
      bot.road = nearest;
      bot.s = p.z;
    } else {
      bot.axis = 'ew';
      bot.dir = fx >= 0 ? DIR_E : DIR_W;
      for (const r of this.roadCoords) if (Math.abs(p.z - r) < Math.abs(p.z - nearest)) nearest = r;
      bot.road = nearest;
      bot.s = p.x;
    }
    const right = rightOf(bot.dir);
    const lateral = bot.axis === 'ns' ? (p.x - bot.road) * right.x : (p.z - bot.road) * right.z;
    bot.latOffset = clamp(lateral - this.laneOffset, -4.2, 2.5);
    bot.latTarget = 0; bot.latVel = 0;
    bot.pos = { x: p.x, z: p.z };
    bot.heading = headingOf(bot.dir);
    bot.speed = clamp(bot.estVel.x * bot.dir.x + bot.estVel.z * bot.dir.z, 0, bot.targetSpeed);
    bot.phase = 'approach';
    bot.maneuver = null; bot.decided = false; bot.committed = false;
    bot.intersection = null; bot.arc = null;
    bot.overtaking = false; bot.stoppedTime = 0; bot.panicTime = 0;
    bot.nextCross = this._nextCross(bot);
  }

  // Claxon: jugador cruzándose o parado en nuestro carril por delante.
  // No pita a un coche que circula delante en el mismo sentido.
  _maybeHonk(bot, context) {
    const player = context.player;
    if (!player || bot.honkCooldown > 0) return;
    const f = { x: Math.sin(bot.heading), z: Math.cos(bot.heading) };
    const r = rightOf(f);
    const dx = player.x - bot.pos.x, dz = player.z - bot.pos.z;
    const long = dx * f.x + dz * f.z;
    const lat = Math.abs(dx * r.x + dz * r.z);
    if (long < 1.2 || long > 24 || lat > 2.4) return;
    const pv = this._playerVel;
    const playerLatVel = Math.abs(pv.vx * r.x + pv.vz * r.z);
    const playerLongVel = pv.vx * f.x + pv.vz * f.z;
    const onFootOrSlow = pv.speed < 6 && Math.abs(player.speed || 0) < 7;
    const cuttingIn = playerLatVel > 1.6 && playerLongVel < bot.speed + 1;
    const stoppedBehind = bot.speed < 0.4 && long < 13 && pv.speed < 2.5;
    if (!onFootOrSlow && !cuttingIn && !stoppedBehind) return;
    if (bot.speed < 0.4 && !stoppedBehind) return;
    // Parado tras el jugador: esperar un poco antes de pitar (no al instante
    // de frenar); en marcha cruzándose: pitar ya.
    if (stoppedBehind && bot.stoppedTime < 0.7) return;
    bot.honkCooldown = 2.6 + this.rng() * 1.6;
    bot.honkCount++;
    if (typeof context.onHonk === 'function') {
      try { context.onHonk(bot.vehicle); } catch (e) { /* el claxon no rompe el juego */ }
    }
  }

  _updateBot(bot, dt, context) {
    const group = bot.vehicle.group;
    // Robado por el jugador: ignorarlo por completo (no moverlo ni tocar luces).
    if (group && group.userData && group.userData.disabled === true) {
      const p = group.position || bot.pos;
      if (bot.lastGroupPos && dt > 0) {
        bot.estVel.x = (p.x - bot.lastGroupPos.x) / dt;
        bot.estVel.z = (p.z - bot.lastGroupPos.z) / dt;
      }
      bot.lastGroupPos = { x: p.x, z: p.z };
      bot.pos = { x: p.x, z: p.z }; // para que los demás lo eviten donde esté
      bot.wasDisabled = true;
      return;
    }
    if (bot.wasDisabled) { bot.wasDisabled = false; this._resyncToLane(bot); }
    bot.lastGroupPos = { ...bot.pos };
    bot.honkCooldown = Math.max(0, bot.honkCooldown - dt);
    // Disparos cerca: pánico unos segundos (se refresca mientras dure).
    const threat = activeThreat(context, this.time);
    if (threat && Math.hypot(threat.x - bot.pos.x, threat.z - bot.pos.z) < 38) {
      bot.panicTime = Math.max(bot.panicTime, 2.8 + this.rng() * 1.4);
    } else {
      bot.panicTime = Math.max(0, bot.panicTime - dt);
    }

    // --- transiciones de fase / decisiones
    let distCenter = null;
    if (bot.phase === 'approach') {
      if (bot.nextCross !== null) {
        distCenter = this._dirSign(bot) * (bot.nextCross - bot.s);
        if (!bot.decided && distCenter < 78) this._decide(bot);
        if (distCenter < -2.5 && (bot.maneuver === 'straight' || bot.maneuver === 'uturn' || !bot.maneuver)) {
          if (bot.maneuver === 'uturn') bot.nextCross = null; // último cruce superado
          else {
            bot.maneuver = null; bot.decided = false; bot.committed = false;
            bot.nextCross = this._nextCross(bot);
          }
          distCenter = bot.nextCross === null ? null
            : this._dirSign(bot) * (bot.nextCross - bot.s);
        }
      } else if (!bot.decided) {
        this._decide(bot); // fuera de la cuadrícula: vuelta en U en el borde
      }
      if ((bot.maneuver === 'left' || bot.maneuver === 'right') && distCenter !== null) {
        const distEntry = distCenter - bot.turnEntryDist;
        if (distEntry <= 0.25) {
          const light = typeof context.lightForAxis === 'function'
            ? context.lightForAxis(bot.axis === 'ns' ? 'ns' : 'ew') : 'green';
          const yielding = this._mustYieldLeft(bot, light);
          const redHold = (light === 'red' || light === 'yellow') && !bot.committed &&
            distCenter - (13.6 + bot.length / 2) > 0;
          if (!yielding && !redHold) this._startTurn(bot);
        }
      } else if (bot.maneuver === 'uturn' && bot.nextCross === null) {
        if (this._dirSign(bot) * (bot.s - bot.uturnStartS) >= -0.1) this._startUturn(bot);
      }
    }

    const candidates = this._candidates(bot, context);
    this._updateOvertake(bot, candidates, context, distCenter);
    const plan = this._plan(bot, context, candidates, distCenter);
    bot.lastReason = plan.reason;
    bot.lastBlocking = plan.blocking;
    if (plan.reason === 'yield') bot.yieldTime += dt; else if (bot.phase !== 'approach') bot.yieldTime = 0;
    this._maybeHonk(bot, context);

    // Tiempo de reacción al arrancar (semáforo en verde, cola que se mueve).
    let desired = plan.desired;
    if (bot.speed < 0.05 && desired > 0.6 && bot.panicTime <= 0) {
      if (bot.reactTimer > 0) { bot.reactTimer -= dt; desired = 0; }
    } else if (bot.speed > 0.6) {
      bot.reactTimer = 0.15 + this.rng() * 0.45; // listo para la próxima parada
    }

    // --- aceleración / frenada con jerk limitado
    let accelMax = bot.accelMax;
    if (bot.speed > bot.targetSpeed * 0.72) accelMax *= 0.55;
    if (bot.panicTime > 0 && desired > bot.speed) accelMax *= 1.7; // salir pitando
    const brakeMax = plan.brakeHard ? 6.4 : (desired === 0 && bot.speed < 2 ? 2.6 : 3.7);
    const commanded = clamp((desired - bot.speed) * (desired < bot.speed ? 1.7 : 1.25),
      -brakeMax, accelMax);
    const jerk = (commanded < bot.accelActual ? 11 : 5.5) * dt;
    bot.accelActual += clamp(commanded - bot.accelActual, -jerk, jerk);
    bot.speed = Math.max(0, bot.speed + bot.accelActual * dt);
    if (desired === 0 && bot.speed < 0.28) { bot.speed = 0; bot.accelActual = Math.min(0, bot.accelActual); }
    bot.stoppedTime = bot.speed < 0.25 ? bot.stoppedTime + dt : 0;

    // --- movimiento según fase
    const prevHeading = bot.heading;
    if (bot.phase === 'turn' && bot.arc) {
      bot.arcDist += bot.speed * dt;
      const { pts, cum } = bot.arc;
      if (bot.arcDist >= bot.arcLength) {
        bot.pos = { ...bot.arc.p2 };
        bot.heading = headingOf(bot.dir2);
        this._finishTurn(bot);
      } else {
        let i = 1;
        while (i < cum.length - 1 && cum[i] < bot.arcDist) i++;
        const segLen = Math.max(0.0001, cum[i] - cum[i - 1]);
        const t = clamp((bot.arcDist - cum[i - 1]) / segLen, 0, 1);
        bot.pos = {
          x: lerp(pts[i - 1].x, pts[i].x, t),
          z: lerp(pts[i - 1].z, pts[i].z, t),
        };
        const tx = lerp(pts[i - 1].tx, pts[i].tx, t);
        const tz = lerp(pts[i - 1].tz, pts[i].tz, t);
        if (Math.hypot(tx, tz) > 0.001) bot.heading = Math.atan2(tx, tz);
      }
    } else if (bot.phase === 'uturn') {
      bot.uturnPhi += (bot.speed * dt) / this.laneOffset;
      if (bot.uturnPhi >= Math.PI) {
        const right = bot.uturnRight;
        bot.pos = {
          x: bot.uturnCenter.x - right.x * this.laneOffset,
          z: bot.uturnCenter.z - right.z * this.laneOffset,
        };
        this._finishUturn(bot);
      } else {
        const phi = bot.uturnPhi, right = bot.uturnRight, dir = bot.uturnDir;
        bot.pos = {
          x: bot.uturnCenter.x + right.x * this.laneOffset * Math.cos(phi) + dir.x * this.laneOffset * Math.sin(phi),
          z: bot.uturnCenter.z + right.z * this.laneOffset * Math.cos(phi) + dir.z * this.laneOffset * Math.sin(phi),
        };
        const tx = -right.x * Math.sin(phi) + dir.x * Math.cos(phi);
        const tz = -right.z * Math.sin(phi) + dir.z * Math.cos(phi);
        bot.heading = Math.atan2(tx, tz);
      }
    } else {
      bot.s += this._dirSign(bot) * bot.speed * dt;
      // Desplazamiento lateral (adelantamiento / vuelta al carril).
      const latDelta = bot.latTarget - bot.latOffset;
      // Salir a adelantar desde parado: giro cerrado para apartarse pronto.
      // Volver al carril ya en marcha: desplazamiento más suave.
      const maxLatStep = bot.overtaking
        ? clamp(bot.speed * 0.85, 0, 1.6) * dt
        : clamp(bot.speed * 0.45, 0, 1.9) * dt;
      const step = clamp(latDelta, -maxLatStep, maxLatStep);
      bot.latOffset += step;
      bot.latVel = dt > 0 ? step / dt : 0;
      bot.pos = this._lanePos(bot);
      // Rumbo según la velocidad real (avance + lateral).
      bot.heading = headingOf(bot.dir) - Math.atan2(bot.latVel, Math.max(bot.speed, 0.6));
      // Seguridad: nunca salir del mapa.
      bot.pos.x = clamp(bot.pos.x, -this.bound, this.bound);
      bot.pos.z = clamp(bot.pos.z, -this.bound, this.bound);
    }

    // --- dirección, ruedas, luces de freno, sincronización
    const rawRate = dt > 0 ? angleDiff(bot.heading, prevHeading) / dt : 0;
    bot.headingRate = lerp(bot.headingRate, rawRate, clamp(dt * 9, 0, 1));
    bot.wheelSpin += (bot.speed * dt) / bot.wheelRadius;
    const steerTarget = bot.speed > 0.25
      ? clamp(Math.atan((2.7 * bot.headingRate) / Math.max(bot.speed, 1.2)), -0.56, 0.56)
      : bot.steerAngle * 0.9;
    bot.steerAngle = lerp(bot.steerAngle, steerTarget, clamp(dt * 8, 0, 1));

    const wantBrake = bot.accelActual < -0.55 ||
      (bot.speed < 0.45 && desired < 0.65 && plan.reason !== 'cruise' && plan.reason !== 'flee') ||
      desired < bot.speed - 1.1;
    if (wantBrake !== bot.brakeOn) {
      bot.brakeOn = wantBrake;
      if (typeof bot.vehicle.setBrakeLights === 'function') bot.vehicle.setBrakeLights(wantBrake);
    }
    this._sync(bot, dt);
  }

  _sync(bot, dt) {
    const rollCap = bot.type === 'motorcycle' ? 0.32 : 0.045;
    syncVehicleVisual(bot.vehicle, bot.pos, bot.heading, {
      speed: bot.speed,
      steerAngle: bot.steerAngle,
      wheelSpin: bot.wheelSpin,
      // Coche: balanceo hacia fuera. Moto: inclinación hacia dentro del giro.
      bodyRoll: clamp(bot.headingRate * bot.speed * (bot.type === 'motorcycle' ? -0.045 : 0.006), -rollCap, rollCap),
      bodyPitch: clamp(-bot.accelActual * 0.009, -0.03, 0.035),
      suspension: clamp(bot.accelActual * 0.012, -0.04, 0.04),
    }, dt);
    bot.vehicle.userData.traffic.panic = bot.panicTime > 0;
    bot.vehicle.userData.traffic.honks = bot.honkCount;
  }
}

// ============================================================ PEATONES
// Grafo de aceras: líneas a 11 m de cada calle. Las líneas consecutivas
// alternan tramo de manzana (~118 m) y cruce de calle (22 m); los nodos
// son las esquinas. Caminan dando la vuelta a manzanas y a veces cruzan
// por el paso de cebra de la esquina.
export class PedestrianController {
  /**
   * @param {Array} peds objetos de createPerson ya añadidos a la escena
   * @param {number[]} roadCoords coordenadas de las calles (mismo array X y Z)
   * @param {object} [opts] {seed, sidewalkOffset, sidewalkHeight, spawnAvoid}
   */
  constructor(peds, roadCoords, opts = {}) {
    this.peds = peds || [];
    this.roadCoords = [...(roadCoords || [0])].sort((a, b) => a - b);
    this.opts = opts;
    this.rng = mulberry32(opts.seed ?? 0x9ED57);
    this.sidewalkOffset = opts.sidewalkOffset ?? 11;
    this.sidewalkHeight = opts.sidewalkHeight ?? 0.14;
    this.time = 0;
    this._playerVel = new VelocityTracker();
    this.bots = [];

    // Líneas de acera dentro de la ciudad (sin la cara exterior de las
    // calles perimetrales, que daría a hierba/playa).
    const minRoad = this.roadCoords[0], maxRoad = this.roadCoords[this.roadCoords.length - 1];
    let lines = [];
    for (const c of this.roadCoords) lines.push(c - this.sidewalkOffset, c + this.sidewalkOffset);
    lines = lines.filter((v) => v > minRoad && v < maxRoad).sort((a, b) => a - b);
    if (lines.length < 2) lines = [minRoad - this.sidewalkOffset, minRoad + this.sidewalkOffset];
    this.lines = lines;
    this.bound = Math.max(Math.abs(lines[0]), Math.abs(lines[lines.length - 1])) + 22;

    for (const p of this.peds) this._addPed(p, true);
  }

  add(person) { return this._addPed(person, false); }

  remove(person) {
    const i = this.bots.findIndex((b) => b.person === person);
    if (i < 0) return false;
    this.bots.splice(i, 1);
    const j = this.peds.indexOf(person);
    if (j >= 0) this.peds.splice(j, 1);
    return true;
  }

  _addPed(person, initial) {
    const rng = this.rng;
    const jogger = rng() < 0.16;
    const runner = !jogger && rng() < 0.08; // corredor de verdad, no paseante
    const phoneUser = rng() < 0.3;          // se para a mirar el móvil
    const bot = {
      person,
      pos: { x: 0, z: 0 }, y: this.sidewalkHeight,
      vel: { x: 0, z: 0 }, speed: 0, heading: 0,
      walkSpeed: runner ? 3.1 + rng() * 0.6
        : jogger ? 2.6 + rng() * 0.7 : 1.15 + rng() * 0.75,
      runSpeed: 4.4 + rng() * 1.1 + (runner ? 0.7 : 0),
      jogger: jogger || runner,
      phoneUser,
      brave: rng(), // 0 cobarde (manos arriba) .. 1 valiente (huye corriendo)
      fromNode: null, targetNode: null, segmentDir: DIR_N, crossing: false,
      offset: 0.6, lastCrossing: false,
      // walk | waitCross | pause | phone | flee | surrender
      state: 'walk',
      stateTimer: 0, waitTime: 0, fleeDir: { x: 1, z: 0 }, fleeCooldown: 0,
      fleeFrom: null, panicTime: 0, flinchTimer: 0, aimReacted: false,
      surrenderTimer: 0, wasIgnored: false, stuckTime: 0,
      phoneTimer: phoneUser ? 5 + rng() * 18 : Infinity,
      pose: { punch: 0, aim: false, hurt: 0, carry: false, handsUp: false, phone: false },
      phase: rng() * Math.PI * 2,
      pauseChance: 0.05 + rng() * 0.07,
    };
    this._spawn(bot);
    if (!initial && this.peds.indexOf(person) < 0) this.peds.push(person);
    this.bots.push(bot);
    this._sync(bot, 0);
    return bot;
  }

  // Tramos de acera de manzana (no cruces) para nacer caminando.
  _blockSegments() {
    const segs = [], L = this.lines;
    for (let i = 0; i < L.length; i++) {
      for (let j = 0; j < L.length - 1; j++) {
        if (L[j + 1] - L[j] < 40) continue; // eso es un cruce
        segs.push({ a: { x: L[i], z: L[j] }, b: { x: L[i], z: L[j + 1] } });
        segs.push({ a: { x: L[j], z: L[i] }, b: { x: L[j + 1], z: L[i] } });
      }
    }
    return segs;
  }

  _spawn(bot) {
    const rng = this.rng;
    const segs = this._blockSegments();
    const avoid = this.opts.spawnAvoid || { x: 0, z: 0, radius: 14 };
    let best = null, bestScore = -Infinity;
    for (let attempt = 0; attempt < 50; attempt++) {
      const seg = segs[Math.floor(rng() * segs.length)] || { a: { x: 11, z: 11 }, b: { x: 11, z: 129 } };
      const forward = rng() < 0.5;
      const from = forward ? seg.a : seg.b;
      const to = forward ? seg.b : seg.a;
      const t = 0.08 + rng() * 0.84;
      const dir = { x: Math.sign(to.x - from.x), z: Math.sign(to.z - from.z) };
      const offset = 0.35 + rng() * 0.65;
      const right = rightOf(dir);
      const pos = {
        x: lerp(from.x, to.x, t) + right.x * offset,
        z: lerp(from.z, to.z, t) + right.z * offset,
      };
      let score = Math.hypot(pos.x - avoid.x, pos.z - avoid.z) - (avoid.radius || 0);
      for (const other of this.bots) {
        score = Math.min(score, Math.hypot(pos.x - other.pos.x, pos.z - other.pos.z) - 4);
      }
      if (score > bestScore) { bestScore = score; best = { from, to, dir, offset, pos }; }
      if (score > 10) break;
    }
    bot.fromNode = { ...best.from };
    bot.targetNode = { ...best.to };
    bot.segmentDir = best.dir;
    bot.offset = best.offset;
    bot.crossing = false;
    bot.pos = { ...best.pos };
    bot.heading = headingOf(best.dir);
    // Algunos empiezan parados (mirando el móvil, charlando) y luego echan a andar.
    if (rng() < 0.15) {
      bot.state = bot.phoneUser ? 'phone' : 'pause';
      bot.stateTimer = 2 + rng() * 5;
    } else bot.state = 'walk';
  }

  _neighborNode(node, dir) {
    const L = this.lines;
    if (dir.x !== 0) {
      const i = L.indexOf(node.x);
      const j = i + dir.x;
      if (i < 0 || j < 0 || j >= L.length) return null;
      return { node: { x: L[j], z: node.z }, crossing: Math.abs(L[j] - node.x) < 40 };
    }
    const i = L.indexOf(node.z);
    const j = i + dir.z;
    if (i < 0 || j < 0 || j >= L.length) return null;
    return { node: { x: node.x, z: L[j] }, crossing: Math.abs(L[j] - node.z) < 40 };
  }

  // En la esquina elige: seguir rodeando la manzana, doblar o cruzar.
  // Cruza a veces, casi nunca dos veces seguidas ni media vuelta.
  _chooseNext(bot, atNode) {
    const rng = this.rng;
    const reverse = { x: -bot.segmentDir.x, z: -bot.segmentDir.z };
    const options = [];
    for (const dir of CARDINALS) {
      const nb = this._neighborNode(atNode, dir);
      if (!nb) continue;
      let weight = nb.crossing ? 0.42 : 1.15;
      if (sameDir(dir, bot.segmentDir)) weight *= 1.5;      // tiende a seguir recto
      if (sameDir(dir, reverse)) weight *= 0.07;            // media vuelta: raro
      if (nb.crossing && bot.lastCrossing) weight *= 0.22;  // no encadenar cruces
      if (nb.crossing && bot.jogger) weight *= 1.5;
      options.push({ dir, node: nb.node, crossing: nb.crossing, weight });
    }
    if (!options.length) { // esquina muerta: media vuelta
      bot.fromNode = { ...atNode };
      bot.targetNode = { ...bot.fromNode };
      bot.segmentDir = reverse;
      bot.crossing = false;
      bot.state = 'walk';
      return;
    }
    let total = 0;
    for (const o of options) total += o.weight;
    let roll = rng() * total, chosen = options[0];
    for (const o of options) { roll -= o.weight; if (roll <= 0) { chosen = o; break; } }
    bot.fromNode = { ...atNode };
    bot.targetNode = { ...chosen.node };
    bot.segmentDir = chosen.dir;
    bot.crossing = chosen.crossing;
    bot.lastCrossing = chosen.crossing;
    bot.offset = 0.35 + rng() * 0.65; // circular por la derecha de la acera
    if (chosen.crossing) {
      bot.state = 'waitCross';       // mirar a ambos lados antes de cruzar
      // Los de móvil miran menos rato (distraídos), pero miran.
      bot.stateTimer = (0.35 + rng() * 0.8) * (bot.phoneUser ? 0.6 : 1);
      bot.waitTime = 0;
    } else if (rng() < bot.pauseChance + (bot.phoneUser ? 0.06 : 0)) {
      // Pararse un momento en la esquina; los de móvil, a mirar la pantalla.
      bot.state = bot.phoneUser && rng() < 0.75 ? 'phone' : 'pause';
      bot.stateTimer = bot.state === 'phone' ? 2.5 + rng() * 4.5 : 1.2 + rng() * 2.6;
    } else {
      bot.state = 'walk';
    }
  }

  _targetPoint(bot) {
    const right = rightOf(bot.segmentDir);
    return {
      x: bot.targetNode.x + right.x * bot.offset,
      z: bot.targetNode.z + right.z * bot.offset,
    };
  }

  // Distancia a la franja pública (calzada + acera) más cercana: los
  // edificios viven dentro de las manzanas, fuera de estas franjas.
  _publicDist(x, z) {
    let best = Infinity;
    for (const r of this.roadCoords) {
      best = Math.min(best, Math.abs(x - r), Math.abs(z - r));
    }
    return best;
  }

  _isPublic(x, z) {
    return this._publicDist(x, z) <= this.sidewalkOffset + 1.35;
  }

  // Movimiento sin atravesar edificios: si el paso sale de la franja
  // pública, se desliza por un eje; si ya estaba fuera (atropellado,
  // teletransporte), se le deja volver hacia la calle.
  _constrainMove(prev, next) {
    if (this._isPublic(next.x, next.z)) return next;
    if (!this._isPublic(prev.x, prev.z)) {
      return this._publicDist(next.x, next.z) < this._publicDist(prev.x, prev.z)
        ? next : prev;
    }
    if (this._isPublic(next.x, prev.z)) return { x: next.x, z: prev.z };
    if (this._isPublic(prev.x, next.z)) return { x: prev.x, z: next.z };
    return prev;
  }

  // Dirección de huida que no apunte a una pared: prueba giros crecientes
  // y se queda con la opción pública que más se aleja del peligro.
  _safeFleeDir(bot, dir, from) {
    const away = from
      ? { x: bot.pos.x - from.x, z: bot.pos.z - from.z } : dir;
    const awayLen = Math.hypot(away.x, away.z) || 1;
    let best = null, bestScore = -Infinity;
    for (const deg of [0, 40, -40, 80, -80, 120, -120, 160, -160]) {
      const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      const d = { x: dir.x * c - dir.z * s, z: dir.x * s + dir.z * c };
      const probeX = bot.pos.x + d.x * 2.6, probeZ = bot.pos.z + d.z * 2.6;
      if (!this._isPublic(probeX, probeZ) && this._isPublic(bot.pos.x, bot.pos.z)) continue;
      const score = (d.x * away.x + d.z * away.z) / awayLen - Math.abs(deg) * 0.0015;
      if (score > bestScore) { bestScore = score; best = d; }
    }
    return best || { ...bot.segmentDir };
  }

  _startFlee(bot, dir, from, duration) {
    const len = Math.hypot(dir.x, dir.z) || 1;
    const unit = { x: dir.x / len, z: dir.z / len };
    bot.fleeDir = this._safeFleeDir(bot, unit, from);
    bot.fleeFrom = from ? { x: from.x, z: from.z } : null;
    bot.state = 'flee';
    bot.stateTimer = duration;
    bot.panicTime = Math.max(bot.panicTime, duration);
    bot.flinchTimer = Math.max(bot.flinchTimer, 0.45);
    bot.aimReacted = true;
  }

  // Coche rápido que viene hacia mí: el jugador (velocidad estimada o
  // declarada) y, si main los pasa, context.vehicles de tráfico/policía.
  // Devuelve {dir, from} de huida o null.
  _fastCarDanger(bot, context) {
    const sources = [];
    const player = context.player;
    if (player) {
      const pv = this._playerVel;
      sources.push({
        x: player.x, z: player.z, vx: pv.vx, vz: pv.vz,
        declared: Math.abs(player.speed || 0),
      });
    }
    if (Array.isArray(context.vehicles)) {
      for (const v of context.vehicles) {
        if (!v || vehicleDisabled(v)) continue;
        const p = vehiclePos(v);
        if (!p) continue;
        if (Math.hypot(p.x - bot.pos.x, p.z - bot.pos.z) > 34) continue;
        const vel = vehicleVelocity(v);
        sources.push({ x: p.x, z: p.z, vx: vel.x, vz: vel.z, declared: Math.hypot(vel.x, vel.z) });
      }
    }
    for (const s of sources) {
      const dx = bot.pos.x - s.x, dz = bot.pos.z - s.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 30 || dist < 0.01) continue;
      const speed = Math.hypot(s.vx, s.vz);
      if (speed > 6.5) {
        const tClosest = (dx * s.vx + dz * s.vz) / (speed * speed);
        if (tClosest > 0 && tClosest < 3) {
          const miss = Math.hypot(dx - s.vx * tClosest, dz - s.vz * tClosest);
          if (miss < 3.4 || (speed > 11 && miss < 5.5 && dist < 17)) {
            if (bot.crossing && bot.state === 'walk') {
              // Cruzando: a la acera más cercana, no quedarse en medio.
              const target = this._targetPoint(bot);
              const remaining = Math.hypot(target.x - bot.pos.x, target.z - bot.pos.z);
              const segLen = Math.hypot(bot.targetNode.x - bot.fromNode.x,
                bot.targetNode.z - bot.fromNode.z) || 1;
              const sign = remaining < segLen * 0.55 ? 1 : -1;
              return {
                dir: { x: bot.segmentDir.x * sign, z: bot.segmentDir.z * sign },
                from: s,
              };
            }
            const px = -s.vz / speed, pz = s.vx / speed;
            const side = (dx * px + dz * pz) >= 0 ? 1 : -1;
            return {
              dir: {
                x: px * side + (dx / dist) * 0.55,
                z: pz * side + (dz / dist) * 0.55,
              },
              from: s,
            };
          }
        }
      } else if (s.declared > 9 && dist < 13) {
        // Velocidad declarada alta pero sin rumbo estimado aún: alejarse.
        return { dir: { x: dx / dist, z: dz / dist }, from: s };
      }
    }
    return null;
  }

  // ¿Viene alguien rápido hacia el paso de cebra que quiero cruzar?
  // Mira al jugador y a context.vehicles si main los pasa.
  _crossingHazard(bot, context) {
    const mid = {
      x: (bot.fromNode.x + bot.targetNode.x) / 2,
      z: (bot.fromNode.z + bot.targetNode.z) / 2,
    };
    const sources = [];
    if (context.player) {
      sources.push({
        x: context.player.x, z: context.player.z,
        vx: this._playerVel.vx, vz: this._playerVel.vz,
      });
    }
    if (Array.isArray(context.vehicles)) {
      for (const v of context.vehicles) {
        if (!v || vehicleDisabled(v)) continue;
        const p = vehiclePos(v);
        if (!p) continue;
        const vel = vehicleVelocity(v);
        sources.push({ x: p.x, z: p.z, vx: vel.x, vz: vel.z });
      }
    }
    for (const s of sources) {
      const speed = Math.hypot(s.vx, s.vz);
      if (speed < 4) continue; // parado o despacio: cede / no hay peligro
      const dx = mid.x - s.x, dz = mid.z - s.z;
      if (Math.hypot(dx, dz) > 36) continue;
      const tClosest = (dx * s.vx + dz * s.vz) / (speed * speed);
      if (tClosest < 0 || tClosest > 3.6) continue;
      const miss = Math.hypot(dx - s.vx * tClosest, dz - s.vz * tClosest);
      if (miss < 5) return true;
    }
    // Disparos cerca del cruce: ni se te ocurra cruzar.
    const threat = activeThreat(context, this.time);
    if (threat && Math.hypot(threat.x - mid.x, threat.z - mid.z) < 20) return true;
    return false;
  }

  // Tras ragdoll/muerte temporal, al volver a estar activo se reengancha
  // desde donde quedó el cuerpo, rumbo a la esquina más cercana.
  _resyncAfterIgnore(bot) {
    const group = bot.person.group;
    const p = (group && group.position) || bot.pos;
    bot.pos = { x: p.x, z: p.z };
    bot.vel = { x: 0, z: 0 };
    bot.speed = 0;
    let best = null, bestDist = Infinity;
    for (const x of this.lines) {
      for (const z of this.lines) {
        const d = Math.hypot(x - p.x, z - p.z);
        if (d < bestDist) { bestDist = d; best = { x, z }; }
      }
    }
    bot.fromNode = { x: p.x, z: p.z };
    bot.targetNode = best || { x: p.x, z: p.z };
    const dx = bot.targetNode.x - p.x, dz = bot.targetNode.z - p.z;
    bot.segmentDir = Math.abs(dx) > Math.abs(dz)
      ? { x: Math.sign(dx) || 1, z: 0 } : { x: 0, z: Math.sign(dz) || 1 };
    bot.crossing = false;
    bot.offset = 0.6;
    bot.state = 'walk';
    bot.panicTime = 0;
    bot.aimReacted = false;
  }

  update(dt, context = {}) {
    if (!dt || dt <= 0) return;
    const totalDt = Math.min(dt, 0.25);
    this.time += totalDt;
    this._playerVel.update(context.player, totalDt);
    const time = typeof context.time === 'number' ? context.time : this.time;
    const steps = Math.max(1, Math.ceil(totalDt / 0.034));
    const h = totalDt / steps;
    for (let i = 0; i < steps; i++) {
      for (const bot of this.bots) this._updatePed(bot, h, context);
    }
    for (const bot of this.bots) {
      // Muerto o en ragdoll: ni moverlo (en _updatePed) ni animarlo.
      if (personIgnored(bot.person)) continue;
      if (typeof bot.person.animate !== 'function') continue;
      // Pose V2 como tercer argumento solo si animate lo declara (V1 con
      // animate(t, speed) sigue recibiendo exactamente dos argumentos).
      if (bot.person.animate.length >= 3) bot.person.animate(time, bot.speed, bot.pose);
      else bot.person.animate(time, bot.speed);
    }
  }

  _updatePed(bot, dt, context) {
    const group = bot.person.group;
    // Muerto, en ragdoll o desactivado: no moverlo ni animarlo.
    if (personIgnored(bot.person) ||
        (group && group.userData && group.userData.disabled === true)) {
      bot.wasIgnored = true;
      return;
    }
    if (bot.wasIgnored) { bot.wasIgnored = false; this._resyncAfterIgnore(bot); }
    bot.fleeCooldown = Math.max(0, bot.fleeCooldown - dt);
    bot.panicTime = Math.max(0, bot.panicTime - dt);
    bot.flinchTimer = Math.max(0, bot.flinchTimer - dt);
    const player = context.player;
    const pv = this._playerVel;

    // --- disparos cerca: huir alejándose del origen (con dispersión
    // lateral por peatón para que no corran todos en fila).
    const threat = activeThreat(context, this.time);
    if (threat) {
      const dx = bot.pos.x - threat.x, dz = bot.pos.z - threat.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 32) {
        const side = Math.sin(bot.phase) >= 0 ? 1 : -1;
        const dir = dist > 0.2
          ? { x: dx / dist + (-dz / dist) * 0.32 * side, z: dz / dist + (dx / dist) * 0.32 * side }
          : { ...bot.segmentDir };
        if (bot.state === 'flee' && bot.fleeFrom &&
            Math.hypot(bot.fleeFrom.x - threat.x, bot.fleeFrom.z - threat.z) < 2) {
          bot.stateTimer = Math.max(bot.stateTimer, 1.3); // siguen los tiros
          bot.panicTime = Math.max(bot.panicTime, 1.3);
        } else {
          this._startFlee(bot, dir, threat, 2.2 + this.rng() * 1.1);
        }
      }
    }

    // --- coche rápido que viene hacia mí (jugador o tráfico si viene en
    // context.vehicles). También saca de la rendición: nadie se queda
    // con las manos arriba delante de un coche.
    if (bot.state !== 'flee' && bot.fleeCooldown <= 0) {
      const danger = this._fastCarDanger(bot, context);
      if (danger) {
        this._startFlee(bot, danger.dir, danger.from, 1.15 + this.rng() * 0.7);
        bot.fleeCooldown = 4;
      }
    }

    // --- te están apuntando: manos arriba o huida, según distancia y
    // valentía. Se decide una vez por episodio de apuntado.
    let aimingAtMe = false;
    if (player && player.aiming) {
      const dx = bot.pos.x - player.x, dz = bot.pos.z - player.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 18) {
        aimingAtMe = true;
        // Si main da el rumbo de apuntado, solo reacciona quien está en el cono.
        const aimHeading = typeof player.aimHeading === 'number' ? player.aimHeading
          : (typeof player.heading === 'number' ? player.heading : null);
        if (aimHeading !== null && dist > 4) {
          const toMe = Math.atan2(dx, dz);
          if (Math.abs(angleDiff(toMe, aimHeading)) > 0.95) aimingAtMe = false;
        }
        if (aimingAtMe && !bot.aimReacted && bot.state !== 'flee') {
          const base = dist < 7 ? 0.78 : dist < 12 ? 0.5 : 0.28;
          const surrenderChance = clamp(base + (0.5 - bot.brave) * 0.55, 0.05, 0.95);
          if (this.rng() < surrenderChance) {
            bot.state = 'surrender';
            bot.surrenderTimer = 0.7;
            bot.flinchTimer = Math.max(bot.flinchTimer, 0.4);
            bot.aimReacted = true;
          } else {
            const dir = dist > 0.2 ? { x: dx / dist, z: dz / dist } : { ...bot.segmentDir };
            this._startFlee(bot, dir, player, 2.4 + this.rng() * 0.8);
          }
        }
      }
    }
    if (!aimingAtMe && bot.state !== 'flee') bot.aimReacted = false;
    if (bot.state === 'surrender') {
      if (aimingAtMe) bot.surrenderTimer = 0.7;
      else {
        bot.surrenderTimer -= dt;
        if (bot.surrenderTimer <= 0) {
          // Deja de apuntar: salir corriendo si sigue cerca, si no, a lo suyo.
          if (player && Math.hypot(bot.pos.x - player.x, bot.pos.z - player.z) < 11) {
            const dx = bot.pos.x - player.x, dz = bot.pos.z - player.z;
            const dist = Math.hypot(dx, dz) || 1;
            this._startFlee(bot, { x: dx / dist, z: dz / dist }, player, 1.6);
          } else {
            bot.state = 'walk';
          }
        }
      }
    }

    // Los de móvil se paran a mirarlo también a mitad de manzana.
    if (bot.state === 'walk' && bot.phoneUser && !bot.crossing) {
      bot.phoneTimer -= dt;
      if (bot.phoneTimer <= 0) {
        bot.state = 'phone';
        bot.stateTimer = 2.5 + this.rng() * 4;
        bot.phoneTimer = 18 + this.rng() * 26;
      }
    }

    // --- velocidad deseada según estado
    let desiredVx = 0, desiredVz = 0;
    let lookHeading = null;
    if (bot.state === 'flee') {
      const fleeSpeed = bot.runSpeed * (bot.panicTime > 0 ? 1.12 : 1);
      desiredVx = bot.fleeDir.x * fleeSpeed;
      desiredVz = bot.fleeDir.z * fleeSpeed;
      bot.stateTimer -= dt;
      if (bot.stateTimer <= 0) bot.state = 'walk'; // retoma su ruta
    } else if (bot.state === 'surrender') {
      // Manos arriba, quieto y mirando a quien le apunta.
      if (player) lookHeading = Math.atan2(player.x - bot.pos.x, player.z - bot.pos.z);
    } else if (bot.state === 'phone') {
      bot.stateTimer -= dt;
      // Cabeza baja hacia la pantalla, balanceo leve.
      lookHeading = headingOf(bot.segmentDir) + Math.sin(this.time * 0.4 + bot.phase) * 0.22;
      if (bot.stateTimer <= 0) bot.state = 'walk';
    } else if (bot.state === 'waitCross') {
      bot.stateTimer -= dt;
      bot.waitTime += dt;
      // Mira a un lado y a otro antes de cruzar.
      lookHeading = headingOf(bot.segmentDir) + Math.sin(this.time * 1.6 + bot.phase) * 0.65;
      if (bot.stateTimer <= 0) {
        const hazard = this._crossingHazard(bot, context);
        const imminent = player && pv.speed > 7 &&
          Math.hypot(bot.pos.x - player.x, bot.pos.z - player.z) < 11;
        if (!hazard || (bot.waitTime > 6 && !imminent)) bot.state = 'walk';
      }
    } else if (bot.state === 'pause') {
      bot.stateTimer -= dt;
      lookHeading = headingOf(bot.segmentDir) + Math.sin(this.time * 0.55 + bot.phase) * 0.8;
      if (bot.stateTimer <= 0) bot.state = 'walk';
    } else { // walk
      const target = this._targetPoint(bot);
      const dx = target.x - bot.pos.x, dz = target.z - bot.pos.z;
      const dist = Math.hypot(dx, dz);
      let speed = bot.walkSpeed * (bot.crossing ? 1.3 : 1); // cruzar con brío
      if (dist < 3 && !bot.crossing) speed *= 0.82;          // aflojar en la esquina
      if (dist > 0.01) { desiredVx = (dx / dist) * speed; desiredVz = (dz / dist) * speed; }
    }

    // --- apartarse del jugador (a pie o despacio) y de otros peatones
    // (huyendo ya va a lo suyo; rendido, quieto con las manos arriba)
    if (bot.state !== 'flee' && bot.state !== 'surrender') {
      if (player) {
        const dx = bot.pos.x - player.x, dz = bot.pos.z - player.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 3.6 && dist > 0.01) {
          const push = (3.6 - dist) * 1.5;
          desiredVx += (dx / dist) * push;
          desiredVz += (dz / dist) * push;
          if (bot.state === 'pause' || bot.state === 'phone' || bot.state === 'waitCross') {
            // Que le dejen pasar no significa quedarse bloqueando: se aparta.
            desiredVx *= 0.85; desiredVz *= 0.85;
          }
        } else if (pv.speed > 3 && dist < 6.5) {
          // Jugador corriendo hacia mí: paso lateral anticipado.
          const tClosest = (dx * pv.vx + dz * pv.vz) / (pv.speed * pv.speed);
          if (tClosest > 0 && tClosest < 1.4) {
            const miss = Math.hypot(dx - pv.vx * tClosest, dz - pv.vz * tClosest);
            if (miss < 1.6) {
              const px = -pv.vz / pv.speed, pz = pv.vx / pv.speed;
              const side = (dx * px + dz * pz) >= 0 ? 1 : -1;
              desiredVx += px * side * 2.1;
              desiredVz += pz * side * 2.1;
            }
          }
        }
      }
      for (const other of this.bots) {
        if (other === bot || personIgnored(other.person)) continue;
        const dx = bot.pos.x - other.pos.x, dz = bot.pos.z - other.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 1.35 && dist > 0.01) {
          const push = (1.35 - dist) * 1.8;
          desiredVx += (dx / dist) * push;
          desiredVz += (dz / dist) * push;
        }
      }
      // No salir disparado por un empujón de evitación.
      const cap = bot.walkSpeed * 1.75 + 0.6;
      const dSpeed = Math.hypot(desiredVx, desiredVz);
      if (dSpeed > cap) { desiredVx *= cap / dSpeed; desiredVz *= cap / dSpeed; }
    }

    // --- integración con aceleración limitada, sin atravesar edificios:
    // el paso se restringe a calzada+acera (deslizándose por la fachada).
    const maxDelta = (bot.state === 'flee' ? 8 : 4.2) * dt;
    let dvx = desiredVx - bot.vel.x, dvz = desiredVz - bot.vel.z;
    const dvLen = Math.hypot(dvx, dvz);
    if (dvLen > maxDelta && dvLen > 0) { dvx *= maxDelta / dvLen; dvz *= maxDelta / dvLen; }
    bot.vel.x += dvx; bot.vel.z += dvz;
    const prevPos = { ...bot.pos };
    const nextPos = {
      x: clamp(bot.pos.x + bot.vel.x * dt, -this.bound, this.bound),
      z: clamp(bot.pos.z + bot.vel.z * dt, -this.bound, this.bound),
    };
    bot.pos = this._constrainMove(prevPos, nextPos);
    // Velocidad real tras la restricción (para animate y userData.speed).
    if (dt > 0) {
      bot.vel.x = (bot.pos.x - prevPos.x) / dt;
      bot.vel.z = (bot.pos.z - prevPos.z) / dt;
    }
    bot.speed = Math.hypot(bot.vel.x, bot.vel.z);
    if (bot.speed < 0.03 && bot.state !== 'walk') { bot.vel.x = 0; bot.vel.z = 0; bot.speed = 0; }

    // Anti-atasco contra una fachada: huyendo, girar la huida hacia un
    // lado público; caminando de vuelta a su ruta, reengancharse a la
    // esquina más cercana en vez de empujar la pared.
    const wantSpeed = Math.hypot(desiredVx, desiredVz);
    if (wantSpeed > 0.6 && bot.speed < wantSpeed * 0.25) {
      bot.stuckTime = (bot.stuckTime || 0) + dt;
      if (bot.stuckTime > 0.55) {
        bot.stuckTime = 0;
        if (bot.state === 'flee') {
          const rotated = { x: -bot.fleeDir.z, z: bot.fleeDir.x };
          bot.fleeDir = this._safeFleeDir(bot, rotated, bot.fleeFrom);
        } else if (bot.state === 'walk') {
          this._resyncAfterIgnore(bot);
        }
      }
    } else {
      bot.stuckTime = 0;
    }

    // --- rumbo suave
    let targetHeading = null;
    if (bot.speed > 0.18) targetHeading = Math.atan2(bot.vel.x, bot.vel.z);
    else if (lookHeading !== null) targetHeading = lookHeading;
    if (targetHeading !== null) {
      const rate = (bot.state === 'flee' ? 7.5 : 4.6) * dt;
      bot.heading += clamp(angleDiff(targetHeading, bot.heading), -rate, rate);
    }

    // --- altura: acera elevada, calzada a ras al cruzar
    let targetY = this.sidewalkHeight;
    if (bot.crossing && bot.state === 'walk') {
      const segLen = Math.hypot(bot.targetNode.x - bot.fromNode.x, bot.targetNode.z - bot.fromNode.z) || 1;
      const done = ((bot.pos.x - bot.fromNode.x) * bot.segmentDir.x +
        (bot.pos.z - bot.fromNode.z) * bot.segmentDir.z) / segLen;
      const edge = clamp(Math.min(done, 1 - done) / 0.16, 0, 1);
      targetY = lerp(0.02, this.sidewalkHeight, edge * edge);
    }
    bot.y = lerp(bot.y, targetY, clamp(dt * 7, 0, 1));

    // --- llegada a la esquina: elegir siguiente tramo
    if (bot.state === 'walk') {
      const target = this._targetPoint(bot);
      const dist = Math.hypot(target.x - bot.pos.x, target.z - bot.pos.z);
      const passed = (bot.pos.x - target.x) * bot.segmentDir.x +
        (bot.pos.z - target.z) * bot.segmentDir.z > 0.4;
      if (dist < 0.8 || passed) this._chooseNext(bot, bot.targetNode);
    }

    // --- pose V2 para animate(t, speed, pose): manos arriba al rendirse,
    // móvil en la mano (carry) al mirarlo, hurt como sobresalto breve.
    bot.pose = {
      punch: 0,
      aim: false,
      hurt: clamp(bot.flinchTimer * 1.8, 0, 1),
      carry: bot.state === 'phone',
      handsUp: bot.state === 'surrender',
      surrender: bot.state === 'surrender' ? 1 : 0,
      phone: bot.state === 'phone',
      panic: bot.state === 'flee' || bot.panicTime > 0,
    };

    this._sync(bot, dt);
  }

  _sync(bot, dt) {
    const person = bot.person, group = person.group;
    setGroupPos(group, bot.pos.x, bot.y, bot.pos.z);
    if (group && group.rotation) group.rotation.y = bot.heading;
    if (!person.userData) person.userData = {};
    person.userData.speed = bot.speed;
    person.userData.state = bot.state;
    person.userData.pose = bot.pose;
    person.userData.panic = bot.state === 'flee' || bot.panicTime > 0;
    person.userData.jogger = bot.jogger;
    person.userData.phoneUser = bot.phoneUser;
    if (group) {
      if (!group.userData) group.userData = {};
      group.userData.speed = bot.speed;
      group.userData.state = bot.state;
      group.userData.pose = bot.pose;
      group.userData.panic = person.userData.panic;
    }
  }
}

// ============================================================ POLICÍA
// Persecución por la red vial (BFS entre cruces, carril derecho) y directa
// fuera de ella cuando el jugador se sale o ya está cerca. Roles por unidad:
// persecución, bloqueo por delante y flanqueo. Embestida moderada con
// onRam(strength) y cooldown; bust acumulado con onBust(progress) si el
// jugador va a pie, lento y cerca de patrullas. Con wanted=0 patrulla por
// la red vial (o se retira si opts.withdrawWhenCalm).
//
// Colocación inicial: si el vehículo ya trae posición (group.position no
// nula, userData.keepPosition o opts.keepPositions/spawnPositions) se
// respeta; si no, se reparte por las calles como el tráfico.
export class PoliceController {
  /**
   * @param {Array} vehicles objetos de createVehicle('police') en escena
   * @param {number[]} roadCoords coordenadas de las calles (mismo array X y Z)
   * @param {object} [opts] {seed, bound, laneOffset, spawnAvoid,
   *   keepPositions, spawnPositions:[{x,z,heading}], withdrawWhenCalm,
   *   hideWhenWithdrawn}
   */
  constructor(vehicles, roadCoords, opts = {}) {
    this.vehicles = vehicles || [];
    this.roadCoords = [...(roadCoords || [0])].sort((a, b) => a - b);
    this.opts = opts;
    this.rng = mulberry32(opts.seed ?? 0x9011CE);
    this.laneOffset = opts.laneOffset ?? 4.5;
    this.bound = opts.bound ?? opts.worldBound ?? opts.mapBound ?? 492;
    this.time = 0;
    this.wanted = 0;
    this.bustProgress = 0;
    this.units = [];
    this._playerVel = new VelocityTracker();
    this._nextId = 1;
    this._ramGlobalCooldown = 0; // moderación entre todas las unidades
    for (const v of this.vehicles) this._addUnit(v, true);
  }

  // Unidades desplegadas (patrullando o persiguiendo), sin contar disabled
  // ni retiradas. pursuitCount: las que persiguen ahora mismo.
  get activeCount() {
    return this.units.filter((u) => u.active && !vehicleDisabled(u.vehicle)).length;
  }

  get pursuitCount() {
    return this.wanted > 0 ? this.activeCount : 0;
  }

  add(vehicle) { return this._addUnit(vehicle, false); }

  remove(vehicle) {
    const i = this.units.findIndex((u) => u.vehicle === vehicle);
    if (i < 0) return false;
    this.units.splice(i, 1);
    const j = this.vehicles.indexOf(vehicle);
    if (j >= 0) this.vehicles.splice(j, 1);
    return true;
  }

  _addUnit(vehicle, initial) {
    const dims = vehicle.dimensions || {};
    const index = this.units.length;
    const group = vehicle.group;
    const groupPos = (group && group.position) || { x: 0, z: 0 };
    const spawnPos = this.opts.spawnPositions && this.opts.spawnPositions[index];
    const keep = !!(spawnPos || this.opts.keepPositions ||
      (group && group.userData && group.userData.keepPosition) ||
      Math.hypot(groupPos.x, groupPos.z) > 0.5);
    const unit = {
      id: this._nextId++,
      index,
      vehicle,
      type: vehicle.type || 'police',
      length: dims.length || 4.7,
      width: dims.width || 1.95,
      role: index === 1 ? 'block' : index === 2 ? 'flank' : 'chase',
      lateralOffset: [0, 0, 0, -3.6, 3.6, -6.5, 6.5][index] || 0,
      pos: { x: groupPos.x, z: groupPos.z },
      heading: group && group.rotation ? group.rotation.y : 0,
      speed: 0, accelActual: 0, headingRate: 0,
      wheelSpin: 0, steerAngle: 0,
      wheelRadius: 0.35,
      active: true, hiddenByUs: false, wasDisabled: false,
      state: 'patrol', // patrol | chase | block | flank | withdraw | reverse
      path: null, pathTimer: this.rng() * 0.5,
      patrolTarget: null, patrolNode: null,
      ramCooldown: 0, ramCount: 0, stuckTime: 0, reverseTimer: 0,
      brakeOn: false, avoidSide: 0,
    };
    if (spawnPos) {
      unit.pos = { x: spawnPos.x, z: spawnPos.z };
      if (typeof spawnPos.heading === 'number') unit.heading = spawnPos.heading;
    } else if (!keep) {
      this._spawn(unit);
    } else {
      const t = vehicle.userData && vehicle.userData.traffic;
      if (t && typeof t.speed === 'number') unit.speed = t.speed;
    }
    if (!initial && this.vehicles.indexOf(vehicle) < 0) this.vehicles.push(vehicle);
    this.units.push(unit);
    if (typeof vehicle.setBrakeLights === 'function') vehicle.setBrakeLights(false);
    if (typeof vehicle.setReverseLights === 'function') vehicle.setReverseLights(false);
    this._sync(unit, 0);
    return unit;
  }

  // Reparto inicial por carriles, sin solaparse ni nacer sobre el jugador.
  _spawn(unit) {
    const rng = this.rng, roads = this.roadCoords;
    const avoid = this.opts.spawnAvoid || { x: 0, z: 0, radius: 30 };
    const minRoad = roads[0], maxRoad = roads[roads.length - 1];
    let best = null, bestScore = -Infinity;
    for (let attempt = 0; attempt < 60; attempt++) {
      const axis = rng() < 0.5 ? 'ns' : 'ew';
      const road = roads[Math.floor(rng() * roads.length)];
      const dir = axis === 'ns' ? (rng() < 0.5 ? DIR_N : DIR_S)
        : (rng() < 0.5 ? DIR_E : DIR_W);
      const s = roads.length > 1
        ? lerp(minRoad + 12, maxRoad - 12, rng())
        : (rng() - 0.5) * 320;
      const right = rightOf(dir);
      const pos = axis === 'ns'
        ? { x: road + right.x * this.laneOffset, z: s }
        : { x: s, z: road + right.z * this.laneOffset };
      let score = Math.hypot(pos.x - avoid.x, pos.z - avoid.z) - (avoid.radius || 0);
      for (const other of this.units) {
        score = Math.min(score, Math.hypot(pos.x - other.pos.x, pos.z - other.pos.z) - 18);
      }
      if (score > bestScore) { bestScore = score; best = { pos, dir }; }
      if (score > 16) break;
    }
    unit.pos = { ...best.pos };
    unit.heading = headingOf(best.dir);
    unit.speed = 7 + rng() * 3; // ya viene patrullando
  }

  // ------------------------------------------------------------ red vial
  _nearestRoadDist(pos) {
    let best = Infinity;
    for (const r of this.roadCoords) {
      best = Math.min(best, Math.abs(pos.x - r), Math.abs(pos.z - r));
    }
    return best;
  }

  _sameRoad(a, b) {
    for (const r of this.roadCoords) {
      if (Math.abs(a.x - r) <= 11 && Math.abs(b.x - r) <= 11) return true;
      if (Math.abs(a.z - r) <= 11 && Math.abs(b.z - r) <= 11) return true;
    }
    return false;
  }

  _nearestNode(pos) {
    let bi = 0, bj = 0, best = Infinity;
    this.roadCoords.forEach((x, i) => {
      this.roadCoords.forEach((z, j) => {
        const d = (x - pos.x) * (x - pos.x) + (z - pos.z) * (z - pos.z);
        if (d < best) { best = d; bi = i; bj = j; }
      });
    });
    return { i: bi, j: bj, x: this.roadCoords[bi], z: this.roadCoords[bj] };
  }

  // BFS en la cuadrícula de cruces (como mucho unas decenas de nodos).
  _roadPath(fromPos, toPos) {
    const start = this._nearestNode(fromPos);
    const goal = this._nearestNode(toPos);
    const n = this.roadCoords.length;
    const key = (i, j) => i * n + j;
    const prev = new Map([[key(start.i, start.j), null]]);
    const queue = [start];
    while (queue.length) {
      const cur = queue.shift();
      if (cur.i === goal.i && cur.j === goal.j) break;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const i = cur.i + di, j = cur.j + dj;
        if (i < 0 || j < 0 || i >= n || j >= n || prev.has(key(i, j))) continue;
        prev.set(key(i, j), cur);
        queue.push({ i, j, x: this.roadCoords[i], z: this.roadCoords[j] });
      }
    }
    const nodes = [];
    let cur = goal;
    while (cur) {
      nodes.unshift({ x: cur.x, z: cur.z });
      cur = prev.get(key(cur.i, cur.j));
    }
    return nodes;
  }

  _choosePatrolTarget(unit) {
    const roads = this.roadCoords;
    if (this.opts.withdrawWhenCalm && this.wanted <= 0) {
      // Retirada: al cruce perimetral más cercano.
      const minRoad = roads[0], maxRoad = roads[roads.length - 1];
      const node = this._nearestNode(unit.pos);
      const edge = {
        x: Math.abs(node.x - minRoad) < Math.abs(node.x - maxRoad) ? minRoad : maxRoad,
        z: node.z,
      };
      unit.patrolNode = edge;
      unit.patrolTarget = edge;
      return;
    }
    const from = unit.patrolNode || this._nearestNode(unit.pos);
    const options = [];
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const i = from.i !== undefined ? from.i + di : null;
      const j = from.j !== undefined ? from.j + dj : null;
      if (i === null || i < 0 || j < 0 || i >= roads.length || j >= roads.length) continue;
      options.push({ i, j, x: roads[i], z: roads[j], di, dj });
    }
    if (!options.length) {
      // Una sola calle: patrullar de un extremo a otro.
      const s = unit.pos.z > 0 ? -150 : 150;
      unit.patrolNode = null;
      unit.patrolTarget = { x: roads[0] - this.laneOffset, z: s };
      return;
    }
    // Tiende a seguir recto si venía de un cruce anterior.
    const chosen = options[Math.floor(this.rng() * options.length)];
    const dir = { x: chosen.di, z: chosen.dj };
    const right = rightOf(dir);
    unit.patrolNode = chosen;
    unit.patrolTarget = {
      x: chosen.x + right.x * this.laneOffset,
      z: chosen.z + right.z * this.laneOffset,
    };
  }

  // Seguimiento de la ruta por cruces con lookahead sobre la polilínea:
  // objetivo un poco por delante del punto más cercano de la ruta, en el
  // carril derecho. Evita orbitar cruces y cortar manzanas. Devuelve null
  // si ya queda poca ruta (toca aproximación directa al jugador).
  _roadTarget(unit, player, maxSpeed) {
    if (unit.pathTimer <= 0 || !unit.path || !unit.path.length) {
      unit.path = this._roadPath(unit.pos, player);
      unit.pathTimer = 0.7;
    }
    const path = unit.path;
    if (path.length < 2) return null;
    // Punto más cercano de la polilínea.
    let bestSeg = 0, bestT = 0, bestDist = Infinity, bestPoint = path[0];
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1];
      const abx = b.x - a.x, abz = b.z - a.z;
      const len2 = abx * abx + abz * abz || 1;
      const t = clamp(((unit.pos.x - a.x) * abx + (unit.pos.z - a.z) * abz) / len2, 0, 1);
      const px = a.x + abx * t, pz = a.z + abz * t;
      const d = Math.hypot(unit.pos.x - px, unit.pos.z - pz);
      if (d < bestDist) { bestDist = d; bestSeg = i; bestT = t; bestPoint = { x: px, z: pz }; }
    }
    // Avanzar el lookahead a lo largo de la ruta.
    let remaining = clamp(11 + Math.abs(unit.speed) * 0.55, 13, 25);
    let seg = bestSeg;
    let point = { ...bestPoint };
    let segDir = { x: 0, z: 1 };
    let turnDist = Infinity;
    while (seg < path.length - 1) {
      const b = path[seg + 1];
      const dx = b.x - point.x, dz = b.z - point.z;
      const segLen = Math.hypot(dx, dz);
      segDir = segLen > 0.01 ? { x: dx / segLen, z: dz / segLen } : segDir;
      if (segLen >= remaining) {
        point = { x: point.x + segDir.x * remaining, z: point.z + segDir.z * remaining };
        remaining = 0;
        // ¿Hay giro en el siguiente cruce? Para frenar antes de la esquina.
        if (seg + 2 < path.length) {
          const c = path[seg + 2];
          const nextDir = { x: Math.sign(c.x - b.x), z: Math.sign(c.z - b.z) };
          if (!sameDir(nextDir, { x: Math.round(segDir.x), z: Math.round(segDir.z) })) {
            turnDist = Math.hypot(b.x - unit.pos.x, b.z - unit.pos.z);
          }
        }
        break;
      }
      remaining -= segLen;
      point = { ...b };
      seg++;
    }
    if (remaining > 0) return null; // fin de ruta: directo al jugador
    const right = rightOf(segDir);
    return {
      x: point.x + right.x * this.laneOffset,
      z: point.z + right.z * this.laneOffset,
      mode: 'road',
      cap: Math.min(maxSpeed, 20 + this.wanted * 1.2),
      turnDist,
    };
  }

  // Objetivo y modo según wanted, rol y red vial.
  _targetFor(unit, context, distToPlayer) {
    const player = context.player;
    if (this.wanted <= 0 || !player) {
      if (!unit.patrolTarget) this._choosePatrolTarget(unit);
      return {
        x: unit.patrolTarget.x, z: unit.patrolTarget.z,
        mode: this.opts.withdrawWhenCalm ? 'withdraw' : 'patrol',
        cap: this.opts.withdrawWhenCalm ? 13 : 10.5,
      };
    }
    const pv = this._playerVel;
    const playerSpeed = Math.max(pv.speed, Math.abs(player.speed || 0));
    const maxSpeed = this._maxSpeed(unit);
    // Punto de interceptación según velocidad del jugador.
    const lead = player.inCar ? clamp(distToPlayer / 30, 0, 1.25) : 0.22;
    let tx = player.x + pv.vx * lead;
    let tz = player.z + pv.vz * lead;
    let mode = 'chase';

    const playerOffRoad = this._nearestRoadDist(player) > 12.5;
    const direct = distToPlayer < 30 || this._sameRoad(unit.pos, player) ||
      (playerOffRoad && distToPlayer < 95) || this.roadCoords.length < 2;
    if (!direct) {
      // Lejos y en la cuadrícula: por las calles hasta su zona.
      const roadTarget = this._roadTarget(unit, player, maxSpeed);
      if (roadTarget) return roadTarget;
    }

    // Roles en la aproximación final (solo contra coche en marcha).
    if (player.inCar && playerSpeed > 4 && distToPlayer < 85 && this.wanted >= 2) {
      const vx = pv.speed > 0.5 ? pv.vx / pv.speed : Math.sin(player.heading || 0);
      const vz = pv.speed > 0.5 ? pv.vz / pv.speed : Math.cos(player.heading || 0);
      if (unit.role === 'block') {
        // A ponerse delante para cerrarle el paso.
        tx = player.x + vx * (11 + playerSpeed * 0.55);
        tz = player.z + vz * (11 + playerSpeed * 0.55);
        mode = 'block';
      } else if (unit.role === 'flank') {
        const side = unit.index % 2 === 0 ? 1 : -1;
        tx = player.x + pv.vx * 0.45 + (-vz) * 7 * side;
        tz = player.z + pv.vz * 0.45 + vx * 7 * side;
        mode = 'flank';
      }
    }
    if (mode === 'chase' && unit.lateralOffset && distToPlayer > 16) {
      // Que no se apilen todas en la misma línea.
      const dx = tx - unit.pos.x, dz = tz - unit.pos.z;
      const len = Math.hypot(dx, dz) || 1;
      tx += (-dz / len) * unit.lateralOffset;
      tz += (dx / len) * unit.lateralOffset;
    }
    return { x: tx, z: tz, mode, cap: maxSpeed };
  }

  _maxSpeed(unit) {
    const top = unit.vehicle.topSpeed || 27;
    // Más estrellas, más prisa; sin pasar mucho del tope del coche.
    return Math.min(top * 1.04, 17 + this.wanted * 3.3);
  }

  // ------------------------------------------------------------ update
  update(dt, context = {}) {
    if (!dt || dt <= 0) return;
    const totalDt = Math.min(dt, 0.25);
    this.time += totalDt;
    this._playerVel.update(context.player, totalDt);
    this.wanted = clamp(context.wanted || 0, 0, 5);
    this._ramGlobalCooldown = Math.max(0, this._ramGlobalCooldown - totalDt);
    const steps = Math.max(1, Math.ceil(totalDt / 0.034));
    const h = totalDt / steps;
    for (let i = 0; i < steps; i++) {
      for (const unit of this.units) this._updateUnit(unit, h, context);
    }
    this._updateBust(totalDt, context);
    // Luces de la barra policial (y lo que el modelo actualice ahí).
    const lightTime = typeof context.time === 'number' ? context.time : this.time;
    for (const unit of this.units) {
      if (!unit.active || vehicleDisabled(unit.vehicle)) continue;
      const group = unit.vehicle.group;
      if (group && group.userData) {
        group.userData.siren = this.wanted > 0;
        group.userData.sirenActive = this.wanted > 0;
        if (typeof group.userData.update === 'function') group.userData.update(lightTime);
      }
    }
  }

  _updateBust(dt, context) {
    const player = context.player;
    let accumulating = false;
    if (player && this.wanted > 0 && !player.inCar) {
      const playerSpeed = Math.max(this._playerVel.speed, Math.abs(player.speed || 0));
      let nearest = Infinity, nearCount = 0;
      for (const unit of this.units) {
        if (!unit.active || vehicleDisabled(unit.vehicle)) continue;
        const d = Math.hypot(unit.pos.x - player.x, unit.pos.z - player.z);
        nearest = Math.min(nearest, d);
        if (d < 12) nearCount++;
      }
      if (playerSpeed < 2.3 && nearest < 9.5) {
        // A pie, lento y rodeado: el bust sube; más cerca y más unidades, antes.
        const rate = 0.16 + 0.3 * (1 - nearest / 9.5) +
          Math.min(0.1, Math.max(0, nearCount - 1) * 0.05);
        this.bustProgress = clamp(this.bustProgress + rate * dt, 0, 1);
        accumulating = true;
      }
    }
    if (!accumulating && this.bustProgress > 0) {
      const decay = !player || player.inCar || this.wanted <= 0 ? 0.3 : 0.16;
      this.bustProgress = clamp(this.bustProgress - decay * dt, 0, 1);
    }
    if (typeof context.onBust === 'function') {
      try { context.onBust(this.bustProgress); } catch (e) { /* no romper el juego */ }
    }
  }

  _updateUnit(unit, dt, context) {
    const vehicle = unit.vehicle, group = vehicle.group;
    if (vehicleDisabled(vehicle)) {
      // Robada o fuera de juego: no moverla ni tocar sus luces.
      const p = (group && group.position) || unit.pos;
      unit.pos = { x: p.x, z: p.z };
      if (group && group.rotation) unit.heading = group.rotation.y;
      unit.speed = 0;
      unit.wasDisabled = true;
      return;
    }
    if (unit.wasDisabled) {
      unit.wasDisabled = false;
      unit.speed = 0;
      unit.path = null;
      unit.patrolTarget = null;
    }
    if (!unit.active) {
      if (this.wanted > 0) {
        // Vuelve el wanted: la unidad retirada se redespliega donde esté.
        unit.active = true;
        if (unit.hiddenByUs && group) { group.visible = true; unit.hiddenByUs = false; }
        unit.path = null;
      } else {
        return;
      }
    }
    unit.pathTimer -= dt;
    unit.ramCooldown = Math.max(0, unit.ramCooldown - dt);

    const player = context.player;
    const pv = this._playerVel;
    const distToPlayer = player
      ? Math.hypot(player.x - unit.pos.x, player.z - unit.pos.z) : Infinity;
    const target = this._targetFor(unit, context, distToPlayer);
    unit.state = unit.reverseTimer > 0 ? 'reverse' : target.mode;
    const dxT = target.x - unit.pos.x, dzT = target.z - unit.pos.z;
    const distTarget = Math.hypot(dxT, dzT);

    // Llegada a destino de patrulla / retirada.
    if ((target.mode === 'patrol' || target.mode === 'withdraw') && distTarget < 7.5) {
      if (target.mode === 'withdraw') {
        unit.active = false;
        unit.speed = 0;
        unit.state = 'withdrawn';
        if (this.opts.hideWhenWithdrawn && group) {
          group.visible = false;
          unit.hiddenByUs = true;
        }
        this._sync(unit, dt);
        return;
      }
      this._choosePatrolTarget(unit);
    }

    // --- velocidad deseada
    let desired = target.cap;
    let desiredHeading = Math.atan2(dxT, dzT);
    const headingErr = angleDiff(desiredHeading, unit.heading);
    // Frenar para girar cerrado; a alta velocidad no se gira de golpe.
    if (Math.abs(headingErr) > 0.45) {
      desired *= clamp(1.18 - Math.abs(headingErr) * 0.42, 0.22, 1);
    }
    if ((target.mode === 'road' || target.mode === 'patrol') && distTarget < 17) {
      desired = Math.min(desired, Math.max(4.6, distTarget * 0.72)); // esquina
    }
    if (target.turnDist !== undefined && target.turnDist < 30) {
      desired = Math.min(desired, Math.max(6.5, target.turnDist * 0.62 + 3.5));
    }
    if (target.mode === 'block' && distTarget < 9) {
      desired = Math.min(desired, Math.max(0, (distTarget - 1.5) * 0.9)); // aguantar el bloqueo
    }
    const playerSpeed = player
      ? Math.max(pv.speed, Math.abs(player.speed || 0)) : 0;
    // Perfil de parada que llega a 0 a `stopDist` sin pasarse de largo.
    const stopProfile = (stopDist) => {
      const gap = Math.max(0, distToPlayer - stopDist);
      return Math.min(gap * 1.35, Math.sqrt(2 * 4.2 * gap));
    };
    if (this.wanted > 0 && player && !player.inCar) {
      // A pie no se atropella: parar a unos metros para el bust.
      desired = Math.min(desired, stopProfile(3.4));
      if (distToPlayer < 2.3) desired = 0;
    } else if (this.wanted > 0 && player && player.inCar) {
      if (playerSpeed < 2 && target.mode === 'chase') {
        // Coche parado: cerrarle la salida sin empujarlo a través del mapa.
        desired = Math.min(desired, stopProfile(3.6));
      } else if (unit.ramCooldown > 0 && distToPlayer < 8) {
        // Tras embestir, no seguir empujando: acompañar sin machacar.
        desired = Math.min(desired, playerSpeed + 1.6);
      } else if (distToPlayer < 9 && Math.abs(headingErr) < 0.5) {
        desired = Math.max(desired, Math.min(target.cap, playerSpeed + 3.5)); // a por él
      }
    }

    // --- esquivar obstáculos (props rotos, coches destruidos...) y a las
    // demás patrullas. El obstáculo del propio jugador se ignora: a él se
    // le embiste / se le para al lado, no se le esquiva.
    const f = { x: Math.sin(unit.heading), z: Math.cos(unit.heading) };
    const r = rightOf(f);
    const lookahead = 8 + Math.abs(unit.speed) * 1.15;
    const desiredBeforeAvoid = desired;
    const avoid = (ox, oz, radius, capSpeed) => {
      const dx = ox - unit.pos.x, dz = oz - unit.pos.z;
      const long = dx * f.x + dz * f.z;
      const lat = dx * r.x + dz * r.z;
      if (long < 0.5 || long > lookahead) return;
      const clearance = radius + 1.55;
      if (Math.abs(lat) < clearance + 1.6) {
        // Girar alejándose, con histéresis: si el obstáculo está justo
        // delante, mantener el lado elegido en vez de oscilar y atravesarlo.
        let side;
        if (Math.abs(lat) > 0.6) {
          // lat>0: obstáculo a la derecha; girar a la izquierda es
          // aumentar heading (0=+Z, PI/2=+X, PI=-Z).
          side = lat > 0 ? 1 : -1;
          unit.avoidSide = side;
        } else {
          side = unit.avoidSide || (unit.index % 2 === 0 ? 1 : -1);
          unit.avoidSide = side;
        }
        const strength = clamp((clearance + 1.6 - Math.abs(lat)) / (clearance + 1.6), 0, 1);
        desiredHeading += side * strength * 1.0;
        if (Math.abs(lat) < clearance) {
          // Aflojar con tiempo para poder apartarse.
          desired = Math.min(desired, Math.max(capSpeed, long * 0.85, 4.5));
          if (long < radius + 6) {
            desired = Math.min(desired, Math.max(capSpeed, (long - radius - 2) * 0.85));
          }
        }
      }
    };
    for (const ob of context.obstacles || []) {
      if (!ob || typeof ob.x !== 'number') continue;
      if (Math.hypot(ob.x - unit.pos.x, ob.z - unit.pos.z) < 2) continue; // yo
      if (player && Math.hypot(ob.x - player.x, ob.z - player.z) < 3) continue;
      avoid(ob.x, ob.z, ob.radius || 0.7, 0);
    }
    for (const other of this.units) {
      if (other === unit || !other.active || vehicleDisabled(other.vehicle)) continue;
      // Compañera parada delante: rodearla despacio, no quedarse clavado
      // morro con morro (p. ej. al salir del bust a patrullar).
      const capFloor = other.speed < 0.5 ? 2.1 : Math.max(0, other.speed - 0.5);
      avoid(other.pos.x, other.pos.z, 1.5, capFloor);
    }

    // --- anti-atasco: si quiere avanzar y no puede (aunque la esquiva le
    // haya capado la velocidad), marcha atrás y replan.
    if (desiredBeforeAvoid > 4 && Math.abs(unit.speed) < 0.7 && distTarget > 6 &&
        unit.reverseTimer <= 0) {
      unit.stuckTime += dt;
      if (unit.stuckTime > 1.1) {
        unit.stuckTime = 0;
        unit.reverseTimer = 0.85;
        unit.path = null;
        unit.pathTimer = 0;
      }
    } else {
      unit.stuckTime = Math.max(0, unit.stuckTime - dt * 2);
    }

    // --- dirección y aceleración
    const prevHeading = unit.heading;
    if (unit.reverseTimer > 0) {
      unit.reverseTimer -= dt;
      desired = -4.6;
      // Retrocediendo, girar el morro hacia el objetivo.
      const turn = clamp(angleDiff(desiredHeading, unit.heading), -1, 1);
      unit.heading -= turn * 0.85 * dt;
      unit.steerAngle = lerp(unit.steerAngle, clamp(-turn * 0.55, -0.55, 0.55), clamp(dt * 8, 0, 1));
    } else {
      const maxTurn = clamp(0.5 + Math.abs(unit.speed) * 0.055, 0.55, 1.55);
      const err = angleDiff(desiredHeading, unit.heading);
      unit.heading += clamp(err, -maxTurn * dt, maxTurn * dt);
      const steerTarget = clamp(err * 1.15, -0.55, 0.55);
      unit.steerAngle = lerp(unit.steerAngle, steerTarget, clamp(dt * 8, 0, 1));
    }
    unit.heading = Math.atan2(Math.sin(unit.heading), Math.cos(unit.heading));
    const accelMax = clamp((vehicle.acceleration || 5) * 1.3, 3.6, 8.5);
    const brakeMax = 9.5;
    // Ganancia de frenada alta: seguir el perfil de parada sin pasarse.
    const commanded = clamp((desired - unit.speed) * (desired < unit.speed ? 2.8 : 1.5),
      -brakeMax, accelMax);
    const jerk = (commanded < unit.accelActual ? 26 : 14) * dt;
    unit.accelActual += clamp(commanded - unit.accelActual, -jerk, jerk);
    unit.speed += unit.accelActual * dt;
    if (desired === 0 && Math.abs(unit.speed) < 0.25) unit.speed = 0;
    unit.speed = clamp(unit.speed, -6, this._maxSpeed(unit) + 2);

    unit.pos.x = clamp(unit.pos.x + Math.sin(unit.heading) * unit.speed * dt,
      -this.bound, this.bound);
    unit.pos.z = clamp(unit.pos.z + Math.cos(unit.heading) * unit.speed * dt,
      -this.bound, this.bound);
    unit.wheelSpin += (unit.speed * dt) / unit.wheelRadius;
    const rawRate = dt > 0 ? angleDiff(unit.heading, prevHeading) / dt : 0;
    unit.headingRate = lerp(unit.headingRate, rawRate, clamp(dt * 9, 0, 1));

    // --- embestida moderada al contacto con el coche del jugador
    if (this.wanted > 0 && player && player.inCar && unit.ramCooldown <= 0 &&
        this._ramGlobalCooldown <= 0) {
      const dx = player.x - unit.pos.x, dz = player.z - unit.pos.z;
      const long = dx * f.x + dz * f.z;
      const lat = dx * r.x + dz * r.z;
      // Elipse de contacto coche-coche (morro/lateral).
      const contact = (long / 4.5) * (long / 4.5) + (lat / 2.05) * (lat / 2.05) < 1;
      if (contact) {
        const dist = Math.hypot(dx, dz) || 1;
        const closing = ((Math.sin(unit.heading) * unit.speed - pv.vx) * dx +
          (Math.cos(unit.heading) * unit.speed - pv.vz) * dz) / dist;
        if (closing > 0.8) {
          const strength = clamp(0.18 + closing / 13, 0.18, 1);
          unit.ramCooldown = 2.2;
          this._ramGlobalCooldown = 0.9;
          unit.ramCount++;
          unit.speed *= 0.72; // no atravesarlo: impacto y a acompañar
          if (typeof context.onRam === 'function') {
            try { context.onRam(strength); } catch (e) { /* no romper el juego */ }
          }
        }
      }
    }

    const wantBrake = unit.accelActual < -1.1 ||
      (Math.abs(unit.speed) < 0.05 && desired < 0.05 && this.wanted > 0 && player && !player.inCar);
    if (wantBrake !== unit.brakeOn) {
      unit.brakeOn = wantBrake;
      if (typeof vehicle.setBrakeLights === 'function') vehicle.setBrakeLights(wantBrake);
    }
    if (typeof vehicle.setReverseLights === 'function') {
      vehicle.setReverseLights(unit.speed < -0.3);
    }
    this._sync(unit, dt);
  }

  _sync(unit, dt) {
    syncVehicleVisual(unit.vehicle, unit.pos, unit.heading, {
      speed: unit.speed,
      steerAngle: unit.steerAngle,
      wheelSpin: unit.wheelSpin,
      bodyRoll: clamp(unit.headingRate * Math.abs(unit.speed) * 0.006, -0.05, 0.05),
      bodyPitch: clamp(-unit.accelActual * 0.01, -0.035, 0.04),
      suspension: clamp(unit.accelActual * 0.014, -0.045, 0.045),
    }, dt);
    if (!unit.vehicle.userData) unit.vehicle.userData = {};
    unit.vehicle.userData.police = {
      speed: unit.speed,
      heading: unit.heading,
      state: unit.state,
      role: unit.role,
      active: unit.active,
      bust: this.bustProgress,
    };
    const group = unit.vehicle.group;
    if (group) {
      if (!group.userData) group.userData = {};
      group.userData.police = unit.vehicle.userData.police;
    }
  }
}
