// Chato City — props y personas (todo procedural, sin assets externos).
// Convenciones (SPEC.md): metros, Y arriba, suelo en y=0, frente hacia +Z.
// Rendimiento Android: geometrías y materiales compartidos vía caché,
// castShadow solo en piezas grandes, sin luces puntuales por prop
// (el brillo nocturno se simula con sprites aditivos compartidos).
import * as THREE from 'three';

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
    map: _glowTex || undefined, color, transparent: true, opacity,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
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

  // ---------------------------------------------------------- animación
  // animate(t, speed): t = tiempo absoluto (s), speed = m/s (0 reposo).
  // La fase se integra con dt interno para que cambiar de velocidad no
  // produzca saltos; en reposo respira y se balancea ligeramente.
  let lastT = null, phase = rng() * Math.PI * 2, blend = 0;
  const phaseOffset = rng() * 10; // respiración desincronizada entre personas
  function animate(t, speed = 0) {
    const dt = lastT === null ? 0 : clamp(t - lastT, 0, 0.1);
    lastT = t;
    const sp = Math.abs(speed);
    const target = clamp(sp / 1.6, 0, 1);                  // 0 reposo -> 1 caminando
    blend += (target - blend) * Math.min(1, dt * 7 + (dt === 0 ? 1 : 0));
    const run = clamp((sp - 3.2) / 4.5, 0, 1);             // 0 andar -> 1 correr
    const freq = lerp(1.55, 2.6, clamp(sp / 8, 0, 1));     // zancadas por segundo
    phase += dt * freq * Math.PI * 2 * Math.max(blend, 0.0001);
    const s = Math.sin(phase), c = Math.cos(phase);
    const swing = lerp(0.55, 0.95, run) * blend;           // amplitud de pierna (rad)
    const armSwing = lerp(0.45, 0.85, run) * blend;

    // Piernas: balanceo opuesto, rodilla flexiona al avanzar la pierna.
    legL.hip.rotation.x = -swing * s;
    legR.hip.rotation.x = swing * s;
    legL.knee.rotation.x = blend * (0.12 + lerp(0.55, 1.25, run) * Math.max(0, Math.sin(phase - 0.7)));
    legR.knee.rotation.x = blend * (0.12 + lerp(0.55, 1.25, run) * Math.max(0, Math.sin(phase + Math.PI - 0.7)));
    legL.foot.rotation.x = blend * 0.35 * Math.sin(phase + 0.9);
    legR.foot.rotation.x = blend * 0.35 * Math.sin(phase + Math.PI + 0.9);

    // Brazos: contrarios a la pierna del mismo lado, codo semiflexionado.
    const breathe = Math.sin(t * 1.7 + phaseOffset);
    armL.shoulder.rotation.x = armSwing * s;
    armR.shoulder.rotation.x = -armSwing * s;
    armL.shoulder.rotation.z = -0.1 - 0.035 * breathe * (1 - blend) - 0.06 * run * blend;
    armR.shoulder.rotation.z = 0.1 + 0.035 * breathe * (1 - blend) + 0.06 * run * blend;
    const elbowBase = lerp(0.18, 1.15, run) * blend + 0.08 * (1 - blend);
    armL.elbow.rotation.x = -elbowBase - 0.25 * blend * Math.max(0, s);
    armR.elbow.rotation.x = -elbowBase - 0.25 * blend * Math.max(0, -s);

    // Cuerpo: rebote vertical (2 por zancada), inclinación al correr,
    // rotación de hombros/cadera contraria y respiración en reposo.
    body.position.y = blend * Math.abs(c) * lerp(0.03, 0.075, run)
      + (1 - blend) * 0.006 * breathe;
    body.rotation.x = blend * lerp(0.04, 0.22, run);
    torso.rotation.y = blend * 0.16 * s;
    torso.rotation.z = blend * 0.045 * c;
    chest.scale.set(1 + 0.02 * breathe * (1 - blend), 1, 1 + 0.035 * breathe * (1 - blend));
    head.rotation.x = -blend * lerp(0.02, 0.14, run) + (1 - blend) * 0.03 * Math.sin(t * 0.9 + phaseOffset);
    head.rotation.y = (1 - blend) * 0.22 * Math.sin(t * 0.45 + phaseOffset * 1.7); // mira alrededor parado
  }
  animate(0, 0);
  return { group, animate, height };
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
  return { group, radius };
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
    on = !!v;
    lensMat.emissiveIntensity = on ? 2.6 : 0;
    lensMat.color.setHex(on ? 0xfff6da : 0xcfd4d9);
    glow.visible = on;
  }
  group.userData.isOn = () => on;
  return { group, setOn };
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
  return { group };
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
  return { group };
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
