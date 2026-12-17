// Chato City — mundo abierto 3D en el navegador.
// Código principal: ciudad, jugador, cámara, HUD, tráfico y ciclo día/noche.
// Los modelos, la física y los bots viven en módulos hechos por subagentes (ver SPEC.md).
import * as THREE from 'three';
import { createVehicle, VEHICLE_TYPES } from './models/vehicles.js';
import { createTower, createHouse, createShop } from './models/buildings.js';
import { createPerson, createTree, createLamp, createTrafficLight, createBench, createHydrant, createMountain, createCloud } from './models/props.js';
import { VehiclePhysics, resolveCircleCollisions, clampToBounds } from './physics.js';
import { TrafficController, PedestrianController } from './bots.js';

const ROAD_COORDS = [-420, -280, -140, 0, 140, 280, 420];
const BLOCK_CENTERS = [-350, -210, -70, 70, 210, 350];
const WORLD_BOUND = 505;
const $ = (id) => document.getElementById(id);

// RNG con semilla: la ciudad es igual en cada visita.
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261217);
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const rand = (min, max) => min + rng() * (max - min);

// ---------- Renderer / escena ----------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ('ontouchstart' in window) ? 1.35 : 1.6));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf2a56b);
scene.fog = new THREE.Fog(0xf2a56b, 150, 470);

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 2400);
camera.position.set(30, 18, 46);

const hemi = new THREE.HemisphereLight(0xbfd9ff, 0x5a4a3a, 0.85);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffd9a0, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(1536, 1536);
sun.shadow.camera.left = -95; sun.shadow.camera.right = 95;
sun.shadow.camera.top = 95; sun.shadow.camera.bottom = -95;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 420;
sun.shadow.bias = -0.0006;
scene.add(sun); scene.add(sun.target);
const moon = new THREE.DirectionalLight(0x8fb4ff, 0);
moon.position.set(-80, 140, -60);
scene.add(moon);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- Texturas procedurales ----------
function canvasTexture(size, draw, repeatX = 1, repeatY = 1) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
function noiseOver(ctx, size, colors, n, sMin, sMax) {
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = colors[Math.floor(Math.random() * colors.length)];
    const s = sMin + Math.random() * (sMax - sMin);
    ctx.fillRect(Math.random() * size, Math.random() * size, s, s);
  }
}
const asphaltTex = canvasTexture(256, (ctx, s) => {
  ctx.fillStyle = '#454b53'; ctx.fillRect(0, 0, s, s);
  noiseOver(ctx, s, ['#4d545e', '#3c424a', '#565e68'], 900, 1, 3);
  ctx.fillStyle = 'rgba(255,255,255,.85)';
  ctx.fillRect(10, 0, 5, s); ctx.fillRect(s - 15, 0, 5, s);
  ctx.fillStyle = '#f7c948';
  ctx.fillRect(s / 2 - 3, 14, 6, 92); // guión central (se repite a lo largo)
}, 1, 46);
const sidewalkTex = canvasTexture(256, (ctx, s) => {
  ctx.fillStyle = '#9aa0a6'; ctx.fillRect(0, 0, s, s);
  noiseOver(ctx, s, ['#a6adb3', '#8f959c', '#b0b6bc'], 700, 1, 3);
  ctx.strokeStyle = 'rgba(60,64,70,.55)'; ctx.lineWidth = 3;
  for (let i = 0; i <= 4; i++) {
    ctx.beginPath(); ctx.moveTo(i * s / 4, 0); ctx.lineTo(i * s / 4, s); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * s / 4); ctx.lineTo(s, i * s / 4); ctx.stroke();
  }
}, 16, 16);
const grassTex = canvasTexture(256, (ctx, s) => {
  ctx.fillStyle = '#4d8f3f'; ctx.fillRect(0, 0, s, s);
  noiseOver(ctx, s, ['#57a047', '#417c35', '#63b054', '#4a8a3c'], 2600, 1, 4);
}, 90, 90);
const parkGrassTex = grassTex.clone(); parkGrassTex.repeat.set(20, 20); parkGrassTex.needsUpdate = true;
const sandTex = canvasTexture(256, (ctx, s) => {
  ctx.fillStyle = '#e3c98f'; ctx.fillRect(0, 0, s, s);
  noiseOver(ctx, s, ['#ecd6a2', '#d9bd7f', '#f2e2b4'], 1200, 1, 3);
}, 8, 60);

// ---------- Estado global ----------
const colliders = [];          // AABB del mundo {minX,maxX,minZ,maxZ}
const minimapRects = [];       // {x,z,w,d,color}
const lamps = [];
const trafficLights = [];      // {light, axis}
const clouds = [];
const parkedCars = [];         // {vehicle, physics, damage}
const trafficCars = [];        // vehicle[]
let traffic = null, pedestrians = null;
const pedPeople = [];
const buildingInfo = [];
const cullables = []; // {obj,x,z,r} visibilidad por distancia (rendimiento)
function addCullable(obj, x, z, r) { cullables.push({ obj, x, z, r }); }

function addBuildingColliders(px, pz, rotY, localColliders) {
  const cos = Math.round(Math.cos(rotY)), sin = Math.round(Math.sin(rotY));
  for (const c of localColliders || []) {
    const corners = [
      [c.minX, c.minZ], [c.minX, c.maxZ], [c.maxX, c.minZ], [c.maxX, c.maxZ],
    ].map(([x, z]) => [px + x * cos + z * sin, pz - x * sin + z * cos]);
    const xs = corners.map((p) => p[0]), zs = corners.map((p) => p[1]);
    colliders.push({ minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) });
  }
}
function addCircleCollider(x, z, r) {
  colliders.push({ minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r });
}

// ---------- Construcción de la ciudad ----------
const SHOP_NAMES = ['CAFÉ CHATO', 'TIENDA 24H', 'PIZZA SOL', 'GYM POWER', 'LIBROS', 'TACOS EL FARO', 'ROPA URBANA', 'FARMACIA', 'HELADOS', 'BARBERÍA'];
const TOWER_COLORS = [0xb8c4ce, 0x9fb4c7, 0xc9b8a3, 0xa8b8a0, 0xc4a4a4, 0x8fa3b8];
const HOUSE_COLORS = [0xf2e3c6, 0xf6cfc0, 0xd6e8c8, 0xcfe0f2, 0xf9ecc2, 0xe8d5f2, 0xffffff];
const CAR_COLORS = [0xd23b3b, 0x2b6fd2, 0xf2f2f2, 0x22262b, 0xf7c948, 0x3fae5a, 0xff7a1a, 0x8a4fd2, 0x18b8c9, 0xc0c6cc];

function buildGroundAndRoads() {
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(2600, 2600),
    new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.08;
  ground.receiveShadow = true;
  scene.add(ground);

  // Océano al este + playa
  const sand = new THREE.Mesh(new THREE.PlaneGeometry(90, 1600),
    new THREE.MeshStandardMaterial({ map: sandTex, roughness: 1 }));
  sand.rotation.x = -Math.PI / 2; sand.position.set(575, -0.03, 0); sand.receiveShadow = true;
  scene.add(sand);
  const oceanMat = new THREE.MeshStandardMaterial({ color: 0x1a6f9e, roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.92 });
  const ocean = new THREE.Mesh(new THREE.PlaneGeometry(900, 2200), oceanMat);
  ocean.rotation.x = -Math.PI / 2; ocean.position.set(1060, -0.35, 0);
  scene.add(ocean);
  buildGroundAndRoads.ocean = ocean;

  const roadMat = new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.95 });
  const roadGeo = new THREE.PlaneGeometry(18, 1090);
  for (const c of ROAD_COORDS) {
    const v = new THREE.Mesh(roadGeo, roadMat);
    v.rotation.x = -Math.PI / 2; v.position.set(c, 0, 0); v.receiveShadow = true;
    scene.add(v);
    const h = new THREE.Mesh(roadGeo, roadMat);
    h.rotation.x = -Math.PI / 2; h.rotation.z = Math.PI / 2; h.position.set(0, 0.005, c);
    h.receiveShadow = true;
    scene.add(h);
  }
  // Pasos de cebra en cruces principales
  const zebraMat = new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.9 });
  const stripeGeo = new THREE.PlaneGeometry(0.7, 3.4);
  for (const x of ROAD_COORDS) for (const z of ROAD_COORDS) {
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      const s1 = new THREE.Mesh(stripeGeo, zebraMat);
      s1.rotation.x = -Math.PI / 2; s1.position.set(x + i * 2.1, 0.012, z - 11.5);
      scene.add(s1);
      const s2 = new THREE.Mesh(stripeGeo, zebraMat);
      s2.rotation.x = -Math.PI / 2; s2.position.set(x + i * 2.1, 0.012, z + 11.5);
      scene.add(s2);
    }
  }
}

function buildBlock(cx, cz) {
  const distC = Math.hypot(cx, cz);
  const isPark = (cx === 70 && cz === 70) || (cx === -350 && cz === 210) || (cx === 350 && cz === -350);
  const slabMat = new THREE.MeshStandardMaterial({
    map: isPark ? parkGrassTex : sidewalkTex, roughness: 1,
    color: isPark ? 0xffffff : 0xb4bcc4,
  });
  const slab = new THREE.Mesh(new THREE.BoxGeometry(122, 0.24, 122), slabMat);
  slab.position.set(cx, 0.02, cz); slab.receiveShadow = true;
  scene.add(slab);

  if (isPark) {
    minimapRects.push({ x: cx, z: cz, w: 122, d: 122, color: '#3e7d34' });
    // Fuente central
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(9, 10, 1.1, 24),
      new THREE.MeshStandardMaterial({ color: 0xb9c2c9, roughness: 0.7 }));
    basin.position.set(cx, 0.6, cz); basin.castShadow = true; scene.add(basin);
    const water = new THREE.Mesh(new THREE.CylinderGeometry(8.4, 8.4, 0.25, 24),
      new THREE.MeshStandardMaterial({ color: 0x2f9fd8, roughness: 0.15, transparent: true, opacity: 0.9 }));
    water.position.set(cx, 1.05, cz); scene.add(water);
    const jet = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 1.6, 4.6, 10),
      new THREE.MeshStandardMaterial({ color: 0xbfe8ff, transparent: true, opacity: 0.55, roughness: 0.1 }));
    jet.position.set(cx, 3.2, cz); scene.add(jet);
    addCircleCollider(cx, cz, 10);
    for (let i = 0; i < 16; i++) {
      const a = rng() * Math.PI * 2, r = rand(18, 54);
      const tx = cx + Math.cos(a) * r, tz = cz + Math.sin(a) * r;
      const tree = createTree(Math.floor(rng() * 1e9));
      tree.group.position.set(tx, 0.14, tz); scene.add(tree.group);
      addCullable(tree.group, tx, tz, 190);
      addCircleCollider(tx, tz, 0.55);
    }
    for (let i = 0; i < 6; i++) {
      const bench = createBench();
      const a = (i / 6) * Math.PI * 2;
      bench.group.position.set(cx + Math.cos(a) * 14, 0.14, cz + Math.sin(a) * 14);
      bench.group.rotation.y = -a + Math.PI / 2;
      scene.add(bench.group);
      addCullable(bench.group, bench.group.position.x, bench.group.position.z, 150);
    }
    return;
  }

  const downtown = distC < 200;
  const commercial = !downtown && distC < 400;
  const slots = [[-30, -30], [30, -30], [-30, 30], [30, 30]];
  let enterableGiven = false;
  for (const [ox, oz] of slots) {
    const bx = cx + ox, bz = cz + oz;
    // Frente hacia la calle más cercana
    const rotY = Math.abs(ox) > Math.abs(oz)
      ? (ox > 0 ? Math.PI / 2 : -Math.PI / 2)
      : (oz > 0 ? 0 : Math.PI);
    let b, bType = 'house', bEnterable = false;
    if (downtown) {
      bType = 'tower';
      const floors = Math.floor(rand(9, 26));
      b = createTower({ seed: Math.floor(rng() * 1e9), width: rand(30, 40), depth: rand(30, 40), floors, height: floors * 3.4, color: pick(TOWER_COLORS) });
      minimapRects.push({ x: bx, z: bz, w: b.width || 36, d: b.depth || 36, color: '#7d8ea3' });
    } else if (commercial) {
      const enterable = !enterableGiven && rng() < 0.75;
      if (enterable) enterableGiven = true;
      bType = 'shop'; bEnterable = enterable;
      b = createShop({ seed: Math.floor(rng() * 1e9), width: rand(26, 34), depth: rand(22, 30), height: rand(7, 11), color: pick(HOUSE_COLORS), enterable, signText: pick(SHOP_NAMES) });
      minimapRects.push({ x: bx, z: bz, w: b.width || 30, d: b.depth || 26, color: '#c98f4e' });
    } else {
      const enterable = !enterableGiven && rng() < 0.8;
      if (enterable) enterableGiven = true;
      bType = 'house'; bEnterable = enterable;
      b = createHouse({ seed: Math.floor(rng() * 1e9), width: rand(17, 23), depth: rand(16, 22), height: rand(6, 8.5), color: pick(HOUSE_COLORS), enterable });
      minimapRects.push({ x: bx, z: bz, w: b.width || 20, d: b.depth || 19, color: '#b8a888' });
    }
    b.group.position.set(bx, 0.14, bz);
    b.group.rotation.y = rotY;
    scene.add(b.group);
    addCullable(b.group, bx, bz, downtown ? 330 : 260);
    addBuildingColliders(bx, bz, rotY, b.colliders);
    buildingInfo.push({ x: bx, z: bz, rotY, type: bType, enterable: bEnterable, door: b.doorPosition, width: b.width, depth: b.depth });
    // Árboles y jardín en zona residencial
    if (!downtown && rng() < 0.8) {
      const tx = bx + rand(-24, 24), tz = bz + rand(-24, 24);
      if (Math.abs(tx - bx) > 14 || Math.abs(tz - bz) > 14) {
        const tree = createTree(Math.floor(rng() * 1e9));
        tree.group.position.set(tx, 0.14, tz); scene.add(tree.group);
        addCullable(tree.group, tx, tz, 190);
        addCircleCollider(tx, tz, 0.55);
      }
    }
  }
}

function buildStreetFurniture() {
  for (const x of ROAD_COORDS) for (const z of ROAD_COORDS) {
    // Semáforo en una esquina de cada cruce
    const tl = createTrafficLight();
    tl.group.position.set(x + 10.5, 0, z + 10.5);
    tl.group.rotation.y = Math.PI; // mirando al cruce
    scene.add(tl.group);
    addCullable(tl.group, x + 10.5, z + 10.5, 200);
    trafficLights.push(tl);
    addCircleCollider(x + 10.5, z + 10.5, 0.35);
    // Farolas en esquinas alternas
    if ((x + z) % 280 === 0) {
      for (const [ox, oz] of [[-10.5, -10.5], [10.5, -10.5]]) {
        const lamp = createLamp();
        lamp.group.position.set(x + ox, 0, z + oz);
        lamp.group.rotation.y = Math.atan2(-ox, -oz);
        scene.add(lamp.group);
        addCullable(lamp.group, x + ox, z + oz, 200);
        lamps.push(lamp);
        addCircleCollider(x + ox, z + oz, 0.3);
      }
    }
    if (rng() < 0.35) {
      const hyd = createHydrant();
      hyd.group.position.set(x - 10.5, 0, z + 10.5);
      scene.add(hyd.group);
      addCullable(hyd.group, x - 10.5, z + 10.5, 140);
    }
  }
  // Montañas perimetrales y nubes
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + rand(-0.06, 0.06);
    if (Math.cos(a) > 0.72) continue; // hueco para el océano
    const r = rand(920, 1180);
    const m = createMountain(Math.floor(rng() * 1e9), rand(170, 300), rand(100, 210));
    m.group.position.set(Math.cos(a) * r, -4, Math.sin(a) * r);
    scene.add(m.group);
  }
  for (let i = 0; i < 22; i++) {
    const cloud = createCloud(Math.floor(rng() * 1e9));
    cloud.group.position.set(rand(-800, 800), rand(150, 230), rand(-800, 800));
    scene.add(cloud.group);
    clouds.push(cloud.group);
  }
}

// ---------- Vehículos y gente ----------
function spawnParkedCar(type, x, z, heading) {
  const vehicle = createVehicle(type, pick(CAR_COLORS));
  vehicle.group.position.set(x, 0, z);
  vehicle.group.rotation.y = heading;
  scene.add(vehicle.group);
  const physics = new VehiclePhysics({ topSpeed: vehicle.topSpeed, acceleration: vehicle.acceleration });
  physics.position.x = x; physics.position.z = z; physics.heading = heading;
  addCullable(vehicle.group, x, z, 230);
  const entry = { vehicle, physics, damage: 0 };
  parkedCars.push(entry);
  return entry;
}

function buildVehiclesAndPeople() {
  // Carro deportivo junto al spawn, para manejar al instante
  spawnParkedCar('sports', -4.5, 34, 0);
  spawnParkedCar('sedan', -4.5, 52, 0);
  spawnParkedCar('taxi', 4.5, -30, Math.PI);
  spawnParkedCar('motorcycle', 11, 22, Math.PI / 2);

  // Estacionados repartidos por la ciudad, pegados a la acera
  const types = VEHICLE_TYPES && VEHICLE_TYPES.length ? VEHICLE_TYPES : ['sedan', 'suv', 'pickup', 'taxi', 'van'];
  for (let i = 0; i < 34; i++) {
    const vertical = rng() < 0.5;
    const road = pick(ROAD_COORDS);
    const along = rand(-470, 470);
    if (ROAD_COORDS.some((c) => Math.abs(along - c) < 22)) continue; // no en cruces
    const side = rng() < 0.5 ? -7.4 : 7.4;
    const type = pick(types.filter((t) => t !== 'bus'));
    if (vertical) spawnParkedCar(type, road + side, along, side < 0 ? 0 : Math.PI);
    else spawnParkedCar(type, along, road + side, side < 0 ? -Math.PI / 2 : Math.PI / 2);
  }

  // Tráfico con bots
  const trafficTypes = ['sedan', 'suv', 'taxi', 'pickup', 'van', 'sports', 'police', 'bus', 'sedan', 'suv', 'taxi', 'pickup', 'sedan', 'sports', 'van', 'bus'];
  for (const type of trafficTypes) {
    const vehicle = createVehicle(type, pick(CAR_COLORS));
    scene.add(vehicle.group);
    trafficCars.push(vehicle);
  }
  traffic = new TrafficController(trafficCars, ROAD_COORDS, {});

  // Peatones
  for (let i = 0; i < 20; i++) {
    const person = createPerson({ seed: Math.floor(rng() * 1e9) });
    scene.add(person.group);
    pedPeople.push(person);
  }
  pedestrians = new PedestrianController(pedPeople, ROAD_COORDS, {});
}

// ---------- Jugador ----------
const player = {
  person: null,
  pos: { x: -10.5, z: 24 },
  y: 0, vy: 0, heading: 0.15, speed: 0,
  inCar: null, // entrada de parkedCars
};
let camYaw = 0.15, camPitch = 0.24, camDist = 7.5, camMode = 0;
let lastDragAt = -10;

const keys = new Set();
const touchInput = { joyX: 0, joyY: 0, gas: false, brake: false, run: false, jump: false };
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  keys.add(e.code);
  if (e.code === 'KeyF') toggleCar();
  if (e.code === 'KeyC') cycleCamera();
  if (e.code === 'KeyH') honk();
  if (e.code === 'KeyL' && player.inCar) {
    lightsOn = !lightsOn;
    player.inCar.vehicle.setHeadlights(lightsOn);
    toast(lightsOn ? '💡 Luces encendidas' : 'Luces apagadas');
  }
  if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));

function cycleCamera() {
  camMode = (camMode + 1) % 3;
  toast(['📷 Cámara normal', '📷 Cámara lejana', '👀 Primera persona'][camMode]);
}
$('btn-camera').addEventListener('click', cycleCamera);
$('btn-help').addEventListener('click', () => $('help').classList.remove('hidden'));
$('btn-close-help').addEventListener('click', () => $('help').classList.add('hidden'));

// Arrastrar para mirar + zoom
let dragging = null;
canvas.addEventListener('pointerdown', (e) => {
  dragging = { id: e.pointerId, x: e.clientX, y: e.clientY };
  initAudio();
});
window.addEventListener('pointermove', (e) => {
  if (!dragging || e.pointerId !== dragging.id) return;
  const dx = e.clientX - dragging.x, dy = e.clientY - dragging.y;
  dragging.x = e.clientX; dragging.y = e.clientY;
  camYaw -= dx * 0.0052;
  camPitch = THREE.MathUtils.clamp(camPitch + dy * 0.004, -0.08, 1.15);
  lastDragAt = performance.now() / 1000;
});
window.addEventListener('pointerup', (e) => { if (dragging && e.pointerId === dragging.id) dragging = null; });
window.addEventListener('wheel', (e) => {
  camDist = THREE.MathUtils.clamp(camDist + Math.sign(e.deltaY) * 1.6, 5, 26);
}, { passive: true });

// Controles táctiles
const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
if (isTouch) $('touch').classList.remove('hidden');
(function setupTouch() {
  const joy = $('joystick'), knob = $('joy-knob');
  let joyId = null;
  const setKnob = (dx, dy) => { knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`; };
  joy.addEventListener('pointerdown', (e) => { joyId = e.pointerId; joy.setPointerCapture(e.pointerId); move(e); initAudio(); });
  joy.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) move(e); });
  const end = (e) => { if (e.pointerId === joyId) { joyId = null; touchInput.joyX = touchInput.joyY = 0; setKnob(0, 0); } };
  joy.addEventListener('pointerup', end); joy.addEventListener('pointercancel', end);
  function move(e) {
    const r = joy.getBoundingClientRect();
    let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    const len = Math.hypot(dx, dy), max = r.width / 2 - 8;
    if (len > max) { dx = dx / len * max; dy = dy / len * max; }
    touchInput.joyX = dx / max; touchInput.joyY = dy / max;
    setKnob(dx, dy);
  }
  const bind = (id, prop) => {
    const el = $(id);
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); touchInput[prop] = true; initAudio(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => el.addEventListener(ev, () => { touchInput[prop] = false; }));
  };
  bind('t-gas', 'gas'); bind('t-brake', 'brake'); bind('t-run', 'run'); bind('t-jump', 'jump');
  $('t-action').addEventListener('click', () => { initAudio(); toggleCar(); });
})();

// ---------- Audio (motor, claxon, golpes) ----------
let audioCtx = null, engineOsc = null, engineGain = null, soundOn = true;
function initAudio() {
  if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return; }
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    engineOsc = audioCtx.createOscillator();
    engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 55;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 420;
    engineGain = audioCtx.createGain(); engineGain.gain.value = 0;
    engineOsc.connect(filter).connect(engineGain).connect(audioCtx.destination);
    engineOsc.start();
  } catch (_) { /* sin audio, no pasa nada */ }
}
function honk() {
  if (!audioCtx || !soundOn) return;
  const o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.type = 'square'; o.frequency.value = 392;
  g.gain.setValueAtTime(0.12, audioCtx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.45);
  o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.5);
}
function thud(strength) {
  if (!audioCtx || !soundOn) return;
  const o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(90, audioCtx.currentTime);
  o.frequency.exponentialRampToValueAtTime(38, audioCtx.currentTime + 0.18);
  g.gain.setValueAtTime(Math.min(0.35, strength), audioCtx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.22);
  o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.25);
}
$('btn-sound').addEventListener('click', () => {
  soundOn = !soundOn;
  $('btn-sound').textContent = soundOn ? '🔊' : '🔇';
  if (!soundOn && engineGain) engineGain.gain.value = 0;
});

// ---------- Entrar / salir del carro ----------
let lightsOn = false;
let toastTimer = null;
function toast(msg, ms = 2600) {
  const el = $('toast');
  el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}
function nearestParkedCar(maxDist) {
  let best = null, bestD = maxDist;
  for (const entry of parkedCars) {
    const d = Math.hypot(entry.physics.position.x - player.pos.x, entry.physics.position.z - player.pos.z);
    if (d < bestD) { bestD = d; best = entry; }
  }
  return best;
}
function toggleCar() {
  initAudio();
  if (player.inCar) {
    const { physics } = player.inCar;
    if (Math.abs(physics.speed) > 6) { toast('⚠️ Frena antes de bajar'); return; }
    physics.speed = 0;
    const side = { x: Math.cos(physics.heading), z: -Math.sin(physics.heading) };
    player.pos.x = physics.position.x + side.x * 2.4;
    player.pos.z = physics.position.z + side.z * 2.4;
    player.y = 0; player.vy = 0;
    player.inCar.vehicle.setBrakeLights(false);
    player.inCar = null;
    player.person.group.visible = true;
    $('speedo').classList.add('hidden');
    $('drive-buttons').classList.add('hidden');
    return;
  }
  const entry = nearestParkedCar(5);
  if (!entry) { toast('🚗 Acércate a un carro estacionado y pulsa F'); return; }
  player.inCar = entry;
  player.person.group.visible = false;
  camYaw = entry.physics.heading;
  $('speedo').classList.remove('hidden');
  if (isTouch) $('drive-buttons').classList.remove('hidden');
  const names = { sedan: 'Sedán', sports: 'Deportivo', suv: 'SUV', pickup: 'Pickup', taxi: 'Taxi', police: 'Patrulla', van: 'Van', bus: 'Autobús', motorcycle: 'Moto' };
  toast(`🚗 Manejando: ${names[entry.vehicle.type] || entry.vehicle.type} · F para bajar`);
}

// ---------- Semáforos ----------
let lightClock = 0;
function lightStateForAxis(axis) {
  const t = lightClock % 24;
  if (axis === 'ns') return t < 10 ? 'green' : t < 12 ? 'yellow' : 'red';
  return t < 12 ? 'red' : t < 22 ? 'green' : 'yellow';
}

// ---------- Día / noche ----------
let gameMinutes = 17 * 60 + 30; // empieza al atardecer
const SKY_KEYS = [
  // [hora, color cielo, intensidad sol, color sol, hemi]
  [0, 0x0a1226, 0.0, 0xffd9a0, 0.32],
  [5.5, 0x16203e, 0.0, 0xffd9a0, 0.38],
  [7, 0xf2a56b, 1.5, 0xffb36b, 0.7],
  [9, 0x87bfe8, 2.6, 0xfff2d8, 0.95],
  [16, 0x8fc7ee, 2.6, 0xfff0d0, 0.95],
  [18.5, 0xf2994a, 1.7, 0xff9a4d, 0.75],
  [19.8, 0x4a3566, 0.25, 0xff8a5c, 0.5],
  [21, 0x0d1730, 0.0, 0xffd9a0, 0.34],
  [24, 0x0a1226, 0.0, 0xffd9a0, 0.32],
];
const _c1 = new THREE.Color(), _c2 = new THREE.Color();
function updateSky(dt) {
  gameMinutes = (gameMinutes + dt * 1.0) % 1440; // 1 seg real = 1 min del juego
  const hour = gameMinutes / 60;
  let a = SKY_KEYS[0], b = SKY_KEYS[SKY_KEYS.length - 1];
  for (let i = 0; i < SKY_KEYS.length - 1; i++) {
    if (hour >= SKY_KEYS[i][0] && hour <= SKY_KEYS[i + 1][0]) { a = SKY_KEYS[i]; b = SKY_KEYS[i + 1]; break; }
  }
  const f = (hour - a[0]) / Math.max(0.001, b[0] - a[0]);
  _c1.setHex(a[1]); _c2.setHex(b[1]); _c1.lerp(_c2, f);
  scene.background.copy(_c1); scene.fog.color.copy(_c1);
  sun.intensity = THREE.MathUtils.lerp(a[2], b[2], f);
  _c1.setHex(a[3]); _c2.setHex(b[3]); sun.color.copy(_c1.lerp(_c2, f));
  hemi.intensity = THREE.MathUtils.lerp(a[4], b[4], f);
  const sunAngle = ((hour - 6) / 12) * Math.PI; // amanece 6h, atardece 18h
  const focus = player.inCar ? player.inCar.physics.position : player.pos;
  sun.position.set(focus.x + Math.cos(sunAngle) * 220, Math.max(18, Math.sin(sunAngle) * 240), focus.z + 90);
  sun.target.position.set(focus.x, 0, focus.z);
  moon.intensity = sun.intensity < 0.3 ? 0.5 : 0;
  const night = hour < 6.4 || hour > 18.6;
  if (night !== updateSky._night) {
    updateSky._night = night;
    for (const lamp of lamps) lamp.setOn(night);
    for (const v of trafficCars) v.setHeadlights(night);
    for (const e of parkedCars) if (e !== player.inCar) e.vehicle.setHeadlights(false);
    if (player.inCar) { lightsOn = night; player.inCar.vehicle.setHeadlights(night); }
  }
}

// ---------- Minimapa ----------
const mm = $('minimap').getContext('2d');
function drawMinimap() {
  const S = 170, scale = S / 380;
  const focus = player.inCar ? player.inCar.physics.position : player.pos;
  const heading = player.inCar ? player.inCar.physics.heading : player.heading;
  mm.clearRect(0, 0, S, S);
  mm.fillStyle = '#2c4a2e'; mm.fillRect(0, 0, S, S);
  const toX = (x) => S / 2 + (x - focus.x) * scale;
  const toY = (z) => S / 2 + (z - focus.z) * scale;
  mm.fillStyle = '#3a3f46';
  for (const c of ROAD_COORDS) {
    mm.fillRect(toX(c - 9), 0, 18 * scale, S);
    mm.fillRect(0, toY(c - 9), S, 18 * scale);
  }
  for (const r of minimapRects) {
    mm.fillStyle = r.color;
    mm.fillRect(toX(r.x - r.w / 2), toY(r.z - r.d / 2), r.w * scale, r.d * scale);
  }
  mm.fillStyle = '#ffd166';
  for (const e of parkedCars) {
    mm.beginPath(); mm.arc(toX(e.physics.position.x), toY(e.physics.position.z), 2.4, 0, 7); mm.fill();
  }
  mm.fillStyle = '#ff6b9d';
  for (const v of trafficCars) {
    mm.beginPath(); mm.arc(toX(v.group.position.x), toY(v.group.position.z), 2.6, 0, 7); mm.fill();
  }
  // Flecha del jugador
  mm.save();
  mm.translate(S / 2, S / 2);
  mm.rotate(Math.atan2(Math.sin(heading), -Math.cos(heading)) + Math.PI);
  mm.fillStyle = '#ffffff';
  mm.strokeStyle = 'rgba(0,0,0,.6)'; mm.lineWidth = 1.5;
  mm.beginPath(); mm.moveTo(0, -9); mm.lineTo(6, 7); mm.lineTo(0, 3); mm.lineTo(-6, 7); mm.closePath();
  mm.fill(); mm.stroke();
  mm.restore();
  mm.fillStyle = '#fff'; mm.font = 'bold 13px sans-serif'; mm.textAlign = 'center';
  mm.fillText('N', S / 2, 16);
}

function districtName(x, z) {
  if (x > 500) return 'Playa del Faro';
  const d = Math.hypot(x, z);
  if (d < 200) return 'Centro Financiero';
  if (d < 400) return (x > 0 ? 'Zona Comercial Este' : 'Zona Comercial Oeste');
  return (z > 0 ? 'Barrio del Sur' : 'Barrio del Norte');
}

// ---------- Actualización por frame ----------
let camShake = 0;
const _v = new THREE.Vector3();

function carObstacles(exclude) {
  const obs = [];
  for (const e of parkedCars) {
    if (e === exclude) continue;
    obs.push({ x: e.physics.position.x, z: e.physics.position.z, radius: Math.max(e.vehicle.dimensions.width, 2) * 0.85 });
  }
  for (const v of trafficCars) {
    obs.push({ x: v.group.position.x, z: v.group.position.z, radius: Math.max(v.dimensions.width, 2) * 0.85 });
  }
  return obs;
}

function updatePlayerOnFoot(dt, time) {
  const fwd = { x: Math.sin(camYaw), z: Math.cos(camYaw) };
  const left = { x: Math.cos(camYaw), z: -Math.sin(camYaw) };
  let mx = 0, mz = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) { mx += fwd.x; mz += fwd.z; }
  if (keys.has('KeyS') || keys.has('ArrowDown')) { mx -= fwd.x; mz -= fwd.z; }
  if (keys.has('KeyA') || keys.has('ArrowLeft')) { mx += left.x; mz += left.z; }
  if (keys.has('KeyD') || keys.has('ArrowRight')) { mx -= left.x; mz -= left.z; }
  if (Math.abs(touchInput.joyX) > 0.12 || Math.abs(touchInput.joyY) > 0.12) {
    mx += fwd.x * -touchInput.joyY - left.x * touchInput.joyX;
    mz += fwd.z * -touchInput.joyY - left.z * touchInput.joyX;
  }
  const len = Math.hypot(mx, mz);
  const running = keys.has('ShiftLeft') || keys.has('ShiftRight') || touchInput.run;
  const speed = running ? 8.6 : 4.6;
  if (len > 0.01) {
    mx = mx / Math.max(1, len); mz = mz / Math.max(1, len);
    player.pos.x += mx * speed * dt;
    player.pos.z += mz * speed * dt;
    player.heading = Math.atan2(mx, mz);
    player.speed = speed * Math.min(1, len);
  } else player.speed = 0;

  if ((keys.has('Space') || touchInput.jump) && player.y <= 0.01) player.vy = 6.4;
  player.vy -= 19 * dt;
  player.y = Math.max(0, player.y + player.vy * dt);
  if (player.y === 0) player.vy = 0;

  resolveCircleCollisions(player.pos, 0.45, colliders);
  clampToBounds(player.pos, WORLD_BOUND);
  // No atravesar carros
  for (const o of carObstacles(null)) {
    const dx = player.pos.x - o.x, dz = player.pos.z - o.z;
    const d = Math.hypot(dx, dz), min = o.radius + 0.45;
    if (d > 0.001 && d < min) { player.pos.x = o.x + dx / d * min; player.pos.z = o.z + dz / d * min; }
  }
  player.person.group.position.set(player.pos.x, player.y, player.pos.z);
  // Giro suave del personaje
  let dh = player.heading - player.person.group.rotation.y;
  while (dh > Math.PI) dh -= Math.PI * 2;
  while (dh < -Math.PI) dh += Math.PI * 2;
  player.person.group.rotation.y += dh * Math.min(1, dt * 12);
  player.person.animate(time, player.speed);
}

function updateDriving(dt) {
  const entry = player.inCar;
  const { vehicle, physics } = entry;
  const input = {
    throttle: (keys.has('KeyW') || keys.has('ArrowUp') || touchInput.gas || touchInput.joyY < -0.35) ? 1 : 0,
    brake: (keys.has('KeyS') || keys.has('ArrowDown') || touchInput.brake || touchInput.joyY > 0.45) ? 1 : 0,
    steer: ((keys.has('KeyD') || keys.has('ArrowRight')) ? 1 : 0) - ((keys.has('KeyA') || keys.has('ArrowLeft')) ? 1 : 0) + touchInput.joyX,
    handbrake: keys.has('Space') || touchInput.jump,
  };
  input.steer = THREE.MathUtils.clamp(input.steer, -1, 1);
  const prevSpeed = physics.speed;
  physics.update(dt, input);

  // Colisiones: dos círculos (frente y atrás) contra edificios y carros
  const dims = vehicle.dimensions;
  const r = Math.max(0.85, dims.width * 0.46);
  const off = dims.length * 0.28;
  let worstHit = null;
  for (const s of [1, -1]) {
    const probe = {
      x: physics.position.x + Math.sin(physics.heading) * off * s,
      z: physics.position.z + Math.cos(physics.heading) * off * s,
    };
    const before = { ...probe };
    const hit = resolveCircleCollisions(probe, r, colliders);
    if (hit.hit) {
      physics.position.x += probe.x - before.x;
      physics.position.z += probe.z - before.z;
      if (!worstHit || hit.depth > worstHit.depth) worstHit = hit;
    }
  }
  for (const o of carObstacles(entry)) {
    const dx = physics.position.x - o.x, dz = physics.position.z - o.z;
    const d = Math.hypot(dx, dz), min = o.radius + r + off * 0.55;
    if (d > 0.001 && d < min) {
      physics.position.x = o.x + dx / d * min;
      physics.position.z = o.z + dz / d * min;
      worstHit = { hit: true, normal: { x: dx / d, z: dz / d }, depth: min - d };
    }
  }
  if (clampToBounds(physics.position, WORLD_BOUND + 25)) {
    worstHit = worstHit || { hit: true, normal: { x: 0, z: 0 }, depth: 0.2 };
  }
  if (worstHit && Math.abs(prevSpeed) > 2.5) {
    const severity = Math.min(1, Math.abs(prevSpeed) / 26);
    physics.applyImpact(worstHit.normal, severity);
    entry.damage += severity;
    camShake = Math.min(0.7, severity * 0.9);
    thud(0.12 + severity * 0.3);
    if (entry.damage > 1.6 && Math.random() < 0.4) toast('💨 ¡El carro está echando humo! Maneja con cuidado');
  }

  // Sincronizar modelo
  vehicle.group.position.set(physics.position.x, 0, physics.position.z);
  vehicle.group.rotation.order = 'YXZ';
  vehicle.group.rotation.y = physics.heading;
  vehicle.group.rotation.z = physics.bodyRoll || 0;
  vehicle.group.rotation.x = -(physics.bodyPitch || 0);
  for (const w of Object.values(vehicle.wheels)) if (w) w.rotation.x = physics.wheelSpin;
  if (vehicle.steerPivots) for (const p of Object.values(vehicle.steerPivots)) if (p) p.rotation.y = -(physics.steeringAngle || 0);
  vehicle.setBrakeLights(input.brake > 0 && physics.speed > 0.5);
  vehicle.setReverseLights(physics.speed < -0.5);
  if (vehicle.group.userData.update) vehicle.group.userData.update(performance.now() / 1000);

  player.pos.x = physics.position.x; player.pos.z = physics.position.z;
  player.speed = physics.speed;

  // HUD + motor
  $('speed-num').textContent = Math.round(Math.abs(physics.speed) * 3.6);
  $('gear').textContent = physics.speed < -0.5 ? 'R' : physics.gear > 0 ? String(physics.gear) : 'N';
  if (engineOsc && soundOn) {
    engineOsc.frequency.value = 52 + (physics.rpm || 0) * 165;
    engineGain.gain.value = 0.028 + Math.abs(physics.speed) / Math.max(1, vehicle.topSpeed) * 0.05;
  }
  // Cámara sigue detrás del carro si no estás arrastrando
  const now = performance.now() / 1000;
  if (now - lastDragAt > 1.6 && Math.abs(physics.speed) > 3) {
    let dh = physics.heading - camYaw;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    camYaw += dh * Math.min(1, dt * 2.2);
  }
}

function isPlayerIndoors() {
  for (const b of buildingInfo) {
    if (!b.enterable) continue;
    const dx = player.pos.x - b.x, dz = player.pos.z - b.z;
    if (dx * dx + dz * dz > 900) continue;
    const cos = Math.cos(b.rotY), sin = Math.sin(b.rotY);
    const lx = dx * cos - dz * sin, lz = dx * sin + dz * cos;
    if (Math.abs(lx) < b.width / 2 && Math.abs(lz) < b.depth / 2) return true;
  }
  return false;
}
function updateCamera(dt) {
  const focus = player.inCar
    ? _v.set(player.inCar.physics.position.x, 1.5, player.inCar.physics.position.z)
    : _v.set(player.pos.x, 1.65 + player.y, player.pos.z);
  if (camMode === 2) {
    const yaw = player.inCar ? player.inCar.physics.heading : camYaw;
    const eye = player.inCar
      ? new THREE.Vector3(
          player.inCar.physics.position.x + Math.sin(yaw) * 0.2 - Math.cos(yaw) * 0.38,
          1.28,
          player.inCar.physics.position.z + Math.cos(yaw) * 0.2 + Math.sin(yaw) * 0.38)
      : new THREE.Vector3(player.pos.x, 1.68 + player.y, player.pos.z);
    camera.position.lerp(eye, Math.min(1, dt * 22));
    camera.lookAt(eye.x + Math.sin(yaw) * 12, eye.y - Math.sin(camPitch) * 4, eye.z + Math.cos(yaw) * 12);
    return;
  }
  let baseDist = camMode === 1 ? camDist * 1.9 : camDist;
  if (!player.inCar && isPlayerIndoors()) baseDist = Math.min(baseDist, 4.2);
  const dist = player.inCar ? baseDist * 1.35 + Math.abs(player.inCar.physics.speed) * 0.12 : baseDist;
  const cx = focus.x - Math.sin(camYaw) * Math.cos(camPitch) * dist;
  const cz = focus.z - Math.cos(camYaw) * Math.cos(camPitch) * dist;
  const cy = focus.y + Math.sin(camPitch) * dist + 0.6;
  camera.position.lerp(new THREE.Vector3(cx, Math.max(0.7, cy), cz), 1 - Math.exp(-7 * dt));
  if (camShake > 0.005) {
    camera.position.x += (Math.random() - 0.5) * camShake;
    camera.position.y += (Math.random() - 0.5) * camShake * 0.7;
    camShake *= Math.pow(0.001, dt);
  }
  camera.lookAt(focus.x, focus.y + 0.4, focus.z);
}

let hudClock = 0, frame = 0;
function updateHUD(dt) {
  hudClock += dt;
  if (hudClock < 0.25) return;
  hudClock = 0;
  const hh = Math.floor(gameMinutes / 60), mmn = Math.floor(gameMinutes % 60);
  $('clock').textContent = `${String(hh).padStart(2, '0')}:${String(mmn).padStart(2, '0')}`;
  $('district').textContent = districtName(player.pos.x, player.pos.z);
  const prompt = $('prompt');
  if (!player.inCar && nearestParkedCar(5)) {
    prompt.textContent = isTouch ? '🚗 Toca el botón del carro para manejar' : '🚗 Pulsa F para manejar';
    prompt.classList.remove('hidden');
  } else prompt.classList.add('hidden');
}

// ---------- Arranque ----------
async function build() {
  const fill = $('load-fill');
  const step = async (pct, tip) => {
    fill.style.width = pct + '%';
    if (tip) $('load-tip').textContent = tip;
    await new Promise((r) => requestAnimationFrame(r));
  };
  await step(12, 'Trazando calles y avenidas…');
  buildGroundAndRoads();
  await step(30, 'Levantando edificios y casas con interiores…');
  for (const cx of BLOCK_CENTERS) for (const cz of BLOCK_CENTERS) buildBlock(cx, cz);
  await step(58, 'Poniendo semáforos, farolas y montañas…');
  buildStreetFurniture();
  await step(74, 'Trayendo carros y peatones con cerebro…');
  buildVehiclesAndPeople();
  player.person = createPerson({ seed: 777, shirt: 0xff6b35, pants: 0x2456a6, hairStyle: 'cap' });
  player.person.group.position.set(player.pos.x, 0, player.pos.z);
  player.person.group.rotation.y = player.heading;
  scene.add(player.person.group);
  await step(92, 'Encendiendo el sol…');
  updateSky(0);
  await step(100);
  updateCulling();
  camera.position.set(
    player.pos.x - Math.sin(camYaw) * camDist,
    1.65 + Math.sin(camPitch) * camDist + 0.6,
    player.pos.z - Math.cos(camYaw) * camDist);
  camera.lookAt(player.pos.x, 2, player.pos.z);
  $('loading').classList.add('hidden');
  $('hud').classList.remove('hidden');
  toast('🌆 ¡Bienvenido a Chato City! Sin misiones: explora y maneja lo que quieras', 4200);
}

// Visibilidad por distancia: la ciudad entera existe, pero solo se dibuja lo cercano.
function updateCulling() {
  const fx = player.pos.x, fz = player.pos.z;
  for (const c of cullables) {
    if (player.inCar && c.obj === player.inCar.vehicle.group) { c.obj.visible = true; continue; }
    const dx = c.x - fx, dz = c.z - fz;
    // los carros estacionados se mueven al manejarlos: usa su posición actual
    const px = c.obj.position.x, pz = c.obj.position.z;
    const ddx = px - fx, ddz = pz - fz;
    c.obj.visible = (ddx * ddx + ddz * ddz) < c.r * c.r;
  }
  for (const v of trafficCars) {
    const dx = v.group.position.x - fx, dz = v.group.position.z - fz;
    v.group.visible = (dx * dx + dz * dz) < 300 * 300;
  }
  for (const person of pedPeople) {
    const dx = person.group.position.x - fx, dz = person.group.position.z - fz;
    person.group.visible = (dx * dx + dz * dz) < 170 * 170;
  }
}

// Calidad adaptativa: si el teléfono sufre, baja resolución y luego sombras.
let qualityLevel = 0, fpsEma = 60, qualityTimer = 0, cullTimer = 1;
function adaptQuality(rawDt) {
  if (rawDt <= 0) return;
  fpsEma = fpsEma * 0.95 + (1 / rawDt) * 0.05;
  qualityTimer += rawDt;
  if (qualityTimer < 4 || qualityLevel >= 2) return;
  qualityTimer = 0;
  if (fpsEma < 24) {
    qualityLevel++;
    if (qualityLevel === 1) renderer.setPixelRatio(1);
    if (qualityLevel === 2) { renderer.shadowMap.enabled = false; scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; }); }
  }
}

const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const rawDt = clock.getDelta();
  const dt = Math.min(0.04, rawDt);
  adaptQuality(rawDt);
  const time = clock.elapsedTime;
  frame++;

  if (player.person) {
    if (player.inCar) updateDriving(dt);
    else {
      updatePlayerOnFoot(dt, time);
      if (engineGain) engineGain.gain.value *= 0.9;
    }
  }

  lightClock += dt;
  const nsState = lightStateForAxis('ns'), ewState = lightStateForAxis('ew');
  for (const tl of trafficLights) tl.setState(nsState); // visual sincronizado

  if (traffic) {
    const obstacles = carObstacles(player.inCar);
    for (const p of pedPeople) obstacles.push({ x: p.group.position.x, z: p.group.position.z, radius: 0.6 });
    traffic.update(dt, {
      player: { x: player.pos.x, z: player.pos.z, speed: player.speed },
      obstacles,
      lightForAxis: lightStateForAxis,
    });
    for (const v of trafficCars) if (v.group.userData.update) v.group.userData.update(time);
  }
  if (pedestrians) {
    pedestrians.update(dt, { player: { x: player.pos.x, z: player.pos.z, speed: player.speed }, time });
  }

  for (const cloud of clouds) {
    cloud.position.x += dt * 2.2;
    if (cloud.position.x > 900) cloud.position.x = -900;
  }
  if (buildGroundAndRoads.ocean) {
    buildGroundAndRoads.ocean.position.y = -0.35 + Math.sin(time * 0.7) * 0.06;
  }

  updateSky(dt);
  updateCamera(Math.min(0.25, rawDt));
  updateHUD(dt);
  cullTimer += rawDt;
  if (cullTimer > 0.3) { cullTimer = 0; updateCulling(); }
  if (frame % 2 === 0) drawMinimap();
  renderer.render(scene, camera);
}

// Gancho de depuración solo con ?debug en la URL (pruebas automatizadas).
if (new URLSearchParams(location.search).has('debug')) {
  window.__chato = {
    player, parkedCars, trafficCars, pedPeople, scene, camera, renderer, colliders, buildingInfo,
    toggleCar,
    setCamYaw: (v) => { camYaw = v; },
    setCamPitch: (v) => { camPitch = v; },
    setCamDist: (v) => { camDist = v; },
    get gameMinutes() { return gameMinutes; },
    set gameMinutes(v) { gameMinutes = v; updateSky(0); },
  };
}

build().then(() => animate()).catch((err) => {
  console.error(err);
  $('load-tip').textContent = '⚠️ Algo falló al construir la ciudad: ' + err.message;
});
