// Chato City V2 — mundo abierto 3D en el navegador.
// Código principal: ciudad, jugador, cámara, HUD móvil, combate, policía,
// destrucción, tráfico y ciclo día/noche. Modelos/física/bots/armas viven en
// módulos hechos por subagentes (ver SPEC.md y SPEC_V2.md).
import * as THREE from '../lib/three.module.js';
import { createVehicle, VEHICLE_TYPES } from './models/vehicles.js';
import { createHouse, createShop, createTower } from './models/buildings.js';
import {
  createPerson, createTree, createLamp, createTrafficLight, createBench,
  createHydrant, createSign, createMountain, createCloud, createTrashCan,
  createDumpster, createCrate, createBarrel, createFence,
} from './models/props.js';
import { VehiclePhysics, resolveCircleCollisions, clampToBounds } from './physics.js';
import { TrafficController, PedestrianController, PoliceController } from './bots.js';
import {
  WEAPON_TYPES, createWeapon, createMuzzleFlash, createTracer,
  createImpactBurst, createExplosion,
} from './weapons.js';

// ------------------------------------------------------------------ constantes
const ROAD_COORDS = [-560, -420, -280, -140, 0, 140, 280, 420, 560];
const BLOCK_CENTERS = [-490, -350, -210, -70, 70, 210, 350, 490];
const ROAD_HALF = 9;               // media calzada
const WORLD_BOUND = 648;           // límite jugable
const BEACH_X = 655;               // empieza la arena
const PLAYER_RADIUS = 0.45;
const SHOP_TYPES = [
  ['Café Chato', 'cafe'], ['Pizza Don Gato', 'pizza'], ['Tacos El Faro', 'tacos'],
  ['Farmacia Sol', 'pharmacy'], ['Gimnasio Toro', 'gym'], ['Librería Luna', 'books'],
  ['Ropa Nova', 'clothes'], ['Barbería Tito', 'barber'], ['Helados Polo', 'icecream'],
  ['Mercado Central', 'market'], ['Electrónica Volt', 'electronics'], ['Panadería Trigo', 'bakery'],
];
const CAR_COLORS = [0xd23b3b, 0x2b6fd2, 0xf2f2f2, 0x22262b, 0xf5c542, 0x2e9e6b, 0xe67e22, 0x8e44ad, 0x95a5a6, 0x16a3a3, 0xc0392b, 0x34495e];
const VEHICLE_NAMES = { sedan:'sedán', sports:'deportivo', suv:'SUV', pickup:'pickup', taxi:'taxi', police:'patrulla', van:'van', bus:'autobús', motorcycle:'moto' };
const WEAPON_INFO = {
  fists: { icon: '👊', name: 'Puños' }, bat: { icon: '🏏', name: 'Bate' },
  pistol: { icon: '🔫', name: 'Pistola' }, shotgun: { icon: '💥', name: 'Escopeta' },
  rifle: { icon: '🎯', name: 'Rifle' },
};
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const dist2 = (ax, az, bx, bz) => { const dx = ax - bx, dz = az - bz; return dx * dx + dz * dz; };
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rng = mulberry32(20261217);
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const rand = (a, b) => a + rng() * (b - a);

// ------------------------------------------------------------------ renderer
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xcfe4f5, 180, 720);
const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 2200);

const quality = { mode: 'auto', level: 1, pixelRatio: 1.35, shadow: 1536, cull: 1 };
function applyQuality(level) {
  quality.level = level;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  quality.pixelRatio = [Math.min(dpr, 1), Math.min(dpr, 1.35), Math.min(dpr, 1.75)][level];
  quality.shadow = [0, 1536, 2048][level];
  quality.cull = [0.72, 1, 1.25][level];
  renderer.setPixelRatio(quality.pixelRatio);
  renderer.shadowMap.enabled = quality.shadow > 0;
  if (sun.shadow.mapSize.x !== quality.shadow && quality.shadow > 0) {
    sun.shadow.mapSize.set(quality.shadow, quality.shadow);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  onResize();
}
function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 120));

// ------------------------------------------------------------------ cielo y luz
const skyUniforms = {
  topColor: { value: new THREE.Color(0x2f7fd0) },
  horizonColor: { value: new THREE.Color(0xcfe4f5) },
  sunDir: { value: new THREE.Vector3(0, 1, 0) },
  sunColor: { value: new THREE.Color(0xfff2cc) },
};
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(1600, 24, 14),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyUniforms,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vDir; uniform vec3 topColor; uniform vec3 horizonColor; uniform vec3 sunDir; uniform vec3 sunColor;
      void main(){ float h = clamp(vDir.y, -0.08, 1.0);
        vec3 col = mix(horizonColor, topColor, pow(max(h,0.0), 0.55));
        float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
        col += sunColor * (pow(s, 350.0) * 1.6 + pow(s, 18.0) * 0.28);
        gl_FragColor = vec4(col, 1.0); }`,
  }),
);
scene.add(sky);
const hemi = new THREE.HemisphereLight(0xbfd9ff, 0x5d7a4a, 0.85);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
sun.castShadow = true;
sun.shadow.camera.left = -95; sun.shadow.camera.right = 95;
sun.shadow.camera.top = 95; sun.shadow.camera.bottom = -95;
sun.shadow.camera.near = 10; sun.shadow.camera.far = 520;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.6;
scene.add(sun); scene.add(sun.target);
const moonLight = new THREE.DirectionalLight(0x8fb4e8, 0);
scene.add(moonLight);
const playerHeadlight = new THREE.SpotLight(0xffe9b8, 0, 55, 0.62, 0.55, 1.1);
scene.add(playerHeadlight); scene.add(playerHeadlight.target);

const clouds = [];
for (let i = 0; i < 26; i++) {
  const c = createCloud(100 + i);
  c.group.position.set(rand(-950, 950), rand(150, 230), rand(-950, 950));
  c.group.scale.setScalar(rand(2.2, 4.2));
  scene.add(c.group); clouds.push(c.group);
}

// ------------------------------------------------------------------ estado
const state = {
  started: false, paused: false, time: 0, dayTime: 0.72, timeMode: 'cycle',
  health: 100, money: 250, wanted: 0, lastCrime: -99, bust: 0,
  weaponIndex: 0, ammo: { bat: Infinity, pistol: 120, shotgun: 40, rifle: 240 },
  threat: null, shake: 0, district: 'Centro',
};
const player = {
  person: null, pos: new THREE.Vector3(14, 0, 26), velY: 0, heading: Math.PI,
  speed: 0, grounded: true, inCar: null, entering: null, punchT: 0, hurtT: 0,
  aimUntil: 0, dead: false,
};
const cam = { yaw: 0, pitch: 0.32, dist: 8.5, mode: 0, pos: new THREE.Vector3(14, 6, 40) };
const keys = {};
const joy = { x: 0, y: 0, active: false };
const touchBtn = { attack: false, gas: false, brake: false, run: false };
let attackHeld = false, attackCooldown = 0;

const colliders = [];        // AABB mundiales {minX,maxX,minZ,maxZ,height,disabled}
const buildings = [];        // {built, x, z, ry, kind, enterable, doors:[...]}
const allDoors = [];         // {door, x, z, blocker, t, target, locked, building}
const breakables = [];       // {obj, x, z, radius, hp, type, explosive, broken}
const parkedCars = [];       // vehicle objects con userData extra
const trafficCars = [];
const policeCars = [];
const peds = [];             // person objects con userData {health, dead, ...}
const effects = [];          // {group, update, done}
const lamps = [];
const trafficLights = [];
let traffic = null, pedestrians = null, police = null;
let oceanMat = null;
const cullSets = [];         // {obj, x, z, dist}
function registerCull(obj, x, z, dist) { cullSets.push({ obj, x, z, dist }); }

function addColliderWorld(local, x, z, ry) {
  // local AABB en espacio del edificio -> AABB mundial (ry múltiplo de 90°)
  const cos = Math.round(Math.cos(ry)), sin = Math.round(Math.sin(ry));
  const corners = [
    [local.minX, local.minZ], [local.minX, local.maxZ],
    [local.maxX, local.minZ], [local.maxX, local.maxZ],
  ].map(([lx, lz]) => [x + lx * cos + lz * sin, z - lx * sin + lz * cos]);
  const xs = corners.map((c) => c[0]), zs = corners.map((c) => c[1]);
  const col = {
    minX: Math.min(...xs), maxX: Math.max(...xs),
    minZ: Math.min(...zs), maxZ: Math.max(...zs),
    height: local.height ?? 3, disabled: !!local.disabled,
  };
  colliders.push(col);
  return col;
}
function localToWorld(lx, lz, x, z, ry) {
  const cos = Math.cos(ry), sin = Math.sin(ry);
  return { x: x + lx * cos + lz * sin, z: z - lx * sin + lz * cos };
}

// ------------------------------------------------------------------ suelo y calles
function canvasTexture(draw, size = 256, repeat = 1) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const grassTex = canvasTexture((g, s) => {
  g.fillStyle = '#4e8f3e'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = pick(['#57a047', '#468438', '#62ad52', '#3f7a34']);
    g.fillRect(rng() * s, rng() * s, 2, 3 + rng() * 4);
  }
}, 256, 160);
const asphaltTex = canvasTexture((g, s) => {
  g.fillStyle = '#3c4046'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 1800; i++) {
    g.fillStyle = pick(['#454a51', '#34383e', '#4d5259', '#2f3339']);
    g.fillRect(rng() * s, rng() * s, 2, 2);
  }
}, 256, 1);
const sandTex = canvasTexture((g, s) => {
  g.fillStyle = '#e6cf9a'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 1500; i++) { g.fillStyle = pick(['#efdcb2', '#dcc084', '#f4e6c0']); g.fillRect(rng() * s, rng() * s, 2, 2); }
}, 256, 40);

function flatPlane(w, d, mat, x, y, z, ry = 0) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
  m.rotation.x = -Math.PI / 2; m.rotation.z = ry;
  m.position.set(x, y, z); m.receiveShadow = true;
  scene.add(m); return m;
}
function buildGround() {
  flatPlane(2400, 2400, new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }), 0, -0.05, 0);
  // playa y océano al este
  flatPlane(115, 1700, new THREE.MeshStandardMaterial({ map: sandTex, roughness: 1 }), BEACH_X + 42, 0.0, 0);
  oceanMat = new THREE.MeshStandardMaterial({ color: 0x1a6f9e, roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.92 });
  flatPlane(800, 2200, oceanMat, BEACH_X + 470, -0.35, 0);
  // calles: tiras de asfalto
  const roadMat = new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.95 });
  asphaltTex.repeat.set(2, 60);
  for (const c of ROAD_COORDS) {
    flatPlane(ROAD_HALF * 2, 1300, roadMat, c, 0.02, 0);
    flatPlane(1300, ROAD_HALF * 2, roadMat, 0, 0.021, c);
  }
  // líneas centrales discontinuas (instanciadas)
  const dashGeo = new THREE.PlaneGeometry(0.28, 3.2);
  dashGeo.rotateX(-Math.PI / 2);
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xf5d76e });
  const dashPos = [];
  for (const c of ROAD_COORDS) {
    for (let s = -630; s <= 630; s += 9) {
      if (ROAD_COORDS.some((r) => Math.abs(s - r) < ROAD_HALF + 3)) continue;
      dashPos.push([c, s, 0]); dashPos.push([s, c, Math.PI / 2]);
    }
  }
  const dashes = new THREE.InstancedMesh(dashGeo, dashMat, dashPos.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
  dashPos.forEach(([x, z, ry], i) => {
    e.set(0, ry, 0); q.setFromEuler(e); v.set(x, 0.045, z);
    m4.compose(v, q, sc); dashes.setMatrixAt(i, m4);
  });
  scene.add(dashes);
  // pasos de cebra (instanciados)
  const zebraGeo = new THREE.PlaneGeometry(0.7, 3.4);
  zebraGeo.rotateX(-Math.PI / 2);
  const zebraMat = new THREE.MeshBasicMaterial({ color: 0xe8ecef });
  const zebraPos = [];
  for (const cx of ROAD_COORDS) for (const cz of ROAD_COORDS) {
    for (let i = -3; i <= 3; i++) {
      zebraPos.push([cx + i * 2.1, cz - ROAD_HALF - 2.2, 0]);
      zebraPos.push([cx + i * 2.1, cz + ROAD_HALF + 2.2, 0]);
      zebraPos.push([cx - ROAD_HALF - 2.2, cz + i * 2.1, Math.PI / 2]);
      zebraPos.push([cx + ROAD_HALF + 2.2, cz + i * 2.1, Math.PI / 2]);
    }
  }
  const zebras = new THREE.InstancedMesh(zebraGeo, zebraMat, zebraPos.length);
  zebraPos.forEach(([x, z, ry], i) => {
    e.set(0, ry, 0); q.setFromEuler(e); v.set(x, 0.045, z);
    m4.compose(v, q, sc); zebras.setMatrixAt(i, m4);
  });
  scene.add(zebras);
  // aceras de manzana
  const walkMat = new THREE.MeshStandardMaterial({ color: 0xa7adb6, roughness: 1 });
  const slabGeo = new THREE.BoxGeometry(122, 0.28, 122);
  const slabs = new THREE.InstancedMesh(slabGeo, walkMat, BLOCK_CENTERS.length ** 2);
  let si = 0;
  for (const bx of BLOCK_CENTERS) for (const bz of BLOCK_CENTERS) {
    v.set(bx, 0.07, bz); q.identity(); m4.compose(v, q, sc);
    slabs.setMatrixAt(si++, m4);
  }
  slabs.receiveShadow = true;
  scene.add(slabs);
  // montañas alrededor
  for (let i = 0; i < 22; i++) {
    const ang = (i / 22) * Math.PI * 2 + rand(-0.08, 0.08);
    if (Math.cos(ang) > 0.55) continue; // deja el mar abierto al este
    const dist = rand(1180, 1420);
    const m = createMountain(500 + i, rand(230, 330), rand(85, 145));
    m.group.position.set(Math.cos(ang) * dist, -4, Math.sin(ang) * dist);
    scene.add(m.group);
  }
}

// ------------------------------------------------------------------ ciudad
function districtOf(x, z) {
  if (x > BEACH_X - 30) return 'Playa Chato';
  const m = Math.max(Math.abs(x), Math.abs(z));
  if (m <= 150) return 'Centro';
  if (m <= 290) return 'Zona Comercial';
  if (m <= 430) return 'Barrio Residencial';
  return 'Suburbios';
}
function placeBuilding(built, x, z, ry, kind) {
  built.group.position.set(x, 0.21, z);
  built.group.rotation.y = ry;
  scene.add(built.group);
  for (const c of built.colliders || []) addColliderWorld(c, x, z, ry);
  const rec = { built, x, z, ry, kind, enterable: !!built.enterable };
  buildings.push(rec);
  registerCull(built.group, x, z, kind === 'tower' ? 430 : 185);
  // puertas: bloqueador mundial cuando están cerradas
  for (const door of built.doors || []) {
    const p = door.position || { x: 0, z: (built.depth || 20) / 2 };
    const w = localToWorld(p.x, p.z, x, z, ry);
    let blocker = null;
    if (!door.locked) {
      const half = (door.width || 1.2) / 2 + 0.12;
      blocker = addColliderWorld(
        { minX: p.x - half, maxX: p.x + half, minZ: p.z - 0.35, maxZ: p.z + 0.35, height: 2.6 },
        x, z, ry,
      );
    }
    allDoors.push({ door, x: w.x, z: w.z, blocker, t: 0, target: 0, locked: !!door.locked, building: rec });
  }
  return rec;
}
function addBreakable(obj, x, z, ry, type, hp, radius, explosive = false) {
  obj.group.position.set(x, 0.21, z);
  obj.group.rotation.y = ry;
  scene.add(obj.group);
  let collider = null;
  if (obj.collider) collider = addColliderWorld(obj.collider, x, z, ry);
  const rec = { obj, x, z, ry, type, hp, maxHp: hp, radius, explosive, broken: false, collider };
  breakables.push(rec);
  registerCull(obj.group, x, z, 135);
  return rec;
}
function addParkedCar(type, x, z, heading) {
  const v = createVehicle(type, pick(CAR_COLORS));
  v.group.position.set(x, 0.05, z);
  v.group.rotation.y = heading;
  scene.add(v.group);
  v.userData = { kind: 'parked', damage: 0, destroyed: false, physics: null, heading, speed: 0 };
  parkedCars.push(v);
  registerCull(v.group, x, z, 155);
  return v;
}
const HOUSE_COLORS = [0xf2e3c6, 0xe8d8f0, 0xd8ecf5, 0xf5d8d8, 0xe2f0d8, 0xfdf3d8, 0xd8e2f0, 0xf0e0cc];

async function buildCity(progress) {
  buildGround();
  const total = BLOCK_CENTERS.length ** 2;
  let done = 0;
  for (const bx of BLOCK_CENTERS) {
    for (const bz of BLOCK_CENTERS) {
      buildBlock(bx, bz);
      done++;
      progress(done / total);
      if (done % 3 === 0) await new Promise((r) => setTimeout(r, 0));
    }
  }
  buildStreetProps();
  buildBeachAndFields();
}
function buildBlock(bx, bz) {
  const m = Math.max(Math.abs(bx), Math.abs(bz));
  const seedBase = Math.floor((bx + 700) * 131 + (bz + 700) * 17);
  if (m <= 70) {
    // centro: torre + tienda en esquina
    const tower = createTower({ seed: seedBase, width: 34, depth: 34, height: rand(55, 95) });
    placeBuilding(tower, bx - 18, bz - 14, pick([0, Math.PI / 2, Math.PI, -Math.PI / 2]), 'tower');
    const [name, kind] = pick(SHOP_TYPES);
    const shop = createShop({ seed: seedBase + 1, signText: name, type: kind, width: 30, depth: 24, enterable: rng() < 0.485 });
    placeBuilding(shop, bx + 30, bz + 28, Math.PI, 'shop');
    parkRow(bx, bz, 2);
  } else if (m <= 210) {
    // comercial: 4 tiendas mirando a las calles
    const slots = [[-31, -31, 0], [31, -31, 0], [-31, 31, Math.PI], [31, 31, Math.PI]];
    slots.forEach(([ox, oz, ry], i) => {
      const [name, kind] = SHOP_TYPES[(seedBase + i * 3) % SHOP_TYPES.length];
      const shop = createShop({
        seed: seedBase + i, signText: name, type: kind,
        width: rand(28, 34), depth: rand(22, 27), enterable: rng() < 0.55,
      });
      placeBuilding(shop, bx + ox, bz + oz, ry, 'shop');
    });
    parkRow(bx, bz, 2);
    alleyProps(bx, bz);
  } else if (m <= 350) {
    // residencial: 4 casas
    const slots = [[-32, -32, 0], [32, -32, 0], [-32, 32, Math.PI], [32, 32, Math.PI]];
    slots.forEach(([ox, oz, ry], i) => {
      const house = createHouse({
        seed: seedBase + i * 7, width: rand(19, 23), depth: rand(17, 20),
        height: rand(6.4, 8.2), enterable: rng() < 0.52, color: pick(HOUSE_COLORS),
      });
      placeBuilding(house, bx + ox, bz + oz, ry, 'house');
    });
    parkRow(bx, bz, 2);
  } else {
    // suburbios: 2 casas, campo, vallas, árboles
    const slots = [[-34, -30, 0], [30, 32, Math.PI]];
    slots.forEach(([ox, oz, ry], i) => {
      const house = createHouse({
        seed: seedBase + i * 11, width: rand(19, 24), depth: rand(17, 21),
        height: rand(6, 7.6), enterable: rng() < 0.48, color: pick(HOUSE_COLORS),
      });
      placeBuilding(house, bx + ox, bz + oz, ry, 'house');
    });
    const fieldColors = [0x7fae4c, 0xc9b458, 0x8fbf5a, 0xb5a642];
    flatPlane(58, 52, new THREE.MeshStandardMaterial({ color: pick(fieldColors), roughness: 1 }), bx + 28, 0.24, bz - 30);
    for (let i = 0; i < 7; i++) {
      const t = createTree(seedBase + 40 + i);
      addBreakable(t, bx + rand(-52, 52), bz + rand(-52, 52), rand(0, 6.28), 'tree', 90, 0.7);
    }
    addBreakable(createFence(16), bx - 6, bz + 6, rng() < 0.5 ? 0 : Math.PI / 2, 'fence', 25, 1.2);
    parkRow(bx, bz, 1);
  }
  // árboles de manzana
  for (let i = 0; i < 2; i++) {
    const t = createTree(seedBase + 90 + i);
    addBreakable(t, bx + rand(-54, 54), bz + rand(-54, 54), rand(0, 6.28), 'tree', 90, 0.7);
  }
}
function parkRow(bx, bz, n) {
  for (let i = 0; i < n; i++) {
    const side = pick([-1, 1]);
    const along = rand(-48, 48);
    const vertical = rng() < 0.5;
    const x = vertical ? bx + side * 56 : bx + along;
    const z = vertical ? bz + along : bz + side * 56;
    const heading = vertical ? (side > 0 ? Math.PI : 0) : (side > 0 ? -Math.PI / 2 : Math.PI / 2);
    addParkedCar(pick(VEHICLE_TYPES.filter((t) => t !== 'bus')), x, z, heading + rand(-0.03, 0.03));
  }
}
function alleyProps(bx, bz) {
  // cajas y barriles en callejones: destrucción y explosiones
  const cx = bx + rand(-8, 8), cz = bz + rand(-8, 8);
  for (let i = 0; i < 3; i++) addBreakable(createCrate(Math.floor(rand(1, 9999))), cx + rand(-2, 2), cz + rand(-2, 2), rand(0, 6.28), 'crate', 20, 0.6);
  if (rng() < 0.75) {
    addBreakable(createBarrel(true), cx + rand(-3, 3), cz + rand(-3, 3), 0, 'barrel', 15, 0.55, true);
    if (rng() < 0.5) addBreakable(createBarrel(true), cx + rand(-3, 3), cz + rand(-3, 3), 0, 'barrel', 15, 0.55, true);
  }
  const dump = createDumpster(Math.floor(rand(1, 9999)));
  dump.group.position.set(bx + rand(-45, 45), 0.21, bz + rand(-6, 6));
  dump.group.rotation.y = rand(0, 6.28);
  scene.add(dump.group); registerCull(dump.group, dump.group.position.x, dump.group.position.z, 200);
}
function buildStreetProps() {
  for (const cx of ROAD_COORDS) {
    for (const cz of ROAD_COORDS) {
      // semáforos en esquinas alternas
      if ((cx + cz) % 280 === 0) {
        const tl = createTrafficLight();
        tl.group.position.set(cx + ROAD_HALF + 1.6, 0.21, cz + ROAD_HALF + 1.6);
        tl.group.rotation.y = Math.PI;
        scene.add(tl.group);
        trafficLights.push(tl);
        registerCull(tl.group, cx, cz, 240);
        addColliderWorld({ minX: -0.25, maxX: 0.25, minZ: -0.25, maxZ: 0.25, height: 4 }, cx + ROAD_HALF + 1.6, cz + ROAD_HALF + 1.6, 0);
      }
      // farolas en esquinas
      for (const [ox, oz] of ((cx + cz) % 280 === 0 ? [[-1, -1], [1, 1]] : [[1, -1]])) {
        const lamp = createLamp();
        const x = cx + ox * (ROAD_HALF + 1.4), z = cz + oz * (ROAD_HALF + 1.4);
        const rec = addBreakable(lamp, x, z, Math.atan2(-ox, -oz), 'lamp', 35, 0.5);
        lamps.push(rec);
      }
    }
  }
  // bancos, hidrantes, papeleras y letreros repartidos
  for (let i = 0; i < 45; i++) {
    const bx = pick(BLOCK_CENTERS) + rand(-56, 56), bz = pick(BLOCK_CENTERS) + rand(-56, 56);
    const kind = rng();
    if (kind < 0.35) addBreakable(createBench(), bx, bz, rand(0, 6.28), 'bench', 30, 0.9);
    else if (kind < 0.6) addBreakable(createHydrant(), bx, bz, rand(0, 6.28), 'hydrant', 30, 0.5);
    else if (kind < 0.8) {
      const trash = createTrashCan(Math.floor(rand(1, 9999)));
      trash.group.position.set(bx, 0.21, bz); scene.add(trash.group);
      registerCull(trash.group, bx, bz, 180);
    } else {
      const sign = createSign(pick(['CHATO CITY', 'CENTRO', 'PLAYA →', 'SUBURBIOS', 'ZONA COMERCIAL']), pick([0x1d6fb8, 0x2e7d5b, 0xb03a8c]));
      sign.group.position.set(bx, 0.21, bz); sign.group.rotation.y = rand(0, 6.28);
      scene.add(sign.group); registerCull(sign.group, bx, bz, 220);
    }
  }
}
function buildBeachAndFields() {
  for (let i = 0; i < 26; i++) {
    const t = createTree(9000 + i * 3);
    addBreakable(t, BEACH_X + rand(18, 90), rand(-620, 620), rand(0, 6.28), 'tree', 90, 0.7);
  }
  for (let i = 0; i < 10; i++) {
    addBreakable(createBench(), BEACH_X + rand(10, 50), rand(-560, 560), -Math.PI / 2, 'bench', 30, 0.9);
  }
  const sign = createSign('PLAYA CHATO', 0xe67e22);
  sign.group.position.set(BEACH_X + 6, 0.2, 0); sign.group.rotation.y = -Math.PI / 2;
  scene.add(sign.group);
}

// ------------------------------------------------------------------ actores
function spawnActors() {
  player.person = createPerson({ seed: 777, shirt: 0xffd23e, pants: 0x2b4a7d, hair: 0x2a1c10 });
  player.person.group.position.copy(player.pos);
  scene.add(player.person.group);
  equipWeapon(0, true);
  // deportivo de bienvenida junto al spawn
  addParkedCar('sports', 10.5, 15, Math.PI);
  addParkedCar('motorcycle', 21, 19, Math.PI + 0.4);

  const trafficTypes = ['sedan', 'sedan', 'suv', 'pickup', 'taxi', 'van', 'sports', 'sedan', 'suv', 'pickup', 'taxi', 'bus', 'sedan', 'van'];
  for (const type of trafficTypes) {
    const v = createVehicle(type, pick(CAR_COLORS));
    scene.add(v.group);
    v.userData = { kind: 'traffic', damage: 0, destroyed: false };
    trafficCars.push(v);
  }
  traffic = new TrafficController(trafficCars, ROAD_COORDS, {
    seed: 4242, bound: 600, spawnAvoid: { x: player.pos.x, z: player.pos.z, radius: 60 },
  });
  for (let i = 0; i < 24; i++) {
    const p = createPerson({ seed: 1000 + i * 37 });
    scene.add(p.group);
    p.userData = { health: 60, dead: false, deadT: 0, hurtT: 0, hitCooldown: 0 };
    p.group.userData.dead = false;
    peds.push(p);
  }
  pedestrians = new PedestrianController(peds, ROAD_COORDS, {
    seed: 31337, spawnAvoid: { x: player.pos.x, z: player.pos.z, radius: 25 },
  });
  police = new PoliceController([], ROAD_COORDS, { seed: 999, bound: 610 });
}
function ensurePolice() {
  const want = state.wanted === 0 ? 0 : Math.min(1 + state.wanted, 6);
  while (policeCars.filter((v) => !v.userData.destroyed).length < want) {
    const v = createVehicle('police', 0xffffff);
    // aparece en una calle a 80-120 m del jugador, fuera de su vista inmediata
    const ang = rand(0, Math.PI * 2);
    let x = clamp(player.pos.x + Math.cos(ang) * rand(85, 120), -600, 600);
    let z = clamp(player.pos.z + Math.sin(ang) * rand(85, 120), -600, 600);
    const nearRoad = (val) => ROAD_COORDS.reduce((a, b) => (Math.abs(b - val) < Math.abs(a - val) ? b : a));
    if (rng() < 0.5) x = nearRoad(x) + 4.5; else z = nearRoad(z) + 4.5;
    v.group.position.set(x, 0.05, z);
    v.group.rotation.y = Math.atan2(player.pos.x - x, player.pos.z - z);
    scene.add(v.group);
    v.userData = { kind: 'police', damage: 0, destroyed: false, shootT: rand(1, 2.5) };
    policeCars.push(v);
    police.add(v);
  }
}

// ------------------------------------------------------------------ audio (sintetizado)
let audioCtx = null, engineOsc = null, engineGain = null, sirenOsc = null, sirenGain = null;
function initAudio() {
  if (audioCtx) { audioCtx.resume(); return; }
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    engineOsc = audioCtx.createOscillator(); engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 60;
    const filter = audioCtx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 420;
    engineGain = audioCtx.createGain(); engineGain.gain.value = 0;
    engineOsc.connect(filter).connect(engineGain).connect(audioCtx.destination);
    engineOsc.start();
    sirenOsc = audioCtx.createOscillator(); sirenOsc.type = 'triangle'; sirenOsc.frequency.value = 750;
    sirenGain = audioCtx.createGain(); sirenGain.gain.value = 0;
    sirenOsc.connect(sirenGain).connect(audioCtx.destination);
    sirenOsc.start();
  } catch (e) { audioCtx = null; }
}
function beep(freq, dur, type = 'square', vol = 0.12, slide = 0) {
  if (!audioCtx) return;
  const o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.type = type; o.frequency.value = freq;
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), audioCtx.currentTime + dur);
  g.gain.setValueAtTime(vol, audioCtx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
  o.connect(g).connect(audioCtx.destination);
  o.start(); o.stop(audioCtx.currentTime + dur);
}
function noiseBurst(dur, vol = 0.25, freq = 1800) {
  if (!audioCtx) return;
  const len = Math.floor(audioCtx.sampleRate * dur);
  const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = audioCtx.createBufferSource(); src.buffer = buf;
  const f = audioCtx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
  const g = audioCtx.createGain(); g.gain.value = vol;
  src.connect(f).connect(g).connect(audioCtx.destination);
  src.start();
}
const sfx = {
  shot: () => noiseBurst(0.14, 0.3, 3200),
  shotgun: () => noiseBurst(0.3, 0.42, 1400),
  punch: () => noiseBurst(0.09, 0.2, 500),
  honk: () => beep(370, 0.35, 'square', 0.07),
  door: () => beep(140, 0.12, 'triangle', 0.1, -60),
  carDoor: () => { beep(110, 0.1, 'triangle', 0.12, -40); setTimeout(() => beep(90, 0.14, 'triangle', 0.14, -30), 130); },
  crash: (s = 1) => noiseBurst(0.35, 0.16 + s * 0.2, 700),
  explosion: () => { noiseBurst(1.1, 0.55, 320); beep(55, 0.9, 'sine', 0.4, -25); },
  cash: () => { beep(990, 0.09, 'square', 0.08); setTimeout(() => beep(1320, 0.14, 'square', 0.08), 80); },
  hurt: () => beep(220, 0.15, 'sawtooth', 0.1, -90),
  glass: () => noiseBurst(0.25, 0.18, 5200),
};

// ------------------------------------------------------------------ UI helpers
let toastTimer = 0;
function toast(msg, ms = 2600) {
  const el = $('toast'); el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}
function bigMessage(msg, ms = 2200) {
  const el = $('bigMessage'); el.textContent = msg; el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), ms);
}
function updateHUD() {
  $('money').textContent = `$${Math.floor(state.money)}`;
  $('healthBar').style.width = `${clamp(state.health, 0, 100)}%`;
  $('healthBar').style.background = state.health > 35
    ? 'linear-gradient(90deg,#2ecc71,#7ee787)' : 'linear-gradient(90deg,#e74c3c,#ff7675)';
  let stars = '';
  for (let i = 1; i <= 5; i++) stars += `<span class="${i <= state.wanted ? '' : 'off'}">★</span>`;
  $('wanted').innerHTML = state.wanted > 0 ? stars : '';
  const w = WEAPON_TYPES[state.weaponIndex];
  $('weaponIcon').textContent = WEAPON_INFO[w].icon;
  $('weaponName').textContent = WEAPON_INFO[w].name;
  $('ammo').textContent = w === 'fists' || w === 'bat' ? '∞' : state.ammo[w];
  $('btnAttack').textContent = w === 'fists' ? '👊' : w === 'bat' ? '🏏' : '🔥';
  $('district').textContent = state.district;
}
function hitmarker() {
  const el = $('hitmarker'); el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 110);
}
function addWanted(n, reason) {
  const before = state.wanted;
  state.wanted = clamp(state.wanted + n, 0, 5);
  state.lastCrime = state.time;
  if (state.wanted > before) {
    toast(`⭐ Nivel de búsqueda ${state.wanted}${reason ? ' — ' + reason : ''}`);
    ensurePolice();
  }
  updateHUD();
}
function addMoney(n) { state.money = Math.max(0, state.money + n); updateHUD(); }
function damagePlayer(n, cause) {
  if (player.dead || !state.started) return;
  state.health -= n;
  player.hurtT = 0.5;
  $('damageFlash').style.opacity = '1';
  setTimeout(() => { $('damageFlash').style.opacity = '0'; }, 140);
  sfx.hurt();
  if (state.health <= 0) wasted(cause);
  updateHUD();
}
function wasted(cause) {
  if (player.dead) return;
  player.dead = true;
  bigMessage(cause === 'bust' ? 'ARRESTADO' : 'ELIMINADO', 2600);
  const fine = cause === 'bust' ? 150 : 100;
  addMoney(-fine);
  state.wanted = 0; state.bust = 0;
  setTimeout(() => {
    // reaparece en el hospital (centro) o comisaría
    exitCarInstant();
    player.pos.set(14, 0, 30); player.heading = Math.PI; cam.yaw = Math.PI;
    state.health = 100; player.dead = false;
    toast(cause === 'bust' ? `Saliste de comisaría. Multa $${fine}` : `Despertaste en el hospital. Factura $${fine}`);
    updateHUD();
  }, 2600);
  updateHUD();
}

// ------------------------------------------------------------------ armas y combate
let currentWeapon = null;
function equipWeapon(index, silent = false) {
  state.weaponIndex = ((index % WEAPON_TYPES.length) + WEAPON_TYPES.length) % WEAPON_TYPES.length;
  const type = WEAPON_TYPES[state.weaponIndex];
  currentWeapon = createWeapon(type);
  if (player.person) player.person.setWeapon(type === 'fists' ? null : currentWeapon.group);
  if (!silent) { toast(`${WEAPON_INFO[type].icon} ${WEAPON_INFO[type].name}`, 1200); beep(660, 0.07, 'square', 0.06); }
  updateHUD();
}
function addEffect(fx, x, y, z) {
  fx.group.position.set(x, y, z);
  scene.add(fx.group);
  effects.push(fx);
  return fx;
}
function allVehicles() { return [...parkedCars, ...trafficCars, ...policeCars]; }
function vehicleCenter(v) { return v.group.position; }

function damageVehicle(v, amount, cause) {
  if (!v || v.userData.destroyed) return;
  v.userData.damage = clamp((v.userData.damage || 0) + amount, 0, 1);
  if (v.setDamage) v.setDamage(v.userData.damage);
  if (v.userData.damage >= 1) explodeVehicle(v);
  else if (cause === 'bullet' && v.userData.kind === 'traffic' && rng() < 0.5) {
    state.threat = { x: player.pos.x, z: player.pos.z, until: state.time + 4 };
  }
}
function explodeVehicle(v) {
  if (v.userData.destroyed) return;
  v.userData.destroyed = true;
  v.userData.damage = 1;
  if (v.setDestroyed) v.setDestroyed();
  const p = v.group.position;
  explosionAt(p.x, 0.8, p.z, 9, 90, v);
  if (player.inCar === v) {
    damagePlayer(45, 'explosion');
    exitCarInstant();
    player.pos.x += rand(-3, 3); player.pos.z += rand(-3, 3);
    toast('💥 ¡Tu carro explotó!');
  }
}
function explosionAt(x, y, z, radius, power, sourceVehicle = null) {
  addEffect(createExplosion(), x, Math.max(0.45, y), z);
  sfx.explosion();
  state.shake = Math.max(state.shake, clamp(1.2 - Math.hypot(player.pos.x - x, player.pos.z - z) / 60, 0, 1));
  state.threat = { x, z, until: state.time + 5 };
  // peatones
  for (const ped of peds) {
    if (ped.userData.dead) continue;
    const p = ped.group.position;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < radius) {
      const dirx = (p.x - x) / (d || 1), dirz = (p.z - z) / (d || 1);
      hurtPed(ped, power * (1 - d / radius) + 15, { x: dirx * 9, y: 6, z: dirz * 9 });
    }
  }
  // jugador
  const dp = Math.hypot(player.pos.x - x, player.pos.z - z);
  if (dp < radius && player.inCar !== sourceVehicle) damagePlayer(power * 0.55 * (1 - dp / radius), 'explosion');
  // vehículos en cadena (con retardo)
  for (const v of allVehicles()) {
    if (v === sourceVehicle || v.userData.destroyed) continue;
    const p = v.group.position;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < radius + 2) {
      const dmg = 0.75 * (1 - d / (radius + 2)) + 0.15;
      setTimeout(() => damageVehicle(v, dmg, 'explosion'), rand(120, 450));
    }
  }
  // props
  for (const b of breakables) {
    if (b.broken) continue;
    const d = Math.hypot(b.x - x, b.z - z);
    if (d < radius) breakProp(b, { x: (b.x - x) * 1.6, y: 5, z: (b.z - z) * 1.6 });
  }
  if (Math.hypot(player.pos.x - x, player.pos.z - z) < 45) addWanted(1, 'explosión');
}
function breakProp(b, impulse = { x: 0, y: 2, z: 3 }) {
  if (b.broken) return;
  b.broken = true;
  if (b.collider) b.collider.disabled = true;
  try { b.obj.breakApart(new THREE.Vector3(impulse.x, impulse.y, impulse.z)); } catch (e) { /* prop sin breakApart */ }
  if (b.type === 'hydrant') toast('💦 ¡Hidrante roto!', 1500);
  if (b.explosive) {
    setTimeout(() => explosionAt(b.x, 0.6, b.z, 8, 80), 90);
  }
}
function hurtPed(ped, damage, impulse = null, byPlayer = true) {
  if (ped.userData.dead) return;
  ped.userData.health -= damage;
  ped.userData.hurtT = 0.6;
  if (ped.userData.health <= 0) {
    ped.userData.dead = true;
    ped.userData.deadT = 0;
    ped.group.userData.dead = true;
    const vel = impulse || { x: Math.sin(player.heading) * 4, y: 3.5, z: Math.cos(player.heading) * 4 };
    ped.startRagdoll(vel, rand(-4, 4));
    if (byPlayer) {
      addWanted(1, 'peatón eliminado');
      const loot = Math.floor(rand(8, 45));
      addMoney(loot);
      toast(`💵 +$${loot}`, 1400);
      sfx.cash();
    }
  } else if (impulse && Math.hypot(impulse.x, impulse.z) > 5) {
    // golpe fuerte sin matar: ragdoll y se levanta
    ped.startRagdoll(impulse, rand(-3, 3));
    ped.userData.getUpT = rand(2.2, 3.6);
    if (byPlayer) addWanted(1, 'agresión');
  } else if (byPlayer && damage >= 8) {
    addWanted(1, 'agresión');
  }
}

// rayo contra AABB mundial; devuelve t o Infinity
function rayAABB(o, d, box) {
  let tmin = 0, tmax = Infinity;
  const axes = [['x', box.minX, box.maxX], ['z', box.minZ, box.maxZ], ['y', 0, box.height ?? 3]];
  for (const [axis, lo, hi] of axes) {
    const ov = axis === 'y' ? o.y : o[axis];
    const dv = axis === 'y' ? d.y : d[axis];
    if (Math.abs(dv) < 1e-8) { if (ov < lo || ov > hi) return Infinity; }
    else {
      let t1 = (lo - ov) / dv, t2 = (hi - ov) / dv;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) return Infinity;
    }
  }
  return tmin;
}
function rayVehicle(o, d, v) {
  const p = v.group.position, ry = v.group.rotation.y;
  const cos = Math.cos(-ry), sin = Math.sin(-ry);
  const rel = { x: o.x - p.x, z: o.z - p.z };
  const lo = { x: rel.x * cos - rel.z * sin, y: o.y, z: rel.x * sin + rel.z * cos };
  const ld = { x: d.x * cos - d.z * sin, y: d.y, z: d.x * sin + d.z * cos };
  const dims = v.dimensions || { width: 1.9, length: 4.5, height: 1.5 };
  return rayAABB(lo, ld, {
    minX: -dims.width / 2, maxX: dims.width / 2,
    minZ: -dims.length / 2, maxZ: dims.length / 2, height: dims.height || 1.6,
  });
}
function raySphere(o, d, cx, cy, cz, r) {
  const ox = o.x - cx, oy = o.y - cy, oz = o.z - cz;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const t = -b - Math.sqrt(disc);
  return t > 0 ? t : Infinity;
}
function shootRay(origin, dir, weapon) {
  let bestT = weapon.range, best = null;
  for (const ped of peds) {
    if (ped.userData.dead || ped.ragdollActive) continue;
    const p = ped.group.position;
    const t = raySphere(origin, dir, p.x, 1.05, p.z, 0.55);
    if (t < bestT) { bestT = t; best = { kind: 'ped', ped }; }
  }
  for (const v of allVehicles()) {
    if (v === player.inCar) continue;
    if (dist2(origin.x, origin.z, v.group.position.x, v.group.position.z) > (weapon.range + 6) ** 2) continue;
    const t = rayVehicle(origin, dir, v);
    if (t < bestT) { bestT = t; best = { kind: 'vehicle', vehicle: v }; }
  }
  for (const b of breakables) {
    if (b.broken) continue;
    if (dist2(origin.x, origin.z, b.x, b.z) > (weapon.range + 4) ** 2) continue;
    const t = raySphere(origin, dir, b.x, 0.9, b.z, Math.max(0.45, b.radius));
    if (t < bestT) { bestT = t; best = { kind: 'prop', prop: b }; }
  }
  for (const c of colliders) {
    if (c.disabled) continue;
    const cx = (c.minX + c.maxX) / 2, cz = (c.minZ + c.maxZ) / 2;
    if (dist2(origin.x, origin.z, cx, cz) > (weapon.range + 30) ** 2) continue;
    const t = rayAABB(origin, dir, c);
    if (t < bestT) { bestT = t; best = { kind: 'wall' }; }
  }
  if (dir.y < -0.001) {
    const t = -origin.y / dir.y;
    if (t > 0 && t < bestT) { bestT = t; best = { kind: 'ground' }; }
  }
  const hit = {
    x: origin.x + dir.x * bestT, y: Math.max(0.05, origin.y + dir.y * bestT), z: origin.z + dir.z * bestT,
  };
  return { best, hit, dist: bestT };
}
function attack() {
  if (player.inCar || player.entering || player.dead || attackCooldown > 0) return;
  const type = WEAPON_TYPES[state.weaponIndex];
  const weapon = currentWeapon;
  attackCooldown = 1 / (weapon.fireRate || 2);
  player.aimUntil = state.time + 1.4;
  const fwd = { x: Math.sin(player.heading), z: Math.cos(player.heading) };
  if (type === 'fists' || type === 'bat') {
    player.punchT = 1;
    sfx.punch();
    const range = weapon.range + 0.5;
    let hitAny = false;
    for (const ped of peds) {
      if (ped.userData.dead) continue;
      const p = ped.group.position;
      const dx = p.x - player.pos.x, dz = p.z - player.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < range && (dx * fwd.x + dz * fwd.z) / (d || 1) > 0.35) {
        hurtPed(ped, weapon.damage, { x: fwd.x * (type === 'bat' ? 8 : 4.5), y: type === 'bat' ? 4 : 2, z: fwd.z * (type === 'bat' ? 8 : 4.5) });
        hitAny = true;
      }
    }
    for (const b of breakables) {
      if (b.broken) continue;
      const d = Math.hypot(b.x - player.pos.x, b.z - player.pos.z);
      if (d < range + b.radius) {
        b.hp -= weapon.damage;
        if (b.hp <= 0) breakProp(b, { x: fwd.x * 5, y: 3, z: fwd.z * 5 });
        hitAny = true;
      }
    }
    for (const v of allVehicles()) {
      const p = v.group.position;
      if (Math.hypot(p.x - player.pos.x, p.z - player.pos.z) < range + 1.6) {
        damageVehicle(v, type === 'bat' ? 0.06 : 0.02, 'melee');
        sfx.crash(0.3); hitAny = true;
      }
    }
    if (hitAny) hitmarker();
    return;
  }
  // armas de fuego
  if (state.ammo[type] <= 0) { toast('Sin munición. Cambia de arma 🔫', 1600); beep(180, 0.1, 'square', 0.08); return; }
  state.ammo[type]--;
  if (type === 'shotgun') sfx.shotgun(); else sfx.shot();
  state.threat = { x: player.pos.x, z: player.pos.z, until: state.time + 4 };
  state.shake = Math.max(state.shake, weapon.recoil * 2.2);
  // auto-apuntado: objetivo más centrado en un cono frontal
  let aimDir = { x: fwd.x, y: 0.02, z: fwd.z };
  let bestScore = 0.86;
  const consider = (x, z, y = 1.05) => {
    const dx = x - player.pos.x, dz = z - player.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 2 || d > weapon.range) return;
    const dot = (dx * fwd.x + dz * fwd.z) / d;
    const score = dot - d / (weapon.range * 4);
    if (score > bestScore) {
      bestScore = score;
      aimDir = { x: dx / d, y: (y - 1.45) / d, z: dz / d };
      player.heading = Math.atan2(dx, dz);
    }
  };
  for (const ped of peds) if (!ped.userData.dead && !ped.ragdollActive) consider(ped.group.position.x, ped.group.position.z);
  for (const v of allVehicles()) if (v !== player.inCar && !v.userData.destroyed) consider(v.group.position.x, v.group.position.z, 0.8);
  const origin = { x: player.pos.x + fwd.x * 0.5, y: 1.45, z: player.pos.z + fwd.z * 0.5 };
  // fogonazo en la boca del cañón
  if (currentWeapon.muzzle) {
    const mp = new THREE.Vector3();
    currentWeapon.muzzle.getWorldPosition(mp);
    addEffect(createMuzzleFlash(), mp.x, mp.y, mp.z);
  }
  for (let i = 0; i < (weapon.pellets || 1); i++) {
    const spread = weapon.spread || 0.01;
    const dir = {
      x: aimDir.x + rand(-spread, spread), y: aimDir.y + rand(-spread, spread) * 0.6,
      z: aimDir.z + rand(-spread, spread),
    };
    const len = Math.hypot(dir.x, dir.y, dir.z);
    dir.x /= len; dir.y /= len; dir.z /= len;
    const { best, hit, dist } = shootRay(origin, dir, weapon);
    addEffect(createTracer(
      new THREE.Vector3(origin.x, origin.y, origin.z),
      new THREE.Vector3(hit.x, hit.y, hit.z),
    ), 0, 0, 0);
    if (!best) continue;
    const falloff = clamp(1 - dist / (weapon.range * 1.6), 0.35, 1);
    if (best.kind === 'ped') {
      hurtPed(best.ped, weapon.damage * falloff, { x: dir.x * 6, y: 3.5, z: dir.z * 6 });
      addEffect(createImpactBurst(0xff5566, 10), hit.x, hit.y, hit.z);
      hitmarker();
    } else if (best.kind === 'vehicle') {
      damageVehicle(best.vehicle, (weapon.damage * falloff) / 260, 'bullet');
      addEffect(createImpactBurst(0xffcc66, 12), hit.x, hit.y, hit.z);
      hitmarker();
      if (best.vehicle.userData.kind === 'police') addWanted(1, 'disparar a la policía');
    } else if (best.kind === 'prop') {
      best.prop.hp -= weapon.damage;
      addEffect(createImpactBurst(0xd8c8a8, 10), hit.x, hit.y, hit.z);
      if (best.prop.hp <= 0) breakProp(best.prop, { x: dir.x * 6, y: 3, z: dir.z * 6 });
      hitmarker();
    } else {
      addEffect(createImpactBurst(0xcfd6dd, 8), hit.x, hit.y, hit.z);
    }
  }
  updateHUD();
}

// ------------------------------------------------------------------ interacción
function nearestVehicle(maxDist = 4.6) {
  let best = null, bestD = maxDist;
  for (const v of allVehicles()) {
    if (v.userData.destroyed) continue;
    const p = v.group.position;
    const d = Math.hypot(p.x - player.pos.x, p.z - player.pos.z);
    if (d < bestD) { bestD = d; best = v; }
  }
  return best;
}
function nearestDoor(maxDist = 4.4) {
  let best = null, bestD = maxDist;
  for (const d of allDoors) {
    const dist = Math.hypot(d.x - player.pos.x, d.z - player.pos.z);
    if (dist < bestD) { bestD = dist; best = d; }
  }
  return best;
}
function toggleDoor(rec) {
  if (!rec) return;
  if (rec.locked) { toast('🔒 Cerrado'); beep(160, 0.12, 'square', 0.08); return; }
  rec.target = rec.target > 0.5 ? 0 : 1;
  sfx.door();
}
function enterCar(v) {
  if (!v || player.entering) return;
  if (v.userData.kind === 'traffic' || v.userData.kind === 'police') {
    addWanted(1, v.userData.kind === 'police' ? 'robar patrulla' : 'robar un carro');
    traffic.remove(v); police.remove(v);
    const ti = trafficCars.indexOf(v); if (ti >= 0) trafficCars.splice(ti, 1);
    const pi = policeCars.indexOf(v); if (pi >= 0) policeCars.splice(pi, 1);
    v.userData.kind = 'parked';
    if (!parkedCars.includes(v)) parkedCars.push(v);
  }
  player.entering = { vehicle: v, t: 0, phase: 'door' };
  sfx.carDoor();
}
function exitCarInstant() {
  if (player.inCar) {
    if (player.inCar.setDriverDoor) player.inCar.setDriverDoor(0);
    player.inCar = null;
  }
  player.entering = null;
  if (player.person) player.person.group.visible = true;
  playerHeadlight.intensity = 0;
}
function exitCar() {
  const v = player.inCar;
  if (!v) return;
  const speed = Math.abs(v.userData.physics ? v.userData.physics.speed : 0);
  if (speed > 8) toast('¡Saltaste del carro en marcha!', 1600);
  const ry = v.group.rotation.y;
  const side = { x: -Math.cos(ry), z: Math.sin(ry) }; // izquierda del carro
  player.pos.set(v.group.position.x + side.x * 2.1, 0, v.group.position.z + side.z * 2.1);
  if (speed > 8) damagePlayer(12, 'jump');
  if (v.setDriverDoor) v.setDriverDoor(1);
  setTimeout(() => { if (v.setDriverDoor) v.setDriverDoor(0); }, 650);
  sfx.carDoor();
  player.inCar = null;
  player.person.group.visible = true;
  playerHeadlight.intensity = 0;
}
function interactCar() {
  if (player.inCar) exitCar();
  else {
    const v = nearestVehicle();
    if (v) enterCar(v);
  }
}

// ------------------------------------------------------------------ entrada
window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (!state.started || state.paused) return;
  if (e.code === 'KeyF') interactCar();
  if (e.code === 'KeyE') toggleDoor(nearestDoor());
  if (e.code === 'KeyQ') equipWeapon(state.weaponIndex + 1);
  if (e.code.startsWith('Digit')) {
    const n = Number(e.code.slice(5));
    if (n >= 1 && n <= 5) equipWeapon(n - 1);
  }
  if (e.code === 'KeyC') cycleCamera();
  if (e.code === 'KeyL' && player.inCar) toggleLights();
  if (e.code === 'Space') e.preventDefault();
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });
function cycleCamera() {
  cam.mode = (cam.mode + 1) % 3;
  toast(['📷 Cámara normal', '📷 Cámara cercana', '📷 Cámara lejana'][cam.mode], 1100);
}
let lightsOn = false;
function toggleLights() {
  lightsOn = !lightsOn;
  if (player.inCar && player.inCar.setHeadlights) player.inCar.setHeadlights(lightsOn);
  toast(lightsOn ? '💡 Luces encendidas' : '💡 Luces apagadas', 1100);
}
// ratón: arrastrar para mirar, clic para atacar
let mouseDrag = null;
canvas.addEventListener('mousedown', (e) => { mouseDrag = { x: e.clientX, y: e.clientY, moved: 0 }; });
window.addEventListener('mousemove', (e) => {
  if (!mouseDrag) return;
  const dx = e.clientX - mouseDrag.x, dy = e.clientY - mouseDrag.y;
  mouseDrag.moved += Math.abs(dx) + Math.abs(dy);
  cam.yaw -= dx * 0.005;
  cam.pitch = clamp(cam.pitch + dy * 0.004, -0.15, 1.15);
  mouseDrag.x = e.clientX; mouseDrag.y = e.clientY;
});
window.addEventListener('mouseup', () => {
  if (mouseDrag && mouseDrag.moved < 6 && state.started && !state.paused && !player.inCar) attack();
  mouseDrag = null;
});
canvas.addEventListener('wheel', (e) => { cam.dist = clamp(cam.dist + Math.sign(e.deltaY) * 1.2, 4, 16); });
// táctil: joystick + arrastrar para mirar
const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
function setupTouch() {
  const base = $('joyBase'), knob = $('joyKnob');
  let joyId = null, lookId = null, lookLast = null;
  const setKnob = (dx, dy) => { knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`; };
  base.addEventListener('touchstart', (e) => { joyId = e.changedTouches[0].identifier; e.preventDefault(); }, { passive: false });
  window.addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) {
        const r = base.getBoundingClientRect();
        let dx = t.clientX - (r.left + r.width / 2), dy = t.clientY - (r.top + r.height / 2);
        const len = Math.hypot(dx, dy), max = r.width / 2 - 8;
        if (len > max) { dx = (dx / len) * max; dy = (dy / len) * max; }
        setKnob(dx, dy);
        joy.x = dx / max; joy.y = dy / max; joy.active = true;
      } else if (t.identifier === lookId && lookLast) {
        cam.yaw -= (t.clientX - lookLast.x) * 0.0075;
        cam.pitch = clamp(cam.pitch + (t.clientY - lookLast.y) * 0.005, -0.15, 1.15);
        lookLast = { x: t.clientX, y: t.clientY };
      }
    }
    if (state.started) e.preventDefault();
  }, { passive: false });
  const endTouch = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) { joyId = null; joy.x = 0; joy.y = 0; joy.active = false; setKnob(0, 0); }
      if (t.identifier === lookId) { lookId = null; lookLast = null; }
    }
  };
  window.addEventListener('touchend', endTouch);
  window.addEventListener('touchcancel', endTouch);
  canvas.addEventListener('touchstart', (e) => {
    const t = e.changedTouches[0];
    lookId = t.identifier; lookLast = { x: t.clientX, y: t.clientY };
  }, { passive: true });
  const bindHold = (id, prop) => {
    const el = $(id);
    el.addEventListener('touchstart', (e) => { touchBtn[prop] = true; el.classList.add('on'); e.preventDefault(); }, { passive: false });
    el.addEventListener('touchend', (e) => { touchBtn[prop] = false; el.classList.remove('on'); e.preventDefault(); }, { passive: false });
    el.addEventListener('mousedown', () => { touchBtn[prop] = true; });
    el.addEventListener('mouseup', () => { touchBtn[prop] = false; });
  };
  bindHold('btnAttack', 'attack');
  bindHold('btnGas', 'gas');
  bindHold('btnBrake', 'brake');
  $('btnJump').addEventListener('touchstart', (e) => { e.preventDefault(); jump(); }, { passive: false });
  $('btnRun').addEventListener('touchstart', (e) => {
    e.preventDefault();
    touchBtn.run = !touchBtn.run;
    $('btnRun').classList.toggle('on', touchBtn.run);
  }, { passive: false });
  $('btnWeapon').addEventListener('touchstart', (e) => { e.preventDefault(); equipWeapon(state.weaponIndex + 1); }, { passive: false });
  $('btnCar').addEventListener('touchstart', (e) => { e.preventDefault(); interactCar(); }, { passive: false });
  $('btnDoor').addEventListener('touchstart', (e) => { e.preventDefault(); toggleDoor(nearestDoor()); }, { passive: false });
  $('btnCamera').addEventListener('touchstart', (e) => { e.preventDefault(); cycleCamera(); }, { passive: false });
  $('btnFull').addEventListener('touchstart', (e) => { e.preventDefault(); goFullscreen(); }, { passive: false });
  $('btnPause').addEventListener('touchstart', (e) => { e.preventDefault(); setPaused(true); }, { passive: false });
}
function jump() {
  if (player.inCar || player.entering) return;
  if (player.grounded) { player.velY = 5.6; player.grounded = false; }
}
async function goFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => document.documentElement.requestFullscreen());
      if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape').catch(() => {});
    } else {
      await document.exitFullscreen();
    }
  } catch (e) { /* algunos navegadores no dejan */ }
  setTimeout(onResize, 150);
}

// ------------------------------------------------------------------ actualización
function inputVector() {
  let ix = 0, iz = 0;
  if (keys.KeyW || keys.ArrowUp) iz += 1;
  if (keys.KeyS || keys.ArrowDown) iz -= 1;
  if (keys.KeyA || keys.ArrowLeft) ix -= 1;
  if (keys.KeyD || keys.ArrowRight) ix += 1;
  if (joy.active) { ix += joy.x; iz -= joy.y; }
  const len = Math.hypot(ix, iz);
  if (len > 1) { ix /= len; iz /= len; }
  return { ix, iz, mag: Math.min(1, len) };
}
function updatePlayer(dt) {
  const person = player.person;
  if (player.entering) {
    const ent = player.entering;
    ent.t += dt;
    const v = ent.vehicle;
    if (v.setDriverDoor) v.setDriverDoor(clamp(ent.t / 0.35, 0, 1));
    const ry = v.group.rotation.y;
    const side = { x: -Math.cos(ry), z: Math.sin(ry) };
    const doorPos = {
      x: v.group.position.x + side.x * 1.7 + Math.sin(ry) * 0.4,
      z: v.group.position.z + side.z * 1.7 + Math.cos(ry) * 0.4,
    };
    const k = clamp(dt * 7, 0, 1);
    player.pos.x = lerp(player.pos.x, doorPos.x, k);
    player.pos.z = lerp(player.pos.z, doorPos.z, k);
    player.heading = Math.atan2(v.group.position.x - player.pos.x, v.group.position.z - player.pos.z);
    person.group.position.copy(player.pos);
    person.group.rotation.y = player.heading;
    person.animate(state.time, 2.2, {});
    if (ent.t > 0.55) {
      player.inCar = v;
      player.entering = null;
      if (!v.userData.physics) {
        v.userData.physics = new VehiclePhysics({ topSpeed: v.topSpeed || 42, acceleration: v.acceleration || 9 });
      }
      const ph = v.userData.physics;
      ph.position = { x: v.group.position.x, z: v.group.position.z };
      ph.heading = v.group.rotation.y;
      ph.speed = 0;
      if (v.setDriverDoor) v.setDriverDoor(0);
      sfx.carDoor();
      if (lightsOn && v.setHeadlights) v.setHeadlights(true);
      toast(isTouch ? '🚗 Joystick para manejar · 🛑 freno · botón 🚗 para bajar' : '🚗 WASD manejar · Espacio freno de mano · F bajar', 3200);
    }
    return;
  }
  if (player.inCar) { updateDriving(dt); return; }
  const { ix, iz, mag } = inputVector();
  const running = keys.ShiftLeft || keys.ShiftRight || touchBtn.run;
  const maxSpeed = running ? 8.6 : 4.6;
  const fwd = { x: -Math.sin(cam.yaw), z: -Math.cos(cam.yaw) };
  const right = { x: -fwd.z, z: fwd.x };
  const mx = fwd.x * iz + right.x * ix;
  const mz = fwd.z * iz + right.z * ix;
  const mLen = Math.hypot(mx, mz);
  player.speed = lerp(player.speed, mag > 0.08 ? maxSpeed * mag : 0, clamp(dt * 10, 0, 1));
  if (mLen > 0.08 && !player.dead) {
    const targetHeading = Math.atan2(mx / mLen, mz / mLen);
    let diff = targetHeading - player.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    player.heading += diff * clamp(dt * 14, 0, 1);
    player.pos.x += (mx / mLen) * player.speed * dt;
    player.pos.z += (mz / mLen) * player.speed * dt;
  }
  if (keys.Space) jump();
  // gravedad / salto
  if (!player.grounded) {
    player.velY -= 15 * dt;
    player.pos.y += player.velY * dt;
    if (player.pos.y <= 0) { player.pos.y = 0; player.velY = 0; player.grounded = true; }
  }
  resolveCircleCollisions(player.pos, PLAYER_RADIUS, colliders);
  clampToBounds(player.pos, WORLD_BOUND);
  // ataque mantenido (automático solo en rifle)
  attackHeld = touchBtn.attack;
  if (attackHeld) {
    const type = WEAPON_TYPES[state.weaponIndex];
    if (type === 'rifle' || attackCooldown <= 0) attack();
  }
  player.punchT = Math.max(0, player.punchT - dt * 3.2);
  player.hurtT = Math.max(0, player.hurtT - dt);
  person.group.position.copy(player.pos);
  person.group.rotation.y = player.heading;
  const aiming = state.time < player.aimUntil && WEAPON_TYPES[state.weaponIndex] !== 'fists';
  person.animate(state.time, player.grounded ? player.speed : 0, {
    punch: player.punchT, aim: aiming, hurt: player.hurtT > 0 ? 1 : 0,
    carry: WEAPON_TYPES[state.weaponIndex] !== 'fists' && !aiming,
  });
  $('crosshair').classList.toggle('hidden', !(aiming || WEAPON_TYPES[state.weaponIndex] === 'pistol' || WEAPON_TYPES[state.weaponIndex] === 'shotgun' || WEAPON_TYPES[state.weaponIndex] === 'rifle'));
}
function updateDriving(dt) {
  const v = player.inCar;
  const ph = v.userData.physics;
  const { ix, iz } = inputVector();
  const throttle = clamp(Math.max(iz, 0) + (touchBtn.gas ? 1 : 0), 0, 1);
  const brake = clamp(Math.max(-iz, 0) + (touchBtn.brake ? 1 : 0), 0, 1);
  const prevSpeed = ph.speed;
  const prevPos = { x: ph.position.x, z: ph.position.z };
  ph.update(dt, {
    throttle, brake, steer: clamp(ix, -1, 1),
    handbrake: !!keys.Space,
  });
  // colisiones: dos círculos (frente y atrás)
  const dims = v.dimensions || { width: 1.9, length: 4.5 };
  const fwd = { x: Math.sin(ph.heading), z: Math.cos(ph.heading) };
  let impact = 0;
  for (const off of [dims.length / 2 - 0.7, -(dims.length / 2 - 0.7)]) {
    const c = { x: ph.position.x + fwd.x * off, z: ph.position.z + fwd.z * off };
    const before = { ...c };
    resolveCircleCollisions(c, dims.width / 2 + 0.15, colliders);
    const pushed = Math.hypot(c.x - before.x, c.z - before.z);
    if (pushed > 0.001) {
      ph.position.x += c.x - before.x;
      ph.position.z += c.z - before.z;
      impact = Math.max(impact, Math.abs(prevSpeed));
    }
  }
  clampToBounds(ph.position, WORLD_BOUND);
  if (impact > 4) {
    const sev = clamp((impact - 3) / 26, 0.02, 0.5);
    damageVehicle(v, sev, 'crash');
    sfx.crash(clamp(impact / 22, 0.2, 1));
    state.shake = Math.max(state.shake, clamp(impact / 30, 0.15, 0.8));
    if (ph.impact) ph.impact(sev);
    ph.speed *= impact > 12 ? 0.35 : 0.65;
    if (impact > 14) damagePlayer((impact - 12) * 0.8, 'crash');
  }
  // chocar con otros carros y props
  const speedNow = Math.hypot(ph.velocity.x, ph.velocity.z);
  for (const other of allVehicles()) {
    if (other === v) continue;
    const p = other.group.position;
    const d = Math.hypot(p.x - ph.position.x, p.z - ph.position.z);
    const minD = (dims.length + (other.dimensions?.length || 4.5)) / 2 - 0.6;
    if (d < minD && d > 0.01) {
      const push = (minD - d) / 2;
      const nx = (p.x - ph.position.x) / d, nz = (p.z - ph.position.z) / d;
      if (!other.userData.destroyed && other.userData.kind === 'parked') {
        p.x += nx * push * 1.6; p.z += nz * push * 1.6;
        other.group.rotation.y += rand(-0.06, 0.06) * clamp(speedNow / 8, 0.2, 1.6);
      }
      ph.position.x -= nx * push * 0.7; ph.position.z -= nz * push * 0.7;
      if (speedNow > 5 && (v.userData.crashCooldown || 0) <= 0) {
        v.userData.crashCooldown = 0.7;
        damageVehicle(v, clamp(speedNow / 160, 0.03, 0.3), 'crash');
        damageVehicle(other, clamp(speedNow / 130, 0.04, 0.35), 'crash');
        sfx.crash(clamp(speedNow / 24, 0.2, 1));
        state.shake = Math.max(state.shake, 0.35);
        ph.speed *= 0.72;
        if (other.userData.kind === 'police') addWanted(1, 'chocar patrulla');
      }
    }
  }
  v.userData.crashCooldown = Math.max(0, (v.userData.crashCooldown || 0) - dt);
  for (const b of breakables) {
    if (b.broken) continue;
    const d = Math.hypot(b.x - ph.position.x, b.z - ph.position.z);
    if (d < b.radius + dims.width / 2 + 0.5 && speedNow > 3.5) {
      breakProp(b, { x: ph.velocity.x * 1.4, y: 4, z: ph.velocity.z * 1.4 });
      damageVehicle(v, b.type === 'tree' ? 0.08 : 0.025, 'crash');
      sfx.crash(0.45);
      if (b.type === 'tree' || b.type === 'lamp') ph.speed *= 0.82;
      if (rng() < 0.4) addWanted(1, 'destrucción');
    }
  }
  // atropellar peatones
  for (const ped of peds) {
    if (ped.userData.dead || ped.ragdollActive) continue;
    const p = ped.group.position;
    if (Math.hypot(p.x - ph.position.x, p.z - ph.position.z) < 1.7 && speedNow > 2.5) {
      hurtPed(ped, speedNow * 7, {
        x: ph.velocity.x * 1.15 + rand(-2, 2), y: clamp(speedNow * 0.45, 3, 9), z: ph.velocity.z * 1.15 + rand(-2, 2),
      });
      sfx.crash(0.5);
      state.shake = Math.max(state.shake, 0.3);
    }
  }
  v.group.position.set(ph.position.x, 0.05, ph.position.z);
  v.group.rotation.y = ph.heading;
  if (v.updateVisual) {
    v.updateVisual(dt, {
      speed: ph.speed, steerAngle: ph.steeringAngle, wheelSpin: ph.wheelSpin,
      bodyRoll: ph.bodyRoll, bodyPitch: ph.bodyPitch, suspension: ph.suspension,
    });
  }
  if (v.setBrakeLights) v.setBrakeLights(brake > 0.1 || !!keys.Space);
  if (v.setReverseLights) v.setReverseLights(ph.speed < -0.4);
  player.pos.set(ph.position.x, 0, ph.position.z);
  player.heading = ph.heading;
  player.speed = Math.abs(ph.speed);
  // jugador sentado visible
  const seat = {
    x: ph.position.x - Math.cos(ph.heading) * 0.42 + Math.sin(ph.heading) * 0.1,
    z: ph.position.z + Math.sin(ph.heading) * 0.42 + Math.cos(ph.heading) * 0.1,
  };
  player.person.group.visible = v.type === 'motorcycle';
  player.person.group.position.set(seat.x, 0.32, seat.z);
  player.person.group.rotation.y = ph.heading;
  player.person.animate(state.time, 0, { carry: true });
  // faro del jugador
  if (lightsOn) {
    playerHeadlight.intensity = 260;
    playerHeadlight.position.set(ph.position.x + fwd.x * 2, 1.1, ph.position.z + fwd.z * 2);
    playerHeadlight.target.position.set(ph.position.x + fwd.x * 42, 0.2, ph.position.z + fwd.z * 42);
  } else playerHeadlight.intensity = 0;
  // sonido motor
  if (engineGain) {
    engineGain.gain.value = 0.035 + Math.abs(ph.rpm) * 0.05;
    engineOsc.frequency.value = 55 + ph.rpm * 165;
  }
  $('speedVal').textContent = Math.round(Math.abs(ph.speed) * 3.6);
  $('gear').textContent = ph.gear === -1 ? 'R' : ph.gear === 0 ? 'N' : `D${ph.gear}`;
  // cámara sigue detrás al manejar (suave, si no estás mirando)
  if (!mouseDrag && !joy.active) {
    let desired = ph.heading + Math.PI;
    let diff = desired - cam.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    if (Math.abs(ph.speed) > 3) cam.yaw += diff * clamp(dt * 1.6, 0, 1);
  }
  void prevPos;
}
function updateCamera(dt) {
  const target = player.inCar
    ? new THREE.Vector3(player.pos.x, 1.5, player.pos.z)
    : new THREE.Vector3(player.pos.x, 1.65 + player.pos.y, player.pos.z);
  // dentro de un edificio: cámara más corta para no atravesar paredes
  let inside = false;
  if (!player.inCar) {
    for (const b of buildings) {
      if (!b.enterable) continue;
      if (Math.abs(player.pos.x - b.x) < (b.built.width || 24) / 2 && Math.abs(player.pos.z - b.z) < (b.built.depth || 22) / 2) { inside = true; break; }
    }
  }
  const baseDist = [8.5, 5.2, 13][cam.mode] * (player.inCar ? 1.45 : 1);
  const dist = inside ? 3.4 : baseDist;
  const pitch = inside ? Math.min(cam.pitch, 0.42) : cam.pitch;
  const desired = new THREE.Vector3(
    target.x + Math.sin(cam.yaw) * Math.cos(pitch) * dist,
    target.y + Math.sin(pitch) * dist + 0.6,
    target.z + Math.cos(cam.yaw) * Math.cos(pitch) * dist,
  );
  desired.y = Math.max(desired.y, 0.7);
  cam.pos.lerp(desired, clamp(dt * (inside ? 14 : 7), 0, 1));
  camera.position.copy(cam.pos);
  if (state.shake > 0.003) {
    camera.position.x += rand(-1, 1) * state.shake * 0.22;
    camera.position.y += rand(-1, 1) * state.shake * 0.18;
    state.shake *= Math.pow(0.0018, dt);
  }
  camera.lookAt(target.x, target.y + 0.25, target.z);
}

function obstaclesNear(x, z, radius) {
  const list = [];
  for (const v of parkedCars) {
    const p = v.group.position;
    if (dist2(x, z, p.x, p.z) < radius * radius) list.push({ x: p.x, z: p.z, radius: (v.dimensions?.length || 4.5) / 2 });
  }
  for (const b of breakables) {
    if (!b.broken && dist2(x, z, b.x, b.z) < radius * radius) list.push({ x: b.x, z: b.z, radius: b.radius });
  }
  for (const ped of peds) {
    if (ped.userData.dead || ped.ragdollActive) continue;
    const p = ped.group.position;
    if (dist2(x, z, p.x, p.z) < radius * radius) list.push({ x: p.x, z: p.z, radius: 0.45 });
  }
  return list;
}
let lightPhase = 0;
function updateBots(dt) {
  lightPhase = (state.time % 24);
  const nsGreen = lightPhase < 10 || lightPhase > 21;
  const playerCtx = {
    x: player.pos.x, z: player.pos.z, speed: player.speed,
    inCar: !!player.inCar, aiming: state.time < player.aimUntil && WEAPON_TYPES[state.weaponIndex] !== 'fists',
  };
  const trafficObstacles = obstaclesNear(player.pos.x, player.pos.z, 260);
  traffic.update(dt, {
    player: playerCtx, obstacles: trafficObstacles, time: state.time, threat: state.threat,
    lightForAxis: (axis) => (axis === 'ns' ? (nsGreen ? 'green' : 'red') : (nsGreen ? 'red' : 'green')),
    onHonk: (v) => { if (Math.hypot(v.group.position.x - player.pos.x, v.group.position.z - player.pos.z) < 42) sfx.honk(); },
  });
  // tráfico atropella peatones si van rápido (raro: frenan antes)
  for (const v of trafficCars) {
    const p = v.group.position;
    if (dist2(p.x, p.z, player.pos.x, player.pos.z) > 160 * 160) continue;
    for (const ped of peds) {
      if (ped.userData.dead || ped.ragdollActive) continue;
      const pp = ped.group.position;
      if (Math.hypot(pp.x - p.x, pp.z - p.z) < 1.5) {
        hurtPed(ped, 55, { x: Math.sin(v.group.rotation.y) * 8, y: 5, z: Math.cos(v.group.rotation.y) * 8 }, false);
      }
    }
  }
  pedestrians.update(dt, {
    player: playerCtx, time: state.time, threat: state.threat,
    vehicles: [...trafficCars, ...policeCars, ...(player.inCar ? [player.inCar] : [])]
      .map((v) => ({ x: v.group.position.x, z: v.group.position.z, heading: v.group.rotation.y, speed: v === player.inCar ? player.speed : 9 })),
  });
  // peatones: ragdoll, muerte y respawn
  for (const ped of peds) {
    if (ped.ragdollActive) ped.updateRagdoll(dt);
    ped.userData.hurtT = Math.max(0, (ped.userData.hurtT || 0) - dt);
    if (ped.userData.getUpT !== undefined && !ped.userData.dead) {
      ped.userData.getUpT -= dt;
      if (ped.userData.getUpT <= 0) { ped.resetPose(); delete ped.userData.getUpT; }
    }
    if (ped.userData.dead) {
      ped.userData.deadT += dt;
      if (ped.userData.deadT > 14) {
        // respawn lejos del jugador, en una acera
        const ang = rand(0, Math.PI * 2);
        const nx = clamp(player.pos.x + Math.cos(ang) * rand(90, 150), -600, 600);
        const nz = clamp(player.pos.z + Math.sin(ang) * rand(90, 150), -600, 600);
        ped.group.position.set(nx, 0.21, nz);
        ped.resetPose();
        ped.userData.health = 60; ped.userData.dead = false; ped.userData.deadT = 0;
        ped.group.userData.dead = false;
      }
    }
  }
  // policía
  ensurePolice();
  police.update(dt, {
    player: playerCtx, wanted: state.wanted, time: state.time,
    obstacles: trafficObstacles,
    onRam: (strength) => {
      if (player.inCar) {
        damageVehicle(player.inCar, strength * 0.09, 'ram');
        state.shake = Math.max(state.shake, strength * 0.55);
        sfx.crash(strength);
      } else if (strength > 0.55) {
        damagePlayer(strength * 14, 'ram');
      }
    },
    onBust: (progress) => {
      state.bust = progress;
      $('bustWrap').classList.toggle('hidden', !(progress > 0.03 && state.wanted > 0));
      $('bustBar').style.width = `${progress * 100}%`;
      if (progress >= 1 && !player.dead) wasted('bust');
    },
  });
  // policía dispara a wanted alto si vas a pie
  if (state.wanted >= 3 && !player.inCar && !player.dead) {
    for (const v of policeCars) {
      if (v.userData.destroyed) continue;
      v.userData.shootT = (v.userData.shootT ?? 2) - dt;
      const p = v.group.position;
      const d = Math.hypot(p.x - player.pos.x, p.z - player.pos.z);
      if (v.userData.shootT <= 0 && d > 9 && d < 38) {
        v.userData.shootT = rand(1.1, 2.2);
        const from = new THREE.Vector3(p.x, 1.3, p.z);
        const hitChance = clamp(0.62 - player.speed * 0.045 - d * 0.006, 0.12, 0.6);
        const to = new THREE.Vector3(
          player.pos.x + rand(-1.6, 1.6), rand(0.6, 1.7), player.pos.z + rand(-1.6, 1.6),
        );
        addEffect(createTracer(from, to), 0, 0, 0);
        addEffect(createMuzzleFlash(), from.x, from.y, from.z);
        sfx.shot();
        if (rng() < hitChance) damagePlayer(rand(5, 11), 'shot');
      }
    }
  }
  // sirena según cercanía
  if (sirenGain) {
    let nearest = Infinity;
    if (state.wanted > 0) {
      for (const v of policeCars) {
        if (v.userData.destroyed) continue;
        nearest = Math.min(nearest, Math.hypot(v.group.position.x - player.pos.x, v.group.position.z - player.pos.z));
      }
    }
    sirenGain.gain.value = nearest < 90 ? clamp(0.05 * (1 - nearest / 90), 0, 0.05) : 0;
    sirenOsc.frequency.value = 720 + Math.sin(state.time * 6.5) * 190;
  }
  // wanted se enfría si no cometes delitos y la policía está lejos
  if (state.wanted > 0 && state.time - state.lastCrime > 28) {
    let nearest = Infinity;
    for (const v of policeCars) {
      if (!v.userData.destroyed) nearest = Math.min(nearest, Math.hypot(v.group.position.x - player.pos.x, v.group.position.z - player.pos.z));
    }
    if (nearest > 85) {
      state.wanted--;
      state.lastCrime = state.time;
      toast(state.wanted === 0 ? '✅ La policía perdió tu rastro' : `⭐ Búsqueda baja a ${state.wanted}`);
      updateHUD();
    }
  }
  // semáforos visuales
  for (const tl of trafficLights) {
    if (tl.setState) tl.setState(nsGreen ? 'green' : 'red');
  }
}
function updateDoorsAndEffects(dt) {
  for (const rec of allDoors) {
    if (Math.abs(rec.t - rec.target) > 0.001) {
      rec.t += clamp(rec.target - rec.t, -dt * 2.6, dt * 2.6);
      if (rec.door.setOpen) rec.door.setOpen(clamp(rec.t, 0, 1));
      if (rec.blocker) rec.blocker.disabled = rec.t > 0.45;
    }
  }
  for (let i = effects.length - 1; i >= 0; i--) {
    const fx = effects[i];
    fx.update(dt);
    if (fx.done) { scene.remove(fx.group); effects.splice(i, 1); }
  }
  for (const b of breakables) {
    if (b.broken && b.obj.update && dist2(b.x, b.z, player.pos.x, player.pos.z) < 200 * 200) b.obj.update(dt);
  }
  for (const v of allVehicles()) {
    if ((v.userData.damage || 0) >= 0.55 && v.updateVisual && v !== player.inCar) {
      if (dist2(v.group.position.x, v.group.position.z, player.pos.x, player.pos.z) < 160 * 160) {
        v.updateVisual(dt, { speed: 0, steerAngle: 0, wheelSpin: v.userData.spin || 0 });
      }
    }
  }
  if (oceanMat) oceanMat.color.offsetHSL(0, 0, Math.sin(state.time * 0.7) * 0.00012);
  for (const c of clouds) {
    c.position.x += dt * 1.6;
    if (c.position.x > 1050) c.position.x = -1050;
  }
}
// ------------------------------------------------------------------ día/noche
const SKY_KEYS = [
  { t: 0.0, top: 0x060b24, hor: 0x101a38, sun: 0x8fb4e8, fog: 0x0d1730, hemi: 0.46, sunI: 0.0 },
  { t: 0.24, top: 0x060b24, hor: 0x1a2447, sun: 0x8fb4e8, fog: 0x101c3a, hemi: 0.34, sunI: 0.0 },
  { t: 0.30, top: 0x3a6fb8, hor: 0xffb37a, sun: 0xffc38a, fog: 0xe8c9a8, hemi: 0.62, sunI: 1.5 },
  { t: 0.42, top: 0x2f7fd0, hor: 0xcfe4f5, sun: 0xfff2cc, fog: 0xcfe4f5, hemi: 0.9, sunI: 2.5 },
  { t: 0.62, top: 0x2a74c8, hor: 0xd8e9f2, sun: 0xfff0c8, fog: 0xd2e4f0, hemi: 0.88, sunI: 2.4 },
  { t: 0.74, top: 0x35508f, hor: 0xff9e5e, sun: 0xffab5e, fog: 0xeac39e, hemi: 0.66, sunI: 1.7 },
  { t: 0.80, top: 0x1c2a5e, hor: 0xd96a6a, sun: 0xff8a5e, fog: 0x8a6a7a, hemi: 0.45, sunI: 0.6 },
  { t: 0.86, top: 0x060b24, hor: 0x141f42, sun: 0x8fb4e8, fog: 0x0d1730, hemi: 0.46, sunI: 0.0 },
  { t: 1.0, top: 0x060b24, hor: 0x101a38, sun: 0x8fb4e8, fog: 0x0d1730, hemi: 0.46, sunI: 0.0 },
];
const _c1 = new THREE.Color(), _c2 = new THREE.Color();
function skyLerp(key, t) {
  for (let i = 0; i < SKY_KEYS.length - 1; i++) {
    const a = SKY_KEYS[i], b = SKY_KEYS[i + 1];
    if (t >= a.t && t <= b.t) {
      const k = (t - a.t) / (b.t - a.t || 1);
      if (key === 'hemi' || key === 'sunI') return lerp(a[key], b[key], k);
      _c1.setHex(a[key]); _c2.setHex(b[key]);
      return _c1.lerp(_c2, k);
    }
  }
  return _c1.setHex(SKY_KEYS[0][key]);
}
function updateDayNight(dt) {
  if (state.timeMode === 'cycle') state.dayTime = (state.dayTime + dt / 420) % 1; // día completo 7 min
  else if (state.timeMode === 'day') state.dayTime = 0.5;
  else if (state.timeMode === 'sunset') state.dayTime = 0.735;
  else if (state.timeMode === 'night') state.dayTime = 0.95;
  const t = state.dayTime;
  const sunAng = (t - 0.28) / 0.56 * Math.PI; // amanece 0.28, atardece 0.84
  const elev = Math.sin(sunAng);
  const sunDir = new THREE.Vector3(Math.cos(sunAng) * 0.85, Math.max(elev, -0.25), 0.45).normalize();
  skyUniforms.topColor.value.copy(skyLerp('top', t));
  skyUniforms.horizonColor.value.copy(skyLerp('hor', t));
  skyUniforms.sunColor.value.copy(skyLerp('sun', t));
  skyUniforms.sunDir.value.copy(elev > -0.12 ? sunDir : new THREE.Vector3(-0.4, 0.75, -0.3).normalize());
  scene.fog.color.copy(skyLerp('fog', t));
  scene.fog.near = elev > 0.1 ? 150 : 105;
  scene.fog.far = elev > 0.1 ? 620 : 460;
  hemi.intensity = skyLerp('hemi', t);
  hemi.color.copy(skyLerp('hor', t)).lerp(new THREE.Color(0xffffff), 0.4);
  sun.intensity = skyLerp('sunI', t);
  sun.color.copy(skyLerp('sun', t));
  sun.position.set(player.pos.x + sunDir.x * 260, Math.max(28, sunDir.y * 260), player.pos.z + sunDir.z * 260);
  sun.target.position.set(player.pos.x, 0, player.pos.z);
  moonLight.intensity = elev < 0 ? 0.85 : 0;
  moonLight.position.set(player.pos.x - 120, 200, player.pos.z - 80);
  const night = elev < 0.06;
  if (night !== updateDayNight._night) {
    updateDayNight._night = night;
    for (const rec of lamps) if (rec.obj.setOn && !rec.broken) rec.obj.setOn(night);
    for (const v of trafficCars) if (v.setHeadlights) v.setHeadlights(night);
    if (night && !lightsOn && player.inCar) { lightsOn = true; if (player.inCar.setHeadlights) player.inCar.setHeadlights(true); }
  }
  sky.position.set(camera.position.x, 0, camera.position.z);
  const hours = Math.floor(t * 24), mins = Math.floor((t * 24 - hours) * 60);
  $('clock').textContent = `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}
// ------------------------------------------------------------------ culling y minimapa
let cullTimer = 0;
function updateCulling(dt) {
  cullTimer -= dt;
  if (cullTimer > 0) return;
  cullTimer = 0.35;
  const px = player.pos.x, pz = player.pos.z;
  for (const c of cullSets) {
    const d = c.dist * quality.cull;
    const visible = dist2(px, pz, c.x, c.z) < d * d;
    if (c.obj.visible !== visible) c.obj.visible = visible;
  }
  for (const v of trafficCars) {
    const p = v.group.position;
    v.group.visible = dist2(px, pz, p.x, p.z) < 230 * 230;
  }
  for (const ped of peds) {
    const p = ped.group.position;
    ped.group.visible = dist2(px, pz, p.x, p.z) < 150 * 150;
  }
}
const minimapCtx = $('minimap').getContext('2d');
function drawMinimap() {
  const g = minimapCtx, S = 132, scale = S / 340;
  g.fillStyle = '#2c4a34'; g.fillRect(0, 0, S, S);
  g.fillStyle = '#1a6f9e';
  const beachX = S / 2 + (BEACH_X - player.pos.x) * scale;
  if (beachX < S) g.fillRect(Math.max(0, beachX), 0, S, S);
  g.strokeStyle = 'rgba(230,235,240,0.85)'; g.lineWidth = 5;
  for (const c of ROAD_COORDS) {
    const x = S / 2 + (c - player.pos.x) * scale;
    if (x > -8 && x < S + 8) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, S); g.stroke(); }
    const z = S / 2 + (c - player.pos.z) * scale;
    if (z > -8 && z < S + 8) { g.beginPath(); g.moveTo(0, z); g.lineTo(S, z); g.stroke(); }
  }
  // policía
  if (state.wanted > 0) {
    g.fillStyle = Math.floor(state.time * 3) % 2 ? '#ff3344' : '#3388ff';
    for (const v of policeCars) {
      if (v.userData.destroyed) continue;
      const x = S / 2 + (v.group.position.x - player.pos.x) * scale;
      const z = S / 2 + (v.group.position.z - player.pos.z) * scale;
      if (x > 0 && x < S && z > 0 && z < S) { g.beginPath(); g.arc(x, z, 4, 0, 6.29); g.fill(); }
    }
  }
  // jugador (flecha)
  g.save();
  g.translate(S / 2, S / 2);
  g.rotate(Math.atan2(Math.sin(player.heading), -Math.cos(player.heading)) + Math.PI);
  g.fillStyle = '#ffd23e';
  g.strokeStyle = '#000'; g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(0, -9); g.lineTo(6, 7); g.lineTo(0, 3); g.lineTo(-6, 7); g.closePath();
  g.fill(); g.stroke();
  g.restore();
  g.fillStyle = '#fff'; g.font = 'bold 13px sans-serif'; g.fillText('N', S / 2 - 4, 15);
}
// ------------------------------------------------------------------ UI contextual
let uiTimer = 0;
function updateContextUI(dt) {
  uiTimer -= dt;
  if (uiTimer > 0) return;
  uiTimer = 0.15;
  const inCar = !!player.inCar;
  $('speedo').classList.toggle('hidden', !inCar);
  $('driveBtns').classList.toggle('hidden', !(isTouch && inCar));
  $('btnCluster').classList.toggle('hidden', inCar);
  const nearCar = !inCar && !player.entering ? nearestVehicle() : null;
  const nearDoor = !inCar ? nearestDoor() : null;
  $('btnCar').classList.toggle('hidden', !(isTouch && (inCar || nearCar)));
  $('btnCar').textContent = inCar ? '🚶' : '🚗';
  $('btnDoor').classList.toggle('hidden', !(isTouch && nearDoor && !nearDoor.locked));
  let prompt = '';
  if (nearDoor && !nearDoor.locked) prompt = isTouch ? '🚪 Toca para ' + (nearDoor.target > 0.5 ? 'cerrar' : 'abrir') + ' la puerta' : `E — ${nearDoor.target > 0.5 ? 'Cerrar' : 'Abrir'} puerta`;
  else if (nearDoor && nearDoor.locked) prompt = '🔒 Cerrado';
  else if (nearCar) prompt = isTouch ? `🚗 ${VEHICLE_NAMES[nearCar.type] || nearCar.type} — toca para subirte` : `F — Subirse al ${VEHICLE_NAMES[nearCar.type] || nearCar.type}`;
  else if (inCar) prompt = '';
  const el = $('prompt');
  el.textContent = prompt;
  el.classList.toggle('hidden', !prompt);
  const district = districtOf(player.pos.x, player.pos.z);
  if (district !== state.district) { state.district = district; updateHUD(); }
  drawMinimap();
}

// ------------------------------------------------------------------ bucle principal
let lastT = performance.now(), fpsEMA = 60, qualityTimer = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const dt = clamp((now - lastT) / 1000, 0.001, 0.05);
  lastT = now;
  if (!state.started || state.paused) {
    // cámara orbital de fondo en la pantalla de inicio
    if (!state.started && player.person) {
      const a = now * 0.00012;
      camera.position.set(player.pos.x + Math.sin(a) * 26, 13, player.pos.z + Math.cos(a) * 26);
      camera.lookAt(player.pos.x, 2, player.pos.z);
      updateDayNight(0);
      renderer.render(scene, camera);
    }
    return;
  }
  state.time += dt;
  attackCooldown = Math.max(0, attackCooldown - dt);
  fpsEMA = lerp(fpsEMA, 1 / dt, 0.04);
  if (quality.mode === 'auto') {
    qualityTimer += dt;
    if (qualityTimer > 4) {
      qualityTimer = 0;
      if (fpsEMA < 27 && quality.level > 0) applyQuality(quality.level - 1);
      else if (fpsEMA > 55 && quality.level < 2) applyQuality(quality.level + 1);
    }
  }
  if (state.health < 100 && state.wanted === 0 && !player.dead) {
    state.health = Math.min(100, state.health + dt * 1.6);
    if (Math.floor(state.time * 2) !== Math.floor((state.time - dt) * 2)) updateHUD();
  }
  if (!player.inCar && engineGain) engineGain.gain.value = Math.max(0, engineGain.gain.value - dt * 0.2);
  updatePlayer(dt);
  updateBots(dt);
  updateDoorsAndEffects(dt);
  updateCamera(dt);
  updateDayNight(dt);
  updateCulling(dt);
  updateContextUI(dt);
  renderer.render(scene, camera);
}
// ------------------------------------------------------------------ pausa e inicio
function setPaused(p) {
  if (!state.started) return;
  state.paused = p;
  $('pauseScreen').classList.toggle('hidden', !p);
}
$('resumeBtn').addEventListener('click', () => setPaused(false));
$('pauseFullBtn').addEventListener('click', () => goFullscreen());
$('respawnBtn').addEventListener('click', () => {
  setPaused(false);
  exitCarInstant();
  player.pos.set(14, 0, 30); state.health = 100; state.wanted = 0;
  toast('🏥 Hospital de Chato City');
  updateHUD();
});
$('qualitySel').addEventListener('change', (e) => {
  quality.mode = e.target.value;
  if (quality.mode === 'high') applyQuality(2);
  else if (quality.mode === 'medium') applyQuality(1);
  else if (quality.mode === 'low') applyQuality(0);
  else applyQuality(1);
});
$('timeSel').addEventListener('change', (e) => { state.timeMode = e.target.value; });
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' || e.code === 'KeyP') setPaused(!state.paused);
});
async function init() {
  onResize();
  applyQuality(1);
  const loadBar = $('loadBar'), loadText = $('loadText');
  await buildCity((k) => {
    loadBar.style.width = `${Math.round(k * 88)}%`;
    loadText.textContent = `Construyendo la ciudad… ${Math.round(k * 100)}%`;
  });
  loadText.textContent = 'Soltando peatones y tráfico…';
  await new Promise((r) => setTimeout(r, 0));
  spawnActors();
  setupTouch();
  updateHUD();
  updateDayNight(0);
  updateCulling(1);
  loadBar.style.width = '100%';
  loadText.textContent = '¡Ciudad lista! 1,3 km de mapa, casas y tiendas entrables, policía incluida.';
  $('playBtn').classList.remove('hidden');
  requestAnimationFrame(loop);
  // gancho de depuración para pruebas
  if (new URLSearchParams(location.search).has('debug')) {
    window.__chato = {
      state, player, cam, scene, renderer, camera,
      buildings, allDoors, breakables, parkedCars, trafficCars, policeCars, peds,
      teleport(x, z, heading = Math.PI) {
        exitCarInstant();
        player.pos.set(x, 0, z); player.heading = heading; cam.yaw = heading + Math.PI;
        updateCulling(1);
      },
      start() { startGame(false); },
      equip: equipWeapon, attack, addWanted, toggleDoor, nearestDoor, nearestVehicle,
      interactCar, explosionAt, damageVehicle, breakProp, hurtPed,
      setWanted(n) { state.wanted = n; state.lastCrime = state.time; ensurePolice(); updateHUD(); },
      setTime(t) { state.dayTime = t; state.timeMode = 'fixed'; },
      stats() {
        let meshes = 0, visible = 0;
        scene.traverse((o) => { if (o.isMesh) { meshes++; if (o.visible) visible++; } });
        return {
          meshes, visibleMeshes: visible, drawCalls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles, fps: Math.round(fpsEMA),
          buildings: buildings.length, enterable: buildings.filter((b) => b.enterable).length,
          doors: allDoors.length, breakables: breakables.length,
          parked: parkedCars.length, traffic: trafficCars.length, peds: peds.length,
          colliders: colliders.length,
        };
      },
    };
  }
}
function startGame(fullscreen = true) {
  if (state.started) return;
  state.started = true;
  initAudio();
  $('startScreen').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (isTouch) $('touch').classList.remove('hidden');
  if (fullscreen && isTouch) goFullscreen();
  cam.yaw = 0; cam.pitch = 0.3;
  cam.pos.set(player.pos.x, 6, player.pos.z + 10);
  toast('¡Bienvenido a Chato City! Sin misiones: explora y maneja lo que quieras 🏙️', 4200);
  updateHUD();
}
$('playBtn').addEventListener('click', () => startGame(true));
init().catch((err) => {
  console.error(err);
  $('loadText').textContent = 'Error al construir la ciudad: ' + err.message;
});
