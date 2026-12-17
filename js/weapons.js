// Chato City V2 — armas y efectos de combate (todo procedural, sin assets).
// Convenciones (SPEC.md): metros, Y arriba, frente/cañón hacia +Z.
// Origen de cada arma = empuñadura (donde va la mano derecha); el cañón
// apunta a +Z para que main la cuelgue de la mano con pose de apuntado.
// Rendimiento Android: geometrías unidad compartidas escaladas por mesh,
// materiales compartidos entre instancias, sin luces dinámicas salvo una
// PointLight breve en la explosión (desactivable con { light:false }).
// El sonido lo hace main con WebAudio; aquí solo modelos y efectos visuales.
import * as THREE from '../lib/three.module.js';

export const WEAPON_TYPES = ['fists', 'bat', 'pistol', 'shotgun', 'rifle'];

// ------------------------------------------------------------------ stats
// damage = daño por impacto/pellet; range = alcance útil en metros;
// fireRate = disparos por segundo; spread = dispersión en radianes (cono);
// recoil = impulso angular aprox. en radianes para el kick de cámara/arma.
const STATS = {
  fists:   { damage: 8,  range: 1.6, fireRate: 2.5, pellets: 1, spread: 0,     automatic: false, recoil: 0.01 },
  bat:     { damage: 28, range: 1.9, fireRate: 1.4, pellets: 1, spread: 0,     automatic: false, recoil: 0.05 },
  pistol:  { damage: 18, range: 60,  fireRate: 5,   pellets: 1, spread: 0.012, automatic: false, recoil: 0.06 },
  shotgun: { damage: 12, range: 35,  fireRate: 1.1, pellets: 8, spread: 0.09,  automatic: false, recoil: 0.16 },
  rifle:   { damage: 16, range: 120, fireRate: 9,   pellets: 1, spread: 0.02,  automatic: true,  recoil: 0.045 },
};

// ------------------------------------------------- geometrías compartidas
// Unidad escalada por mesh: una sola geometría por forma para todo el módulo.
const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 14),
  cylLow: new THREE.CylinderGeometry(0.5, 0.5, 1, 9),
  // Cónico: radio superior 0.5, inferior 0.32 (bate, campanas de mira).
  taper: new THREE.CylinderGeometry(0.5, 0.32, 1, 14),
  sph: new THREE.SphereGeometry(0.5, 14, 10),
  cone: new THREE.ConeGeometry(0.5, 1, 12),
  torus: new THREE.TorusGeometry(0.5, 0.035, 8, 32),
};

// Textura canvas de veta de madera (solo en navegador; en Node devuelve null
// y el material cae a color plano, para que el harness pueda importar).
let _woodTex;
function woodTexture() {
  if (_woodTex !== undefined) return _woodTex;
  _woodTex = null;
  try {
    if (typeof document === 'undefined') return _woodTex;
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#b98a52'; g.fillRect(0, 0, 128, 128);
    let s = 1234567;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < 46; i++) {
      const x = rnd() * 128;
      g.strokeStyle = `rgba(${90 + rnd() * 60 | 0},${55 + rnd() * 35 | 0},25,${0.25 + rnd() * 0.4})`;
      g.lineWidth = 0.6 + rnd() * 1.8;
      g.beginPath();
      for (let y = 0; y <= 128; y += 8) {
        const xx = x + Math.sin(y * 0.06 + i) * 3;
        if (y === 0) g.moveTo(xx, y); else g.lineTo(xx, y);
      }
      g.stroke();
    }
    _woodTex = new THREE.CanvasTexture(c);
    _woodTex.colorSpace = THREE.SRGBColorSpace;
    _woodTex.wrapS = _woodTex.wrapT = THREE.RepeatWrapping;
  } catch { _woodTex = null; }
  return _woodTex;
}

// Sprite radial suave compartido para brillos (flash/explosión).
let _glowTex;
function glowTexture() {
  if (_glowTex !== undefined) return _glowTex;
  _glowTex = null;
  try {
    if (typeof document === 'undefined') return _glowTex;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
    _glowTex = new THREE.CanvasTexture(c);
  } catch { _glowTex = null; }
  return _glowTex;
}

// -------------------------------------------------- materiales compartidos
function std(color, roughness, metalness, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
}
let _mats = null;
function mats() {
  if (_mats) return _mats;
  const woodTex = woodTexture();
  _mats = {
    gunmetal: std(0x2b2e33, 0.42, 0.85),
    darkMetal: std(0x17181b, 0.5, 0.8),
    steel: std(0x8a9099, 0.32, 0.9),
    polymer: std(0x23211f, 0.85, 0.05),
    rubber: std(0x111111, 0.95, 0),
    wood: woodTex
      ? std(0xffffff, 0.72, 0, { map: woodTex })
      : std(0xb98a52, 0.72, 0),
    woodDark: std(0x6e4a26, 0.8, 0),
    gripWrap: std(0x3a2c1c, 0.92, 0),
    brass: std(0xc9a24b, 0.35, 0.9),
    shellRed: std(0xb3231b, 0.55, 0.1),
    hole: std(0x050505, 1, 0),
    lens: std(0x1b3a4d, 0.12, 0.4, { emissive: 0x0d2c3d, emissiveIntensity: 0.7 }),
    redDot: std(0x330000, 0.4, 0, { emissive: 0xff2211, emissiveIntensity: 1.6 }),
    tape: std(0x20242c, 0.9, 0),
  };
  return _mats;
}

// ------------------------------------------------------- helpers de piezas
function mesh(parent, geo, material, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  m.rotation.set(rx, ry, rz);
  parent.add(m);
  return m;
}
const box = (p, m, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) =>
  mesh(p, GEO.box, m, x, y, z, w, h, d, rx, ry, rz);
// Cilindro con eje en Z (cañones): rotar X 90° lleva +Y a +Z.
const cylZ = (p, m, diam, len, x, y, z, low = false) =>
  mesh(p, low ? GEO.cylLow : GEO.cyl, m, x, y, z, diam, len, diam, Math.PI / 2);
const cylY = (p, m, diam, len, x, y, z, low = false) =>
  mesh(p, low ? GEO.cylLow : GEO.cyl, m, x, y, z, diam, len, diam);
const cylX = (p, m, diam, len, x, y, z, low = false) =>
  mesh(p, low ? GEO.cylLow : GEO.cyl, m, x, y, z, diam, len, diam, 0, 0, Math.PI / 2);
// Cónico con la parte gruesa (radio sup.) hacia +Z.
const taperZ = (p, m, diam, len, x, y, z) =>
  mesh(p, GEO.taper, m, x, y, z, diam, len, diam, Math.PI / 2);
const sph = (p, m, dx, dy, dz, x, y, z) => mesh(p, GEO.sph, m, x, y, z, dx, dy, dz);

// Gatillo + guardamonte genérico bajo el cajón de mecanismos.
function triggerGroup(p, M, z, y) {
  box(p, M.darkMetal, 0.012, 0.01, 0.085, 0, y - 0.038, z);               // base guardamonte
  box(p, M.darkMetal, 0.012, 0.045, 0.01, 0, y - 0.018, z + 0.042, 0.35); // frente inclinado
  box(p, M.steel, 0.008, 0.04, 0.012, 0, y - 0.016, z - 0.008, 0.3);      // gatillo
}

// ------------------------------------------------------------- modelos
function buildBat(M) {
  const g = new THREE.Group();
  // Mango (z 0..0.24) con cinta y pomo; barril cónico hasta z≈0.86.
  taperZ(g, M.wood, 0.078, 0.86, 0, 0, 0.43);
  cylZ(g, M.gripWrap, 0.04, 0.24, 0, 0, 0.12);                    // cinta del mango
  for (let i = 0; i < 5; i++) cylZ(g, M.tape, 0.043, 0.008, 0, 0, 0.035 + i * 0.045, true);
  cylZ(g, M.woodDark, 0.058, 0.018, 0, 0, 0.006);                 // pomo (knob)
  sph(g, M.wood, 0.078, 0.078, 0.03, 0, 0, 0.855);                // extremo redondeado
  cylZ(g, M.woodDark, 0.0805, 0.012, 0, 0, 0.62, true);           // anillos decorativos
  cylZ(g, M.woodDark, 0.0815, 0.012, 0, 0, 0.78, true);
  cylZ(g, M.tape, 0.055, 0.05, 0, 0, 0.30, true);                 // banda de marca
  return { group: g, muzzlePos: [0, 0, 0.88] };
}

function buildPistol(M) {
  const g = new THREE.Group();
  const y = 0.055; // línea del cañón sobre la mano
  // Corredera y armazón.
  box(g, M.gunmetal, 0.032, 0.034, 0.20, 0, y, 0.055);
  box(g, M.gunmetal, 0.028, 0.012, 0.20, 0, y + 0.022, 0.055);    // lomo redondeado (aprox.)
  box(g, M.darkMetal, 0.03, 0.026, 0.17, 0, y - 0.03, 0.045);     // armazón
  box(g, M.hole, 0.034, 0.016, 0.045, 0, y + 0.004, 0.085);       // ventana de expulsión
  cylZ(g, M.steel, 0.02, 0.03, 0, y, 0.16);                       // boca del cañón
  cylZ(g, M.hole, 0.011, 0.004, 0, y, 0.176, true);               // ánima
  // Estrías traseras de la corredera.
  for (let i = 0; i < 4; i++) {
    const z = -0.038 + i * 0.011;
    box(g, M.darkMetal, 0.004, 0.026, 0.005, 0.017, y, z, 0, 0, 0.2);
    box(g, M.darkMetal, 0.004, 0.026, 0.005, -0.017, y, z, 0, 0, -0.2);
  }
  // Miras: alza trasera con dos postes y punto de mira con fibra roja.
  box(g, M.darkMetal, 0.008, 0.014, 0.01, 0.009, y + 0.032, -0.04);
  box(g, M.darkMetal, 0.008, 0.014, 0.01, -0.009, y + 0.032, -0.04);
  box(g, M.darkMetal, 0.006, 0.016, 0.008, 0, y + 0.033, 0.145);
  sph(g, M.redDot, 0.007, 0.007, 0.007, 0, y + 0.038, 0.145);
  box(g, M.steel, 0.01, 0.02, 0.012, 0, y - 0.005, -0.052, 0.5);  // martillo
  box(g, M.steel, 0.006, 0.008, 0.03, 0.018, y - 0.018, 0.02);    // retenida corredera
  // Raíl inferior con ranuras.
  for (let i = 0; i < 3; i++) box(g, M.darkMetal, 0.026, 0.008, 0.008, 0, y - 0.047, 0.09 + i * 0.022);
  triggerGroup(g, M, 0.055, y - 0.04);
  // Empuñadura inclinada (base hacia atrás, -Z) con cachas y cargador.
  const grip = new THREE.Group();
  grip.position.set(0, y - 0.045, 0.005);
  grip.rotation.x = 0.24;
  g.add(grip);
  box(grip, M.polymer, 0.03, 0.115, 0.045, 0, -0.055, 0);
  box(grip, M.rubber, 0.034, 0.09, 0.04, 0, -0.055, -0.004);      // cacha texturizada
  for (let i = 0; i < 3; i++) box(grip, M.polymer, 0.036, 0.006, 0.042, 0, -0.03 - i * 0.028, -0.004);
  box(grip, M.darkMetal, 0.034, 0.014, 0.05, 0, -0.118, 0);       // base del cargador
  box(grip, M.steel, 0.008, 0.012, 0.008, 0.017, -0.012, 0.012);  // botón liberador
  return { group: g, muzzlePos: [0, y, 0.18] };
}

function buildShotgun(M) {
  const g = new THREE.Group();
  const y = 0.07; // línea del cañón
  // Cajón de mecanismos y cañón largo + tubo cargador inferior.
  box(g, M.gunmetal, 0.045, 0.07, 0.24, 0, y - 0.015, 0.02);
  box(g, M.hole, 0.047, 0.03, 0.07, 0, y - 0.005, 0.06);          // ventana expulsión
  cylZ(g, M.darkMetal, 0.034, 0.62, 0, y + 0.012, 0.45);          // cañón
  cylZ(g, M.hole, 0.02, 0.004, 0, y + 0.012, 0.762, true);        // ánima
  cylZ(g, M.steel, 0.038, 0.025, 0, y + 0.012, 0.75);             // choke
  cylZ(g, M.gunmetal, 0.028, 0.52, 0, y - 0.032, 0.40);           // tubo cargador
  cylZ(g, M.darkMetal, 0.032, 0.03, 0, y - 0.032, 0.665);         // tapón
  sph(g, M.brass, 0.011, 0.011, 0.011, 0, y + 0.038, 0.735);      // punto de mira
  box(g, M.darkMetal, 0.01, 0.02, 0.05, 0, y + 0.032, 0.10);      // alza trasera
  // Bomba (guardamanos de madera con nervaduras) sobre el tubo.
  cylZ(g, M.wood, 0.052, 0.19, 0, y - 0.02, 0.42);
  for (let i = 0; i < 6; i++) cylZ(g, M.woodDark, 0.055, 0.01, 0, y - 0.02, 0.345 + i * 0.03, true);
  box(g, M.steel, 0.012, 0.014, 0.16, 0.02, y - 0.045, 0.30);     // varillas de acción
  box(g, M.steel, 0.012, 0.014, 0.16, -0.02, y - 0.045, 0.30);
  // Culata de madera hacia atrás y abajo + cantonera.
  box(g, M.wood, 0.04, 0.075, 0.30, 0, y - 0.055, -0.22, -0.16);
  box(g, M.wood, 0.038, 0.11, 0.09, 0, y - 0.105, -0.345, -0.16);
  box(g, M.rubber, 0.042, 0.125, 0.02, 0, y - 0.115, -0.395, -0.16);
  box(g, M.woodDark, 0.036, 0.07, 0.05, 0, y - 0.085, -0.085, 0.45); // pistolete
  triggerGroup(g, M, -0.01, y - 0.05);
  // Cartuchera lateral con 3 cartuchos rojos.
  for (let i = 0; i < 3; i++) {
    cylY(g, M.shellRed, 0.02, 0.045, 0.032, y - 0.02, -0.045 + i * 0.035, true);
    cylY(g, M.brass, 0.021, 0.012, 0.032, y - 0.048, -0.045 + i * 0.035, true);
  }
  return { group: g, muzzlePos: [0, y + 0.012, 0.77] };
}

function buildRifle(M) {
  const g = new THREE.Group();
  const y = 0.075; // línea del cañón
  // Cajón de mecanismos superior/inferior.
  box(g, M.gunmetal, 0.045, 0.055, 0.30, 0, y - 0.01, 0.03);
  box(g, M.darkMetal, 0.04, 0.05, 0.20, 0, y - 0.055, 0.0);
  box(g, M.hole, 0.047, 0.026, 0.08, 0, y + 0.002, 0.08);         // ventana expulsión
  box(g, M.steel, 0.01, 0.01, 0.035, 0.028, y - 0.03, -0.02);     // selector
  cylX(g, M.darkMetal, 0.016, 0.03, 0.03, y - 0.055, 0.045, true); // botón cargador
  box(g, M.darkMetal, 0.05, 0.014, 0.06, 0, y + 0.012, -0.135);   // palanca de carga
  // Guardamanos con raíles y ranuras de ventilación.
  box(g, M.polymer, 0.052, 0.062, 0.30, 0, y - 0.008, 0.33);
  for (let i = 0; i < 5; i++) {
    const z = 0.22 + i * 0.055;
    box(g, M.hole, 0.054, 0.014, 0.03, 0, y - 0.01, z);           // ranuras laterales
    box(g, M.darkMetal, 0.03, 0.01, 0.014, 0, y + 0.028, z);      // raíl superior
  }
  box(g, M.polymer, 0.034, 0.075, 0.04, 0, y - 0.075, 0.36, 0.18); // empuñadura vertical
  // Cañón + freno de boca con ranuras.
  cylZ(g, M.darkMetal, 0.026, 0.24, 0, y + 0.005, 0.58);
  cylZ(g, M.gunmetal, 0.036, 0.07, 0, y + 0.005, 0.725);
  for (let i = 0; i < 3; i++) box(g, M.hole, 0.038, 0.012, 0.01, 0, y + 0.005, 0.705 + i * 0.02);
  cylZ(g, M.hole, 0.014, 0.004, 0, y + 0.005, 0.762, true);
  // Mira telescópica: tubo, campanas, torretas, lente y monturas.
  const sy = y + 0.075;
  cylZ(g, M.darkMetal, 0.032, 0.20, 0, sy, 0.06);
  taperZ(g, M.darkMetal, 0.052, 0.06, 0, sy, 0.175);              // campana objetivo
  cylZ(g, M.lens, 0.044, 0.004, 0, sy, 0.206, true);              // lente frontal
  mesh(g, GEO.taper, M.rubber, 0, sy, -0.055, 0.042, 0.05, 0.042, -Math.PI / 2); // ocular (grueso hacia -Z)
  cylZ(g, M.hole, 0.03, 0.004, 0, sy, -0.082, true);
  cylY(g, M.gunmetal, 0.03, 0.035, 0, sy + 0.03, 0.06, true);     // torreta elevación
  cylX(g, M.gunmetal, 0.03, 0.035, 0.03, sy, 0.06, true);         // torreta deriva
  box(g, M.darkMetal, 0.02, 0.045, 0.025, 0, sy - 0.04, 0.13);    // monturas
  box(g, M.darkMetal, 0.02, 0.045, 0.025, 0, sy - 0.04, -0.01);
  // Cargador curvo: segmentos que se inclinan hacia adelante al bajar.
  for (let i = 0; i < 4; i++) {
    box(g, M.polymer, 0.034, 0.055, 0.055,
      0, y - 0.10 - i * 0.045, 0.075 + i * i * 0.006, 0.12 + i * 0.13);
  }
  box(g, M.darkMetal, 0.038, 0.014, 0.06, 0, y - 0.278, 0.135, 0.55); // base cargador
  // Empuñadura, gatillo y culata telescópica con cantonera.
  box(g, M.polymer, 0.032, 0.11, 0.045, 0, y - 0.115, -0.055, 0.32);
  triggerGroup(g, M, 0.005, y - 0.075);
  cylZ(g, M.steel, 0.024, 0.14, 0, y - 0.02, -0.20);              // tubo de culata
  box(g, M.polymer, 0.04, 0.085, 0.16, 0, y - 0.035, -0.33);
  box(g, M.polymer, 0.036, 0.05, 0.10, 0, y - 0.095, -0.36, 0.25);
  box(g, M.rubber, 0.044, 0.13, 0.02, 0, y - 0.05, -0.42);
  return { group: g, muzzlePos: [0, y + 0.005, 0.77] };
}

const BUILDERS = { bat: buildBat, pistol: buildPistol, shotgun: buildShotgun, rifle: buildRifle };

/**
 * Crea un arma lista para colgar de la mano derecha (origen = empuñadura,
 * cañón a +Z). `muzzle` es un Object3D en la boca: main lo usa para flash
 * y origen de trazadoras con getWorldPosition().
 */
export function createWeapon(type) {
  const stats = STATS[type];
  if (!stats) throw new RangeError(`createWeapon: tipo desconocido "${type}" (válidos: ${WEAPON_TYPES.join(', ')})`);
  let group, muzzlePos;
  if (type === 'fists') {
    group = new THREE.Group();
    muzzlePos = [0, 0, 0.25];
  } else {
    ({ group, muzzlePos } = BUILDERS[type](mats()));
  }
  group.name = `weapon:${type}`;
  group.userData.weaponType = type;
  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle';
  muzzle.position.set(muzzlePos[0], muzzlePos[1], muzzlePos[2]);
  group.add(muzzle);
  // Sombra solo en piezas grandes (coste Android); sin receiveShadow.
  group.traverse((o) => {
    if (o.isMesh) o.castShadow = Math.max(o.scale.x, o.scale.y, o.scale.z) > 0.09;
  });
  return { group, type, ...stats, muzzle };
}

// ---------------------------------------------------------------- efectos
// Todos devuelven { group, update(dt), done }: main añade group a la escena,
// llama update(dt) cada frame y retira el grupo cuando done === true.
// update devuelve el propio done. Al terminar se liberan los materiales y
// geometrías propios del efecto (las compartidas de GEO no se tocan).
function makeEffect(group, duration, step, disposables) {
  const fx = {
    group,
    done: false,
    _t: 0,
    update(dt) {
      if (fx.done) return true;
      const d = Number.isFinite(dt) && dt > 0 ? dt : 0;
      fx._t += d;
      const k = Math.min(1, fx._t / duration);
      step(k, d, fx._t);
      if (k >= 1) {
        fx.done = true;
        group.visible = false;
        for (const r of disposables) r.dispose();
      }
      return fx.done;
    },
  };
  return fx;
}

function additiveMat(color, opacity) {
  return new THREE.MeshBasicMaterial({
    color, transparent: true, opacity,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
}
function glowSprite(color, scale, opacity) {
  const tex = glowTexture();
  const m = new THREE.SpriteMaterial({
    color, transparent: true, opacity, depthWrite: false,
    blending: THREE.AdditiveBlending, ...(tex ? { map: tex } : {}),
  });
  const s = new THREE.Sprite(m);
  s.scale.set(scale, scale, 1);
  return s;
}
const rand = (a, b) => a + Math.random() * (b - a);

/** Fogonazo en la boca del cañón: origen en la boca, chorro hacia +Z. ~0.07 s. */
export function createMuzzleFlash() {
  const group = new THREE.Group();
  group.name = 'fx:muzzleFlash';
  const outerMat = additiveMat(0xff9a2e, 0.9);
  const innerMat = additiveMat(0xfff0b0, 1);
  const outer = mesh(group, GEO.cone, outerMat, 0, 0, 0.16, 0.17, 0.34, 0.17, Math.PI / 2);
  const inner = mesh(group, GEO.cone, innerMat, 0, 0, 0.10, 0.09, 0.22, 0.09, Math.PI / 2);
  const core = sph(group, innerMat, 0.07, 0.07, 0.07, 0, 0, 0.02);
  const glow = glowSprite(0xffc266, 0.34, 0.85);
  glow.position.z = 0.05;
  group.add(glow);
  group.rotation.z = Math.random() * Math.PI * 2;
  const base = 0.85 + Math.random() * 0.4;
  return makeEffect(group, 0.07, (k) => {
    const s = base * (0.55 + k * 0.9);
    outer.scale.set(0.17 * s, 0.34 * s, 0.17 * s);
    inner.scale.set(0.09 * s, 0.22 * s, 0.09 * s);
    core.scale.setScalar(0.07 * (1 - k * 0.5));
    const fade = 1 - k;
    outerMat.opacity = 0.9 * fade;
    innerMat.opacity = fade;
    glow.material.opacity = 0.85 * fade;
    const gs = 0.34 * s;
    glow.scale.set(gs, gs, 1);
  }, [outerMat, innerMat, glow.material]);
}

/**
 * Trazadora entre dos puntos del mundo (Vector3 o {x,y,z}).
 * El grupo va en coordenadas de escena: main lo añade a la escena tal cual.
 */
export function createTracer(from, to) {
  const a = new THREE.Vector3(from.x, from.y, from.z);
  const b = new THREE.Vector3(to.x, to.y, to.z);
  const dir = b.clone().sub(a);
  const len = Math.max(dir.length(), 0.001);
  dir.normalize();
  const group = new THREE.Group();
  group.name = 'fx:tracer';
  const outerMat = additiveMat(0xffb84d, 0.55);
  const coreMat = additiveMat(0xfff6d8, 0.95);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const outer = mesh(group, GEO.cylLow, outerMat, mid.x, mid.y, mid.z, 0.02, len, 0.02);
  const core = mesh(group, GEO.cylLow, coreMat, mid.x, mid.y, mid.z, 0.008, len, 0.008);
  outer.quaternion.copy(quat);
  core.quaternion.copy(quat);
  return makeEffect(group, 0.09, (k) => {
    const fade = 1 - k;
    outerMat.opacity = 0.55 * fade;
    coreMat.opacity = 0.95 * fade;
    const r = 1 - k * 0.6;
    outer.scale.x = outer.scale.z = 0.02 * r;
    core.scale.x = core.scale.z = 0.008 * r;
  }, [outerMat, coreMat]);
}

// Nube de partículas Points con velocidad/gravedad propias (impactos y chispas).
function makeParticles(count, color, size, speedMin, speedMax, upBias) {
  const pos = new Float32Array(count * 3);
  const vel = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(rand(-1, 1));
    const sp = rand(speedMin, speedMax);
    vel[i * 3] = Math.sin(ph) * Math.cos(th) * sp;
    vel[i * 3 + 1] = Math.cos(ph) * sp + upBias;
    vel[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * sp;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    color, size, sizeAttenuation: true, transparent: true, opacity: 1,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return {
    points, mat, geo,
    step(dt, gravity, drag, floorY = -Infinity) {
      const steps = Math.max(1, Math.ceil(dt / 0.033));
      const h = dt / steps;
      const damp = Math.max(0, 1 - drag * h);
      for (let s = 0; s < steps; s++) {
        for (let i = 0; i < count; i++) {
          const j = i * 3;
          vel[j + 1] -= gravity * h;
          vel[j] *= damp; vel[j + 1] *= damp; vel[j + 2] *= damp;
          pos[j] += vel[j] * h;
          pos[j + 1] += vel[j + 1] * h;
          pos[j + 2] += vel[j + 2] * h;
          if (pos[j + 1] < floorY) {
            pos[j + 1] = floorY;
            vel[j + 1] *= -0.42;
            vel[j] *= 0.7; vel[j + 2] *= 0.7;
          }
        }
      }
      geo.attributes.position.needsUpdate = true;
    },
  };
}

/** Ráfaga de partículas de impacto (chispas/polvo/sangre según color). ~0.6 s. */
export function createImpactBurst(color = 0xffcc88, count = 14) {
  const n = Math.max(1, Math.min(64, Math.round(count) || 14));
  const group = new THREE.Group();
  group.name = 'fx:impact';
  const p = makeParticles(n, color, 0.05, 1.2, 4.2, 1.1);
  group.add(p.points);
  const glow = glowSprite(color, 0.16, 0.7);
  group.add(glow);
  return makeEffect(group, 0.6, (k, dt) => {
    p.step(dt, 9.8, 1.6);
    p.mat.opacity = 1 - k * k;
    glow.material.opacity = 0.7 * Math.max(0, 1 - k * 4);
  }, [p.mat, p.geo, glow.material]);
}

/**
 * Explosión completa (~1.5 s): bola de fuego, onda de choque, humo que sube,
 * chispas, escombros y una PointLight breve. Origen = centro de la explosión;
 * las chispas/escombros rebotan en y=-0.45 local (suelo aprox. si el origen
 * está a media altura de un coche/barril). opts: { light:false } la apaga.
 */
export function createExplosion(opts = {}) {
  const group = new THREE.Group();
  group.name = 'fx:explosion';
  const disposables = [];

  // Bola de fuego: esferas aditivas que crecen y se apagan en ~0.55 s.
  const fireMats = [additiveMat(0xff5a14, 0.85), additiveMat(0xffa02e, 0.9), additiveMat(0xffe9a8, 1)];
  disposables.push(...fireMats);
  const fire = [
    sph(group, fireMats[0], 1, 1, 1, 0, 0.1, 0),
    sph(group, fireMats[1], 0.72, 0.72, 0.72, 0.18, 0.28, 0.1),
    sph(group, fireMats[2], 0.45, 0.45, 0.45, -0.1, 0.15, -0.08),
  ];
  const glow = glowSprite(0xff8c33, 3.2, 0.9);
  glow.position.y = 0.2;
  group.add(glow);
  disposables.push(glow.material);

  // Onda de choque: anillo plano que se expande por el suelo.
  const ringMat = additiveMat(0xffd9a0, 0.7);
  disposables.push(ringMat);
  const ring = mesh(group, GEO.torus, ringMat, 0, -0.4, 0, 0.6, 0.6, 0.6, Math.PI / 2);

  // Humo: esferas grises que suben, crecen y se disipan (material único).
  const smokeMat = new THREE.MeshStandardMaterial({
    color: 0x3c3c40, roughness: 1, metalness: 0, transparent: true, opacity: 0,
    depthWrite: false,
  });
  disposables.push(smokeMat);
  const smoke = [];
  for (let i = 0; i < 8; i++) {
    const s = sph(group, smokeMat, 1, 0.85, 1,
      rand(-0.45, 0.45), rand(0.1, 0.6), rand(-0.45, 0.45));
    smoke.push({ mesh: s, rise: rand(0.9, 1.7), drift: rand(-0.35, 0.35), grow: rand(1.4, 2.3), base: rand(0.55, 0.95) });
  }

  // Chispas y escombros con gravedad y rebote en el suelo local.
  const sparks = makeParticles(56, 0xffb84d, 0.07, 3.5, 10.5, 3.2);
  group.add(sparks.points);
  disposables.push(sparks.mat, sparks.geo);
  const debrisMat = std(0x2a2320, 0.95, 0.1);
  disposables.push(debrisMat);
  const debris = [];
  for (let i = 0; i < 10; i++) {
    const d = box(group, debrisMat, rand(0.06, 0.18), rand(0.05, 0.12), rand(0.06, 0.18), 0, 0.1, 0);
    const th = Math.random() * Math.PI * 2;
    debris.push({
      mesh: d,
      vx: Math.cos(th) * rand(1.5, 5), vy: rand(3.5, 7.5), vz: Math.sin(th) * rand(1.5, 5),
      rx: rand(-7, 7), rz: rand(-7, 7),
    });
  }

  let light = null;
  if (!opts || opts.light !== false) {
    light = new THREE.PointLight(0xff8844, 90, 20, 2);
    light.position.y = 0.5;
    group.add(light);
  }

  const FLOOR = -0.45;
  return makeEffect(group, 1.5, (k, dt, t) => {
    // Fuego: crece rápido y muere hacia t=0.55 s.
    const fk = Math.min(1, t / 0.55);
    const fs = 0.5 + fk * 2.6;
    fire[0].scale.set(fs, fs * 0.92, fs);
    fire[1].scale.setScalar(fs * 0.72);
    fire[2].scale.setScalar(fs * 0.45);
    fire[0].position.y = 0.1 + fk * 0.5;
    const fFade = Math.max(0, 1 - fk);
    fireMats[0].opacity = 0.85 * fFade;
    fireMats[1].opacity = 0.9 * fFade;
    fireMats[2].opacity = fFade;
    glow.material.opacity = 0.9 * Math.max(0, 1 - t / 0.45);
    const gs = 3.2 * (0.5 + Math.min(1, t / 0.45));
    glow.scale.set(gs, gs, 1);
    if (light) light.intensity = 90 * Math.max(0, 1 - t / 0.5);

    // Onda de choque hasta t=0.5 s.
    const rk = Math.min(1, t / 0.5);
    const rs = 0.6 + rk * 7.5;
    ring.scale.set(rs, rs, 1);
    ringMat.opacity = 0.7 * (1 - rk);

    // Humo: aparece tras el fogonazo y se disipa al final.
    smokeMat.opacity = 0.5 * Math.min(1, t / 0.25) * (1 - Math.max(0, (k - 0.55) / 0.45));
    for (const s of smoke) {
      s.mesh.position.y += s.rise * dt;
      s.mesh.position.x += s.drift * dt;
      const sc = s.base + t * s.grow;
      s.mesh.scale.set(sc, sc * 0.85, sc);
    }

    sparks.step(dt, 9.8, 0.55, FLOOR);
    sparks.mat.opacity = Math.max(0, 1 - t / 1.1);

    for (const d of debris) {
      d.vy -= 9.8 * dt;
      d.mesh.position.x += d.vx * dt;
      d.mesh.position.y += d.vy * dt;
      d.mesh.position.z += d.vz * dt;
      if (d.mesh.position.y < FLOOR + 0.05) {
        d.mesh.position.y = FLOOR + 0.05;
        d.vy *= -0.38; d.vx *= 0.65; d.vz *= 0.65;
        d.rx *= 0.6; d.rz *= 0.6;
      }
      d.mesh.rotation.x += d.rx * dt;
      d.mesh.rotation.z += d.rz * dt;
    }
  }, disposables);
}
