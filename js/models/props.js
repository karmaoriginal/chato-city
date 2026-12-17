// Chato City — props y personas (todo procedural, sin assets externos).
// Convenciones (SPEC.md): metros, Y arriba, suelo en y=0, frente hacia +Z.
// Rendimiento Android: geometrías y materiales compartidos vía caché,
// castShadow solo en piezas grandes, sin luces puntuales por prop
// (el brillo nocturno se simula con sprites aditivos compartidos).
import * as THREE from '../../lib/three.module.js';

// ---------------------------------------------------------------- RNG semilla
function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;

// ------------------------------------------------- cachés de material/geometría
const _matCache = new Map();
function mat(color, rough = 0.85, metal = 0) {
  const key = `${color}|${rough}|${metal}`;
  let m = _matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
    _matCache.set(key, m);
  }
  return m;
}
// Material plano (flatShading) para copas de árbol / rocas.
function flatMat(color, rough = 0.95) {
  const key = `flat|${color}|${rough}`;
  let m = _matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, flatShading: true });
    _matCache.set(key, m);
  }
  return m;
}

const _geoCache = new Map();
function geo(key, make) {
  let g = _geoCache.get(key);
  if (!g) { g = make(); _geoCache.set(key, g); }
  return g;
}
const unitBox = () => geo('box', () => new THREE.BoxGeometry(1, 1, 1));
const unitSphere = () => geo('sph', () => new THREE.SphereGeometry(0.5, 18, 14));
const unitSphereLow = () => geo('sphLow', () => new THREE.SphereGeometry(0.5, 12, 9));
const unitCyl = () => geo('cyl', () => new THREE.CylinderGeometry(0.5, 0.5, 1, 14));
const unitCylLow = () => geo('cylLow', () => new THREE.CylinderGeometry(0.5, 0.5, 1, 9));
const unitCone = () => geo('cone', () => new THREE.ConeGeometry(0.5, 1, 12));
const unitCapsule = () => geo('cap', () => new THREE.CapsuleGeometry(0.5, 1, 4, 12));
const blobGeo = () => geo('blob', () => new THREE.IcosahedronGeometry(0.5, 1));

function add(parent, geometry, material, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, cast = false) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  m.castShadow = cast;
  parent.add(m);
  return m;
}
const box = (p, material, x, y, z, w, h, d, cast = false) =>
  add(p, unitBox(), material, x, y, z, w, h, d, cast);
const sph = (p, material, x, y, z, w, h = w, d = w, cast = false) =>
  add(p, unitSphere(), material, x, y, z, w, h, d, cast);
const sphLow = (p, material, x, y, z, w, h = w, d = w, cast = false) =>
  add(p, unitSphereLow(), material, x, y, z, w, h, d, cast);
const cyl = (p, material, x, y, z, dia, h, diaZ = dia, cast = false) =>
  add(p, unitCyl(), material, x, y, z, dia, h, diaZ, cast);
const cone = (p, material, x, y, z, dia, h, diaZ = dia, cast = false) =>
  add(p, unitCone(), material, x, y, z, dia, h, diaZ, cast);
// Cápsula vertical: diámetro d, longitud total aproximada len (incluye extremos).
function capsule(p, material, x, y, z, d, len, cast = false) {
  // CapsuleGeometry unitaria: radio .5, cilindro 1 -> alto total 2.
  return add(p, unitCapsule(), material, x, y, z, d, len / 2, d, cast);
}
// Cilindro entre dos puntos (ramas, tirantes, cadenas...).
const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
function limb(p, material, ax, ay, az, bx, by, bz, dia, cast = false) {
  _dir.set(bx - ax, by - ay, bz - az);
  const len = _dir.length();
  const m = add(p, unitCylLow(), material, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, dia, len, dia, cast);
  m.quaternion.setFromUnitVectors(_up, _dir.normalize());
  return m;
}

// Sprite de resplandor (textura radial compartida) para farolas/semáforos.
let _glowTex = null;
function glowSprite(color, scale, opacity = 0.55) {
  if (!_glowTex && typeof document !== 'undefined') {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
    _glowTex = new THREE.CanvasTexture(c);
  }
  const m = new THREE.SpriteMaterial({
    color, transparent: true, opacity,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  if (_glowTex) m.map = _glowTex;
  const s = new THREE.Sprite(m);
  s.scale.set(scale, scale, 1);
  return s;
}

// Paletas compartidas
const SKIN_TONES = [0xf2c79b, 0xe8b088, 0xd99a68, 0xc07f4e, 0x9c6238, 0x77472a, 0xf7d7b5];
const HAIR_COLORS = [0x1c1410, 0x2e1d12, 0x4a2c17, 0x7a4a21, 0xb07a3f, 0xd9b26a, 0x8a8a8a, 0x333333, 0x8c2f1b, 0x243b8f, 0x7a2d8f];
const SHIRT_COLORS = [0xe64545, 0x2f7fd0, 0x35b26f, 0xf2b234, 0xf27bb5, 0x7a5fd0, 0xf2f2f2, 0x2b2f36, 0x18b8b0, 0xf2702e, 0x9ed13a, 0x3a5a8c, 0xd94f70, 0xefe3c8];
const PANTS_COLORS = [0x2c4a7c, 0x22304a, 0x3a3f46, 0x6b5136, 0x8a7a5c, 0x1f1f22, 0x5c7a4a, 0x9aa3ad, 0x7c2e35, 0xd8d3c8];
const SHOE_COLORS = [0xf2f2f2, 0x22252a, 0xc93a3a, 0x2f7fd0, 0x6b4a2e, 0x333333];

// =====================================================================
// PROPS DESTRUIBLES (V2) — sistema genérico compartido.
// breakApart(impulse): impulse en espacio MUNDO {x,y,z} (o número =
// fuerza hacia +Z local, o undefined = empujón suave). El prop se
// vuelca (piezas "tip" rotan sobre su base) y/o se despieza (piezas
// "fly" salen despedidas con gravedad, rebote y fricción en el suelo).
// Animación: llamar a obj.update(dt) O a group.userData.update(t)
// (uno de los dos, no ambos). `broken` es getter; el colisionador
// devuelto se marca disabled al romperse (physics V2 lo respeta).
// =====================================================================
let _breakSeed = 7;
function makeBreakable(group, opts = {}) {
  const rng = mulberry32((opts.seed ?? 1) * 7919 + (_breakSeed += 131));
  const flyers = [];   // {obj, restY, velScale, up, spread, spin, vel, angVel, active, settled}
  const tippers = [];  // {obj, axis, angle, angVel, target, length, onImpact, impacted, settled}
  let broken = false, time = 0, lastT = null, onBreak = opts.onBreak || null;
  let extraUpdate = opts.extraUpdate || null;

  const collider = opts.collider || null;
  if (collider) group.userData.collider = collider;

  function addFlyer(obj, o = {}) {
    const f = {
      obj, restY: o.restY ?? 0.05, velScale: o.velScale ?? 0.55,
      up: o.up ?? 1.6, spread: o.spread ?? 1.1, spin: o.spin ?? 4,
      delay: o.delay ?? 0, vel: new THREE.Vector3(), angVel: new THREE.Vector3(),
      active: false, settled: false, launched: false,
    };
    flyers.push(f);
    return f;
  }
  function addTipper(obj, o = {}) {
    const tp = {
      obj, target: o.target ?? 1.52, length: o.length ?? 3,
      axis: new THREE.Vector3(1, 0, 0), angle: 0, angVel: 0,
      onImpact: o.onImpact || null, impacted: false, settled: false,
    };
    tippers.push(tp);
    return tp;
  }
  // Despega una pieza de su padre conservando su transformada y la
  // deja como hija directa de group (para simularla en espacio local).
  function detach(obj) {
    if (obj.parent === group) return obj;
    obj.updateWorldMatrix(true, false);
    group.updateWorldMatrix(true, false);
    group.attach(obj);
    return obj;
  }
  function launch(f, impulse) {
    detach(f.obj);
    f.vel.copy(impulse).multiplyScalar(f.velScale);
    f.vel.x += (rng() - 0.5) * 2 * f.spread;
    f.vel.z += (rng() - 0.5) * 2 * f.spread;
    f.vel.y += f.up * (0.6 + rng() * 0.8);
    const s = f.spin * (0.5 + rng());
    f.angVel.set((rng() - 0.5) * 2 * s, (rng() - 0.5) * 2 * s, (rng() - 0.5) * 2 * s);
    f.active = true; f.launched = true; f.settled = false;
  }

  function breakApart(impulse) {
    if (broken) return false;
    broken = true;
    group.userData.broken = true;
    if (collider) collider.disabled = true;
    // impulso mundo -> local del grupo (el grupo puede estar rotado en Y)
    let imp;
    if (impulse == null) imp = new THREE.Vector3(0, 1.2, 3.2);
    else if (typeof impulse === 'number') imp = new THREE.Vector3(0, impulse * 0.3, impulse);
    else {
      imp = new THREE.Vector3(impulse.x || 0, impulse.y || 0, impulse.z || 0);
      const q = new THREE.Quaternion();
      group.getWorldQuaternion(q);
      imp.applyQuaternion(q.invert());
    }
    if (imp.lengthSq() < 0.04) imp.set(0, 1, 2.5);
    const horiz = Math.hypot(imp.x, imp.z);
    const dir = horiz > 0.01
      ? { x: imp.x / horiz, z: imp.z / horiz } : { x: 0, z: 1 };
    const strength = clamp(horiz, 0.6, 14);
    for (const tp of tippers) {
      // eje perpendicular a la dirección de caída: up se tumba hacia dir
      tp.axis.set(dir.z, 0, -dir.x).normalize();
      tp.angVel = clamp(strength / Math.max(1.2, tp.length), 0.55, 3.2);
      tp.settled = false;
    }
    for (const f of flyers) if (f.delay <= 0) launch(f, imp);
    if (onBreak) onBreak(imp, dir, strength, { addFlyer, addTipper, detach, launch });
    return true;
  }

  function update(dt) {
    if (!(dt > 0)) dt = 0;
    dt = Math.min(dt, 0.05);
    time += dt;
    if (extraUpdate) extraUpdate(dt, time, broken);
    if (!broken) return broken;
    for (const f of flyers) {
      if (!f.launched && f.delay > 0) {
        f.delay -= dt;
        if (f.delay <= 0 && f.pendingImpulse) launch(f, f.pendingImpulse);
        else continue;
      }
      if (!f.active || f.settled) continue;
      f.vel.y -= 16 * dt;
      f.obj.position.addScaledVector(f.vel, dt);
      f.obj.rotation.x += f.angVel.x * dt;
      f.obj.rotation.y += f.angVel.y * dt;
      f.obj.rotation.z += f.angVel.z * dt;
      if (f.obj.position.y <= f.restY) {
        f.obj.position.y = f.restY;
        if (f.vel.y < -1.4) f.vel.y *= -0.34; else f.vel.y = 0;
        const fr = Math.max(0, 1 - 7 * dt);
        f.vel.x *= fr; f.vel.z *= fr;
        f.angVel.multiplyScalar(Math.max(0, 1 - 9 * dt));
        if (f.vel.lengthSq() < 0.02 && f.angVel.lengthSq() < 0.08) {
          f.vel.set(0, 0, 0); f.angVel.set(0, 0, 0); f.settled = true;
        }
      }
    }
    for (const tp of tippers) {
      if (tp.settled) continue;
      // par gravitatorio: cuanto más tumbado, más acelera (como un árbol)
      const acc = (14 / Math.max(1, tp.length)) * Math.sin(tp.angle + 0.04);
      tp.angVel += acc * dt;
      tp.angle += tp.angVel * dt;
      if (tp.angle >= tp.target) {
        tp.angle = tp.target;
        if (!tp.impacted) {
          tp.impacted = true;
          if (tp.onImpact) tp.onImpact();
        }
        if (Math.abs(tp.angVel) > 0.85) tp.angVel *= -0.22; // rebote seco
        else { tp.angVel = 0; tp.settled = true; }
      }
      if (tp.angle < 0) { tp.angle = 0; tp.angVel = Math.abs(tp.angVel) * 0.3; }
      tp.obj.quaternion.setFromAxisAngle(tp.axis, tp.angle);
    }
    return broken;
  }
  // userData.update(t): t absoluto en segundos (convención V1).
  group.userData.update = (t) => {
    const dt = lastT === null ? 0.016 : clamp(t - lastT, 0, 0.05);
    lastT = t;
    update(dt);
  };
  group.userData.breakApart = breakApart;
  group.userData.broken = false;
  return {
    breakApart, update, addFlyer, addTipper, detach, launch,
    get broken() { return broken; },
    setOnBreak(fn) { onBreak = fn; },
    setExtraUpdate(fn) { extraUpdate = fn; },
    collider,
  };
}
// Envuelve los hijos actuales de group (con position.y >= minY) en un
// pivote a altura pivotY para que el conjunto se vuelque desde ahí.
function wrapUpper(group, pivotY, minY = -Infinity) {
  const upper = new THREE.Group();
  upper.position.y = pivotY;
  const kids = [...group.children].filter((c) => c.position.y >= minY);
  for (const c of kids) { group.remove(c); c.position.y -= pivotY; upper.add(c); }
  group.add(upper);
  return upper;
}

// =====================================================================
// PERSONA — humanoide articulado detallado, listo para animar.
// Origen en los pies, mira a +Z, altura ~1.75 m.
// =====================================================================
export function createPerson(opts = {}) {
  const rng = mulberry32(opts.seed ?? 12345);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const skin = mat(opts.skin ?? pick(SKIN_TONES), 0.65);
  const hairColor = opts.hair ?? pick(HAIR_COLORS);
  const hair = mat(hairColor, 0.9);
  const shirtColor = opts.shirt ?? pick(SHIRT_COLORS);
  const shirt = mat(shirtColor, 0.9);
  const pantsColor = opts.pants ?? pick(PANTS_COLORS);
  const pants = mat(pantsColor, 0.95);
  const shoe = mat(pick(SHOE_COLORS), 0.6);
  const sole = mat(0xe8e4da, 0.8);
  const dark = mat(0x1a1a1e, 0.5);

  const hairStyle = opts.hairStyle ?? pick(
    ['short', 'short', 'long', 'curly', 'buzz', 'bun', 'ponytail', 'mohawk', 'bald', 'cap']);
  const sleeve = pick(['short', 'short', 'long', 'jacket']); // tipo de prenda superior
  const legwear = pick(['pants', 'pants', 'pants', 'shorts']);
  const female = hairStyle === 'long' || hairStyle === 'bun' || hairStyle === 'ponytail' || rng() < 0.35;
  const build = 0.92 + rng() * 0.22;           // anchura corporal
  const scaleH = 0.95 + rng() * 0.09;          // 1.66 – 1.82 m
  const height = 1.75 * scaleH;

  const group = new THREE.Group();
  const body = new THREE.Group();              // rebote / inclinación al correr
  group.add(body);
  group.scale.setScalar(scaleH);

  // ---------------------------------------------------------- piernas
  function makeLeg(side) { // side: -1 / +1 en X
    const hip = new THREE.Group();
    hip.position.set(0.105 * side * build, 0.93, 0);
    body.add(hip);
    const thighMat = pants;
    capsule(hip, thighMat, 0, -0.21, 0, 0.175 * build, 0.46, true);          // muslo
    sph(hip, thighMat, 0, -0.02, 0, 0.19 * build, 0.2, 0.19);                  // cadera
    const knee = new THREE.Group();
    knee.position.set(0, -0.45, 0);
    hip.add(knee);
    const shinMat = legwear === 'shorts' ? skin : pants;
    capsule(knee, shinMat, 0, -0.18, -0.005, 0.13 * build, 0.4, true);        // pantorrilla
    if (legwear === 'shorts') cyl(knee, pants, 0, -0.03, 0, 0.155 * build, 0.12); // bajo del short
    else cyl(knee, pants, 0, -0.36, 0, 0.14 * build, 0.07);                   // bajo del pantalón
    // Zapato: suela, cuerpo, puntera redondeada, talón y cordones.
    const foot = new THREE.Group();
    foot.position.set(0, -0.445, 0.01);
    knee.add(foot);
    box(foot, sole, 0, 0.018, 0.045, 0.105, 0.036, 0.29);                     // suela
    box(foot, shoe, 0, 0.062, 0.03, 0.1, 0.07, 0.24);                         // cuerpo
    sph(foot, shoe, 0, 0.055, 0.145, 0.1, 0.075, 0.1);                        // puntera
    box(foot, shoe, 0, 0.1, -0.06, 0.095, 0.09, 0.07);                        // talón/caña
    for (let i = 0; i < 3; i++) box(foot, sole, 0, 0.098 + i * 0.012, 0.075 - i * 0.035, 0.07, 0.012, 0.02);
    return { hip, knee, foot };
  }
  const legL = makeLeg(-1), legR = makeLeg(1);

  // ---------------------------------------------------------- pelvis y torso
  const torso = new THREE.Group();
  torso.position.y = 0.93;
  body.add(torso);
  // Pelvis (pantalón) + cinturón con hebilla
  sph(torso, pants, 0, 0.03, 0, 0.36 * build, 0.24, 0.25, true);
  cyl(torso, mat(0x3a2a1c, 0.7), 0, 0.115, 0, 0.345 * build, 0.055, 0.25);
  box(torso, mat(0xc9a227, 0.35, 0.8), 0, 0.115, 0.128, 0.07, 0.045, 0.015);
  box(torso, pants, -0.1 * build, 0.02, 0.115, 0.09, 0.1, 0.02);              // bolsillos
  box(torso, pants, 0.1 * build, 0.02, 0.115, 0.09, 0.1, 0.02);

  // Torso con forma: cilindro ahusado achatado + pecho + hombros.
  const chest = new THREE.Group();
  chest.position.y = 0.12;
  torso.add(chest);
  const trunk = add(chest, geo('trunk', () => new THREE.CylinderGeometry(0.185, 0.145, 0.46, 16)),
    shirt, 0, 0.21, 0, build, 1, 0.68, true);
  sph(chest, shirt, 0, 0.36, 0.01, 0.4 * build, 0.26, 0.26, true);            // pecho/hombros
  if (female) {
    sph(chest, shirt, -0.085 * build, 0.33, 0.1, 0.13, 0.13, 0.1);
    sph(chest, shirt, 0.085 * build, 0.33, 0.1, 0.13, 0.13, 0.1);
  }
  // Detalles de la prenda según estilo
  const accent = mat(pick(SHIRT_COLORS), 0.9);
  if (sleeve === 'jacket') {
    // Chaqueta abierta: paneles laterales + camiseta interior + cremallera
    const inner = mat(0xf2f2f2, 0.9);
    box(chest, inner, 0, 0.2, 0.105, 0.16 * build, 0.4, 0.05);
    const panelL = box(chest, shirt, -0.13 * build, 0.2, 0.085, 0.13 * build, 0.44, 0.07);
    const panelR = box(chest, shirt, 0.13 * build, 0.2, 0.085, 0.13 * build, 0.44, 0.07);
    panelL.rotation.y = 0.18; panelR.rotation.y = -0.18;
    box(chest, mat(0x22252a, 0.6), -0.075 * build, 0.2, 0.125, 0.015, 0.42, 0.01);
    box(chest, mat(0x22252a, 0.6), 0.075 * build, 0.2, 0.125, 0.015, 0.42, 0.01);
    sph(chest, shirt, 0, 0.47, -0.09, 0.24 * build, 0.14, 0.14);              // capucha trasera
  } else {
    if (rng() < 0.55) { // franja horizontal de otro color
      const band = add(chest, geo('band', () => new THREE.CylinderGeometry(0.172, 0.162, 0.09, 16)),
        accent, 0, 0.24, 0, build * 1.01, 1, 0.69);
      band.castShadow = false;
    }
    if (rng() < 0.4) box(chest, accent, -0.09 * build, 0.32, 0.122, 0.07, 0.08, 0.015); // bolsillo pecho
    // Cuello de la camiseta
    const collar = add(chest, geo('collar', () => new THREE.TorusGeometry(0.075, 0.022, 8, 18)),
      accent, 0, 0.465, 0.01);
    collar.rotation.x = Math.PI / 2 - 0.25;
  }
  if (rng() < 0.3) { // mochila
    const pack = mat(pick(SHIRT_COLORS), 0.95);
    box(chest, pack, 0, 0.22, -0.19, 0.3 * build, 0.42, 0.16, true);
    box(chest, accent, 0, 0.1, -0.28, 0.2 * build, 0.18, 0.05);
    box(chest, pack, 0, 0.46, -0.19, 0.16, 0.06, 0.08);                       // asa superior
    const strapL = box(chest, pack, -0.13 * build, 0.34, 0.1, 0.06, 0.3, 0.03);
    const strapR = box(chest, pack, 0.13 * build, 0.34, 0.1, 0.06, 0.3, 0.03);
    strapL.rotation.x = 0.15; strapR.rotation.x = 0.15;
  }

  // ---------------------------------------------------------- brazos
  function makeArm(side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(0.225 * side * build, 1.405, 0);
    body.add(shoulder);
    sph(shoulder, shirt, 0.01 * side, 0.01, 0, 0.15, 0.15, 0.15, true);       // deltoides/manga
    const upperMat = sleeve === 'short' ? skin : shirt;
    capsule(shoulder, upperMat, 0.015 * side, -0.17, 0, 0.115 * build, 0.34, true);
    if (sleeve === 'short') cyl(shoulder, shirt, 0.008 * side, -0.09, 0, 0.14 * build, 0.16); // manga corta
    const elbow = new THREE.Group();
    elbow.position.set(0.03 * side, -0.32, 0);
    shoulder.add(elbow);
    const foreMat = sleeve === 'long' || sleeve === 'jacket' ? shirt : skin;
    capsule(elbow, foreMat, 0, -0.14, 0, 0.095 * build, 0.3, true);           // antebrazo
    if (foreMat === shirt) cyl(elbow, accent, 0, -0.26, 0, 0.105 * build, 0.05); // puño
    // Mano: palma achatada + pulgar + dedos agrupados
    const hand = new THREE.Group();
    hand.position.set(0, -0.3, 0);
    elbow.add(hand);
    sph(hand, skin, 0, -0.035, 0.005, 0.075, 0.11, 0.045);
    sph(hand, skin, -0.035 * side, -0.045, 0.03, 0.035, 0.07, 0.035);         // pulgar
    box(hand, skin, 0, -0.1, 0.008, 0.065, 0.05, 0.04);                       // dedos
    shoulder.rotation.z = 0.1 * side;                                          // reposo natural
    return { shoulder, elbow, hand };
  }
  const armL = makeArm(-1), armR = makeArm(1);

  // ---------------------------------------------------------- cuello y cabeza
  cyl(body, skin, 0, 1.475, 0, 0.11, 0.12);                                    // cuello
  const head = new THREE.Group();
  head.position.set(0, 1.53, 0);
  body.add(head);
  sph(head, skin, 0, 0.085, 0, 0.235, 0.28, 0.25, true);                       // cráneo/cara
  sph(head, skin, 0, -0.015, 0.045, 0.17, 0.14, 0.16);                        // mandíbula/mentón
  sph(head, skin, -0.118, 0.07, 0, 0.04, 0.07, 0.05);                         // orejas
  sph(head, skin, 0.118, 0.07, 0, 0.04, 0.07, 0.05);
  // Cara (frente +Z): ojos con blanco e iris, cejas, nariz, boca, mejillas
  const eyeWhite = mat(0xffffff, 0.35);
  for (const s of [-1, 1]) {
    sph(head, eyeWhite, 0.047 * s, 0.105, 0.108, 0.042, 0.036, 0.03);
    sph(head, dark, 0.047 * s, 0.105, 0.124, 0.02, 0.024, 0.012);
    const brow = box(head, hair, 0.05 * s, 0.145, 0.115, 0.055, 0.012, 0.015);
    brow.rotation.z = -0.12 * s;
    sph(head, mat(0xe8907a, 0.8), 0.075 * s, 0.045, 0.095, 0.045, 0.03, 0.03); // mejilla
  }
  const nose = cone(head, skin, 0, 0.065, 0.13, 0.04, 0.07, 0.04);
  nose.rotation.x = Math.PI / 2 + 0.35;
  const mouth = add(head, geo('mouth', () => new THREE.TorusGeometry(0.03, 0.007, 6, 14, Math.PI)),
    mat(0x9c4a3c, 0.7), 0, 0.015, 0.112);
  mouth.rotation.z = Math.PI; // arco inferior = sonrisa
  if (rng() < 0.22 && !female) { // barba
    sph(head, hair, 0, -0.01, 0.055, 0.19, 0.16, 0.17);
    sph(head, skin, 0, 0.03, 0.1, 0.13, 0.1, 0.08);
  }
  if (rng() < 0.18) { // gafas de sol
    box(head, dark, -0.05, 0.105, 0.125, 0.075, 0.045, 0.02);
    box(head, dark, 0.05, 0.105, 0.125, 0.075, 0.045, 0.02);
    box(head, dark, 0, 0.115, 0.125, 0.04, 0.012, 0.015);
    box(head, dark, -0.115, 0.11, 0.05, 0.015, 0.012, 0.14);
    box(head, dark, 0.115, 0.11, 0.05, 0.015, 0.012, 0.14);
  }

  // ---------------------------------------------------------- pelo / gorra
  const capColor = mat(pick(SHIRT_COLORS), 0.85);
  switch (hairStyle) {
    case 'bald':
      sph(head, hair, 0, 0.1, -0.035, 0.24, 0.24, 0.24); // corona trasera tenue
      sph(head, skin, 0, 0.13, 0.02, 0.23, 0.26, 0.24);
      break;
    case 'buzz':
      sph(head, hair, 0, 0.1, -0.012, 0.242, 0.275, 0.255);
      sph(head, skin, 0, 0.065, 0.035, 0.225, 0.25, 0.23);
      break;
    case 'long':
      sph(head, hair, 0, 0.115, -0.02, 0.26, 0.3, 0.27, true);
      sph(head, skin, 0, 0.07, 0.04, 0.225, 0.26, 0.23);
      box(head, hair, 0, -0.16, -0.115, 0.24, 0.5, 0.09, true);               // melena trasera
      box(head, hair, -0.125, -0.08, -0.02, 0.06, 0.36, 0.16);
      box(head, hair, 0.125, -0.08, -0.02, 0.06, 0.36, 0.16);
      sph(head, hair, 0, 0.2, 0.045, 0.24, 0.12, 0.2);                        // flequillo
      break;
    case 'bun':
      sph(head, hair, 0, 0.12, -0.02, 0.25, 0.28, 0.26, true);
      sph(head, skin, 0, 0.07, 0.04, 0.225, 0.26, 0.23);
      sph(head, hair, 0, 0.27, -0.09, 0.13, 0.13, 0.13);                      // moño
      break;
    case 'ponytail':
      sph(head, hair, 0, 0.12, -0.02, 0.25, 0.28, 0.26, true);
      sph(head, skin, 0, 0.07, 0.04, 0.225, 0.26, 0.23);
      const tail = capsule(head, hair, 0, -0.02, -0.19, 0.11, 0.42);
      tail.rotation.x = 0.25;
      sph(head, capColor, 0, 0.2, -0.14, 0.07, 0.07, 0.07);                   // goma
      break;
    case 'curly':
      for (let i = 0; i < 14; i++) {
        const a = rng() * Math.PI * 2, r = 0.05 + rng() * 0.07;
        sphLow(head, hair, Math.cos(a) * r, 0.17 + rng() * 0.09 - Math.abs(Math.sin(a)) * 0.03,
          Math.sin(a) * r - 0.02, 0.11 + rng() * 0.05);
      }
      sph(head, hair, 0, 0.15, -0.03, 0.25, 0.22, 0.25);
      sph(head, skin, 0, 0.065, 0.04, 0.225, 0.26, 0.23);
      break;
    case 'mohawk':
      sph(head, hair, 0, 0.1, -0.02, 0.24, 0.26, 0.25);
      sph(head, skin, 0, 0.07, 0.04, 0.225, 0.26, 0.23);
      for (let i = 0; i < 6; i++) {
        const spike = cone(head, hair, 0, 0.27 - Math.abs(i - 2.5) * 0.018, 0.09 - i * 0.038, 0.07, 0.16, 0.05);
        spike.rotation.x = -0.15 + i * 0.06;
      }
      box(head, hair, 0, 0.23, -0.01, 0.045, 0.12, 0.26);
      break;
    case 'cap': {
      sph(head, hair, 0, 0.09, -0.03, 0.24, 0.25, 0.25);                      // pelo bajo la gorra
      sph(head, skin, 0, 0.065, 0.04, 0.225, 0.26, 0.23);
      const dome = add(head, geo('capDome', () => new THREE.SphereGeometry(0.5, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.55)),
        capColor, 0, 0.13, -0.005, 0.27, 0.24, 0.28, true);
      dome.rotation.x = -0.08;
      const brim = sph(head, capColor, 0, 0.155, 0.17, 0.2, 0.025, 0.17);     // visera
      brim.rotation.x = 0.12;
      sph(head, capColor, 0, 0.245, -0.005, 0.045, 0.03, 0.045);              // botón
      box(head, mat(0xffffff, 0.85), 0, 0.185, 0.125, 0.09, 0.06, 0.02);      // logo frontal
      break;
    }
    default: // 'short'
      sph(head, hair, 0, 0.115, -0.018, 0.252, 0.29, 0.262, true);
      sph(head, skin, 0, 0.065, 0.042, 0.225, 0.26, 0.23);
      sph(head, hair, 0, 0.205, 0.05, 0.23, 0.11, 0.18);                      // flequillo
      box(head, hair, -0.115, 0.09, 0.02, 0.035, 0.14, 0.1);                  // patillas
      box(head, hair, 0.115, 0.09, 0.02, 0.035, 0.14, 0.1);
  }

  group.userData.parts = { legL, legR, armL, armR, head, torso, chest, body };

  // ---------------------------------------------------------- animación V2
  // animate(t, speed, pose): t absoluto (s), speed m/s con signo
  // (negativo = marcha atrás), pose opcional
  // {punch:0..1, aim:bool, hurt:0..1, carry:bool, handsUp:bool}.
  // La fase se integra con dt interno: cambiar de velocidad no salta.
  let lastT = null, phase = rng() * Math.PI * 2, blend = 0;
  const phaseOffset = rng() * 10; // respiración desincronizada entre personas
  const gazeSeed = rng() * 100;
  function animate(t, speed = 0, pose = null) {
    const dt = lastT === null ? 0 : clamp(t - lastT, 0, 0.1);
    lastT = t;
    if (rag.active) return; // el ragdoll manda; animate no pelea con él
    const sp = Math.abs(speed);
    const dirSign = speed < -0.05 ? -1 : 1;
    const target = clamp(sp / 1.6, 0, 1);                  // 0 reposo -> 1 caminando
    blend += (target - blend) * Math.min(1, dt * 7 + (dt === 0 ? 1 : 0));
    const run = clamp((sp - 3.0) / 3.6, 0, 1);             // 0 andar -> 1 correr
    const sprint = clamp((sp - 6.2) / 3.2, 0, 1);          // sprint a tope
    const freq = lerp(1.5, 2.9, clamp(sp / 9.5, 0, 1));    // zancadas/s
    phase += dt * freq * Math.PI * 2 * Math.max(blend, 0.0001) * dirSign;
    const s = Math.sin(phase), c = Math.cos(phase);
    const idle = 1 - blend;
    const breathe = Math.sin(t * 1.7 + phaseOffset);
    const swing = lerp(0.55, 1.08, run) * blend;           // amplitud pierna
    const armSwing = lerp(0.45, 1.0, run) * blend;

    // Piernas: balanceo opuesto, rodilla flexiona al recoger la pierna
    // (más al correr: talón al glúteo), tobillo empuja al despegar.
    legL.hip.rotation.x = -swing * s;
    legR.hip.rotation.x = swing * s;
    legL.hip.rotation.z = -0.03 - 0.02 * c * blend;
    legR.hip.rotation.z = 0.03 - 0.02 * c * blend;
    legL.hip.rotation.y = -0.1 * s * blend;
    legR.hip.rotation.y = -0.1 * s * blend;
    const kneeAmp = lerp(0.6, 1.55, run);
    legL.knee.rotation.x = blend * (0.1 + kneeAmp * Math.max(0, Math.sin(phase - 0.75)) ** 1.3);
    legR.knee.rotation.x = blend * (0.1 + kneeAmp * Math.max(0, Math.sin(phase + Math.PI - 0.75)) ** 1.3);
    legL.foot.rotation.x = blend * (0.42 * Math.sin(phase + 0.95) - 0.12 * run);
    legR.foot.rotation.x = blend * (0.42 * Math.sin(phase + Math.PI + 0.95) - 0.12 * run);

    // Brazos: contrarios a la pierna del mismo lado; en sprint bombean
    // con codo cerrado y cruzan ligeramente hacia el centro.
    armL.shoulder.rotation.x = armSwing * s - 0.12 * sprint * blend;
    armR.shoulder.rotation.x = -armSwing * s - 0.12 * sprint * blend;
    armL.shoulder.rotation.z = -0.1 - 0.04 * breathe * idle - 0.1 * run * blend;
    armR.shoulder.rotation.z = 0.1 + 0.04 * breathe * idle + 0.1 * run * blend;
    armL.shoulder.rotation.y = 0.22 * sprint * Math.max(0, -s) * blend;
    armR.shoulder.rotation.y = -0.22 * sprint * Math.max(0, s) * blend;
    const elbowBase = lerp(0.22, 1.3, run) * blend + 0.1 * idle;
    armL.elbow.rotation.x = -elbowBase - 0.3 * blend * Math.max(0, s);
    armR.elbow.rotation.x = -elbowBase - 0.3 * blend * Math.max(0, -s);
    armL.elbow.rotation.y = 0; armR.elbow.rotation.y = 0;
    armL.hand.rotation.x = 0.15 * s * blend;
    armR.hand.rotation.x = -0.15 * s * blend;

    // Cadera vs hombros: contrarrotación y balanceo lateral opuestos,
    // rebote vertical (2 por zancada), inclinación creciente al correr.
    body.position.y = blend * Math.abs(c) * lerp(0.03, 0.09, run)
      - 0.02 * run * blend + idle * 0.006 * breathe;
    body.position.x = blend * 0.035 * c;
    body.rotation.x = blend * lerp(0.05, 0.34, Math.max(run, sprint));
    body.rotation.z = blend * 0.03 * c;
    torso.position.x = blend * 0.045 * c;                  // vaivén de cadera
    torso.rotation.y = blend * lerp(0.14, 0.3, run) * s;  // cadera gira
    torso.rotation.z = blend * 0.07 * c;
    torso.rotation.x = idle * 0.02 * breathe;
    chest.rotation.y = -blend * lerp(0.18, 0.42, run) * s; // hombros contra
    chest.rotation.z = -blend * 0.055 * c + idle * 0.012 * Math.sin(t * 0.6 + phaseOffset);
    chest.rotation.x = idle * 0.03 * breathe;
    chest.scale.set(1 + 0.025 * breathe * idle, 1, 1 + 0.04 * breathe * idle);
    // Mirada: en reposo explora con pausas (senos combinados), al correr
    // fija al frente y compensa la inclinación del tronco.
    const gaze = Math.sin(t * 0.42 + gazeSeed) + 0.55 * Math.sin(t * 1.13 + gazeSeed * 2.1);
    head.rotation.y = idle * 0.34 * clamp(gaze, -1.2, 1.2)
      + blend * 0.08 * s;
    head.rotation.x = -blend * lerp(0.03, 0.24, run)
      + idle * (0.05 * Math.sin(t * 0.8 + phaseOffset) + 0.02 * breathe);
    head.rotation.z = -blend * 0.04 * c + idle * 0.03 * Math.sin(t * 0.5 + gazeSeed);

    // ------------------------------------------------ poses (sobre locomoción)
    if (pose) {
      const punch = clamp(pose.punch || 0, 0, 1);
      const hurt = clamp(pose.hurt || 0, 0, 1);
      if (pose.carry) {
        // Carga con ambas manos frente al pecho, tronco algo atrás.
        const k = 0.92;
        armL.shoulder.rotation.x = lerp(armL.shoulder.rotation.x, -0.62, k);
        armR.shoulder.rotation.x = lerp(armR.shoulder.rotation.x, -0.62, k);
        armL.shoulder.rotation.z = lerp(armL.shoulder.rotation.z, -0.34, k);
        armR.shoulder.rotation.z = lerp(armR.shoulder.rotation.z, 0.34, k);
        armL.elbow.rotation.x = lerp(armL.elbow.rotation.x, -1.45, k);
        armR.elbow.rotation.x = lerp(armR.elbow.rotation.x, -1.45, k);
        body.rotation.x -= 0.07;
        head.rotation.x += 0.22; // mira la carga
      }
      if (pose.aim) {
        // Apuntado a dos manos: derecha extendida, izquierda de apoyo,
        // tronco girado de perfil y cabeza tras la mira.
        const k = 0.95;
        armR.shoulder.rotation.x = lerp(armR.shoulder.rotation.x, -1.42, k);
        armR.shoulder.rotation.z = lerp(armR.shoulder.rotation.z, 0.06, k);
        armR.shoulder.rotation.y = 0;
        armR.elbow.rotation.x = lerp(armR.elbow.rotation.x, -0.12, k);
        armL.shoulder.rotation.x = lerp(armL.shoulder.rotation.x, -1.28, k);
        armL.shoulder.rotation.z = lerp(armL.shoulder.rotation.z, -0.5, k);
        armL.shoulder.rotation.y = -0.35;
        armL.elbow.rotation.x = lerp(armL.elbow.rotation.x, -0.42, k);
        chest.rotation.y += 0.38;
        torso.rotation.y += 0.18;
        head.rotation.y = lerp(head.rotation.y, -0.3, k);
        head.rotation.x = lerp(head.rotation.x, 0.08, k);
        body.rotation.x += 0.06;
      }
      if (pose.handsUp) {
        const k = 0.95;
        armL.shoulder.rotation.z = lerp(armL.shoulder.rotation.z, -2.8, k);
        armR.shoulder.rotation.z = lerp(armR.shoulder.rotation.z, 2.8, k);
        armL.shoulder.rotation.x = lerp(armL.shoulder.rotation.x, -0.15, k);
        armR.shoulder.rotation.x = lerp(armR.shoulder.rotation.x, -0.15, k);
        armL.elbow.rotation.x = lerp(armL.elbow.rotation.x, -0.25, k);
        armR.elbow.rotation.x = lerp(armR.elbow.rotation.x, -0.25, k);
        head.rotation.x -= 0.1;
      }
      if (punch > 0) {
        // Puñetazo derecho: extensión con ease-out, giro de tronco y
        // cadera, guardia izquierda y mentón escondido.
        const e = Math.sin(punch * Math.PI * 0.5);
        armR.shoulder.rotation.x = lerp(armR.shoulder.rotation.x, -1.52, e);
        armR.shoulder.rotation.z = lerp(armR.shoulder.rotation.z, 0.02, e);
        armR.shoulder.rotation.y = lerp(armR.shoulder.rotation.y, 0.25, e);
        armR.elbow.rotation.x = lerp(armR.elbow.rotation.x, -0.04, e);
        armL.shoulder.rotation.x = lerp(armL.shoulder.rotation.x, -0.85, e * 0.85);
        armL.elbow.rotation.x = lerp(armL.elbow.rotation.x, -1.85, e * 0.85);
        chest.rotation.y -= 0.55 * e;
        torso.rotation.y -= 0.35 * e;
        body.rotation.x += 0.16 * e;
        head.rotation.y += 0.3 * e;
        head.rotation.x += 0.12 * e;
      }
      if (hurt > 0) {
        // Retroceso por golpe: tronco atrás, brazos abiertos, rodillas
        // flojas y cabeza echada hacia atrás.
        body.rotation.x -= 0.38 * hurt;
        chest.rotation.y += 0.3 * hurt;
        head.rotation.x -= 0.42 * hurt;
        head.rotation.z += 0.25 * hurt;
        armL.shoulder.rotation.z -= 0.85 * hurt;
        armR.shoulder.rotation.z += 0.85 * hurt;
        armL.shoulder.rotation.x += 0.55 * hurt;
        armR.shoulder.rotation.x += 0.55 * hurt;
        armL.elbow.rotation.x -= 0.5 * hurt;
        armR.elbow.rotation.x -= 0.5 * hurt;
        legL.knee.rotation.x += 0.35 * hurt;
        legR.knee.rotation.x += 0.2 * hurt;
        body.position.y -= 0.06 * hurt;
      }
    }
  }

  // ---------------------------------------------------------- arma en mano
  let currentWeapon = null;
  function setWeapon(weaponOrNull) {
    if (currentWeapon && currentWeapon.parent) currentWeapon.parent.remove(currentWeapon);
    currentWeapon = null;
    if (!weaponOrNull) return null;
    const w = weaponOrNull.isObject3D ? weaponOrNull : weaponOrNull.group;
    if (!w) return null;
    // Convención: el arma apunta a +Z con la empuñadura en su origen.
    // Rotarla +90° en X alinea el cañón con el antebrazo (dirección
    // -Y de la mano): colgando apunta abajo, apuntando va al frente.
    // Un arma puede declarar userData.gripOffset/gripRotation propios.
    const off = w.userData.gripOffset;
    const rot = w.userData.gripRotation;
    w.position.set(off?.x ?? 0, off?.y ?? -0.07, off?.z ?? 0.02);
    w.rotation.set(rot?.x ?? Math.PI / 2, rot?.y ?? 0, rot?.z ?? 0);
    armR.hand.add(w);
    currentWeapon = w;
    return w;
  }

  // ---------------------------------------------------------- RAGDOLL V2
  // Propio (sin depender de physics.js): el cuerpo pivota sobre la
  // pelvis, vuela/tumba con velocidad y giro en espacio mundo, rebota
  // en el suelo (y=0) con fricción y las extremidades cuelgan con
  // resortes hacia la gravedad local, con límites articulares.
  // startRagdoll(velocity {x,y,z} mundo, spin: número rad/s de
  // voltereta o {x,y,z} velocidad angular mundo).
  const rag = {
    active: false, settled: false, time: 0, settleTimer: 0, contact: false,
    vel: new THREE.Vector3(), angVel: new THREE.Vector3(),
    heading: 0, joints: [],
  };
  // Articulaciones con resorte: [objeto, minX, maxX, minZ, maxZ, rigidez, tipo]
  const jointDefs = [
    [legL.hip, -2.2, 1.5, -0.9, 0.9, 26, 'limb'], [legR.hip, -2.2, 1.5, -0.9, 0.9, 26, 'limb'],
    [legL.knee, -0.05, 2.4, -0.15, 0.15, 20, 'knee'], [legR.knee, -0.05, 2.4, -0.15, 0.15, 20, 'knee'],
    [legL.foot, -0.9, 0.9, -0.3, 0.3, 14, 'foot'], [legR.foot, -0.9, 0.9, -0.3, 0.3, 14, 'foot'],
    [armL.shoulder, -2.9, 2.2, -2.9, 2.9, 22, 'limb'], [armR.shoulder, -2.9, 2.2, -2.9, 2.9, 22, 'limb'],
    [armL.elbow, -2.5, -0.02, -0.2, 0.2, 18, 'elbow'], [armR.elbow, -2.5, -0.02, -0.2, 0.2, 18, 'elbow'],
    [head, -0.85, 0.95, -0.65, 0.65, 30, 'head'],
    [torso, -0.55, 0.7, -0.45, 0.45, 34, 'trunk'], [chest, -0.5, 0.6, -0.4, 0.4, 34, 'trunk'],
  ];
  for (const [obj, minX, maxX, minZ, maxZ, stiff, kind] of jointDefs) {
    rag.joints.push({
      obj, minX, maxX, minZ, maxZ, stiff, kind,
      vx: 0, vz: 0, seed: rng() * 20,
    });
  }
  const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
  const _q1 = new THREE.Quaternion();
  const PELVIS = 0.93; // altura de la pelvis en unidades locales

  function startRagdoll(velocity = {}, spin = 0) {
    const v = velocity || {};
    if (!rag.active) {
      // guardar rumbo para resetPose y pasar el pivote a la pelvis
      _v1.set(0, 0, 1).applyQuaternion(group.quaternion);
      rag.heading = Math.atan2(_v1.x, _v1.z);
      group.position.y += PELVIS * scaleH;
      body.position.set(0, -PELVIS, 0);
      body.rotation.set(0, 0, 0);
      torso.position.set(0, PELVIS, 0);
      chest.scale.set(1, 1, 1);
      rag.vel.set(0, 0, 0);
      rag.angVel.set(0, 0, 0);
      rag.time = 0; rag.settleTimer = 0;
      for (const j of rag.joints) { j.vx = (rng() - 0.5) * 3; j.vz = (rng() - 0.5) * 3; }
    }
    rag.active = true; rag.settled = false;
    group.userData.ragdollActive = true;
    rag.vel.x += v.x || 0;
    rag.vel.y += Math.max(0, v.y || 0);
    rag.vel.z += v.z || 0;
    if (spin && typeof spin === 'object') {
      rag.angVel.x += spin.x || 0; rag.angVel.y += spin.y || 0; rag.angVel.z += spin.z || 0;
    } else if (spin) {
      // voltereta alrededor del eje perpendicular a la velocidad
      const hv = Math.hypot(rag.vel.x, rag.vel.z);
      if (hv > 0.1) _v1.set(rag.vel.z / hv, 0, -rag.vel.x / hv);
      else _v1.set(1, 0, 0);
      rag.angVel.addScaledVector(_v1, spin);
    }
    // un empujón sin giro igual tumba: par según el impulso
    if (!spin) {
      const hv = Math.hypot(rag.vel.x, rag.vel.z);
      if (hv > 0.5) {
        _v1.set(rag.vel.z / hv, 0, -rag.vel.x / hv);
        rag.angVel.addScaledVector(_v1, clamp(hv * 0.32, 0.8, 4.5));
      }
    }
    return true;
  }

  function ragdollStep(dt) {
    rag.time += dt;
    const restR = 0.2 * scaleH; // radio aprox. del cuerpo tumbado
    rag.vel.y -= 16 * dt;
    group.position.addScaledVector(rag.vel, dt);
    // rotación del cuerpo completo (cuaternión, sin gimbal)
    const angSpeed = rag.angVel.length();
    if (angSpeed > 1e-5) {
      _q1.setFromAxisAngle(_v1.copy(rag.angVel).normalize(), angSpeed * dt);
      group.quaternion.premultiply(_q1).normalize();
    }
    // suelo: extremos cabeza/pies como cápsula pelvis->cabeza y pelvis->pies
    rag.contact = false;
    let penetration = 0, contactR = null;
    for (const endY of [0.82, -PELVIS]) {
      _v1.set(0, endY * scaleH, 0).applyQuaternion(group.quaternion);
      const lowY = group.position.y + _v1.y - restR;
      if (lowY < 0 && -lowY > penetration) { penetration = -lowY; contactR = _v1.clone(); }
    }
    if (group.position.y - restR < 0) {
      penetration = Math.max(penetration, restR - group.position.y);
      if (!contactR) contactR = new THREE.Vector3(0, -restR, 0);
    }
    if (penetration > 0) {
      rag.contact = true;
      group.position.y += penetration;
      const impact = Math.max(0, -rag.vel.y);
      if (rag.vel.y < 0) rag.vel.y = impact > 2.2 ? impact * 0.32 : 0;
      // fricción con el suelo y pérdida de giro
      const fr = Math.exp(-(3.2 + impact * 0.35) * dt);
      rag.vel.x *= fr; rag.vel.z *= fr;
      rag.angVel.multiplyScalar(Math.exp(-3.4 * dt));
      if (impact > 1.2 && contactR) {
        // el golpe en un extremo hace girar el cuerpo y sacude miembros
        _v2.crossVectors(contactR, _v3.set(0, impact * 0.5, 0));
        rag.angVel.addScaledVector(_v2, 0.55);
        for (const j of rag.joints) {
          j.vx += (rng() - 0.5) * impact * 1.6;
          j.vz += (rng() - 0.5) * impact * 1.6;
        }
      }
      // al perder energía se tumba del todo (eje corporal horizontal)
      const energy = rag.vel.length() + rag.angVel.length() * 0.6;
      if (energy < 2.6 || rag.time > 4) {
        _v1.set(0, 1, 0).applyQuaternion(group.quaternion); // eje corporal
        _v2.set(_v1.x, 0, _v1.z);
        if (_v2.lengthSq() < 0.02) _v2.set(Math.sin(rag.heading), 0, Math.cos(rag.heading));
        _v2.normalize();                                     // eje deseado
        _v3.set(0, 0, 1).applyQuaternion(group.quaternion); // frente actual
        _v3.addScaledVector(_v2, -_v3.dot(_v2));
        if (_v3.lengthSq() < 0.02) _v3.set(0, 1, 0);
        _v3.normalize();
        const xAxis = new THREE.Vector3().crossVectors(_v2, _v3).normalize();
        const m = new THREE.Matrix4().makeBasis(xAxis, _v2, _v3);
        _q1.setFromRotationMatrix(m);
        const k = 1 - Math.exp(-(rag.time > 4 ? 7 : 3.2) * dt);
        group.quaternion.slerp(_q1, k).normalize();
        group.position.y += (restR - group.position.y) * Math.min(1, dt * 6);
      }
    } else {
      rag.angVel.multiplyScalar(Math.exp(-0.12 * dt)); // aire: casi sin freno
    }
    // asentamiento: en el suelo y casi quieto un rato
    const speed = rag.vel.length();
    if (rag.contact && speed < 0.55 && rag.angVel.length() < 1.1) {
      rag.settleTimer += dt;
      if (rag.settleTimer > 0.35 || rag.time > 6) {
        rag.settled = true;
        rag.vel.multiplyScalar(Math.max(0, 1 - 10 * dt));
        rag.angVel.multiplyScalar(Math.max(0, 1 - 10 * dt));
        if (Math.abs(group.position.y - restR) < 0.02) group.position.y = restR;
      }
    } else rag.settleTimer = 0;

    // extremidades: resorte hacia colgar según la gravedad local
    _q1.copy(group.quaternion).invert();
    _v1.set(0, -1, 0).applyQuaternion(_q1); // gravedad en espacio del cuerpo
    const hangX = Math.asin(clamp(-_v1.z, -1, 1)); // rot.x que cuelga el miembro
    const hangZ = Math.asin(clamp(_v1.x, -1, 1));
    const flail = rag.settled ? 0.06 : clamp(0.25 + speed * 0.06, 0.25, 0.9);
    for (const j of rag.joints) {
      let tx = 0, tz = 0;
      if (j.kind === 'limb') { tx = hangX; tz = hangZ; }
      else if (j.kind === 'knee') tx = clamp(hangX * 0.7 + 0.35, 0, 1.6);
      else if (j.kind === 'elbow') tx = clamp(hangX * 0.6 - 0.45, -1.7, -0.05);
      else if (j.kind === 'head') { tx = hangX * 0.55; tz = hangZ * 0.55; }
      else if (j.kind === 'trunk') { tx = hangX * 0.3; tz = hangZ * 0.3; }
      else if (j.kind === 'foot') tx = hangX * 0.4;
      tx += Math.sin(rag.time * 6.3 + j.seed) * flail * 0.35;
      tz += Math.cos(rag.time * 5.1 + j.seed * 1.7) * flail * 0.3;
      const damp = rag.settled ? 9 : 4.2;
      j.vx += ((tx - j.obj.rotation.x) * j.stiff - j.vx * damp) * dt;
      j.vz += ((tz - j.obj.rotation.z) * j.stiff - j.vz * damp) * dt;
      j.obj.rotation.x += j.vx * dt;
      j.obj.rotation.z += j.vz * dt;
      if (j.obj.rotation.x < j.minX) { j.obj.rotation.x = j.minX; j.vx *= -0.3; }
      if (j.obj.rotation.x > j.maxX) { j.obj.rotation.x = j.maxX; j.vx *= -0.3; }
      if (j.obj.rotation.z < j.minZ) { j.obj.rotation.z = j.minZ; j.vz *= -0.3; }
      if (j.obj.rotation.z > j.maxZ) { j.obj.rotation.z = j.maxZ; j.vz *= -0.3; }
      j.obj.rotation.y *= Math.max(0, 1 - 5 * dt); // la torsión se relaja
    }
  }
  function updateRagdoll(dt) {
    if (!rag.active) return false;
    let remain = clamp(dt || 0, 0, 0.1);
    while (remain > 0) {
      const step = Math.min(remain, 1 / 60);
      ragdollStep(step);
      remain -= step;
    }
    return rag.active;
  }
  function resetPose() {
    rag.active = false; rag.settled = false; rag.time = 0; rag.settleTimer = 0;
    rag.vel.set(0, 0, 0); rag.angVel.set(0, 0, 0);
    group.userData.ragdollActive = false;
    group.position.y = 0;
    group.quaternion.setFromAxisAngle(_v1.set(0, 1, 0), rag.heading);
    body.position.set(0, 0, 0);
    body.rotation.set(0, 0, 0);
    torso.position.set(0, PELVIS, 0);
    torso.rotation.set(0, 0, 0);
    chest.rotation.set(0, 0, 0);
    chest.scale.set(1, 1, 1);
    for (const j of rag.joints) { j.obj.rotation.set(0, 0, 0); j.vx = 0; j.vz = 0; }
    armL.shoulder.rotation.z = -0.1;
    armR.shoulder.rotation.z = 0.1;
    blend = 0;
    animate(lastT ?? 0, 0);
    return true;
  }
  group.userData.ragdollActive = false;
  animate(0, 0);
  return {
    group, animate, height,
    startRagdoll, updateRagdoll, resetPose, setWeapon,
    get ragdollActive() { return rag.active; },
    get ragdollSettled() { return rag.settled; },
    get weapon() { return currentWeapon; },
    handR: armR.hand, handL: armL.hand,
  };
}

// =====================================================================
// ÁRBOL — frondoso (tronco ramificado + copa de blobs), conífera o palmera
// según la semilla. Devuelve {group, radius} (radius = radio de copa).
// =====================================================================
const BARK = () => mat(0x5d4230, 1);
const BARK_DARK = () => mat(0x45301f, 1);
const LEAF_GREENS = [0x2e7d32, 0x388e3c, 0x43a047, 0x558b2f, 0x33691e, 0x66bb6a, 0x7cb342];
const PINE_GREENS = [0x1b4d2e, 0x215c36, 0x2a6b40, 0x17402a];

export function createTree(seed = 1) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  const kind = rng();
  let radius;

  if (kind < 0.22) {
    // ---------------- conífera: tronco + pisos de conos con caída
    const h = 5.2 + rng() * 3.2;
    cyl(group, BARK_DARK(), 0, h * 0.16, 0, 0.42, h * 0.34, 0.42, true);
    for (let i = 0; i < 5; i++) cone(group, BARK_DARK(), Math.cos(i * 1.26) * 0.3, 0.12, Math.sin(i * 1.26) * 0.3, 0.22, 0.5)
      .rotation.set(Math.sin(i * 1.26) * 0.7, 0, -Math.cos(i * 1.26) * 0.7); // raíces
    const tiers = 5;
    for (let i = 0; i < tiers; i++) {
      const f = i / (tiers - 1);
      const tierR = lerp(1.9, 0.55, f) * (0.92 + rng() * 0.16);
      const y = h * (0.3 + 0.62 * f);
      const c = cone(group, flatMat(PINE_GREENS[i % PINE_GREENS.length]),
        (rng() - 0.5) * 0.15, y, (rng() - 0.5) * 0.15, tierR * 2, h * 0.3, tierR * 2, true);
      c.rotation.y = rng() * Math.PI;
      // piñas colgando del borde inferior de cada piso
      if (i < 3) for (let j = 0; j < 4; j++) {
        const a = rng() * Math.PI * 2;
        sphLow(group, mat(0x6b4a2e, 1), Math.cos(a) * tierR * 0.85, y - h * 0.14, Math.sin(a) * tierR * 0.85, 0.11, 0.18, 0.11);
      }
    }
    cone(group, flatMat(PINE_GREENS[1]), 0, h * 1.02, 0, 0.5, h * 0.22, 0.5, true); // punta
    radius = 1.9;
  } else if (kind < 0.36) {
    // ---------------- palmera: tronco curvo segmentado + frondas
    const h = 5 + rng() * 2.4;
    const lean = (rng() - 0.5) * 1.6, leanDir = rng() * Math.PI * 2;
    const segs = 7;
    let px = 0, py = 0, pz = 0;
    for (let i = 0; i < segs; i++) {
      const f = (i + 1) / segs;
      const nx = Math.cos(leanDir) * lean * f * f, nz = Math.sin(leanDir) * lean * f * f, ny = h * f;
      limb(group, mat(0x8a7355, 1), px, py, pz, nx, ny, nz, lerp(0.5, 0.3, f), true);
      // anillo del tronco en cada junta
      const ring = cyl(group, mat(0x6e5a40, 1), nx, ny, nz, lerp(0.52, 0.32, f), 0.09);
      ring.rotation.z = Math.cos(leanDir) * lean * 0.12;
      px = nx; py = ny; pz = nz;
    }
    const topX = px, topY = py, topZ = pz;
    for (let i = 0; i < 5; i++) { // cocos
      const a = (i / 5) * Math.PI * 2;
      sphLow(group, mat(0x6b8e3a, 0.9), topX + Math.cos(a) * 0.22, topY - 0.18, topZ + Math.sin(a) * 0.22, 0.24);
    }
    const fronds = 9 + Math.floor(rng() * 4);
    for (let i = 0; i < fronds; i++) {
      const a = (i / fronds) * Math.PI * 2 + rng() * 0.3;
      const len = 2.3 + rng() * 0.9;
      const frond = new THREE.Group();
      frond.position.set(topX, topY + 0.08, topZ);
      frond.rotation.y = -a;
      group.add(frond);
      // fronda en 3 tramos que se arquean hacia abajo, ahusada
      let fx = 0, fy = 0;
      const frondMat = flatMat(LEAF_GREENS[Math.floor(rng() * 3) + 1]);
      for (let sIdx = 0; sIdx < 3; sIdx++) {
        const segLen = len / 3;
        const droop = lerp(0.5, -0.75, sIdx / 2); // sube y luego cae
        const nx2 = fx + segLen * 0.92, ny2 = fy + segLen * droop * 0.55;
        const seg = limb(frond, frondMat, fx, fy, 0, nx2, ny2, 0, lerp(0.34, 0.1, sIdx / 2), sIdx === 0);
        seg.scale.z = 0.16; // hoja plana (limb escala x/y; aplastamos z local tras rotar... aprox)
        fx = nx2; fy = ny2;
      }
    }
    radius = 2.4;
  } else {
    // ---------------- frondoso: tronco ramificado + copa de blobs
    const h = 2.6 + rng() * 1.3;                    // altura del tronco
    const leanA = rng() * Math.PI * 2, lean = rng() * 0.35;
    const topX = Math.cos(leanA) * lean, topZ = Math.sin(leanA) * lean;
    // tronco en 3 tramos ahusados con ligera curva
    let px = 0, py = -0.1, pz = 0;
    for (let i = 0; i < 3; i++) {
      const f = (i + 1) / 3;
      const nx = topX * f * f, nz = topZ * f * f, ny = h * f;
      limb(group, BARK(), px, py, pz, nx, ny, nz, lerp(0.62, 0.34, f), true);
      px = nx; py = ny; pz = nz;
    }
    for (let i = 0; i < 6; i++) { // raíces superficiales
      const a = (i / 6) * Math.PI * 2 + rng() * 0.5;
      limb(group, BARK_DARK(), 0, 0.35, 0, Math.cos(a) * 0.75, -0.05, Math.sin(a) * 0.75, 0.2);
    }
    // copa: blobs icosaédricos achatados con verdes variados
    const canopyR = 1.7 + rng() * 1.1;
    const centerY = h + canopyR * 0.75;
    const blobs = 8 + Math.floor(rng() * 5);
    const fruit = rng() < 0.3;
    for (let i = 0; i < blobs; i++) {
      const a = rng() * Math.PI * 2;
      const rr = i === 0 ? 0 : canopyR * (0.35 + rng() * 0.6);
      const bx = topX + Math.cos(a) * rr;
      const bz = topZ + Math.sin(a) * rr;
      const by = centerY + (rng() - 0.35) * canopyR * 0.75 + (i === 0 ? canopyR * 0.3 : 0);
      const br = canopyR * (i === 0 ? 0.95 : 0.5 + rng() * 0.45);
      // rama desde la copa del tronco hasta cada blob exterior
      if (i > 0 && rr > canopyR * 0.45) {
        limb(group, BARK(), topX, h - 0.15, topZ, bx, by - br * 0.25, bz, 0.16, true);
      }
      const blob = add(group, blobGeo(), flatMat(LEAF_GREENS[Math.floor(rng() * LEAF_GREENS.length)]),
        bx, by, bz, br * 2, br * 1.55, br * 2, true);
      blob.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      if (fruit) for (let j = 0; j < 3; j++) { // naranjas/manzanas
        const fa = rng() * Math.PI * 2, fp = rng() * Math.PI - Math.PI / 2;
        sphLow(group, mat(rng() < 0.5 ? 0xf28c28 : 0xd93a2e, 0.6),
          bx + Math.cos(fa) * Math.cos(fp) * br * 0.95,
          by + Math.sin(fp) * br * 0.72,
          bz + Math.sin(fa) * Math.cos(fp) * br * 0.95, 0.13);
      }
    }
    radius = canopyR;
  }
  group.userData.trunkRadius = 0.35;
  // V2 destruible: todo el árbol se vuelca desde la base, quedan el
  // tocón y parte de la copa se despieza al golpear el suelo.
  const upper = wrapUpper(group, 0.18);
  cyl(group, BARK_DARK(), 0, 0.22, 0, 0.68, 0.5, 0.68, true);   // tocón
  cyl(group, mat(0xc9a877, 1), 0, 0.48, 0, 0.6, 0.05, 0.6);     // corte claro
  const bk = makeBreakable(group, {
    seed,
    collider: { minX: -0.35, maxX: 0.35, minZ: -0.35, maxZ: 0.35, height: 3 },
  });
  let savedImpulse = null;
  bk.setOnBreak((imp) => { savedImpulse = imp; });
  const canopy = [...upper.children]
    .filter((c) => c.position.y > 2.0)
    .sort((a, b) => b.position.y - a.position.y)
    .slice(0, 6);
  const canopyFlyers = canopy.map((c) => bk.addFlyer(c, {
    restY: Math.max(0.25, c.scale.y * 0.32), velScale: 0.3, up: 1.1, spread: 1.4, spin: 2.2, delay: 9999,
  }));
  bk.addTipper(upper, {
    target: 1.5, length: 4.5,
    onImpact: () => {
      for (const f of canopyFlyers) bk.launch(f, savedImpulse || new THREE.Vector3(0, 1, 3));
    },
  });
  return {
    group, radius, breakApart: bk.breakApart, update: bk.update, collider: bk.collider,
    get broken() { return bk.broken; },
  };
}

// =====================================================================
// FAROLA — poste curvo hacia +Z, cabezal emisivo conmutable con setOn.
// =====================================================================
export function createLamp() {
  const group = new THREE.Group();
  const poleMat = mat(0x3d454e, 0.45, 0.7);
  const darkMetal = mat(0x2b3038, 0.5, 0.6);
  // base escalonada con tornillos
  cyl(group, darkMetal, 0, 0.09, 0, 0.62, 0.18, 0.62, true);
  cyl(group, poleMat, 0, 0.32, 0, 0.42, 0.3, 0.42, true);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    cyl(group, mat(0x9aa3ad, 0.35, 0.9), Math.cos(a) * 0.24, 0.2, Math.sin(a) * 0.24, 0.07, 0.07);
  }
  box(group, darkMetal, 0, 0.85, 0.14, 0.2, 0.42, 0.06); // tapa de registro
  // poste ahusado + brazo curvo (tubo) que se adelanta hacia +Z
  const pole = add(group, geo('lampPole', () => new THREE.CylinderGeometry(0.07, 0.13, 5.6, 12)),
    poleMat, 0, 3.1, 0, 1, 1, 1, true);
  pole.castShadow = true;
  cyl(group, poleMat, 0, 1.6, 0, 0.27, 0.1); // anillo decorativo
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 5.75, 0),
    new THREE.Vector3(0, 6.25, 0.35),
    new THREE.Vector3(0, 6.45, 1.1),
    new THREE.Vector3(0, 6.45, 1.9),
  ]);
  const arm = new THREE.Mesh(geo('lampArm', () => new THREE.TubeGeometry(curve, 16, 0.065, 10)), poleMat);
  arm.castShadow = true;
  group.add(arm);
  // cabezal: carcasa alargada, difusor emisivo, fotocélula
  const head = new THREE.Group();
  head.position.set(0, 6.42, 2.15);
  group.add(head);
  sph(head, darkMetal, 0, 0.05, 0, 0.42, 0.2, 0.95, true);
  box(head, darkMetal, 0, 0.12, -0.25, 0.3, 0.12, 0.4);
  const lensMat = new THREE.MeshStandardMaterial({
    color: 0xfff3d0, roughness: 0.3, emissive: 0xffd98a, emissiveIntensity: 0,
  });
  sph(head, lensMat, 0, -0.04, 0.05, 0.34, 0.12, 0.8);
  cyl(head, darkMetal, 0, 0.2, -0.3, 0.09, 0.09); // fotocélula
  const glow = glowSprite(0xffd98a, 3.4, 0.5);
  glow.position.set(0, -0.15, 0.1);
  glow.visible = false;
  head.add(glow);
  let on = false;
  function setOn(v) {
    on = !!v && !group.userData.broken; // una farola rota no enciende
    lensMat.emissiveIntensity = on ? 2.6 : 0;
    lensMat.color.setHex(on ? 0xfff6da : 0xcfd4d9);
    glow.visible = on;
  }
  group.userData.isOn = () => on;
  // V2 destruible: el poste se vuelca desde la base y el cabezal sale
  // despedido (con cristales) y se apaga.
  const upper = wrapUpper(group, 0.45, 0.9);
  group.remove(arm); arm.position.y = -0.45; upper.add(arm); // geometría absoluta
  const bk = makeBreakable(group, {
    seed: 11,
    collider: { minX: -0.22, maxX: 0.22, minZ: -0.22, maxZ: 0.22, height: 5 },
  });
  bk.addTipper(upper, { target: 1.53, length: 5.5 });
  bk.addFlyer(head, { restY: 0.16, velScale: 0.75, up: 2.2, spread: 0.8, spin: 5 });
  const shardMat = mat(0xdfeaf2, 0.2, 0.1);
  const shards = [];
  for (let i = 0; i < 6; i++) {
    const sh = box(head, shardMat, (i % 3 - 1) * 0.1, -0.1, 0.05 + Math.floor(i / 3) * 0.25,
      0.09, 0.02, 0.16);
    sh.visible = false;
    shards.push(sh);
    bk.addFlyer(sh, { restY: 0.03, velScale: 0.9, up: 1.4, spread: 1.6, spin: 9 });
  }
  bk.setOnBreak(() => {
    setOn(false);
    for (const sh of shards) sh.visible = true;
  });
  return {
    group, setOn, breakApart: bk.breakApart, update: bk.update, collider: bk.collider,
    get broken() { return bk.broken; },
  };
}

// =====================================================================
// SEMÁFORO — poste con caja de 3 luces mirando a +Z, viseras y
// señal peatonal. setState('green'|'yellow'|'red'|'off').
// =====================================================================
export function createTrafficLight() {
  const group = new THREE.Group();
  const poleMat = mat(0x37404a, 0.45, 0.7);
  const boxMat = mat(0x1e2229, 0.6, 0.3);
  cyl(group, mat(0x2b3038, 0.5, 0.6), 0, 0.1, 0, 0.55, 0.2, 0.55, true);
  cyl(group, poleMat, 0, 1.85, 0, 0.17, 3.5, 0.17, true);
  cyl(group, poleMat, 0, 0.55, 0, 0.26, 0.12);
  box(group, boxMat, 0.16, 0.95, 0, 0.14, 0.55, 0.3, true); // caja de control lateral
  sphLow(group, mat(0xc93a3a, 0.5), 0.24, 1.05, 0, 0.07);   // piloto de la caja

  // Cabezal principal con placa trasera amarilla
  const head = new THREE.Group();
  head.position.set(0, 3.55, 0);
  group.add(head);
  box(head, mat(0xf2b234, 0.7), 0, 0, -0.09, 0.52, 1.32, 0.04, true); // placa de fondo
  box(head, boxMat, 0, 0, 0.02, 0.42, 1.22, 0.3, true);                // carcasa
  const defs = [
    { name: 'red', y: 0.4, color: 0xff2a1e },
    { name: 'yellow', y: 0, color: 0xffb400 },
    { name: 'green', y: -0.4, color: 0x22d95e },
  ];
  const lenses = {};
  for (const d of defs) {
    cyl(head, boxMat, 0, d.y, 0.16, 0.34, 0.07).rotation.x = Math.PI / 2; // aro
    const lensMat = new THREE.MeshStandardMaterial({
      color: 0x222222, roughness: 0.25, emissive: d.color, emissiveIntensity: 0.04,
    });
    const lens = sph(head, lensMat, 0, d.y, 0.19, 0.27, 0.27, 0.14);
    // visera: media cáscara cilíndrica sobre la lente
    const visor = add(head, geo('visor', () => new THREE.CylinderGeometry(
      0.19, 0.19, 0.3, 14, 1, true, 0, Math.PI)), boxMat, 0, d.y + 0.02, 0.3);
    visor.rotation.set(Math.PI / 2, Math.PI / 2, 0); // eje en Z, mitad superior
    visor.material = boxMat;
    const glow = glowSprite(d.color, 1.15, 0.65);
    glow.position.set(0, d.y, 0.34);
    glow.visible = false;
    head.add(glow);
    lenses[d.name] = { lensMat, glow, color: d.color };
  }
  // Señal peatonal pequeña bajo el cabezal (muñeco / mano simplificados)
  const ped = new THREE.Group();
  ped.position.set(0, 2.55, 0.05);
  group.add(ped);
  box(ped, boxMat, 0, 0, 0, 0.34, 0.42, 0.2, true);
  const pedMat = new THREE.MeshStandardMaterial({
    color: 0x1a1a1a, roughness: 0.4, emissive: 0xff7a1e, emissiveIntensity: 0.9,
  });
  box(ped, pedMat, 0, 0, 0.105, 0.2, 0.3, 0.02);
  // botón de peatón en el poste
  box(group, mat(0xf2b234, 0.6), 0, 1.25, 0.13, 0.16, 0.24, 0.08);
  sphLow(group, mat(0x22252a, 0.4), 0, 1.25, 0.18, 0.07);

  let state = 'off';
  function setState(s) {
    state = s;
    for (const name of Object.keys(lenses)) {
      const L = lenses[name];
      const active = name === s;
      L.lensMat.emissiveIntensity = active ? 2.8 : 0.04;
      L.lensMat.color.setHex(active ? L.color : 0x222222);
      L.glow.visible = active;
    }
    // peatón: verde para cruzar cuando los coches tienen rojo
    pedMat.emissive.setHex(s === 'red' ? 0xffffff : 0xff7a1e);
    pedMat.emissiveIntensity = s === 'off' ? 0.05 : 0.9;
  }
  setState('red');
  group.userData.getState = () => state;
  return { group, setState };
}

// =====================================================================
// BANCA — listones de madera, laterales de hierro fundido con apoyabrazos.
// Mira a +Z (respaldo en -Z). ~1.9 m de largo.
// =====================================================================
export function createBench() {
  const group = new THREE.Group();
  const wood = mat(0x9a6a42, 0.85);
  const woodDark = mat(0x7d5533, 0.9);
  const iron = mat(0x2e3a34, 0.5, 0.6);
  // listones del asiento (con huecos) y del respaldo inclinado
  for (let i = 0; i < 4; i++) {
    box(group, i % 2 ? woodDark : wood, 0, 0.46, -0.18 + i * 0.13, 1.9, 0.045, 0.105, true);
  }
  const back = new THREE.Group();
  back.position.set(0, 0.5, -0.26);
  back.rotation.x = -0.16;
  group.add(back);
  for (let i = 0; i < 3; i++) {
    box(back, i % 2 ? wood : woodDark, 0, 0.14 + i * 0.17, 0, 1.9, 0.12, 0.04, true);
  }
  box(back, woodDark, 0, 0.56, -0.01, 1.94, 0.07, 0.06, true); // listón superior grueso
  // laterales de hierro: patas, apoyabrazos curvo y soporte del respaldo
  for (const s of [-1, 1]) {
    const x = 0.88 * s;
    box(group, iron, x, 0.22, 0.24, 0.07, 0.45, 0.09, true);   // pata delantera
    box(group, iron, x, 0.22, -0.24, 0.07, 0.45, 0.09, true);  // pata trasera
    box(group, iron, x, 0.03, 0, 0.09, 0.06, 0.62);            // pie corrido
    const armMesh = new THREE.Mesh(
      geo('benchArm', () => new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.98, -0.34), new THREE.Vector3(0, 0.72, -0.28),
        new THREE.Vector3(0, 0.68, 0.05), new THREE.Vector3(0, 0.6, 0.3),
        new THREE.Vector3(0, 0.46, 0.28)]), 14, 0.035, 8)), iron);
    armMesh.position.x = x;
    armMesh.castShadow = true;
    group.add(armMesh);
    limb(group, iron, x, 0.45, -0.24, x, 1.0, -0.36, 0.06);    // soporte respaldo
    // tornillos de los listones
    for (let i = 0; i < 4; i++) sphLow(group, mat(0xb9c2c9, 0.3, 0.9), x, 0.49, -0.18 + i * 0.13, 0.035);
  }
  // travesaño bajo el asiento
  box(group, iron, 0, 0.38, 0, 1.76, 0.05, 0.05);
  // V2 destruible: listones, respaldo y laterales salen despedidos.
  const bk = makeBreakable(group, {
    seed: 23,
    collider: { minX: -0.95, maxX: 0.95, minZ: -0.35, maxZ: 0.35, height: 0.6 },
  });
  for (const c of [...group.children]) {
    bk.addFlyer(c, {
      restY: c.position.y > 0.4 ? 0.09 : 0.05,
      velScale: 0.6, up: 1.8, spread: 1.2, spin: 4.5,
    });
  }
  return {
    group, breakApart: bk.breakApart, update: bk.update, collider: bk.collider,
    get broken() { return bk.broken; },
  };
}

// =====================================================================
// HIDRANTE — cuerpo rojo, cúpula, bocas laterales con tapas y cadenas,
// tuerca superior pentagonal y brida con tornillos.
// =====================================================================
export function createHydrant() {
  const group = new THREE.Group();
  const red = mat(0xc22e24, 0.45, 0.25);
  const redDark = mat(0x9c211a, 0.5, 0.25);
  const silver = mat(0xb9c2c9, 0.3, 0.9);
  cyl(group, redDark, 0, 0.05, 0, 0.46, 0.1, 0.46, true);              // brida base
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    cyl(group, silver, Math.cos(a) * 0.18, 0.12, Math.sin(a) * 0.18, 0.05, 0.06);
  }
  const bodyMesh = add(group, geo('hydBody', () => new THREE.CylinderGeometry(0.155, 0.19, 0.52, 16)),
    red, 0, 0.36, 0, 1, 1, 1, true);
  bodyMesh.castShadow = true;
  cyl(group, redDark, 0, 0.6, 0, 0.37, 0.07, 0.37);                     // anillo superior
  sph(group, red, 0, 0.66, 0, 0.34, 0.26, 0.34, true);                  // cúpula
  cyl(group, mat(0xf2b234, 0.5, 0.3), 0, 0.78, 0, 0.16, 0.08);         // caperuza amarilla
  const nut = add(group, geo('hydNut', () => new THREE.CylinderGeometry(0.055, 0.055, 0.09, 5)),
    silver, 0, 0.86, 0);
  nut.rotation.y = 0.4;
  // bocas: frontal grande (+Z) y dos laterales, con tapa, tuerca y cadena
  function nozzle(angle, y, r, len) {
    const g = new THREE.Group();
    g.position.set(Math.sin(angle) * 0.14, y, Math.cos(angle) * 0.14);
    g.rotation.y = angle;
    group.add(g);
    const tube = cyl(g, red, 0, 0, len / 2, r * 2, len);
    tube.rotation.x = Math.PI / 2;
    const cap = cyl(g, redDark, 0, 0, len + 0.03, r * 2.25, 0.07);
    cap.rotation.x = Math.PI / 2;
    const capNut = add(g, geo('hydNut', () => new THREE.CylinderGeometry(0.055, 0.055, 0.09, 5)),
      silver, 0, 0, len + 0.09);
    capNut.rotation.x = Math.PI / 2;
    capNut.scale.setScalar(r / 0.09);
    // cadena de eslabones desde la tapa hasta el cuerpo
    for (let i = 0; i < 5; i++) {
      const f = i / 4;
      const link = add(g, geo('chainLink', () => new THREE.TorusGeometry(0.028, 0.008, 6, 10)),
        silver, r * 0.8, -Math.sin(f * Math.PI) * 0.09 - f * 0.05, len - f * (len + 0.02));
      link.rotation.y = i % 2 ? Math.PI / 2 : 0;
    }
  }
  nozzle(0, 0.42, 0.105, 0.16);          // frontal
  nozzle(Math.PI / 2, 0.5, 0.075, 0.13); // lateral
  nozzle(-Math.PI / 2, 0.5, 0.075, 0.13);
  // V2 destruible: el cuerpo salta y la base escupe un chorro de agua
  // (cono transparente + partículas + charco), animado en update /
  // group.userData.update(t). Las partículas nacen solo al romperse.
  const upper = wrapUpper(group, 0.16, 0.18);
  cyl(group, redDark, 0, 0.14, 0, 0.34, 0.16, 0.34, true); // muñón que queda
  const bk = makeBreakable(group, {
    seed: 37,
    collider: { minX: -0.24, maxX: 0.24, minZ: -0.24, maxZ: 0.24, height: 0.9 },
  });
  bk.addFlyer(upper, { restY: 0.2, velScale: 0.8, up: 2.8, spread: 0.7, spin: 6 });
  for (const c of [...upper.children]) { // las bocas se arrancan aparte
    if (c.isGroup) bk.addFlyer(c, { restY: 0.09, velScale: 1.05, up: 2.2, spread: 1.3, spin: 8 });
  }
  let water = null;
  function makeWater() {
    const g = new THREE.Group();
    g.position.y = 0.2;
    group.add(g);
    const jetMat = new THREE.MeshBasicMaterial({
      color: 0x9fdcff, transparent: true, opacity: 0.3,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const jet = add(g, unitCone(), jetMat, 0, 1.65, 0, 0.62, 3.3, 0.62);
    const core = add(g, unitCone(), new THREE.MeshBasicMaterial({
      color: 0xe8f7ff, transparent: true, opacity: 0.45,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }), 0, 1.45, 0, 0.3, 2.9, 0.3);
    const crown = sphLow(g, jetMat, 0, 3.25, 0, 1.15, 0.55, 1.15);
    const puddle = cyl(group, new THREE.MeshBasicMaterial({
      color: 0x3a7bd5, transparent: true, opacity: 0.35, depthWrite: false,
    }), 0, 0.02, 0, 0.4, 0.02, 0.4);
    const N = 150;
    const pos = new Float32Array(N * 3);
    const vel = new Float32Array(N * 3);
    const wrng = mulberry32(99);
    function respawn(i, randomAge) {
      const a = wrng() * Math.PI * 2, r = wrng() * 0.09;
      pos[i * 3] = Math.cos(a) * r; pos[i * 3 + 1] = 0; pos[i * 3 + 2] = Math.sin(a) * r;
      const spread = 0.25 + wrng() * 1.15;
      vel[i * 3] = Math.cos(a) * spread;
      vel[i * 3 + 1] = 6.2 + wrng() * 3.2;
      vel[i * 3 + 2] = Math.sin(a) * spread;
      if (randomAge) { // precargar el chorro ya formado
        const age = wrng() * 0.85;
        pos[i * 3] += vel[i * 3] * age;
        pos[i * 3 + 1] += vel[i * 3 + 1] * age - 6 * age * age;
        pos[i * 3 + 2] += vel[i * 3 + 2] * age;
        vel[i * 3 + 1] -= 12 * age;
      }
    }
    for (let i = 0; i < N; i++) respawn(i, true);
    const pgeo = new THREE.BufferGeometry();
    pgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const points = new THREE.Points(pgeo, new THREE.PointsMaterial({
      color: 0xbfe9ff, size: 0.07, transparent: true, opacity: 0.85, depthWrite: false,
    }));
    points.frustumCulled = false;
    g.add(points);
    return { g, jet, core, crown, puddle, pos, vel, pgeo, respawn, N };
  }
  bk.setOnBreak(() => { if (!water) water = makeWater(); });
  bk.setExtraUpdate((dt, time) => {
    if (!water) return;
    const pulse = 1 + 0.13 * Math.sin(time * 17) + 0.06 * Math.sin(time * 29);
    water.jet.scale.set(0.62 * pulse, 3.3, 0.62 * pulse);
    water.core.scale.set(0.3 * (2 - pulse), 2.9, 0.3 * (2 - pulse));
    water.crown.scale.set(1.15 * pulse, 0.55, 1.15 * pulse);
    water.g.rotation.y += dt * 2.4;
    const target = 3.4;
    const cur = water.puddle.scale.x;
    const next = cur + (target - cur) * Math.min(1, dt * 0.7);
    water.puddle.scale.set(next, 0.02, next);
    for (let i = 0; i < water.N; i++) {
      water.vel[i * 3 + 1] -= 12 * dt;
      water.pos[i * 3] += water.vel[i * 3] * dt;
      water.pos[i * 3 + 1] += water.vel[i * 3 + 1] * dt;
      water.pos[i * 3 + 2] += water.vel[i * 3 + 2] * dt;
      if (water.pos[i * 3 + 1] < -0.16) water.respawn(i, false);
    }
    water.pgeo.attributes.position.needsUpdate = true;
  });
  return {
    group, breakApart: bk.breakApart, update: bk.update, collider: bk.collider,
    get broken() { return bk.broken; },
    get waterActive() { return !!water; },
  };
}

// =====================================================================
// LETRERO — poste metálico y placa con texto (canvas), borde blanco.
// createSign(text, color): color = fondo de la placa (hex o CSS).
// =====================================================================
export function createSign(text = 'CHATO CITY', color = 0x1d6fb8) {
  const group = new THREE.Group();
  const poleMat = mat(0x8a939c, 0.4, 0.8);
  cyl(group, mat(0x6b747d, 0.5, 0.7), 0, 0.06, 0, 0.4, 0.12, 0.4, true);
  cyl(group, poleMat, 0, 1.5, 0, 0.09, 3, 0.09, true);
  const label = String(text);
  const w = clamp(0.55 + label.length * 0.16, 1.1, 3.2);
  let faceMat;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = 512; c.height = Math.round(512 * 0.62 / w);
    const ctx = c.getContext('2d');
    const bg = typeof color === 'number' ? `#${color.toString(16).padStart(6, '0')}` : color;
    ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 14;
    ctx.strokeRect(10, 10, c.width - 20, c.height - 20);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    let fontSize = c.height * 0.52;
    ctx.font = `bold ${fontSize}px Arial, sans-serif`;
    while (ctx.measureText(label).width > c.width - 70 && fontSize > 18) {
      fontSize -= 4; ctx.font = `bold ${fontSize}px Arial, sans-serif`;
    }
    ctx.fillText(label, c.width / 2, c.height / 2 + 2);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    tex.colorSpace = THREE.SRGBColorSpace;
    faceMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 });
  } else {
    faceMat = mat(color, 0.55);
  }
  const edge = mat(0xd8dde2, 0.4, 0.6);
  const back = mat(0x9aa3ad, 0.5, 0.6);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(w, 0.62, 0.05),
    [edge, edge, edge, edge, faceMat, back]);
  plate.position.set(0, 2.75, 0);
  plate.castShadow = true;
  group.add(plate);
  for (const sx of [-0.35, 0.35]) sphLow(group, poleMat, sx * w * 0.5, 2.75, 0.035, 0.045); // tornillos
  return { group };
}

// =====================================================================
// MONTAÑA — cono irregular desplazado con ruido trigonométrico (sin
// costura), colores por vértice: prado abajo, roca en pendiente, nieve
// en la cima. createMountain(seed, radius, height) -> {group}
// =====================================================================
export function createMountain(seed = 1, radius = 200, height = 150, _depth = 0) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  // fases del ruido (deterministas por semilla, continuas en el ángulo)
  const ph = Array.from({ length: 8 }, () => rng() * Math.PI * 2);
  const snowLine = 0.55 + rng() * 0.18;
  const geoM = new THREE.ConeGeometry(radius, height, 56, 12, false);
  const pos = geoM.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const yn = clamp((v.y + height / 2) / height, 0, 1); // 0 base, 1 cima
    const ang = Math.atan2(v.z, v.x);
    // crestas radiales: varias frecuencias angulares, más fuertes abajo
    const ridge =
      Math.sin(ang * 3 + ph[0]) * 0.16 +
      Math.sin(ang * 5 + ph[1] + yn * 2.2) * 0.11 +
      Math.sin(ang * 9 + ph[2] - yn * 3.5) * 0.07 +
      Math.sin(ang * 17 + ph[3]) * 0.035;
    const radial = 1 + ridge * (1 - yn * 0.55) * Math.sin(Math.min(1, yn * 3) * Math.PI * 0.5 + 0.2);
    v.x *= radial; v.z *= radial;
    if (yn > 0.02 && yn < 0.98) {
      v.y += (Math.sin(ang * 7 + ph[4]) * 0.5 + Math.sin(ang * 13 + ph[5]) * 0.5)
        * height * 0.018 * Math.sin(yn * Math.PI);
    }
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  const flat = geoM.toNonIndexed();
  flat.computeVertexNormals();
  // color por cara según altura y pendiente
  const fpos = flat.attributes.position;
  const fnorm = flat.attributes.normal;
  const colors = new Float32Array(fpos.count * 3);
  const cGrass = new THREE.Color(0x4a7a3d), cForest = new THREE.Color(0x2f5c33);
  const cRock = new THREE.Color(0x7a7268), cRockDark = new THREE.Color(0x57504a);
  const cSnow = new THREE.Color(0xf4f8fc);
  const tmp = new THREE.Color();
  for (let i = 0; i < fpos.count; i += 3) {
    const cy = (fpos.getY(i) + fpos.getY(i + 1) + fpos.getY(i + 2)) / 3;
    const yn = clamp((cy + height / 2) / height, 0, 1);
    const slope = 1 - Math.abs(fnorm.getY(i)); // 0 plano, 1 vertical
    const cx = fpos.getX(i), cz = fpos.getZ(i);
    const jitter = 0.92 + 0.16 * (0.5 + 0.5 * Math.sin(cx * 0.11 + cz * 0.13 + ph[6]));
    if (yn > snowLine + slope * 0.12) tmp.copy(cSnow);
    else if (slope > 0.42 || yn > 0.42) tmp.copy(cRock).lerp(cRockDark, clamp(slope, 0, 1));
    else tmp.copy(cGrass).lerp(cForest, clamp(yn * 2.2, 0, 1));
    // transición suave a nieve
    const snowBlend = clamp((yn - (snowLine - 0.07)) / 0.14, 0, 1) * clamp(1 - slope * 1.4, 0, 1);
    if (snowBlend > 0 && yn <= snowLine + slope * 0.12) tmp.lerp(cSnow, snowBlend * 0.85);
    tmp.multiplyScalar(jitter);
    for (let j = 0; j < 3; j++) {
      colors[(i + j) * 3] = tmp.r; colors[(i + j) * 3 + 1] = tmp.g; colors[(i + j) * 3 + 2] = tmp.b;
    }
  }
  flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(flat, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, flatShading: true,
  }));
  mesh.position.y = height / 2 - 2;
  group.add(mesh);
  // contrafuerte secundario para romper la silueta de cono perfecto
  if (_depth < 1 && rng() < 0.75) {
    const a = rng() * Math.PI * 2;
    const sub = createMountain(seed * 31 + 7, radius * (0.38 + rng() * 0.2), height * (0.4 + rng() * 0.25), _depth + 1);
    sub.group.position.set(Math.cos(a) * radius * 0.72, 0, Math.sin(a) * radius * 0.72);
    group.add(sub.group);
  }
  return { group };
}

// =====================================================================
// NUBE — racimo de esferas achatadas, material suave semitransparente.
// =====================================================================
const cloudMat = new THREE.MeshStandardMaterial({
  color: 0xffffff, roughness: 1, transparent: true, opacity: 0.82,
  depthWrite: false, emissive: 0x8899aa, emissiveIntensity: 0.12,
});
export function createCloud(seed = 1) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  const puffs = 8 + Math.floor(rng() * 6);
  const width = 26 + rng() * 30;
  for (let i = 0; i < puffs; i++) {
    const f = puffs === 1 ? 0.5 : i / (puffs - 1);
    const x = (f - 0.5) * width + (rng() - 0.5) * 6;
    const arch = Math.sin(f * Math.PI);                 // más alta en el centro
    const r = (5 + arch * 7) * (0.75 + rng() * 0.5);
    const puff = add(group, unitSphereLow(), cloudMat,
      x, arch * 3.5 + (rng() - 0.5) * 2.5, (rng() - 0.5) * width * 0.32,
      r * 2, r * 1.05, r * 1.5);
    puff.castShadow = false;
    puff.receiveShadow = false;
  }
  // base plana típica de cúmulo
  const base = add(group, unitSphereLow(), cloudMat, 0, -2.2, 0, width * 0.95, 5, width * 0.42);
  base.castShadow = false;
  group.rotation.y = rng() * Math.PI * 2;
  return { group };
}

// =====================================================================
// Extras urbanos (no exigidos por la spec, útiles para poblar la ciudad)
// =====================================================================
// Papelera cilíndrica con listones, aro superior y bolsa interior.
export function createTrashCan(seed = 1) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  const bodyMat = mat([0x2e6b46, 0x37404a, 0x7a4a21][Math.floor(rng() * 3)], 0.6, 0.4);
  cyl(group, mat(0x22252a, 0.7), 0, 0.04, 0, 0.52, 0.08, 0.52, true);
  cyl(group, bodyMat, 0, 0.42, 0, 0.56, 0.72, 0.56, true);
  for (let i = 0; i < 10; i++) { // listones verticales
    const a = (i / 10) * Math.PI * 2;
    const slat = box(group, bodyMat, Math.cos(a) * 0.29, 0.42, Math.sin(a) * 0.29, 0.05, 0.7, 0.03);
    slat.rotation.y = -a;
  }
  const rim = add(group, geo('trashRim', () => new THREE.TorusGeometry(0.28, 0.035, 8, 20)),
    mat(0x22252a, 0.5, 0.5), 0, 0.79, 0);
  rim.rotation.x = Math.PI / 2;
  cyl(group, mat(0x181a1e, 1), 0, 0.76, 0, 0.5, 0.06); // bolsa oscura interior
  sphLow(group, mat(0xf2f2f2, 0.9), 0.12, 0.82, 0.05, 0.16, 0.12, 0.16); // papel arrugado
  return { group };
}

// Contenedor de basura grande con tapas, nervaduras, ruedas y rótulo.
export function createDumpster(seed = 1) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  const bodyMat = mat([0x2e6b46, 0x3a5a8c, 0x6b5136, 0x37404a][Math.floor(rng() * 4)], 0.65, 0.35);
  const darkMetal = mat(0x22252a, 0.6, 0.5);
  box(group, bodyMat, 0, 0.72, 0, 2.1, 1.15, 1.1, true);                 // cuba
  for (let i = 0; i < 6; i++) box(group, bodyMat, -0.88 + i * 0.35, 0.72, 0.56, 0.09, 1.05, 0.04); // nervaduras
  box(group, darkMetal, 0, 1.32, 0, 2.16, 0.07, 1.16);                   // borde superior
  for (const s of [-1, 1]) { // dos tapas con bisagra y asa
    const lid = box(group, bodyMat, 0.53 * s, 1.4, -0.04, 1.02, 0.06, 1.05, true);
    lid.rotation.x = 0.04;
    box(group, darkMetal, 0.53 * s, 1.46, 0.42, 0.5, 0.04, 0.07);
    for (let i = 0; i < 4; i++) box(group, darkMetal, 0.53 * s - 0.36 + i * 0.24, 1.44, -0.04, 0.05, 0.03, 0.95);
  }
  for (const sx of [-0.85, 0.85]) for (const sz of [-0.4, 0.4]) {        // ruedas
    const wheel = cyl(group, darkMetal, sx, 0.14, sz, 0.28, 0.09);
    wheel.rotation.z = Math.PI / 2;
    cyl(group, mat(0x9aa3ad, 0.35, 0.9), sx, 0.14, sz, 0.1, 0.11).rotation.z = Math.PI / 2;
  }
  box(group, mat(0xf2f2f2, 0.8), 0, 0.85, 0.585, 0.7, 0.32, 0.015);      // rótulo
  box(group, mat(0xc22e24, 0.8), 0, 0.92, 0.595, 0.6, 0.09, 0.01);
  box(group, darkMetal, 0, 0.66, 0.595, 0.5, 0.05, 0.01);
  // bolsas de basura junto al contenedor
  for (let i = 0; i < 2; i++) {
    const bag = sph(group, mat(0x1c1e22, 0.55), 1.35 + rng() * 0.3, 0.3, -0.3 + i * 0.55, 0.62, 0.66, 0.62, true);
    bag.rotation.y = rng() * 3;
    cone(group, mat(0x1c1e22, 0.55), bag.position.x, 0.68, bag.position.z, 0.18, 0.2);
  }
  return { group };
}

// =====================================================================
// V2 — CAJA, BARRIL Y VALLA destruibles.
// Todos: {group, breakApart(impulse), broken, update(dt), collider}
// y group.userData.update(t) / userData.breakApart / userData.broken.
// =====================================================================

// Caja de madera ~0.72 m: listones por cara, esquineros, tapa y
// diagonal. Al romperse cada listón sale despedido.
export function createCrate(seed = 1) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  const S = 0.72, H = S / 2;
  const wood = mat(0xb0824f, 0.9);
  const woodDark = mat(0x8f6538, 0.95);
  const inner = box(group, mat(0x6e4f2c, 1), 0, H, 0, S - 0.1, S - 0.08, S - 0.1, true);
  inner.visible = true;
  const pieces = [inner];
  // caras: 3 listones horizontales por lado
  for (let side = 0; side < 4; side++) {
    const a = side * Math.PI / 2;
    const dx = Math.sin(a), dz = Math.cos(a);
    for (let i = 0; i < 3; i++) {
      const y = 0.13 + i * 0.23;
      const plank = box(group, i % 2 ? woodDark : wood,
        dx * (H - 0.02), y, dz * (H - 0.02),
        side % 2 ? 0.045 : S, 0.19, side % 2 ? S : 0.045, true);
      pieces.push(plank);
    }
  }
  // esquineros verticales
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    pieces.push(box(group, woodDark, sx * (H - 0.035), H, sz * (H - 0.035),
      0.09, S + 0.02, 0.09, true));
  }
  // tapa: 3 listones + marco
  for (let i = 0; i < 3; i++) {
    pieces.push(box(group, i % 2 ? wood : woodDark, 0, S + 0.015, -0.24 + i * 0.24,
      S, 0.045, 0.21, true));
  }
  // diagonal frontal y sello oscuro (estarcido)
  const diag = box(group, woodDark, 0, H, H + 0.005, 0.13, S * 1.28, 0.03, true);
  diag.rotation.z = Math.PI / 4;
  pieces.push(diag);
  const stamp = box(group, mat(0x4a3826, 1), 0, H, H + 0.028, 0.3, 0.2, 0.012);
  pieces.push(stamp);
  void rng;
  const bk = makeBreakable(group, {
    seed,
    collider: { minX: -H, maxX: H, minZ: -H, maxZ: H, height: S },
  });
  for (const p of pieces) {
    bk.addFlyer(p, { restY: 0.06, velScale: 0.62, up: 2.0, spread: 1.5, spin: 6 });
  }
  return {
    group, breakApart: bk.breakApart, update: bk.update, collider: bk.collider,
    radius: H * 1.2, height: S,
    get broken() { return bk.broken; },
  };
}

// Barril metálico 0.9 m. createBarrel(explosive) o ({explosive, color}).
// El explosivo es rojo con banda de peligro; breakApart lo vuelca y
// le arranca la tapa (la explosión la gestiona main: userData.explosive).
export function createBarrel(explosive = false) {
  const opts = (explosive && typeof explosive === 'object') ? explosive : { explosive: !!explosive };
  const isExplosive = !!opts.explosive;
  const group = new THREE.Group();
  const bodyColor = opts.color ?? (isExplosive ? 0xc22e24 : 0x2f6fb2);
  const bodyMat = mat(bodyColor, 0.45, 0.45);
  const darkMat = mat(0x2b3038, 0.5, 0.6);
  // cuerpo en pivote de base para volcarse entero
  const upper = new THREE.Group();
  upper.position.y = 0.02;
  group.add(upper);
  const bodyMesh = add(upper, geo('barrelBody', () =>
    new THREE.CylinderGeometry(0.3, 0.3, 0.9, 20)), bodyMat, 0, 0.45, 0, 1, 1, 1, true);
  bodyMesh.castShadow = true;
  for (const y of [0.22, 0.45, 0.68]) { // nervaduras
    const rib = add(upper, geo('barrelRib', () => new THREE.TorusGeometry(0.305, 0.022, 8, 24)),
      bodyMat, 0, y, 0);
    rib.rotation.x = Math.PI / 2;
  }
  cyl(upper, darkMat, 0, 0.03, 0, 0.62, 0.06, 0.62, true); // base
  if (isExplosive) {
    cyl(upper, mat(0xf2b234, 0.55), 0, 0.56, 0, 0.615, 0.2, 0.615); // banda peligro
    for (let i = 0; i < 8; i++) { // franjas negras diagonales
      const a = (i / 8) * Math.PI * 2;
      const stripe = box(upper, darkMat, Math.cos(a) * 0.31, 0.56, Math.sin(a) * 0.31,
        0.09, 0.2, 0.02);
      stripe.rotation.y = -a + Math.PI / 2;
      stripe.rotation.z = 0.6;
    }
    // triángulo de aviso frontal
    const tri = cone(upper, mat(0xf2b234, 0.55), 0, 0.32, 0.305, 0.2, 0.18, 0.03);
    tri.rotation.x = 0;
    box(upper, darkMat, 0, 0.32, 0.325, 0.035, 0.1, 0.012);
    sphLow(upper, darkMat, 0, 0.255, 0.325, 0.04);
  } else {
    cyl(upper, mat(0xe8e4da, 0.7), 0, 0.56, 0, 0.615, 0.16, 0.615); // etiqueta
    box(upper, darkMat, 0, 0.58, 0.31, 0.3, 0.05, 0.012);
    box(upper, darkMat, 0, 0.5, 0.31, 0.22, 0.04, 0.012);
  }
  // tapa separable con tapón
  const lid = new THREE.Group();
  lid.position.y = 0.9;
  upper.add(lid);
  cyl(lid, bodyMat, 0, 0.025, 0, 0.6, 0.05, 0.6, true);
  const rim = add(lid, geo('barrelRim', () => new THREE.TorusGeometry(0.29, 0.025, 8, 24)),
    darkMat, 0, 0.05, 0);
  rim.rotation.x = Math.PI / 2;
  cyl(lid, darkMat, 0.17, 0.07, 0.1, 0.11, 0.05); // tapón
  group.userData.explosive = isExplosive;
  const bk = makeBreakable(group, {
    seed: isExplosive ? 53 : 59,
    collider: { minX: -0.31, maxX: 0.31, minZ: -0.31, maxZ: 0.31, height: 0.92 },
  });
  bk.addTipper(upper, { target: 1.45, length: 1.1 });
  bk.addFlyer(lid, { restY: 0.05, velScale: 0.85, up: 3.0, spread: 0.9, spin: 7 });
  return {
    group, breakApart: bk.breakApart, update: bk.update, collider: bk.collider,
    explosive: isExplosive, radius: 0.31, height: 0.92,
    get broken() { return bk.broken; },
  };
}

// Valla de estacas de madera a lo largo de X, ~1.1 m de alto.
// createFence(length). Al romperse vuelan estacas y travesaños.
export function createFence(length = 4) {
  const L = clamp(length || 4, 0.8, 30);
  const group = new THREE.Group();
  const wood = mat(0xa97c50, 0.95);
  const woodDark = mat(0x86603a, 0.95);
  const pieces = [];
  // postes cada ~2 m con caperuza
  const postCount = Math.max(2, Math.round(L / 2) + 1);
  for (let i = 0; i < postCount; i++) {
    const x = -L / 2 + (i / (postCount - 1)) * L;
    const post = new THREE.Group();
    post.position.set(x, 0, -0.05);
    group.add(post);
    box(post, woodDark, 0, 0.58, 0, 0.13, 1.16, 0.13, true);
    cone(post, woodDark, 0, 1.22, 0, 0.2, 0.14, 0.2, true);
    pieces.push(post);
  }
  // travesaños en dos mitades (se parten por el centro)
  for (const y of [0.32, 0.82]) {
    for (const s of [-1, 1]) {
      pieces.push(box(group, woodDark, s * L / 4, y, -0.035, L / 2, 0.09, 0.04, true));
    }
  }
  // estacas con punta
  const spacing = 0.34;
  const count = Math.max(2, Math.floor(L / spacing));
  for (let i = 0; i <= count; i++) {
    const x = -L / 2 + (i / count) * L;
    const picket = new THREE.Group();
    picket.position.set(x, 0, 0.02);
    group.add(picket);
    box(picket, i % 2 ? wood : woodDark, 0, 0.5, 0, 0.15, 1.0, 0.035, true);
    const tip = cone(picket, i % 2 ? wood : woodDark, 0, 1.06, 0, 0.15, 0.13, 0.035, true);
    tip.rotation.y = Math.PI / 4;
    pieces.push(picket);
  }
  const bk = makeBreakable(group, {
    seed: Math.round(L * 10) + 3,
    collider: { minX: -L / 2, maxX: L / 2, minZ: -0.12, maxZ: 0.12, height: 1.1 },
  });
  for (const p of pieces) {
    bk.addFlyer(p, { restY: 0.07, velScale: 0.58, up: 1.7, spread: 1.1, spin: 5 });
  }
  return {
    group, breakApart: bk.breakApart, update: bk.update, collider: bk.collider,
    length: L, height: 1.15,
    get broken() { return bk.broken; },
  };
}
