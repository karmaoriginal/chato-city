// Chato City V2 — vehículos procedurales detallados (sin assets externos).
// V2: ruedas con radios asimétricos y marca de color (spin visible),
// updateVisual(dt,state) con balanceo/suspensión (la carrocería se mueve y
// las ruedas quedan en el suelo), setDamage/setDestroyed con abolladuras,
// cristal roto, humo/fuego con sprites propios, puerta del conductor con
// pivote real, volante que gira con la dirección y cono de luz falso en los
// faros (sin SpotLight por carro). API V1 intacta.
// Convenciones (SPEC.md): frente hacia +Z, origen en el suelo y centro del
// vehículo, ruedas con eje de giro X local (rotation.x = spin) y pivotes de
// dirección delanteros (rotation.y = ángulo). Materiales y geometrías se
// comparten entre instancias (salvo pintura y luces conmutables) para que
// rinda en un teléfono Android: los rines/radios van en textura canvas sobre
// las tapas del neumático (con un radio y una marca de color asimétricos
// para que el giro se vea) más una marca física pequeña por rueda.
import * as THREE from '../../lib/three.module.js';

export const VEHICLE_TYPES = [
  'sedan', 'sports', 'suv', 'pickup', 'taxi', 'police', 'van', 'bus', 'motorcycle',
];

// Contador determinista: variación de placas/tapicería sin Math.random.
let instanceCounter = 0;

// Registro temporal mientras createVehicle construye un vehículo: los
// constructores apuntan aquí las piezas que V2 necesita mover (volante,
// puertas, piezas abollables, anclas de faros) y los materiales de cristal
// propios de la instancia. Se limpia al terminar; nunca se comparte.
let BUILD = null;
function glassMat(tinted) {
  if (BUILD) return tinted ? BUILD.glassDark : BUILD.glass;
  return tinted ? MAT.glassDark : MAT.glass;
}
// Marca una pieza como abollable: queda fuera del merge estático y
// setDamage la escala/desplaza desde su transform base.
function regDamage(mesh, kind) {
  if (BUILD && mesh) {
    BUILD.damageParts.push({
      mesh, kind,
      basePos: mesh.position.clone(),
      baseRot: { x: mesh.rotation.x, y: mesh.rotation.y, z: mesh.rotation.z },
      baseScale: mesh.scale.clone(),
    });
    BUILD.exclude.add(mesh);
  }
  return mesh;
}

// ---------------------------------------------------------------- texturas
function canvasTexture(w, h, draw) {
  if (typeof document === 'undefined') return null; // p. ej. import en Node
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Tapa de rueda: neumático, disco de freno, rin con 5 radios y tuercas.
// Al girar la rueda la textura gira con ella, así el spin se ve.
function rimTexture({ rim = '#c8ccd2', rimDark = '#7d838c', spokes = 5, hub = '#565c64', accent = '#e63b2e' } = {}) {
  return canvasTexture(256, 256, (ctx, s) => {
    const c = s / 2;
    ctx.fillStyle = '#14161a'; ctx.fillRect(0, 0, s, s);
    // flanco del neumático con anillo y letras simuladas
    ctx.beginPath(); ctx.arc(c, c, 126, 0, 7); ctx.fillStyle = '#1b1e23'; ctx.fill();
    ctx.beginPath(); ctx.arc(c, c, 108, 0, 7); ctx.strokeStyle = '#2c3037'; ctx.lineWidth = 5; ctx.stroke();
    ctx.fillStyle = '#3a3f47';
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      ctx.save(); ctx.translate(c + Math.cos(a) * 117, c + Math.sin(a) * 117); ctx.rotate(a);
      ctx.fillRect(-2, -5, 4, 10); ctx.restore();
    }
    // disco de freno
    ctx.beginPath(); ctx.arc(c, c, 74, 0, 7); ctx.fillStyle = '#9aa0a8'; ctx.fill();
    ctx.beginPath(); ctx.arc(c, c, 74, 0, 7); ctx.strokeStyle = '#6e747d'; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = '#7c828b';
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(c + Math.cos(a) * 62, c + Math.sin(a) * 62, 3.4, 0, 7); ctx.fill();
    }
    // aro
    ctx.beginPath(); ctx.arc(c, c, 88, 0, 7); ctx.strokeStyle = rim; ctx.lineWidth = 13; ctx.stroke();
    ctx.beginPath(); ctx.arc(c, c, 94, 0, 7); ctx.strokeStyle = rimDark; ctx.lineWidth = 3; ctx.stroke();
    // radios ASIMÉTRICOS: el primero va pintado de color y más ancho, el
    // segundo es fino; con simetría perfecta el giro no se notaba (V1).
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2 - Math.PI / 2;
      ctx.save(); ctx.translate(c, c); ctx.rotate(a);
      const half = i === 0 ? 17 : i === 1 ? 7 : 12;
      if (i === 0) {
        ctx.fillStyle = accent;
      } else {
        const grad = ctx.createLinearGradient(0, 0, 86, 0);
        grad.addColorStop(0, rimDark); grad.addColorStop(0.55, rim); grad.addColorStop(1, rimDark);
        ctx.fillStyle = grad;
      }
      ctx.beginPath();
      ctx.moveTo(10, -half); ctx.lineTo(84, -half * 0.62); ctx.lineTo(88, 0);
      ctx.lineTo(84, half * 0.62); ctx.lineTo(10, half);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // marca de color en el flanco del neumático + válvula: referencias
    // únicas por vuelta para ver el spin de un vistazo
    ctx.save(); ctx.translate(c, c); ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#ffd23c'; ctx.fillRect(104, -7, 20, 14);
    ctx.fillStyle = '#f5f5f5'; ctx.fillRect(104, 9, 20, 4);
    ctx.restore();
    ctx.save(); ctx.translate(c, c); ctx.rotate(Math.PI * 0.78);
    ctx.fillStyle = '#0c0e11'; ctx.fillRect(80, -3, 14, 6);
    ctx.fillStyle = accent; ctx.fillRect(90, -3.5, 5, 7);
    ctx.restore();
    // buje y tuercas
    ctx.beginPath(); ctx.arc(c, c, 24, 0, 7); ctx.fillStyle = hub; ctx.fill();
    ctx.beginPath(); ctx.arc(c, c, 24, 0, 7); ctx.strokeStyle = rim; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = '#d7dbe0';
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(c + Math.cos(a) * 14, c + Math.sin(a) * 14, 3.6, 0, 7); ctx.fill();
    }
    ctx.beginPath(); ctx.arc(c, c, 6, 0, 7); ctx.fillStyle = '#2b2f36'; ctx.fill();
  });
}

const treadTexture = () => {
  const tex = canvasTexture(128, 64, (ctx, w, h) => {
    ctx.fillStyle = '#17191d'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#23262c';
    for (let x = -16; x < w + 16; x += 16) {
      ctx.save(); ctx.translate(x, 0); ctx.transform(1, 0, -0.45, 1, 0, 0);
      ctx.fillRect(0, 4, 7, h - 8); ctx.restore();
    }
    ctx.fillStyle = '#101216';
    ctx.fillRect(0, h / 2 - 3, w, 6); ctx.fillRect(0, 6, w, 4); ctx.fillRect(0, h - 10, w, 4);
  });
  if (tex) { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(10, 1); }
  return tex;
};

const grilleTexture = () => canvasTexture(256, 80, (ctx, w, h) => {
  ctx.fillStyle = '#101216'; ctx.fillRect(0, 0, w, h);
  for (let y = 8; y < h; y += 14) {
    const g = ctx.createLinearGradient(0, y, 0, y + 7);
    g.addColorStop(0, '#e8ecf0'); g.addColorStop(0.5, '#9aa2ac'); g.addColorStop(1, '#5c636d');
    ctx.fillStyle = g; ctx.fillRect(8, y, w - 16, 7);
  }
  ctx.strokeStyle = '#c9ced6'; ctx.lineWidth = 5; ctx.strokeRect(3, 3, w - 6, h - 6);
  ctx.beginPath(); ctx.arc(w / 2, h / 2, 17, 0, 7);
  ctx.fillStyle = '#1c2733'; ctx.fill(); ctx.strokeStyle = '#e8ecf0'; ctx.lineWidth = 4; ctx.stroke();
  ctx.fillStyle = '#ffd166'; ctx.font = 'bold 19px sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('C', w / 2, h / 2 + 1);
});

const meshGrilleTexture = () => canvasTexture(256, 80, (ctx, w, h) => {
  ctx.fillStyle = '#0c0e11'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#3d434c'; ctx.lineWidth = 2;
  for (let x = -h; x < w + h; x += 13) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + h, h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + h, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  ctx.strokeStyle = '#22262d'; ctx.lineWidth = 6; ctx.strokeRect(3, 3, w - 6, h - 6);
});

function plateTexture(text) {
  return canvasTexture(256, 72, (ctx, w, h) => {
    ctx.fillStyle = '#f4f6f8'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#2456a6'; ctx.fillRect(0, 0, 34, h);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'center'; ctx.fillText('CC', 17, 30); ctx.fillText('★', 17, 52);
    ctx.strokeStyle = '#2456a6'; ctx.lineWidth = 5; ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = '#18202b'; ctx.font = 'bold 40px monospace';
    ctx.textBaseline = 'middle'; ctx.fillText(text, (w + 34) / 2, h / 2 + 2);
  });
}

const checkerTexture = () => {
  const tex = canvasTexture(256, 32, (ctx, w, h) => {
    for (let x = 0; x < w / 16; x++) for (let y = 0; y < 2; y++) {
      ctx.fillStyle = (x + y) % 2 ? '#14161a' : '#f5f5f5';
      ctx.fillRect(x * 16, y * 16, 16, 16);
    }
  });
  if (tex) { tex.wrapS = THREE.RepeatWrapping; tex.repeat.set(3, 1); }
  return tex;
};

function textSignTexture(text, bg, fg, fontPx = 64) {
  return canvasTexture(512, 128, (ctx, w, h) => {
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = fg; ctx.lineWidth = 6; ctx.strokeRect(6, 6, w - 12, h - 12);
    ctx.fillStyle = fg; ctx.font = `bold ${fontPx}px sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 2);
  });
}

const policeDoorTexture = () => canvasTexture(512, 256, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#14335e';
  ctx.beginPath(); // escudo
  ctx.moveTo(76, 34); ctx.lineTo(132, 52); ctx.lineTo(132, 118);
  ctx.quadraticCurveTo(132, 176, 76, 208);
  ctx.quadraticCurveTo(20, 176, 20, 118); ctx.lineTo(20, 52); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 6; ctx.stroke();
  ctx.fillStyle = '#ffd166'; ctx.font = 'bold 62px sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('★', 76, 112);
  ctx.fillStyle = '#14335e'; ctx.font = 'bold 66px sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('POLICÍA', 156, 102);
  ctx.font = 'bold 34px sans-serif'; ctx.fillStyle = '#b02a2a';
  ctx.fillText('CHATO CITY · 911', 158, 162);
});

const dashboardTexture = () => canvasTexture(512, 128, (ctx, w, h) => {
  ctx.fillStyle = '#23262c'; ctx.fillRect(0, 0, w, h);
  // pantalla central
  ctx.fillStyle = '#0b1c2c'; ctx.fillRect(216, 18, 96, 74);
  ctx.strokeStyle = '#18b8c9'; ctx.lineWidth = 3; ctx.strokeRect(216, 18, 96, 74);
  ctx.strokeStyle = '#2f9fd8'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(226, 82); ctx.quadraticCurveTo(258, 30, 302, 66); ctx.stroke();
  ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.arc(264, 52, 6, 0, 7); ctx.fill();
  // relojes
  for (const cx of [96, 168]) {
    ctx.beginPath(); ctx.arc(cx, 56, 34, 0, 7); ctx.fillStyle = '#11141a'; ctx.fill();
    ctx.strokeStyle = '#8b939e'; ctx.lineWidth = 3; ctx.stroke();
    ctx.strokeStyle = '#e8ecf0'; ctx.lineWidth = 2;
    for (let i = 0; i <= 8; i++) {
      const a = Math.PI * 0.75 + (i / 8) * Math.PI * 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 26, 56 + Math.sin(a) * 26);
      ctx.lineTo(cx + Math.cos(a) * 31, 56 + Math.sin(a) * 31); ctx.stroke();
    }
    ctx.strokeStyle = '#ff5a3c'; ctx.lineWidth = 4;
    const na = Math.PI * 0.75 + (cx === 96 ? 0.35 : 0.6) * Math.PI * 1.5;
    ctx.beginPath(); ctx.moveTo(cx, 56); ctx.lineTo(cx + Math.cos(na) * 25, 56 + Math.sin(na) * 25); ctx.stroke();
  }
  // rejillas de aire y botones
  ctx.fillStyle = '#14171c';
  for (const x of [344, 428]) { ctx.fillRect(x, 24, 62, 30); }
  ctx.fillStyle = '#3a3f47';
  for (const x of [344, 428]) for (let y = 29; y < 52; y += 7) ctx.fillRect(x + 4, y, 54, 3);
  for (let i = 0; i < 6; i++) {
    ctx.beginPath(); ctx.arc(360 + i * 26, 92, 8, 0, 7); ctx.fillStyle = '#31363f'; ctx.fill();
  }
});

const fabricTexture = (base, stripe) => {
  const tex = canvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = stripe;
    for (let y = 0; y < h; y += 8) ctx.fillRect(0, y, w, 2);
    for (let x = 0; x < w; x += 8) ctx.fillRect(x, 0, 1, h);
  });
  if (tex) { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(2, 2); }
  return tex;
};

const bedLinerTexture = () => {
  const tex = canvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#26292f'; ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) {
      ctx.fillStyle = '#33373f'; ctx.fillRect(x + 2, 0, 6, h);
      ctx.fillStyle = '#191b1f'; ctx.fillRect(x + 10, 0, 4, h);
    }
  });
  if (tex) { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(3, 3); }
  return tex;
};

// ------------------------------------------------------------- materiales
const std = (opts) => new THREE.MeshStandardMaterial(opts);
const MAT = {
  black: std({ color: 0x17191d, roughness: 0.85 }),
  trim: std({ color: 0x24282e, roughness: 0.7 }),
  underbody: std({ color: 0x101215, roughness: 1 }),
  chrome: std({ color: 0xd9dee5, metalness: 0.95, roughness: 0.18 }),
  aluminum: std({ color: 0xaab1ba, metalness: 0.85, roughness: 0.35 }),
  steelDark: std({ color: 0x4a5058, metalness: 0.8, roughness: 0.45 }),
  glass: std({
    color: 0x9fd4e8, metalness: 0.1, roughness: 0.06,
    transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false,
  }),
  glassDark: std({
    color: 0x2c4656, metalness: 0.15, roughness: 0.08,
    transparent: true, opacity: 0.62, side: THREE.DoubleSide, depthWrite: false,
  }),
  mirror: std({ color: 0xcfe4ee, metalness: 1, roughness: 0.05 }),
  interior: std({ color: 0x2b2e34, roughness: 0.95 }),
  carpet: std({ color: 0x1e2126, roughness: 1 }),
  headliner: std({ color: 0xb9bcc0, roughness: 1 }),
  white: std({ color: 0xf2f3f5, roughness: 0.5 }),
  amber: std({ color: 0xd97c16, emissive: 0x7a3c00, emissiveIntensity: 0.35, roughness: 0.4 }),
  redPlastic: std({ color: 0xb02a2a, roughness: 0.5 }),
  wheelMark: std({ color: 0xe63b2e, emissive: 0x8f1408, emissiveIntensity: 0.55, roughness: 0.45 }),
  wood: std({ color: 0x9a6b42, roughness: 0.85 }),
  crate: std({ color: 0xb07f45, roughness: 0.9 }),
};
MAT.tread = std({ map: treadTexture(), color: 0xffffff, roughness: 0.95 });
MAT.rimCap = std({ map: rimTexture(), roughness: 0.55, metalness: 0.35 });
MAT.rimCapSport = std({
  map: rimTexture({ rim: '#3a3f47', rimDark: '#17191d', spokes: 5, hub: '#22262c' }),
  roughness: 0.45, metalness: 0.5,
});
MAT.rimCapRugged = std({
  map: rimTexture({ rim: '#8f979f', rimDark: '#4c525a', spokes: 6, hub: '#33383f' }),
  roughness: 0.6, metalness: 0.4,
});
MAT.rimCapSteel = std({
  map: rimTexture({ rim: '#cfd4da', rimDark: '#828a93', spokes: 8, hub: '#5c636d' }),
  roughness: 0.55, metalness: 0.45,
});
MAT.grille = std({ map: grilleTexture(), roughness: 0.4, metalness: 0.4 });
MAT.meshGrille = std({ map: meshGrilleTexture(), roughness: 0.7 });
MAT.checker = std({ map: checkerTexture(), roughness: 0.6 });
MAT.dashboard = std({ map: dashboardTexture(), roughness: 0.9 });
MAT.bedLiner = std({ map: bedLinerTexture(), roughness: 0.95 });
MAT.policeDoor = std({ map: policeDoorTexture(), transparent: true, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -1 });
const taxiSignTex = textSignTexture('TAXI', '#fff6d8', '#14161a', 72);
MAT.taxiSign = std({
  map: taxiSignTex, emissive: 0xffffff, emissiveMap: taxiSignTex,
  emissiveIntensity: 0.45, roughness: 0.5,
});
const busSignTex = textSignTexture('CHATO CITY · CENTRO', '#14161a', '#ffb02e', 52);
MAT.busSign = std({
  map: busSignTex, emissive: 0xffffff, emissiveMap: busSignTex,
  emissiveIntensity: 0.8, roughness: 0.6,
});
MAT.taxiDoor = std({
  map: textSignTexture('TAXI · 24H', 'rgba(0,0,0,0)', '#14161a', 62),
  transparent: true, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -1,
});
MAT.pickupTail = std({
  map: textSignTexture('CHATO 4×4', 'rgba(0,0,0,0)', '#f2f3f5', 62),
  transparent: true, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -1,
});
MAT.busSide = std({
  map: textSignTexture('TRANSPORTE CHATO', '#ffffff', '#2456a6', 54),
  transparent: true, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -1,
});
MAT.plates = ['CHT-101', 'CHT-247', 'KRM-676', 'CTY-909'].map(
  (t) => std({ map: plateTexture(t), roughness: 0.45 }),
);
MAT.seats = [
  std({ map: fabricTexture('#33373f', '#262a31'), roughness: 1 }),
  std({ map: fabricTexture('#8a7a63', '#756650'), roughness: 1 }),
  std({ map: fabricTexture('#3c4c63', '#2f3d50'), roughness: 1 }),
  std({ map: fabricTexture('#5e3232', '#4c2828'), roughness: 1 }),
];

// -------------------------------------------------------------- geometrías
const geoCache = new Map();
function cachedGeo(key, make) {
  let g = geoCache.get(key);
  if (!g) { g = make(); geoCache.set(key, g); }
  return g;
}
const r3 = (n) => Math.round(n * 1000) / 1000;
const boxGeo = (w, h, d) => cachedGeo(`b${r3(w)},${r3(h)},${r3(d)}`, () => new THREE.BoxGeometry(w, h, d));
const cylGeo = (rt, rb, h, seg = 16) =>
  cachedGeo(`c${r3(rt)},${r3(rb)},${r3(h)},${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
const sphGeo = (r, seg = 18) =>
  cachedGeo(`s${r3(r)},${seg}`, () => new THREE.SphereGeometry(r, seg, Math.max(8, seg * 0.7 | 0)));
const planeGeo = (w, h) => cachedGeo(`p${r3(w)},${r3(h)}`, () => new THREE.PlaneGeometry(w, h));

// Perfil lateral extruido con bevel: puntos [z, y] (frente +Z), ancho en X.
// Es lo que da capó/cabina/maletero diferenciados sin ser una caja.
function profileGeo(pts, width, bevel = 0.045) {
  const key = `x${width.toFixed(3)},${bevel},` + pts.map((p) => p.map(r3).join(':')).join(';');
  return cachedGeo(key, () => {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
    shape.closePath();
    const depth = Math.max(0.05, width - bevel * 2);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.9,
      bevelSegments: 2, steps: 1,
    });
    geo.translate(0, 0, -depth / 2);
    geo.rotateY(-Math.PI / 2); // shape X (longitudinal) -> +Z, extrusión -> X
    return geo;
  });
}

// Panel plano con forma en el plano ZY (cristales laterales, aletas).
function sideShapeGeo(pts) {
  const key = 'sh' + pts.map((p) => p.map(r3).join(':')).join(';');
  return cachedGeo(key, () => {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateY(-Math.PI / 2);
    return geo;
  });
}

// ------------------------------------------------------------------ helpers
function add(parent, geo, mat, x = 0, y = 0, z = 0, o = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (o.rx) m.rotation.x = o.rx;
  if (o.ry) m.rotation.y = o.ry;
  if (o.rz) m.rotation.z = o.rz;
  if (o.sx || o.sy || o.sz) m.scale.set(o.sx || 1, o.sy || 1, o.sz || 1);
  if (o.shadow) m.castShadow = true;
  if (o.receive) m.receiveShadow = true;
  if (o.renderOrder !== undefined) m.renderOrder = o.renderOrder;
  parent.add(m);
  return m;
}
const box = (p, w, h, d, mat, x, y, z, o) => add(p, boxGeo(w, h, d), mat, x, y, z, o);
const cyl = (p, rt, rb, h, mat, x, y, z, o = {}) =>
  add(p, cylGeo(rt, rb, h, o.seg || 16), mat, x, y, z, o);

// Tubo entre dos puntos (pilares, horquillas, barras, escapes).
function tube(parent, ax, ay, az, bx, by, bz, r, mat, seg = 10) {
  const a = new THREE.Vector3(ax, ay, az);
  const b = new THREE.Vector3(bx, by, bz);
  const dir = b.clone().sub(a);
  const len = dir.length();
  const m = new THREE.Mesh(cylGeo(r, r, len, seg), mat);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  parent.add(m);
  return m;
}

// Rueda: banda + dos tapas con rin texturizado asimétrico + una marca
// física de color en la cara exterior (side: -1/+1; 0 = ambas, moto).
// Al girar rotation.x la marca orbita: el spin se ve sin ambigüedad.
function makeWheel(radius, width, capMat, side = 0) {
  const key = `w${r3(radius)},${r3(width)}`;
  const geo = cachedGeo(key, () => {
    const g = new THREE.CylinderGeometry(radius, radius, width, 28, 1, false);
    g.rotateZ(Math.PI / 2); // eje Y -> X
    return g;
  });
  const wheel = new THREE.Group();
  const tire = new THREE.Mesh(geo, [MAT.tread, capMat, capMat]);
  tire.castShadow = true;
  wheel.add(tire);
  const markGeo = boxGeo(0.03, radius * 0.36, Math.max(0.07, radius * 0.24));
  for (const face of (side === 0 ? [-1, 1] : [side])) {
    const mark = new THREE.Mesh(markGeo, MAT.wheelMark);
    mark.position.set(face * (width / 2 + 0.004), radius * 0.64, 0);
    wheel.add(mark);
  }
  return wheel;
}

// Coloca las 4 ruedas + pasos de rueda; devuelve wheels y steerPivots.
function placeWheels(group, cfg, capMat, flareMat) {
  const { width: W, wheelR: r, wheelW: ww, frontZ, rearZ } = cfg;
  if (BUILD) BUILD.wheelR = r;
  const x = W / 2 - ww / 2 + 0.015;
  const wheels = {};
  const steerPivots = {};
  const spots = [
    ['fl', -x, frontZ, true], ['fr', x, frontZ, true],
    ['rl', -x, rearZ, false], ['rr', x, rearZ, false],
  ];
  for (const [name, wx, wz, steers] of spots) {
    // hueco del paso de rueda (semicírculo oscuro) + aleta
    const side = Math.sign(wx);
    const archGeo = cachedGeo(`arch${r3(r)}`, () => {
      const g = new THREE.CircleGeometry(r + 0.1, 24, 0, Math.PI);
      g.rotateY(-Math.PI / 2);
      return g;
    });
    add(group, archGeo, MAT.underbody, side * (W / 2 + 0.004), r, wz,
      { ry: side > 0 ? Math.PI : 0 });
    const flareGeo = cachedGeo(`flare${r3(r)}`, () => {
      const g = new THREE.TorusGeometry(r + 0.1, 0.038, 8, 22, Math.PI);
      g.rotateY(Math.PI / 2);
      return g;
    });
    add(group, flareGeo, flareMat, side * (W / 2 + 0.01), r, wz);
    const wheel = makeWheel(r, ww, capMat, side);
    if (steers) {
      const pivot = new THREE.Group();
      pivot.position.set(wx, r, wz);
      pivot.add(wheel);
      group.add(pivot);
      steerPivots[name] = pivot;
    } else {
      wheel.position.set(wx, r, wz);
      group.add(wheel);
    }
    wheels[name] = wheel;
  }
  return { wheels, steerPivots };
}

// ----------------------------------------------------------------- interior
function makeSeat(parent, x, z, mat, o = {}) {
  const s = o.scale || 1;
  const g = new THREE.Group();
  g.position.set(x, o.y || 0, z);
  parent.add(g);
  box(g, 0.4 * s, 0.3, 0.4 * s, MAT.interior, 0, 0.42, -0.02); // pedestal
  box(g, 0.54 * s, 0.15, 0.52 * s, mat, 0, 0.62, 0.02, { rx: 0.06 }); // cojín
  box(g, 0.54 * s, 0.66 * s, 0.14, mat, 0, 0.98, -0.26 * s, { rx: -0.17 }); // respaldo
  box(g, 0.3 * s, 0.19, 0.1, mat, 0, 1.42 * s, -0.34 * s, { rx: -0.17 }); // reposacabezas
  for (const side of [-1, 1]) { // refuerzos laterales
    box(g, 0.1, 0.17, 0.46 * s, mat, side * 0.26 * s, 0.68, 0.02, { rx: 0.06 });
    box(g, 0.1, 0.55 * s, 0.15, mat, side * 0.26 * s, 0.98, -0.25 * s, { rx: -0.17 });
  }
  return g;
}

function makeBench(parent, width, z, mat, o = {}) {
  const y = o.y || 0;
  const cx = o.x || 0;
  box(parent, width, 0.34, 0.5, MAT.interior, cx, y + 0.4, z - 0.02);
  box(parent, width, 0.16, 0.54, mat, cx, y + 0.62, z + 0.02, { rx: 0.05 });
  box(parent, width, 0.68, 0.15, mat, cx, y + 0.98, z - 0.28, { rx: -0.15 });
  if (o.simple) return; // filas del autobús: 3 meshes por banco
  for (const hx of [-width * 0.28, width * 0.28]) {
    box(parent, 0.3, 0.18, 0.1, mat, cx + hx, y + 1.42, z - 0.36, { rx: -0.15 });
  }
  // costuras del respaldo
  for (const sx of [-width / 6, width / 6]) {
    box(parent, 0.02, 0.6, 0.02, MAT.interior, cx + sx, y + 0.98, z - 0.2, { rx: -0.15 });
  }
}

function makeSteering(parent, x, y, z, scale = 1) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.x = -0.38; // inclinación de la columna
  g.scale.setScalar(scale);
  parent.add(g);
  // spinner interior: gira en Z local con el ángulo de dirección (V2)
  const spinner = new THREE.Group();
  g.add(spinner);
  const rimGeo = cachedGeo('steerRim', () => new THREE.TorusGeometry(0.2, 0.026, 10, 28));
  add(spinner, rimGeo, MAT.interior);
  box(spinner, 0.38, 0.045, 0.04, MAT.interior, 0, 0, 0); // radio horizontal
  box(spinner, 0.045, 0.2, 0.04, MAT.interior, 0, -0.1, 0); // radio inferior
  box(spinner, 0.05, 0.05, 0.05, MAT.wheelMark, 0, 0.2, 0); // marca superior (centrado)
  cyl(spinner, 0.065, 0.065, 0.07, MAT.interior, 0, 0, 0.01, { rx: Math.PI / 2, seg: 14 }); // airbag
  mergeSubtree(spinner);
  tube(parent, x, y - 0.04, z + 0.02, x, y - 0.1, z + 0.34, 0.032, MAT.interior); // columna
  if (BUILD) { BUILD.steering = spinner; BUILD.exclude.add(g); }
  return g;
}

// Cabina acristalada con interior visible: pilares, techo, cristales,
// salpicadero con pantalla/relojes, asientos, consola y retrovisor.
function buildCabin(group, cfg, paint, seatMat, o = {}) {
  const {
    beltY, roofY, cabinW, wsBaseZ, wsTopZ, rearBaseZ, rearTopZ,
  } = cfg;
  const hw = cabinW / 2;
  const glassPts = [
    [wsBaseZ - 0.04, beltY + 0.02], [wsTopZ, roofY - 0.07],
    [rearTopZ, roofY - 0.07], [rearBaseZ + 0.04, beltY + 0.02],
  ];
  // suelo interior + salpicadero + consola
  box(group, cabinW - 0.08, 0.08, wsBaseZ - rearBaseZ + 0.5, MAT.carpet,
    0, 0.44, (wsBaseZ + rearBaseZ) / 2);
  const dashZ = wsBaseZ - 0.3;
  box(group, cabinW - 0.12, 0.24, 0.46, MAT.interior, 0, beltY - 0.04, dashZ);
  box(group, cabinW - 0.12, 0.2, 0.05, MAT.dashboard, 0, beltY - 0.05, dashZ - 0.24);
  box(group, 0.3, 0.3, 0.85, MAT.interior, 0, 0.62, dashZ - 0.62); // consola central
  cyl(group, 0.018, 0.024, 0.17, MAT.chrome, 0, 0.84, dashZ - 0.5, { rx: 0.25, seg: 8 }); // palanca
  add(group, sphGeo(0.038, 12), MAT.black, 0, 0.93, dashZ - 0.52);
  box(group, 0.5, 0.16, 0.3, MAT.interior, 0, beltY - 0.28, dashZ - 0.1); // guantera/túnel

  // asientos
  const seatZ = o.seatZ !== undefined ? o.seatZ : wsBaseZ - 1.05;
  const seatX = Math.min(0.42, hw - 0.34);
  makeSeat(group, -seatX, seatZ, seatMat, { scale: o.seatScale || 1 });
  makeSeat(group, seatX, seatZ, seatMat, { scale: o.seatScale || 1 });
  if (o.rearBench !== false) {
    makeBench(group, cabinW - 0.34, o.benchZ !== undefined ? o.benchZ : rearBaseZ + 0.52, seatMat);
  }
  makeSteering(group, -seatX, beltY + 0.1, dashZ - 0.42, o.steerScale || 1);

  // cristales laterales + pilares A/B/C + techo
  for (const side of [-1, 1]) {
    add(group, sideShapeGeo(glassPts), o.tinted ? glassMat(true) : glassMat(false),
      side * hw, 0, 0, { renderOrder: 3 });
    tube(group, side * hw, beltY, wsBaseZ - 0.03, side * hw, roofY - 0.04, wsTopZ, 0.045, paint);
    tube(group, side * hw, beltY, rearBaseZ + 0.03, side * hw, roofY - 0.04, rearTopZ,
      o.cPillarR || 0.065, paint);
    if (o.bPillar !== false) {
      const bz = o.bPillarZ !== undefined ? o.bPillarZ : (wsBaseZ + rearBaseZ) / 2 - 0.1;
      box(group, 0.05, roofY - beltY - 0.02, 0.09, MAT.trim, side * hw, (beltY + roofY) / 2, bz);
    }
    // marco cromado inferior de la ventanilla
    box(group, 0.03, 0.035, wsBaseZ - rearBaseZ - 0.05, MAT.chrome,
      side * (hw + 0.01), beltY + 0.03, (wsBaseZ + rearBaseZ) / 2);
  }
  // parabrisas y luneta trasera (planos inclinados)
  const slope = (z0, z1) => {
    const dy = roofY - 0.05 - beltY, dz = z1 - z0;
    return { len: Math.hypot(dy, dz), rx: Math.atan2(dz, dy), mz: (z0 + z1) / 2 };
  };
  const ws = slope(wsBaseZ, wsTopZ);
  add(group, planeGeo(cabinW - 0.1, ws.len), glassMat(false),
    0, (beltY + roofY - 0.05) / 2, ws.mz, { rx: ws.rx, renderOrder: 3 });
  if (o.rearGlass !== false) {
    const rg = slope(rearBaseZ, rearTopZ);
    add(group, planeGeo(cabinW - 0.12, rg.len), o.tinted ? glassMat(true) : glassMat(false),
      0, (beltY + roofY - 0.05) / 2, rg.mz, { rx: rg.rx, renderOrder: 3 });
  }
  // techo (perfil extruido) + tapizado interior + techo solar opcional
  const roofMat = o.roofMat || paint;
  add(group, profileGeo([
    [wsTopZ + 0.14, roofY - 0.09], [wsTopZ + 0.02, roofY], [rearTopZ - 0.02, roofY],
    [rearTopZ - 0.14, roofY - 0.09],
  ], cabinW + 0.06, 0.035), roofMat, 0, 0, 0, { shadow: true });
  box(group, cabinW - 0.14, 0.03, Math.abs(wsTopZ - rearTopZ) - 0.05, MAT.headliner,
    0, roofY - 0.1, (wsTopZ + rearTopZ) / 2);
  if (o.sunroof) {
    box(group, cabinW * 0.52, 0.025, 0.72, glassMat(true), 0, roofY + 0.005,
      (wsTopZ + rearTopZ) / 2 + 0.14, { renderOrder: 3 });
  }
  // retrovisor interior + parasoles
  box(group, 0.3, 0.1, 0.03, MAT.black, 0, roofY - 0.22, wsTopZ + 0.1, { rx: ws.rx });
  box(group, 0.26, 0.07, 0.012, MAT.mirror, 0, roofY - 0.22, wsTopZ + 0.08, { rx: ws.rx });
  for (const side of [-1, 1]) {
    box(group, 0.34, 0.02, 0.16, MAT.headliner, side * seatX, roofY - 0.16, wsTopZ + 0.12,
      { rx: 0.5 });
  }
  // limpiaparabrisas apoyados en la base del parabrisas
  if (o.wipers !== false) {
    for (const side of [-1, 1]) {
      const w = new THREE.Group();
      w.position.set(side * cabinW * 0.24, beltY + 0.09, wsBaseZ - 0.02);
      w.rotation.x = ws.rx;
      group.add(w);
      box(w, 0.025, 0.52, 0.015, MAT.black, 0.1 * side, 0.14, 0.02, { rz: side * 1.15 });
      box(w, 0.02, 0.3, 0.012, MAT.steelDark, 0, 0.02, 0.015, { rz: side * 0.5 });
    }
  }
  return { seatZ, dashZ };
}

// ------------------------------------------------------------- frontal/trasera
function buildFascia(group, cfg, paint, lights, o = {}) {
  const { length: L, width: W, beltY } = cfg;
  const fz = L / 2, rz = -L / 2;
  const lightY = o.lightY !== undefined ? o.lightY : beltY - 0.24;
  if (BUILD) {
    BUILD.headlightAnchors = [
      { x: -W * 0.345, y: lightY + 0.02, z: fz + 0.04 },
      { x: W * 0.345, y: lightY + 0.02, z: fz + 0.04 },
    ];
  }
  // --- frente: parrilla, faros con doble óptica, parachoques, antinieblas
  // Todo el frontal va en un clip que setDamage hunde como una pieza
  // (fusionado por material dentro del clip para no disparar draw calls).
  const front = new THREE.Group();
  group.add(front);
  box(front, W * (o.grilleW || 0.5), o.grilleH || 0.2, 0.07,
    o.meshGrille ? MAT.meshGrille : MAT.grille, 0, lightY - 0.02, fz - 0.015);
  for (const side of [-1, 1]) {
    const hx = side * W * 0.345;
    box(front, W * 0.27, 0.19, 0.09, MAT.trim, hx, lightY + 0.02, fz - 0.03, { ry: -side * 0.1 });
    box(front, W * 0.25, 0.15, 0.04, lights.head, hx, lightY + 0.02, fz + 0.015, { ry: -side * 0.1 });
    for (const off of [-0.09, 0.09]) { // ópticas circulares dentro del faro
      cyl(front, 0.052, 0.052, 0.03, MAT.chrome, hx + off, lightY + 0.02, fz + 0.03,
        { rx: Math.PI / 2, seg: 14 });
      cyl(front, 0.038, 0.038, 0.035, lights.head, hx + off, lightY + 0.02, fz + 0.035,
        { rx: Math.PI / 2, seg: 14 });
    }
    box(front, W * 0.24, 0.035, 0.03, lights.head, hx, lightY + 0.115, fz + 0.02,
      { ry: -side * 0.1 }); // tira LED diurna
    box(front, 0.16, 0.05, 0.03, MAT.amber, side * (W / 2 - 0.09), lightY + 0.02, fz - 0.06,
      { ry: -side * 0.5 }); // intermitente envolvente
    cyl(front, 0.055, 0.055, 0.04, lights.head, side * W * 0.36, 0.42, fz + 0.045,
      { rx: Math.PI / 2, seg: 14 }); // antiniebla
    cyl(front, 0.07, 0.07, 0.03, MAT.trim, side * W * 0.36, 0.42, fz + 0.03,
      { rx: Math.PI / 2, seg: 14 });
  }
  box(front, W * 0.97, 0.3, 0.2, paint, 0, 0.4, fz - 0.05,
    { shadow: true }); // parachoques delantero
  box(front, W * 0.62, 0.16, 0.06, MAT.black, 0, 0.34, fz + 0.045); // toma de aire
  box(front, W * 0.62, 0.03, 0.065, MAT.chrome, 0, 0.43, fz + 0.045);
  if (o.splitter) box(front, W * 0.98, 0.05, 0.34, MAT.black, 0, 0.16, fz - 0.02);
  add(front, planeGeo(0.46, 0.13), lights.plate, 0, 0.52, fz + 0.055);
  mergeSubtree(front);
  regDamage(front, 'frontClip');

  // --- trasera: pilotos, luz de marcha atrás, placa, escape
  const tailY = o.tailY !== undefined ? o.tailY : beltY - 0.16;
  for (const side of [-1, 1]) {
    box(group, W * 0.28, 0.17, 0.08, MAT.trim, side * W * 0.335, tailY, rz + 0.02);
    box(group, W * 0.26, 0.13, 0.04, lights.brake, side * W * 0.335, tailY, rz - 0.02);
    box(group, 0.14, 0.09, 0.045, lights.reverse, side * W * 0.21, tailY, rz - 0.02);
    box(group, 0.1, 0.05, 0.045, MAT.amber, side * (W / 2 - 0.07), tailY, rz - 0.01,
      { ry: side * 0.5 });
    box(group, 0.2, 0.045, 0.03, lights.brake, side * W * 0.36, 0.38, rz - 0.06); // reflectante
  }
  regDamage(box(group, W * 0.97, 0.32, 0.2, paint, 0, 0.42, rz + 0.05,
    { shadow: true }), 'rear'); // parachoques trasero
  box(group, W * 0.7, 0.035, 0.04, MAT.chrome, 0, tailY + 0.13, rz - 0.01); // moldura maletero
  add(group, planeGeo(0.46, 0.13), lights.plate, 0, tailY - 0.22, rz - 0.065, { ry: Math.PI });
  const exhausts = o.dualExhaust ? [-0.58, 0.58] : [0.56];
  for (const ex of exhausts) {
    cyl(group, 0.045, 0.05, 0.2, MAT.chrome, ex, 0.24, rz - 0.02, { rx: Math.PI / 2, seg: 14 });
    cyl(group, 0.034, 0.034, 0.205, MAT.underbody, ex, 0.24, rz - 0.025, { rx: Math.PI / 2, seg: 12 });
  }
  if (o.diffuser) {
    box(group, W * 0.72, 0.16, 0.1, MAT.black, 0, 0.26, rz + 0.02);
    for (let i = -2; i <= 2; i++) box(group, 0.03, 0.15, 0.16, MAT.trim, i * 0.22, 0.24, rz - 0.01);
  }
}

// Laterales: puertas (juntas, manijas), moldura, espejos, tapa de gasolina.
function buildSides(group, cfg, paint, o = {}) {
  const { width: W, beltY, wsBaseZ, rearBaseZ } = cfg;
  const doors = o.doors || 4;
  const doorFrontZ = wsBaseZ - 0.12;
  const doorRearZ = Math.max(rearBaseZ + 0.08, cfg.rearZ + cfg.wheelR + 0.22);
  const seamMat = MAT.underbody;
  for (const side of [-1, 1]) {
    const x = side * (W / 2 + 0.006);
    // moldura lateral y faldón
    box(group, 0.025, 0.07, doorFrontZ - doorRearZ + 0.7, o.trimMat || MAT.chrome,
      x, beltY - 0.42, (doorFrontZ + doorRearZ) / 2 + 0.18);
    box(group, 0.04, 0.16, cfg.frontZ - cfg.rearZ - cfg.wheelR * 1.4, o.skirtMat || MAT.trim,
      side * (W / 2 - 0.01), 0.24, (cfg.frontZ + cfg.rearZ) / 2);
    // juntas de puerta + manijas
    const edges = doors === 2
      ? [doorFrontZ, doorRearZ]
      : [doorFrontZ, (doorFrontZ + doorRearZ) / 2, doorRearZ];
    for (const ez of edges) {
      box(group, 0.014, beltY - 0.34, 0.02, seamMat, x, (beltY + 0.3) / 2, ez);
    }
    box(group, 0.014, 0.02, doorFrontZ - doorRearZ, seamMat, x, 0.32,
      (doorFrontZ + doorRearZ) / 2);
    // la manija delantera va en la hoja móvil (abajo); aquí solo la trasera
    const handleZs = doors === 2 ? [] : [doorRearZ + 0.16];
    for (const hz of handleZs) {
      box(group, 0.035, 0.04, 0.2, MAT.chrome, side * (W / 2 + 0.015), beltY - 0.14, hz);
    }
    // intermitente lateral + tapa de combustible
    box(group, 0.02, 0.045, 0.13, MAT.amber, x, beltY - 0.2, cfg.frontZ + cfg.wheelR + 0.28);
    if (side > 0 && o.fuelFlap !== false) {
      const flapGeo = cachedGeo('fuelFlap', () => {
        const g = new THREE.CircleGeometry(0.085, 18);
        g.rotateY(Math.PI / 2);
        return g;
      });
      add(group, flapGeo, paint, W / 2 + 0.008, beltY - 0.18, cfg.rearZ - cfg.wheelR - 0.42);
    }
    // espejo retrovisor con brazo y cristal
    const mz = wsBaseZ - 0.06, my = beltY + 0.16;
    tube(group, side * (W / 2 - 0.06), my - 0.08, mz, side * (W / 2 + 0.13), my, mz, 0.025, paint);
    box(group, 0.09, 0.16, 0.26, o.mirrorMat || paint, side * (W / 2 + 0.17), my, mz);
    box(group, 0.07, 0.13, 0.02, MAT.mirror, side * (W / 2 + 0.17), my, mz - 0.14);
    box(group, 0.095, 0.035, 0.2, MAT.amber, side * (W / 2 + 0.17), my - 0.045, mz + 0.02);

    // Hoja de puerta delantera con pivote REAL en la bisagra (borde
    // frontal): setDriverDoor(t) la abre girando sobre ese eje. Detrás
    // queda un hueco oscuro con el borde del asiento, visible al abrir.
    const doorLen = doors === 2 ? 1.28 : 1.06;
    const doorH = beltY - 0.34;
    const doorMidY = 0.34 + doorH / 2;
    box(group, 0.02, doorH - 0.04, doorLen - 0.04, MAT.underbody,
      side * (W / 2 + 0.002), doorMidY, doorFrontZ - 0.02 - doorLen / 2);
    box(group, 0.025, doorH * 0.55, doorLen * 0.42, MAT.interior,
      side * (W / 2 + 0.004), 0.34 + doorH * 0.42, doorFrontZ - 0.02 - doorLen * 0.62);
    const doorPivot = new THREE.Group();
    doorPivot.position.set(side * (W / 2 + 0.008), 0, doorFrontZ - 0.02);
    group.add(doorPivot);
    box(doorPivot, 0.045, doorH, doorLen, paint, 0, doorMidY, -doorLen / 2,
      { shadow: true });
    box(doorPivot, 0.02, doorH - 0.12, doorLen - 0.1, MAT.interior,
      -side * 0.032, doorMidY, -doorLen / 2); // tapizado interior
    box(doorPivot, 0.02, 0.07, doorLen - 0.06, o.trimMat || MAT.chrome,
      side * 0.02, beltY - 0.42, -doorLen / 2); // moldura alineada con la lateral
    box(doorPivot, 0.035, 0.04, 0.2, MAT.chrome,
      side * 0.03, beltY - 0.14, -doorLen + 0.18); // manija
    box(doorPivot, 0.05, 0.14, doorLen, MAT.interior,
      0, 0.3, -doorLen / 2); // faldón inferior
    mergeSubtree(doorPivot);
    if (BUILD) {
      BUILD.exclude.add(doorPivot);
      BUILD.doorLen = doorLen;
      if (side < 0) BUILD.driverDoor = doorPivot; else BUILD.passengerDoor = doorPivot;
    }
  }
}

// Antena de aleta de tiburón sobre el techo.
function sharkFin(group, y, z, mat) {
  add(group, sideShapeGeo([[0.16, 0], [-0.14, 0], [-0.05, 0.13], [0.06, 0.1]]), mat, 0, y, z);
  add(group, sideShapeGeo([[0.16, 0], [-0.14, 0], [-0.05, 0.13], [0.06, 0.1]]), mat, 0.012, y, z);
}

// ---------------------------------------------------------- carro genérico
function buildCar(cfg, paint, lights, seatMat, o = {}) {
  const group = new THREE.Group();
  const { length: L, width: W, beltY } = cfg;
  // bajos oscuros (se ven entre las ruedas)
  box(group, W - 0.24, 0.3, L - 0.5, MAT.underbody, 0, 0.3, 0);
  cyl(group, 0.05, 0.05, L * 0.55, MAT.steelDark, 0.35, 0.22, -L * 0.12,
    { rx: Math.PI / 2, seg: 10 }); // tubo de escape bajo el suelo
  box(group, 0.42, 0.2, 0.7, MAT.aluminum, 0.35, 0.24, -L / 2 + 0.62); // silenciador
  // carrocería inferior: perfil extruido con bevel (capó, cintura, maletero)
  regDamage(add(group, profileGeo(cfg.profile, W, o.bevel || 0.05), paint, 0, 0, 0,
    { shadow: true, receive: true }), 'body');
  // rejilla del capó / vierteaguas y junta del maletero
  box(group, cfg.cabinW - 0.1, 0.035, 0.22, MAT.trim, 0, beltY + 0.015, cfg.wsBaseZ + 0.1);
  if (o.trunkSeam !== false) {
    box(group, W - 0.34, 0.02, 0.025, MAT.underbody, 0, beltY - 0.02, cfg.rearBaseZ - 0.34);
  }
  buildCabin(group, cfg, paint, seatMat, o.cabin || {});
  buildFascia(group, cfg, paint, lights, o.fascia || {});
  buildSides(group, cfg, paint, o.sides || {});
  const { wheels, steerPivots } = placeWheels(group, cfg, o.capMat || MAT.rimCap,
    o.flareMat || paint);
  if (o.mudFlaps) {
    for (const side of [-1, 1]) for (const wz of [cfg.frontZ, cfg.rearZ]) {
      box(group, 0.04, 0.34, 0.06, MAT.black, side * (W / 2 - 0.14), 0.2,
        wz - cfg.wheelR - 0.1);
    }
  }
  const update = o.extras ? o.extras(group) : null;
  return { group, wheels, steerPivots, update };
}

const SEDAN_CFG = {
  length: 4.7, width: 1.86, height: 1.46, beltY: 1.02, roofY: 1.46, cabinW: 1.66,
  wsBaseZ: 0.92, wsTopZ: 0.28, rearBaseZ: -1.28, rearTopZ: -0.72,
  frontZ: 1.48, rearZ: -1.48, wheelR: 0.34, wheelW: 0.24,
  profile: [[2.24, 0.3], [2.36, 0.52], [2.3, 0.76], [2.02, 0.9], [1.2, 0.99],
    [0.92, 1.02], [-1.28, 1.02], [-2.02, 1.0], [-2.32, 0.92], [-2.37, 0.55], [-2.28, 0.3]],
};

function buildSedan(paint, lights, seatMat) {
  return buildCar(SEDAN_CFG, paint, lights, seatMat, {
    cabin: { sunroof: true },
    extras: (g) => { sharkFin(g, SEDAN_CFG.roofY - 0.01, -0.62, paint); },
  });
}

function buildSports(paint, lights, seatMat) {
  const cfg = {
    length: 4.55, width: 1.96, height: 1.24, beltY: 0.84, roofY: 1.24, cabinW: 1.6,
    wsBaseZ: 0.78, wsTopZ: 0.02, rearBaseZ: -1.08, rearTopZ: -0.52,
    frontZ: 1.42, rearZ: -1.42, wheelR: 0.345, wheelW: 0.3,
    profile: [[2.16, 0.24], [2.3, 0.42], [2.24, 0.6], [1.68, 0.72], [0.85, 0.82],
      [-1.08, 0.84], [-1.86, 0.89], [-2.24, 0.82], [-2.3, 0.5], [-2.2, 0.24]],
  };
  return buildCar(cfg, paint, lights, seatMat, {
    capMat: MAT.rimCapSport, flareMat: MAT.black, bevel: 0.06,
    cabin: { rearBench: false, tinted: true, seatScale: 0.95, bPillarZ: -0.42 },
    fascia: { meshGrille: true, grilleW: 0.62, grilleH: 0.16, splitter: true, diffuser: true, dualExhaust: true, lightY: 0.62, tailY: 0.72 },
    sides: { doors: 2, skirtMat: MAT.black, trimMat: MAT.black },
    extras: (g) => {
      // alerón trasero con soportes y placas laterales
      for (const side of [-1, 1]) {
        box(g, 0.07, 0.26, 0.3, MAT.black, side * 0.52, 0.98, -2.02, { rx: 0.18 });
        box(g, 0.04, 0.2, 0.42, MAT.black, side * 0.82, 1.13, -2.06, { rx: 0.1 });
        // toma de aire lateral trasera
        box(g, 0.04, 0.24, 0.62, MAT.black, side * 0.985, 0.66, -0.95, { rz: side * 0.06 });
        box(g, 0.045, 0.05, 0.5, MAT.chrome, side * 0.99, 0.78, -0.95);
      }
      box(g, 1.68, 0.05, 0.4, MAT.black, 0, 1.14, -2.06, { rx: 0.1, shadow: true });
      box(g, 1.68, 0.03, 0.1, paint, 0, 1.17, -2.2, { rx: 0.1 });
      // franjas de carreras sobre capó, techo y maletero
      for (const off of [-0.17, 0.17]) {
        box(g, 0.26, 0.018, 1.5, MAT.white, off, 0.8, 1.5, { rx: 0.1 });
        box(g, 0.26, 0.018, 0.62, MAT.white, off, 1.252, -0.25);
        box(g, 0.26, 0.018, 0.95, MAT.white, off, 0.9, -1.62, { rx: -0.03 });
      }
      // bandeja trasera con altavoces (sin asiento trasero)
      box(g, 1.3, 0.07, 0.55, MAT.interior, 0, 0.8, -0.82);
      for (const side of [-1, 1]) {
        cyl(g, 0.13, 0.13, 0.05, MAT.black, side * 0.42, 0.85, -0.82, { seg: 18 });
        cyl(g, 0.07, 0.09, 0.06, MAT.trim, side * 0.42, 0.86, -0.82, { seg: 14 });
      }
      sharkFin(g, cfg.roofY - 0.01, -0.44, MAT.black);
    },
  });
}

function buildSuv(paint, lights, seatMat) {
  const cfg = {
    length: 4.85, width: 2.02, height: 1.8, beltY: 1.14, roofY: 1.8, cabinW: 1.84,
    wsBaseZ: 1.02, wsTopZ: 0.42, rearBaseZ: -1.98, rearTopZ: -1.84,
    frontZ: 1.55, rearZ: -1.55, wheelR: 0.4, wheelW: 0.27,
    profile: [[2.32, 0.34], [2.44, 0.62], [2.38, 0.94], [2.04, 1.09], [1.15, 1.14],
      [-2.05, 1.14], [-2.38, 1.05], [-2.44, 0.6], [-2.32, 0.34]],
  };
  return buildCar(cfg, paint, lights, seatMat, {
    capMat: MAT.rimCapRugged, flareMat: MAT.trim, mudFlaps: true,
    cabin: { sunroof: true, seatZ: 0.05, benchZ: -0.95, cPillarR: 0.09, bPillarZ: -0.35 },
    fascia: { grilleH: 0.26, lightY: 0.92, tailY: 1.0 },
    sides: { skirtMat: MAT.trim },
    extras: (g) => {
      // barras de techo, estribos, placa protectora y gancho
      for (const side of [-1, 1]) {
        tube(g, side * 0.72, 1.88, 0.3, side * 0.72, 1.88, -1.7, 0.032, MAT.aluminum);
        for (const rz of [0.22, -0.7, -1.62]) {
          box(g, 0.08, 0.09, 0.12, MAT.trim, side * 0.72, 1.83, rz);
        }
        box(g, 0.22, 0.06, 1.9, MAT.trim, side * 1.06, 0.36, -0.05); // estribo
        box(g, 0.24, 0.025, 1.9, MAT.aluminum, side * 1.06, 0.4, -0.05);
      }
      box(g, 1.1, 0.3, 0.06, MAT.aluminum, 0, 0.34, 2.46, { rx: 0.25 }); // cubrecárter
      box(g, 1.5, 0.09, 0.22, MAT.trim, 0, 0.34, -2.48); // escalón trasero
      // tercera fila / maletero con cajas
      makeBench(g, 1.45, -1.72, seatMat);
      box(g, 0.55, 0.4, 0.45, MAT.crate, -0.4, 0.68, -2.12);
      // limpiaparabrisas trasero
      box(g, 0.025, 0.5, 0.02, MAT.black, 0.18, 1.42, -2.0, { rx: -0.22, rz: 0.7 });
      sharkFin(g, cfg.roofY - 0.01, -1.72, paint);
    },
  });
}

function buildPickup(paint, lights, seatMat) {
  const cfg = {
    length: 5.35, width: 2.06, height: 1.92, beltY: 1.18, roofY: 1.92, cabinW: 1.88,
    wsBaseZ: 1.28, wsTopZ: 0.68, rearBaseZ: -0.52, rearTopZ: -0.44,
    frontZ: 1.74, rearZ: -1.74, wheelR: 0.41, wheelW: 0.28,
    profile: [[2.56, 0.34], [2.68, 0.64], [2.62, 0.96], [2.24, 1.12], [1.4, 1.18],
      [-0.52, 1.18], [-0.6, 0.84], [-2.56, 0.84], [-2.68, 0.62], [-2.58, 0.34]],
  };
  return buildCar(cfg, paint, lights, seatMat, {
    capMat: MAT.rimCapRugged, flareMat: MAT.trim, mudFlaps: true,
    cabin: { seatZ: 0.42, benchZ: -0.34, cPillarR: 0.09, bPillarZ: 0.05 },
    fascia: { grilleH: 0.3, grilleW: 0.56, lightY: 0.96, tailY: 0.98 },
    sides: { skirtMat: MAT.trim },
    extras: (g) => {
      const bedFront = -0.62, bedRear = -2.62, bedLen = bedFront - bedRear;
      const bedMid = (bedFront + bedRear) / 2;
      // caja abierta: suelo con nervaduras, paredes con borde, portón
      box(g, 1.84, 0.06, bedLen, MAT.bedLiner, 0, 0.86, bedMid, { receive: true });
      for (const side of [-1, 1]) {
        box(g, 0.09, 0.44, bedLen, paint, side * 0.965, 1.04, bedMid, { shadow: true });
        box(g, 0.13, 0.05, bedLen, MAT.trim, side * 0.965, 1.28, bedMid); // borde superior
        box(g, 0.03, 0.36, bedLen - 0.1, MAT.bedLiner, side * 0.905, 1.03, bedMid);
        // paso de rueda interior de la caja
        box(g, 0.3, 0.34, 1.05, MAT.bedLiner, side * 0.78, 1.02, cfg.rearZ);
        // estribo lateral
        box(g, 0.2, 0.06, 1.7, MAT.trim, side * 1.09, 0.38, 0.35);
      }
      box(g, 1.92, 0.44, 0.09, paint, 0, 1.04, bedFront + 0.02, { shadow: true }); // pared cabina
      box(g, 1.92, 0.46, 0.09, paint, 0, 1.04, bedRear, { shadow: true }); // portón trasero
      box(g, 1.7, 0.05, 0.03, MAT.trim, 0, 1.2, bedRear - 0.055);
      box(g, 0.34, 0.07, 0.04, MAT.black, 0, 1.16, bedRear - 0.06); // manija del portón
      add(g, planeGeo(0.9, 0.2), MAT.pickupTail, 0, 0.96, bedRear - 0.052, { ry: Math.PI });
      // barra antivuelco cromada tras la cabina
      for (const side of [-1, 1]) {
        tube(g, side * 0.82, 0.9, -0.78, side * 0.82, 1.86, -0.72, 0.04, MAT.chrome);
        tube(g, side * 0.82, 1.86, -0.72, side * 0.82, 1.3, -1.35, 0.035, MAT.chrome);
      }
      tube(g, -0.82, 1.86, -0.72, 0.82, 1.86, -0.72, 0.04, MAT.chrome);
      // carga: caja de herramientas y cajones de madera
      box(g, 1.5, 0.42, 0.5, MAT.aluminum, 0, 1.1, -0.95, { shadow: true });
      box(g, 1.54, 0.07, 0.54, MAT.steelDark, 0, 1.34, -0.95);
      box(g, 0.62, 0.5, 0.62, MAT.crate, -0.48, 1.14, -2.15, { ry: 0.12, shadow: true });
      box(g, 0.5, 0.4, 0.5, MAT.wood, 0.45, 1.09, -2.22, { ry: -0.2 });
      for (const side of [-1, 1]) {
        box(g, 0.66, 0.06, 0.06, MAT.wood, -0.48, 1.14 + side * 0.16, -1.83, { ry: 0.12 });
      }
      // enganche de remolque
      box(g, 0.12, 0.1, 0.34, MAT.steelDark, 0, 0.34, -2.78);
      add(g, sphGeo(0.055, 12), MAT.chrome, 0, 0.44, -2.92);
    },
  });
}

function buildTaxi(paint, lights, seatMat) {
  return buildCar(SEDAN_CFG, paint, lights, seatMat, {
    extras: (g) => {
      const { width: W, roofY } = SEDAN_CFG;
      // franja de cuadros en ambos laterales
      for (const side of [-1, 1]) {
        add(g, planeGeo(3.7, 0.17), MAT.checker, side * (W / 2 + 0.012), 0.66, -0.05,
          { ry: side > 0 ? Math.PI / 2 : -Math.PI / 2 });
        const leaf = BUILD && (side < 0 ? BUILD.driverDoor : BUILD.passengerDoor);
        if (leaf) { // tramo de cuadros + letrero sobre la hoja móvil
          add(leaf, planeGeo(BUILD.doorLen - 0.04, 0.17), MAT.checker,
            side * 0.026, 0.66, -BUILD.doorLen / 2,
            { ry: side > 0 ? Math.PI / 2 : -Math.PI / 2 });
          add(leaf, planeGeo(0.92, 0.26), MAT.taxiDoor,
            side * 0.027, 0.88, -BUILD.doorLen / 2,
            { ry: side > 0 ? Math.PI / 2 : -Math.PI / 2 });
        }
      }
      // letrero TAXI luminoso en el techo
      box(g, 0.5, 0.06, 0.3, MAT.trim, 0, roofY + 0.03, -0.2);
      box(g, 0.86, 0.27, 0.24, MAT.white, 0, roofY + 0.2, -0.2, { shadow: true });
      add(g, planeGeo(0.8, 0.22), MAT.taxiSign, 0, roofY + 0.2, -0.075);
      add(g, planeGeo(0.8, 0.22), MAT.taxiSign, 0, roofY + 0.2, -0.325, { ry: Math.PI });
      sharkFin(g, roofY - 0.01, -0.66, paint);
    },
  });
}

function buildPolice(paint, lights, seatMat) {
  const blackPaint = std({ color: 0x14171c, metalness: 0.35, roughness: 0.35 });
  let redMat, blueMat;
  const built = buildCar(SEDAN_CFG, paint, lights, seatMat, {
    cabin: { tinted: true },
    fascia: { meshGrille: true },
    extras: (g) => {
      const { width: W, roofY, beltY } = SEDAN_CFG;
      // capó y maletero negros, puertas negras con escudo y POLICÍA
      box(g, W - 0.3, 0.035, 1.25, blackPaint, 0, 0.985, 1.62, { rx: 0.09 });
      box(g, W - 0.3, 0.035, 0.85, blackPaint, 0, 1.015, -1.82, { rx: -0.02 });
      for (const side of [-1, 1]) {
        box(g, 0.02, beltY - 0.3, 2.05, blackPaint, side * (W / 2 - 0.002), 0.66, -0.18);
        const leaf = BUILD && (side < 0 ? BUILD.driverDoor : BUILD.passengerDoor);
        if (leaf) { // tramo negro + escudo/POLICÍA sobre la hoja móvil
          box(leaf, 0.02, beltY - 0.34, BUILD.doorLen - 0.04, blackPaint,
            side * 0.026, 0.66, -BUILD.doorLen / 2);
          add(leaf, planeGeo(0.98, 0.49), MAT.policeDoor,
            side * 0.04, 0.68, -BUILD.doorLen / 2,
            { ry: side > 0 ? Math.PI / 2 : -Math.PI / 2, renderOrder: 2 });
        }
        // foco orientable en el pilar A
        cyl(g, 0.055, 0.065, 0.11, MAT.black, side * (W / 2 + 0.1), beltY + 0.22, 0.86,
          { rx: Math.PI / 2, seg: 12 });
        cyl(g, 0.048, 0.048, 0.02, lights.head, side * (W / 2 + 0.1), beltY + 0.22, 0.92,
          { rx: Math.PI / 2, seg: 12 });
      }
      // barra de luces rojo/azul
      box(g, 1.34, 0.09, 0.34, MAT.black, 0, roofY + 0.06, -0.2);
      redMat = std({
        color: 0x8f1218, emissive: 0xff2020, emissiveIntensity: 0.4,
        transparent: true, opacity: 0.92, roughness: 0.25,
      });
      blueMat = std({
        color: 0x122a8f, emissive: 0x2050ff, emissiveIntensity: 0.4,
        transparent: true, opacity: 0.92, roughness: 0.25,
      });
      box(g, 0.6, 0.17, 0.3, redMat, -0.34, roofY + 0.19, -0.2, { shadow: true });
      box(g, 0.6, 0.17, 0.3, blueMat, 0.34, roofY + 0.19, -0.2, { shadow: true });
      box(g, 0.14, 0.17, 0.3, MAT.white, 0, roofY + 0.19, -0.2);
      for (const off of [-0.34, 0.34]) {
        box(g, 0.5, 0.05, 0.32, MAT.trim, off, roofY + 0.1, -0.2);
      }
      // defensa de empuje frontal
      for (const side of [-1, 1]) {
        tube(g, side * 0.52, 0.3, 2.42, side * 0.52, 0.86, 2.5, 0.035, MAT.black);
      }
      tube(g, -0.52, 0.82, 2.5, 0.52, 0.82, 2.5, 0.035, MAT.black);
      tube(g, -0.52, 0.5, 2.47, 0.52, 0.5, 2.47, 0.035, MAT.black);
      sharkFin(g, roofY - 0.01, -0.66, paint);
    },
  });
  // Parpadeo alterno; main.js llama group.userData.update(t) si existe.
  built.update = (t) => {
    const phase = Math.floor(t * 5) % 2 === 0;
    if (redMat) redMat.emissiveIntensity = phase ? 3.2 : 0.15;
    if (blueMat) blueMat.emissiveIntensity = phase ? 0.15 : 3.2;
  };
  return built;
}

function buildVan(paint, lights, seatMat) {
  const cfg = {
    length: 5.1, width: 2.02, height: 2.05, beltY: 1.08, roofY: 2.05, cabinW: 1.86,
    wsBaseZ: 1.72, wsTopZ: 1.12, rearBaseZ: -2.32, rearTopZ: -2.24,
    frontZ: 1.62, rearZ: -1.68, wheelR: 0.37, wheelW: 0.25,
    profile: [[2.42, 0.32], [2.56, 0.58], [2.5, 0.9], [2.08, 1.03], [1.72, 1.08],
      [-2.32, 1.08], [-2.52, 0.96], [-2.56, 0.55], [-2.44, 0.32]],
  };
  return buildCar(cfg, paint, lights, seatMat, {
    capMat: MAT.rimCapSteel, flareMat: MAT.trim, mudFlaps: true,
    cabin: { seatZ: 0.72, benchZ: -0.55, bPillarZ: 0.55, cPillarR: 0.1 },
    fascia: { grilleH: 0.24, lightY: 0.86, tailY: 0.92 },
    sides: { doors: 2, skirtMat: MAT.trim },
    extras: (g) => {
      const { width: W, beltY, roofY } = cfg;
      // paneles de carga que tapan el cristal trasero lateral (ventana pequeña)
      for (const side of [-1, 1]) {
        box(g, 0.05, roofY - beltY - 0.04, 2.5, paint, side * (W / 2 - 0.04),
          (beltY + roofY) / 2, -1.12, { shadow: true });
        box(g, 0.03, 0.52, 0.95, glassMat(true), side * (W / 2 - 0.005), 1.62, -0.62,
          { renderOrder: 3 });
        box(g, 0.035, 0.58, 1.01, MAT.trim, side * (W / 2 - 0.02), 1.62, -0.62);
        // riel de la puerta corredera + junta y manija
        box(g, 0.03, 0.045, 2.3, MAT.trim, side * (W / 2 + 0.005), 1.02, -0.95);
        box(g, 0.02, 1.62, 0.025, MAT.underbody, side * (W / 2 + 0.002), 1.12, 0.12);
        box(g, 0.04, 0.05, 0.22, MAT.black, side * (W / 2 + 0.02), 1.0, -0.02);
        // franja lateral decorativa
        box(g, 0.025, 0.14, 4.3, MAT.trim, side * (W / 2 + 0.004), 0.62, -0.25);
      }
      // pared trasera + puertas dobles con ventanas, bisagras y manijas
      box(g, cfg.cabinW + 0.06, roofY - beltY, 0.09, paint, 0,
        (beltY + roofY) / 2, -2.4, { shadow: true });
      box(g, 0.025, 1.9, 0.03, MAT.underbody, 0, 1.15, -2.45);
      for (const side of [-1, 1]) {
        box(g, 0.72, 0.62, 0.04, MAT.trim, side * 0.46, 1.66, -2.44);
        box(g, 0.64, 0.54, 0.045, glassMat(true), side * 0.46, 1.66, -2.45, { renderOrder: 3 });
        box(g, 0.2, 0.05, 0.05, MAT.black, side * 0.16, 1.08, -2.48);
        for (const hy of [0.62, 1.3, 1.95]) {
          box(g, 0.09, 0.12, 0.05, MAT.steelDark, side * 0.92, hy, -2.46);
        }
      }
      // claraboya / aire acondicionado de techo y antena
      box(g, 0.9, 0.12, 1.3, MAT.white, 0, roofY + 0.05, -1.2, { shadow: true });
      box(g, 0.7, 0.05, 1.1, MAT.trim, 0, roofY + 0.12, -1.2);
      tube(g, 0.7, roofY, 0.95, 0.76, roofY + 0.42, 0.88, 0.012, MAT.black, 6);
    },
  });
}

// ---------------------------------------------------------------- autobús
function buildBus(paint, lights, seatMat) {
  const group = new THREE.Group();
  const cfg = {
    length: 10.6, width: 2.55, height: 3.15,
    frontZ: 3.55, rearZ: -3.35, wheelR: 0.5, wheelW: 0.42,
  };
  const W = cfg.width, fz = cfg.length / 2, rz = -cfg.length / 2;
  box(group, W - 0.3, 0.42, cfg.length - 0.6, MAT.underbody, 0, 0.42, 0);
  // carrocería baja extruida + franja lateral
  regDamage(add(group, profileGeo(
    [[5.16, 0.34], [5.32, 0.72], [5.3, 1.18], [-5.3, 1.18], [-5.32, 0.72], [-5.16, 0.34]],
    W, 0.06), paint, 0, 0, 0, { shadow: true, receive: true }), 'body');
  // interior: suelo elevado, techo con luz, pasamanos y filas de asientos
  box(group, W - 0.24, 0.09, cfg.length - 0.5, MAT.carpet, 0, 0.98, 0);
  box(group, W - 0.3, 0.06, cfg.length - 0.7, MAT.headliner, 0, 2.9, 0);
  box(group, 0.5, 0.035, cfg.length - 1.6,
    std({ color: 0xfff6d8, emissive: 0xffedb5, emissiveIntensity: 0.7 }), 0, 2.86, -0.2);
  for (const side of [-1, 1]) {
    tube(group, side * 0.62, 2.62, 4.2, side * 0.62, 2.62, -4.6, 0.025, MAT.chrome);
    for (const pz of [3.4, 1.2, -1.0, -3.2]) {
      tube(group, side * 0.62, 1.0, pz, side * 0.62, 2.62, pz, 0.022, MAT.chrome);
    }
  }
  for (let row = 0; row < 7; row++) {
    const z = 2.55 - row * 1.08;
    for (const side of [-1, 1]) {
      makeBench(group, 1.02, z, seatMat, { y: 0.72, x: side * 0.66, simple: true });
    }
  }
  // puesto del conductor: asiento, volante grande, salpicadero, monedero
  makeSeat(group, -0.66, 4.15, seatMat, { y: 0.72, scale: 1.05 });
  box(group, W - 0.35, 0.42, 0.5, MAT.interior, 0, 1.52, 4.88);
  box(group, 1.1, 0.3, 0.05, MAT.dashboard, -0.55, 1.62, 4.62);
  makeSteering(group, -0.66, 1.82, 4.55, 1.3);
  box(group, 0.34, 0.85, 0.34, MAT.steelDark, 0.28, 1.45, 4.55); // caja de cobro
  box(group, 0.3, 0.12, 0.3, MAT.chrome, 0.28, 1.93, 4.55);
  box(group, 0.72, 0.5, 0.1, glassMat(false), -0.66, 2.05, 3.62, { renderOrder: 3 }); // mampara

  // laterales superiores: panel bajo, banda de ventanas con pilares, techo
  for (const side of [-1, 1]) {
    const x = side * (W / 2 - 0.03);
    const isDoorSide = side < 0;
    const panelLen = isDoorSide ? 8.7 : 10.35;
    const panelZ = isDoorSide ? -0.85 : 0;
    box(group, 0.07, 0.42, panelLen, paint, x, 1.39, panelZ, { shadow: true });
    box(group, 0.075, 0.16, panelLen, MAT.trim, x, 1.24, panelZ); // franja
    box(group, 0.04, 0.98, panelLen - 0.15, glassMat(false), x, 2.1, panelZ, { renderOrder: 3 });
    const nPillars = isDoorSide ? 9 : 11;
    for (let i = 0; i < nPillars; i++) {
      const pz = panelZ + panelLen / 2 - 0.12 - i * ((panelLen - 0.24) / (nPillars - 1));
      box(group, 0.09, 1.02, 0.1, paint, x, 2.1, pz);
    }
    box(group, 0.09, 0.14, panelLen, paint, x, 2.66, panelZ); // larguero superior
    add(group, planeGeo(3.4, 0.34), MAT.busSide, side * (W / 2 + 0.012), 0.82, -0.4,
      { ry: side > 0 ? Math.PI / 2 : -Math.PI / 2 });
    for (const mz of [4.6, 0, -4.6]) { // luces de gálibo laterales
      box(group, 0.03, 0.07, 0.16, mz < 0 ? lights.brake : MAT.amber,
        side * (W / 2 + 0.01), 0.52, mz);
    }
  }
  // puerta doble acristalada con escalones (lado -X, delantero); la hoja
  // delantera lleva pivote real en su borde frontal (setDriverDoor)
  const doorX = -(W / 2 - 0.02);
  box(group, 0.08, 0.14, 1.34, MAT.trim, doorX, 2.66, 4.42); // dintel
  box(group, 0.08, 1.98, 0.09, MAT.trim, doorX, 1.72, 4.42 - 0.66); // marco trasero
  box(group, 0.08, 1.98, 0.09, MAT.trim, doorX, 1.72, 4.42 + 0.66); // marco frontal
  for (const off of [-0.32, 0.32]) {
    const isLeaf = off > 0;
    const leafPivot = isLeaf ? new THREE.Group() : null;
    let host = group, hz = 4.42 + off;
    if (isLeaf) {
      leafPivot.position.set(doorX - 0.03, 0, 4.42 + 0.61);
      group.add(leafPivot);
      host = leafPivot; hz = -0.29;
      if (BUILD) { BUILD.driverDoor = leafPivot; BUILD.exclude.add(leafPivot); BUILD.doorLen = 0.58; }
    }
    const hx = isLeaf ? 0 : doorX - 0.03;
    box(host, 0.05, 1.86, 0.58, glassMat(false), hx, 1.74, hz, { renderOrder: 3 });
    box(host, 0.055, 0.5, 0.58, paint, hx, 1.02, hz);
    tube(host, hx - 0.06, 1.15, hz - off * 0.65, hx - 0.06, 2.15, hz - off * 0.65,
      0.02, MAT.chrome);
    if (isLeaf) mergeSubtree(leafPivot);
  }
  box(group, 0.34, 0.09, 1.2, MAT.steelDark, doorX - 0.08, 0.68, 4.42); // escalón
  box(group, 0.3, 0.09, 1.2, MAT.trim, doorX - 0.04, 0.42, 4.42);

  // techo con bordes redondeados + equipos de aire acondicionado
  add(group, profileGeo([[5.24, 2.72], [5.05, 3.12], [-5.05, 3.12], [-5.24, 2.72]], W, 0.05),
    MAT.white, 0, 0, 0, { shadow: true });
  for (const az of [1.8, -1.9]) {
    box(group, 1.5, 0.18, 2.1, MAT.white, 0, 3.2, az, { shadow: true });
    box(group, 1.3, 0.05, 1.9, MAT.trim, 0, 3.3, az);
  }
  // frente: parabrisas partido, letrero de destino, faros redondos
  for (const side of [-1, 1]) {
    box(group, 1.14, 1.06, 0.05, glassMat(false), side * 0.6, 2.12, fz - 0.04,
      { rx: -0.05, renderOrder: 3 });
    box(group, 0.07, 0.72, 0.03, MAT.black, side * 0.42, 1.95, fz + 0.01, { rz: side * 0.35 });
    for (const off of [0.72, 1.02]) {
      regDamage(cyl(group, 0.105, 0.105, 0.06, MAT.trim, side * off, 0.92, fz - 0.02,
        { rx: Math.PI / 2, seg: 18 }), 'front');
      regDamage(cyl(group, 0.088, 0.088, 0.07, lights.head, side * off, 0.92, fz - 0.01,
        { rx: Math.PI / 2, seg: 18 }), 'front');
    }
    box(group, 0.24, 0.09, 0.05, MAT.amber, side * 1.08, 0.66, fz - 0.02);
    // espejos grandes con brazo
    tube(group, side * (W / 2 - 0.05), 2.62, fz - 0.25, side * (W / 2 + 0.34), 2.5, fz + 0.05,
      0.028, MAT.black);
    box(group, 0.09, 0.44, 0.24, MAT.black, side * (W / 2 + 0.36), 2.28, fz + 0.06);
    box(group, 0.07, 0.38, 0.02, MAT.mirror, side * (W / 2 + 0.36), 2.28, fz - 0.07);
  }
  box(group, 0.1, 1.1, 0.08, paint, 0, 2.12, fz - 0.04); // pilar central
  box(group, 1.9, 0.4, 0.1, MAT.black, 0, 2.82, fz - 0.06);
  add(group, planeGeo(1.8, 0.32), MAT.busSign, 0, 2.82, fz + 0.0);
  regDamage(box(group, 0.95, 0.34, 0.07, MAT.meshGrille, 0, 0.82, fz - 0.01), 'front');
  regDamage(box(group, W * 0.98, 0.34, 0.22, MAT.trim, 0, 0.42, fz - 0.04,
    { shadow: true }), 'front');
  regDamage(add(group, planeGeo(0.5, 0.14), lights.plate, -0.62, 0.44, fz + 0.08), 'front');
  // trasera: pared con ventana, rejilla de motor, pilotos verticales
  box(group, W - 0.08, 1.78, 0.09, paint, 0, 2.06, rz + 0.05, { shadow: true });
  box(group, 1.7, 0.78, 0.05, glassMat(true), 0, 2.42, rz + 0.0, { renderOrder: 3 });
  box(group, 1.5, 0.55, 0.05, MAT.meshGrille, 0, 1.42, rz - 0.01);
  add(group, planeGeo(1.15, 0.26), MAT.busSign, 0, 2.98, rz - 0.04, { ry: Math.PI });
  for (const side of [-1, 1]) {
    box(group, 0.2, 0.78, 0.07, MAT.trim, side * 1.08, 1.25, rz - 0.01);
    box(group, 0.15, 0.3, 0.05, lights.brake, side * 1.08, 1.44, rz - 0.05);
    box(group, 0.15, 0.16, 0.05, MAT.amber, side * 1.08, 1.18, rz - 0.05);
    box(group, 0.15, 0.16, 0.05, lights.reverse, side * 1.08, 0.98, rz - 0.05);
    box(group, 0.05, 0.42, 0.08, MAT.black, side * (W / 2 - 0.18), 0.24, cfg.rearZ - 0.62);
  }
  regDamage(box(group, W * 0.98, 0.34, 0.22, MAT.trim, 0, 0.42, rz + 0.04,
    { shadow: true }), 'rear');
  add(group, planeGeo(0.5, 0.14), lights.plate, 0.55, 0.72, rz - 0.06, { ry: Math.PI });
  cyl(group, 0.055, 0.06, 0.3, MAT.steelDark, -0.85, 0.26, rz - 0.06,
    { rx: Math.PI / 2, seg: 12 });
  const { wheels, steerPivots } = placeWheels(group, cfg, MAT.rimCapSteel, MAT.trim);
  if (BUILD) {
    BUILD.headlightAnchors = [
      { x: -0.87, y: 0.92, z: fz + 0.04 }, { x: 0.87, y: 0.92, z: fz + 0.04 },
    ];
  }
  return { group, wheels, steerPivots, update: null };
}

// ------------------------------------------------------------------- moto
function buildMotorcycle(paint, lights) {
  const group = new THREE.Group();
  const frontR = 0.33, rearR = 0.32, frontZ = 0.78, rearZ = -0.72;
  // rueda trasera + basculante + cadena + amortiguadores
  const rearWheel = makeWheel(rearR, 0.17, MAT.rimCapSport, 0);
  rearWheel.position.set(0, rearR, rearZ);
  group.add(rearWheel);
  for (const side of [-1, 1]) {
    tube(group, side * 0.09, rearR, rearZ, side * 0.13, 0.42, -0.12, 0.035, MAT.steelDark);
    tube(group, side * 0.14, 0.48, -0.62, side * 0.15, 0.84, -0.34, 0.032, MAT.chrome);
    cyl(group, 0.05, 0.05, 0.3, MAT.redPlastic, side * 0.145, 0.64, -0.5,
      { rx: 0.65, seg: 10 }); // muelle
  }
  box(group, 0.04, 0.13, 0.62, MAT.black, -0.13, 0.36, -0.42); // cubrecadena
  // motor con aletas de refrigeración y tapas laterales
  box(group, 0.4, 0.4, 0.58, MAT.steelDark, 0, 0.42, -0.02, { shadow: true });
  for (let i = 0; i < 5; i++) {
    box(group, 0.46, 0.03, 0.5, MAT.trim, 0, 0.3 + i * 0.075, 0.08);
  }
  for (const side of [-1, 1]) {
    cyl(group, 0.15, 0.15, 0.06, MAT.aluminum, side * 0.22, 0.42, -0.08,
      { rz: Math.PI / 2, seg: 18 });
    cyl(group, 0.07, 0.07, 0.07, MAT.trim, side * 0.23, 0.42, -0.08,
      { rz: Math.PI / 2, seg: 12 });
    // estribera y palanca
    box(group, 0.2, 0.035, 0.09, MAT.black, side * 0.3, 0.34, -0.18);
    tube(group, side * 0.18, 0.36, -0.05, side * 0.3, 0.38, 0.14, 0.018, MAT.aluminum, 8);
  }
  // chasis, depósito, asiento escalonado y colín
  tube(group, 0, 0.55, 0.34, 0, 0.92, -0.42, 0.045, MAT.trim);
  tube(group, -0.12, 0.6, 0.3, -0.12, 0.42, -0.1, 0.03, MAT.trim);
  tube(group, 0.12, 0.6, 0.3, 0.12, 0.42, -0.1, 0.03, MAT.trim);
  const tank = add(group, sphGeo(0.34, 22), paint, 0, 0.84, 0.24,
    { sx: 0.74, sy: 0.64, sz: 1.5, shadow: true });
  tank.rotation.x = 0.1;
  regDamage(tank, 'body');
  cyl(group, 0.055, 0.055, 0.035, MAT.chrome, 0, 1.05, 0.36, { seg: 14 }); // tapón
  box(group, 0.3, 0.05, 0.5, MAT.white, 0, 1.0, 0.22, { rx: 0.1 }); // franja del depósito
  box(group, 0.36, 0.13, 0.52, MAT.black, 0, 0.82, -0.34, { rx: -0.04, shadow: true });
  box(group, 0.32, 0.11, 0.42, MAT.black, 0, 0.9, -0.74, { rx: -0.1 });
  add(group, profileGeo(
    [[-0.42, 0.8], [-0.92, 0.92], [-1.06, 0.84], [-1.0, 0.68], [-0.5, 0.66]],
    0.34, 0.03), paint, 0, 0, 0, { shadow: true }); // colín
  for (const side of [-1, 1]) { // carenados laterales
    box(group, 0.05, 0.34, 0.72, paint, side * 0.24, 0.62, 0.3,
      { rx: 0.12, rz: side * 0.1, shadow: true });
    box(group, 0.055, 0.08, 0.6, MAT.white, side * 0.25, 0.52, 0.3, { rx: 0.12 });
  }
  // escape: colector curvado por tramos + silenciador cromado
  tube(group, 0.14, 0.5, 0.28, 0.24, 0.28, 0.22, 0.04, MAT.chrome);
  tube(group, 0.24, 0.28, 0.22, 0.27, 0.3, -0.28, 0.04, MAT.chrome);
  cyl(group, 0.055, 0.075, 0.62, MAT.chrome, 0.28, 0.38, -0.62,
    { rx: Math.PI / 2 - 0.12, seg: 16 });
  cyl(group, 0.045, 0.045, 0.04, MAT.underbody, 0.28, 0.42, -0.93,
    { rx: Math.PI / 2 - 0.12, seg: 12 });
  // guardabarros trasero, piloto, intermitentes y placa
  const rearFenderGeo = cachedGeo('motoFenderR', () => {
    const g = new THREE.TorusGeometry(rearR + 0.045, 0.045, 8, 20, Math.PI * 0.75);
    g.rotateY(Math.PI / 2); g.rotateX(-0.5);
    return g;
  });
  add(group, rearFenderGeo, paint, 0, rearR, rearZ, { sx: 1.6 });
  box(group, 0.2, 0.09, 0.06, lights.brake, 0, 0.8, -1.05);
  for (const side of [-1, 1]) {
    box(group, 0.11, 0.06, 0.05, MAT.amber, side * 0.2, 0.76, -1.0);
  }
  add(group, planeGeo(0.3, 0.1), lights.plate, 0, 0.62, -1.06, { ry: Math.PI, rx: 0.2 });
  tube(group, -0.16, 0.36, -0.3, -0.3, 0.16, -0.48, 0.02, MAT.steelDark, 8); // caballete recogido

  // tren delantero dentro del pivote de dirección (rueda + horquilla + manillar)
  const pivot = new THREE.Group();
  pivot.position.set(0, frontR, frontZ);
  group.add(pivot);
  const frontWheel = makeWheel(frontR, 0.13, MAT.rimCapSport, 0);
  pivot.add(frontWheel);
  for (const side of [-1, 1]) {
    tube(pivot, side * 0.09, 0, 0, side * 0.09, 0.74, -0.27, 0.032, MAT.chrome); // horquilla
    tube(pivot, side * 0.09, 0, 0, side * 0.09, 0.4, -0.145, 0.045, MAT.trim); // botella
    box(pivot, 0.05, 0.16, 0.12, MAT.redPlastic, side * 0.1, 0.1, -0.1); // pinza de freno
  }
  const frontFenderGeo = cachedGeo('motoFenderF', () => {
    const g = new THREE.TorusGeometry(frontR + 0.04, 0.04, 8, 20, Math.PI * 0.8);
    g.rotateY(Math.PI / 2); g.rotateX(0.25);
    return g;
  });
  add(pivot, frontFenderGeo, paint, 0, 0, 0, { sx: 1.7 });
  // carenado frontal + faro redondo + cúpula
  regDamage(add(pivot, profileGeo(
    [[0.24, 0.28], [0.3, 0.58], [0.12, 0.8], [-0.08, 0.66], [-0.04, 0.34]],
    0.4, 0.035), paint, 0, 0, 0, { shadow: true }), 'front');
  cyl(pivot, 0.11, 0.12, 0.1, MAT.black, 0, 0.56, 0.26, { rx: Math.PI / 2, seg: 18 });
  cyl(pivot, 0.095, 0.095, 0.04, lights.head, 0, 0.56, 0.31, { rx: Math.PI / 2, seg: 18 });
  for (const side of [-1, 1]) {
    box(pivot, 0.11, 0.06, 0.05, MAT.amber, side * 0.24, 0.5, 0.2);
  }
  add(pivot, planeGeo(0.4, 0.42), glassMat(false), 0, 0.88, 0.02, { rx: -0.42, renderOrder: 3 });
  // manillar con puños, manetas, cuadro de instrumentos y espejos
  tube(pivot, -0.3, 0.84, -0.34, 0.3, 0.84, -0.34, 0.024, MAT.aluminum);
  tube(pivot, 0, 0.74, -0.28, 0, 0.84, -0.34, 0.035, MAT.trim);
  box(pivot, 0.24, 0.13, 0.06, MAT.black, 0, 0.82, -0.24, { rx: -0.5 });
  box(pivot, 0.19, 0.09, 0.02, MAT.dashboard, 0, 0.845, -0.265, { rx: -0.5 });
  for (const side of [-1, 1]) {
    cyl(pivot, 0.032, 0.032, 0.15, MAT.black, side * 0.35, 0.84, -0.34,
      { rz: Math.PI / 2, seg: 10 }); // puño
    tube(pivot, side * 0.28, 0.82, -0.32, side * 0.38, 0.8, -0.2, 0.012, MAT.aluminum, 6);
    tube(pivot, side * 0.26, 0.86, -0.34, side * 0.4, 1.04, -0.38, 0.014, MAT.black, 6);
    box(pivot, 0.17, 0.1, 0.04, MAT.black, side * 0.43, 1.07, -0.38, { ry: side * 0.25 });
    box(pivot, 0.14, 0.075, 0.015, MAT.mirror, side * 0.43, 1.07, -0.405, { ry: side * 0.25 });
  }
  if (BUILD) {
    BUILD.wheelR = frontR;
    BUILD.headlightAnchors = [{ x: 0, y: frontR + 0.56, z: frontZ + 0.34 }];
  }
  return {
    group,
    wheels: { fl: frontWheel, fr: frontWheel, rl: rearWheel, rr: rearWheel },
    steerPivots: { fl: pivot, fr: pivot },
    update: null,
  };
}

// Fusiona las piezas estáticas de un subárbol móvil (hoja de puerta,
// volante) en coordenadas locales del propio subárbol.
function mergeSubtree(root) {
  const parent = root.parent;
  const pos = root.position.clone();
  const rot = { x: root.rotation.x, y: root.rotation.y, z: root.rotation.z };
  if (parent) parent.remove(root);
  root.position.set(0, 0, 0);
  root.rotation.set(0, 0, 0);
  mergeStatic(root, new Set());
  root.position.copy(pos);
  root.rotation.set(rot.x, rot.y, rot.z);
  if (parent) parent.add(root);
}

// Textura radial suave compartida por humo y fuego (sprites).
let softTex = null;
function softTexture() {
  if (!softTex) {
    softTex = canvasTexture(128, 128, (ctx, w, h) => {
      const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.45)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    });
  }
  return softTex;
}

// Fusiona las piezas estáticas por material en un solo mesh por material
// (y por castShadow/renderOrder). Así un carro detallado de ~160 piezas
// cuesta ~25 draw calls, clave para rendir en Android con decenas de
// vehículos. Quedan fuera las ruedas y los pivotes de dirección (giran),
// y los materiales de luz conservan su referencia: siguen siendo conmutables.
function mergeStatic(group, excludeRoots) {
  group.updateMatrixWorld(true);
  const buckets = new Map(); // clave -> {mat, cast, receive, order, geos, meshes}
  const walk = (node, excluded) => {
    const nowExcluded = excluded || excludeRoots.has(node);
    if (!nowExcluded && node.isMesh && !Array.isArray(node.material)
      && node.geometry && node.geometry.attributes
      && node.geometry.attributes.position && node.geometry.attributes.normal) {
      const key = [node.material.uuid, node.castShadow ? 1 : 0,
        node.receiveShadow ? 1 : 0, node.renderOrder || 0].join('|');
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          mat: node.material, cast: node.castShadow,
          receive: node.receiveShadow, order: node.renderOrder || 0,
          geos: [], meshes: [],
        };
        buckets.set(key, bucket);
      }
      const geo = node.geometry.index
        ? node.geometry.toNonIndexed() : node.geometry.clone();
      geo.applyMatrix4(node.matrixWorld);
      bucket.geos.push(geo);
      bucket.meshes.push(node);
    }
    for (const child of node.children) walk(child, nowExcluded);
  };
  walk(group, false);
  for (const bucket of buckets.values()) {
    if (bucket.geos.length < 2) continue; // una sola pieza: se queda como está
    let total = 0;
    for (const g of bucket.geos) total += g.attributes.position.count;
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const uv = new Float32Array(total * 2);
    let offset = 0;
    for (const g of bucket.geos) {
      const n = g.attributes.position.count;
      pos.set(g.attributes.position.array, offset * 3);
      nor.set(g.attributes.normal.array, offset * 3);
      if (g.attributes.uv) uv.set(g.attributes.uv.array, offset * 2);
      offset += n;
      g.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, bucket.mat);
    mesh.castShadow = bucket.cast;
    mesh.receiveShadow = bucket.receive;
    mesh.renderOrder = bucket.order;
    group.add(mesh);
    for (const m of bucket.meshes) if (m.parent) m.parent.remove(m);
  }
}

// ------------------------------------------------------------------- API
const SPECS = {
  sedan: { dimensions: { length: 4.7, width: 1.86, height: 1.46 }, topSpeed: 48, acceleration: 7 },
  sports: { dimensions: { length: 4.55, width: 1.96, height: 1.24 }, topSpeed: 68, acceleration: 11 },
  suv: { dimensions: { length: 4.85, width: 2.02, height: 1.8 }, topSpeed: 44, acceleration: 6.5 },
  pickup: { dimensions: { length: 5.35, width: 2.06, height: 1.92 }, topSpeed: 42, acceleration: 6 },
  taxi: { dimensions: { length: 4.7, width: 1.86, height: 1.72 }, topSpeed: 46, acceleration: 6.8 },
  police: { dimensions: { length: 4.7, width: 1.86, height: 1.74 }, topSpeed: 58, acceleration: 9 },
  van: { dimensions: { length: 5.1, width: 2.02, height: 2.05 }, topSpeed: 38, acceleration: 5 },
  bus: { dimensions: { length: 10.6, width: 2.55, height: 3.3 }, topSpeed: 32, acceleration: 3.8 },
  motorcycle: { dimensions: { length: 2.15, width: 0.86, height: 1.42 }, topSpeed: 55, acceleration: 10 },
};

export function createVehicle(type, colorHex) {
  if (!VEHICLE_TYPES.includes(type)) type = 'sedan';
  instanceCounter++;
  // Taxi amarillo y patrulla blanca siempre; el resto usa el color pedido.
  const paintHex = type === 'taxi' ? 0xf7b500
    : type === 'police' ? 0xf2f3f5
    : (colorHex !== undefined ? colorHex : 0x2b6fd2);
  const paint = std({
    color: paintHex,
    metalness: type === 'bus' || type === 'van' ? 0.15 : 0.38,
    roughness: type === 'bus' || type === 'van' ? 0.45 : 0.3,
  });
  // Materiales de luz propios por vehículo (conmutables sin afectar a otros).
  const lights = {
    head: std({
      color: 0xfff3cf, emissive: 0xffedb5, emissiveIntensity: 0.18,
      metalness: 0.2, roughness: 0.25,
    }),
    brake: std({
      color: 0x8f1218, emissive: 0xff1a1a, emissiveIntensity: 0.35, roughness: 0.3,
    }),
    reverse: std({
      color: 0xdfe6ea, emissive: 0xffffff, emissiveIntensity: 0.05, roughness: 0.3,
    }),
    plate: MAT.plates[instanceCounter % MAT.plates.length],
  };
  const seatMat = MAT.seats[instanceCounter % MAT.seats.length];

  // Cristal propio por instancia: roto/oscuro con el daño sin tocar a
  // los demás vehículos (antes era material compartido).
  const reg = {
    type, glass: MAT.glass.clone(), glassDark: MAT.glassDark.clone(),
    damageParts: [], exclude: new Set(), steering: null,
    driverDoor: null, passengerDoor: null, doorLen: 0,
    headlightAnchors: [], wheelR: 0.35,
  };
  BUILD = reg;
  let built;
  switch (type) {
    case 'sports': built = buildSports(paint, lights, seatMat); break;
    case 'suv': built = buildSuv(paint, lights, seatMat); break;
    case 'pickup': built = buildPickup(paint, lights, seatMat); break;
    case 'taxi': built = buildTaxi(paint, lights, seatMat); break;
    case 'police': built = buildPolice(paint, lights, seatMat); break;
    case 'van': built = buildVan(paint, lights, seatMat); break;
    case 'bus': built = buildBus(paint, lights, seatMat); break;
    case 'motorcycle': built = buildMotorcycle(paint, lights); break;
    default: built = buildSedan(paint, lights, seatMat);
  }
  BUILD = null;

  const spec = SPECS[type];
  const dimensions = { ...spec.dimensions };
  const group = built.group;
  const uniqueWheels = [...new Set(Object.values(built.wheels))];
  const uniquePivots = [...new Set(Object.values(built.steerPivots))];

  mergeStatic(group, new Set([...uniqueWheels, ...uniquePivots, ...reg.exclude]));

  // Carrocería dentro de bodyGroup con pivote a 0.45 m del suelo: el
  // balanceo, el cabeceo y la suspensión mueven la carrocería mientras
  // ruedas y pivotes de dirección quedan plantados en el suelo.
  const BODY_PIVOT_Y = 0.45;
  const bodyGroup = new THREE.Group();
  bodyGroup.position.y = BODY_PIVOT_Y;
  const rolling = new Set([...uniqueWheels, ...uniquePivots]);
  for (const child of [...group.children]) {
    if (rolling.has(child)) continue;
    group.remove(child);
    child.position.y -= BODY_PIVOT_Y;
    bodyGroup.add(child);
  }
  group.add(bodyGroup);
  // las piezas abollables directas de la carrocería bajan con el pivote
  for (const part of reg.damageParts) {
    if (part.mesh.parent === bodyGroup) part.basePos.y -= BODY_PIVOT_Y;
  }
  const doorBaseX = new Map();
  for (const door of [reg.driverDoor, reg.passengerDoor]) {
    if (door) doorBaseX.set(door, door.position.x);
  }

  // Cono de luz falso de los faros (transparente, aditivo, sin SpotLight)
  // + mancha de luz en el suelo. Un solo mesh fusionado para los conos.
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xffedb5, transparent: true, opacity: 0.13,
    blending: THREE.AdditiveBlending, depthWrite: false,
    side: THREE.DoubleSide, fog: false,
  });
  const coneGroup = new THREE.Group();
  const coneLen = type === 'bus' ? 8.5 : type === 'motorcycle' ? 6 : 7.5;
  const coneRad = type === 'bus' ? 1.3 : type === 'motorcycle' ? 0.85 : 1.05;
  const coneGeo = cachedGeo('lightCone', () => new THREE.ConeGeometry(1, 1, 20, 1, true));
  for (const anchor of reg.headlightAnchors) {
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.scale.set(coneRad, coneLen, coneRad);
    cone.rotation.x = -Math.PI / 2 + 0.07; // ápice en el faro, leve caída
    cone.position.set(
      anchor.x,
      anchor.y - BODY_PIVOT_Y - (coneLen / 2) * Math.sin(0.07),
      anchor.z + (coneLen / 2) * Math.cos(0.07),
    );
    cone.renderOrder = 5;
    coneGroup.add(cone);
  }
  mergeSubtree(coneGroup);
  for (const m of coneGroup.children) m.userData.noBlacken = true;
  coneGroup.visible = false;
  bodyGroup.add(coneGroup);
  const poolMat = coneMat.clone();
  poolMat.opacity = 0.1;
  const pool = new THREE.Mesh(
    cachedGeo('lightPool', () => new THREE.CircleGeometry(1, 24)), poolMat);
  pool.rotation.x = -Math.PI / 2;
  pool.scale.set(dimensions.width * 0.85, coneLen * 0.42, 1);
  pool.position.set(0, 0.03, dimensions.length / 2 + coneLen * 0.34);
  pool.renderOrder = 4;
  pool.visible = false;
  pool.userData.noBlacken = true;
  group.add(pool);

  // ---------------------------------------------------------- estado V2
  let damage = 0, destroyed = false, driverDoorT = 0;
  let headOn = false, brakeOn = false, reverseOn = false;
  let spin = 0, susp = 0, clock = 0, lastSpeed = 0;
  let lastUserT = null, visualDriven = false, smokeTimer = 0;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // RNG propio con semilla (partículas reproducibles, sin Math.random)
  let seed = (instanceCounter * 2654435761) >>> 0;
  const rng = () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const paintBase = paint.color.clone();
  const paintRoughBase = paint.roughness;
  const CHAR = new THREE.Color(0x232323);
  const GLASS_BROKEN = new THREE.Color(0xcfe0e6);
  const glassBase = [reg.glass, reg.glassDark].map((mat) => ({
    mat, color: mat.color.clone(), opacity: mat.opacity, roughness: mat.roughness,
  }));

  function applyDoors() {
    const ajar = damage > 0.75 ? (damage - 0.75) * 1.2 : 0; // entreabierta por golpe
    const dT = destroyed ? 1 : Math.max(driverDoorT, ajar);
    const pT = destroyed ? 1 : ajar * 0.7;
    if (reg.driverDoor) {
      reg.driverDoor.rotation.y = dT * 1.15;
      reg.driverDoor.position.x = doorBaseX.get(reg.driverDoor) + 0.035 * damage;
    }
    if (reg.passengerDoor) {
      reg.passengerDoor.rotation.y = -pT * 1.15;
      reg.passengerDoor.position.x = doorBaseX.get(reg.passengerDoor) - 0.035 * damage;
    }
  }

  function refreshLights() {
    lights.head.emissiveIntensity = destroyed ? 0.02
      : headOn ? (damage > 0.85 ? 0.9 : 2.4) : 0.18;
    lights.brake.emissiveIntensity = destroyed ? 0.02 : brakeOn ? 2.8 : 0.35;
    lights.reverse.emissiveIntensity = destroyed ? 0.01 : reverseOn ? 2.0 : 0.05;
    coneGroup.visible = headOn && !destroyed;
    pool.visible = headOn && !destroyed;
  }

  // ------------------------------------------- humo y fuego (sprites)
  const smokeOrigin = type === 'motorcycle' ? { x: 0, y: 0.78, z: 0.05 }
    : type === 'bus' ? { x: 0, y: 1.5, z: -4.6 }
    : { x: 0, y: dimensions.height * 0.66, z: dimensions.length * 0.33 };
  let particleGroup = null, smokeParts = null, fireParts = null;

  function resetParticle(p, isFire) {
    p.age = 0;
    p.life = isFire ? 0.35 + rng() * 0.35 : 1.6 + rng() * 1.5;
    p.sprite.position.set(
      smokeOrigin.x + (rng() - 0.5) * (isFire ? 0.3 : 0.42),
      smokeOrigin.y + (rng() - 0.5) * 0.14,
      smokeOrigin.z + (rng() - 0.5) * (isFire ? 0.4 : 0.62),
    );
    p.vx = (rng() - 0.5) * 0.3;
    p.vy = isFire ? 1.5 + rng() * 1.1 : 0.95 + rng() * 0.75;
    p.vz = (rng() - 0.5) * 0.3 - lastSpeed * (isFire ? 0.18 : 0.32);
    p.size = isFire ? 0.42 + rng() * 0.38 : 0.55 + rng() * 0.55;
    p.maxOpacity = isFire ? 0.85 : 0.4;
    p.spin = (rng() - 0.5) * (isFire ? 3 : 1.2);
    if (!isFire) {
      const g = 0.16 + rng() * 0.24;
      p.mat.color.setRGB(g, g, g * 1.05);
    }
  }

  function makeParts(count, isFire) {
    const parts = [];
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: softTexture(), transparent: true, opacity: 0, depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = isFire ? 7 : 6;
      particleGroup.add(sprite);
      const p = {
        sprite, mat, age: 0, life: 1, vx: 0, vy: 0, vz: 0,
        size: 0.6, maxOpacity: 0.4, spin: 0, seed: rng() * 10,
      };
      resetParticle(p, isFire);
      p.age = rng() * p.life; // escalonadas: no nacen todas a la vez
      sprite.position.y += p.vy * p.age;
      sprite.position.z += p.vz * p.age;
      parts.push(p);
    }
    return parts;
  }

  function ensureParticles() {
    if (particleGroup) return;
    particleGroup = new THREE.Group();
    group.add(particleGroup); // fuera de bodyGroup: el humo no balancea
    smokeParts = makeParts(22, false);
    fireParts = makeParts(16, true);
  }

  const fireHot = new THREE.Color(0xffd23c);
  const fireCool = new THREE.Color(0xd63c14);
  function stepParts(parts, dt, emit, intensity, isFire) {
    for (const p of parts) {
      if (p.age >= p.life) {
        if (!emit) { p.sprite.visible = false; continue; }
        resetParticle(p, isFire);
      }
      p.age += dt;
      const k = p.age / p.life;
      if (k >= 1) { p.sprite.visible = false; p.mat.opacity = 0; continue; }
      p.vy += (isFire ? 1.4 : 0.5) * dt;
      p.vx += Math.sin(clock * 2.6 + p.seed) * 0.22 * dt;
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.sprite.position.z += p.vz * dt;
      const grow = isFire ? (0.65 + 1.1 * k) * (1 - 0.35 * k) : 0.5 + 2.1 * k;
      const sc = p.size * grow * (0.65 + 0.55 * intensity);
      p.sprite.scale.set(sc, sc * (isFire ? 1.3 : 1), 1);
      const env = k < 0.14 ? k / 0.14 : 1 - (k - 0.14) / 0.86;
      p.mat.opacity = p.maxOpacity * intensity * env;
      p.mat.rotation += p.spin * dt;
      if (isFire) p.mat.color.copy(fireHot).lerp(fireCool, k);
      p.sprite.visible = true;
    }
  }

  function stepParticles(dt) {
    if (dt <= 0) return;
    if (destroyed && smokeTimer > 0) smokeTimer -= dt;
    const smokeEmit = destroyed ? smokeTimer > 0 : damage >= 0.55;
    const fireEmit = !destroyed && damage >= 0.85;
    if (!particleGroup && !smokeEmit && !fireEmit) return;
    ensureParticles();
    const smokeI = destroyed
      ? clamp(smokeTimer / 4.5, 0, 1) * 0.8
      : clamp((damage - 0.5) / 0.5, 0.25, 1);
    const fireI = clamp((damage - 0.8) / 0.2, 0.3, 1);
    stepParts(smokeParts, dt, smokeEmit, smokeI, false);
    stepParts(fireParts, dt, fireEmit, fireI, true);
  }

  // ------------------------------------------------------------ daño
  function applyDamage() {
    const L = damage;
    paint.color.copy(paintBase).lerp(CHAR, L * 0.62);
    paint.roughness = paintRoughBase + (0.92 - paintRoughBase) * L;
    const gt = clamp((L - 0.3) / 0.7, 0, 1); // cristal roto: lechoso y opaco
    for (const b of glassBase) {
      b.mat.color.copy(b.color).lerp(GLASS_BROKEN, gt);
      b.mat.opacity = b.opacity + (0.64 - b.opacity) * gt;
      b.mat.roughness = b.roughness + 0.5 * gt;
    }
    const zCrush = Math.min(0.055, 0.34 / dimensions.length);
    for (const part of reg.damageParts) {
      const { mesh, kind, basePos, baseRot, baseScale } = part;
      if (kind === 'body') { // frente aplastado, laterales hundidos
        mesh.scale.set(
          baseScale.x * (1 - 0.035 * L),
          baseScale.y * (1 - 0.025 * L),
          baseScale.z * (1 - zCrush * L),
        );
        mesh.position.set(basePos.x, basePos.y - 0.03 * L,
          basePos.z - (dimensions.length / 2) * zCrush * L);
        mesh.rotation.set(baseRot.x + 0.035 * L, baseRot.y, baseRot.z + 0.025 * L);
      } else if (kind === 'frontClip') { // frontal entero hundido y caído
        mesh.position.set(basePos.x, basePos.y - 0.04 * L, basePos.z - 0.24 * L);
        mesh.rotation.set(baseRot.x + 0.035 * L, baseRot.y, baseRot.z + 0.02 * L);
        mesh.scale.set(baseScale.x * (1 - 0.03 * L),
          baseScale.y * (1 - 0.08 * L), baseScale.z);
      } else if (kind === 'front') { // piezas frontales sueltas (bus/moto)
        const dz = 0.22 * Math.min(1, dimensions.length / 4.7);
        mesh.position.set(basePos.x, basePos.y - 0.05 * L, basePos.z - dz * L);
        mesh.rotation.set(baseRot.x + 0.14 * L, baseRot.y, baseRot.z + 0.05 * L);
        mesh.scale.set(baseScale.x * (1 - 0.06 * L),
          baseScale.y * (1 - 0.28 * L), baseScale.z);
      } else if (kind === 'rear') {
        mesh.position.set(basePos.x, basePos.y - 0.04 * L, basePos.z + 0.16 * L);
        mesh.rotation.set(baseRot.x - 0.1 * L, baseRot.y, baseRot.z - 0.04 * L);
        mesh.scale.set(baseScale.x * (1 - 0.05 * L),
          baseScale.y * (1 - 0.22 * L), baseScale.z);
      } else if (kind === 'roof') { // techo hundido
        mesh.position.set(basePos.x, basePos.y - 0.07 * L * L, basePos.z);
        mesh.rotation.set(baseRot.x, baseRot.y, baseRot.z + 0.035 * L);
        mesh.scale.set(baseScale.x * (1 - 0.04 * L), baseScale.y, baseScale.z);
      }
    }
    applyDoors();
    refreshLights();
    if (L >= 0.55) ensureParticles();
  }

  function setDamage(level) {
    if (destroyed) return;
    damage = clamp(Number(level) || 0, 0, 1);
    applyDamage();
  }

  function setDestroyed() {
    if (destroyed) return;
    destroyed = true;
    damage = 1;
    driverDoorT = 1;
    smokeTimer = 4.5; // humea unos segundos y se apaga
    applyDamage();
    for (const b of glassBase) { b.mat.color.set(0x14181c); b.mat.opacity = 0.82; }
    // Ennegrecido total clonando los materiales de ESTA instancia: los
    // compartidos con otros vehículos no se tocan.
    const cloned = new Map();
    const blacken = (mat) => {
      if (!mat || mat.isSpriteMaterial) return mat;
      let c = cloned.get(mat);
      if (!c) {
        c = mat.clone();
        if (c.color) c.color.multiplyScalar(0.16);
        if ('roughness' in c) c.roughness = 0.95;
        if ('metalness' in c) c.metalness *= 0.25;
        if ('emissiveIntensity' in c) c.emissiveIntensity *= 0.08;
        cloned.set(mat, c);
      }
      return c;
    };
    group.traverse((node) => {
      if (!node.isMesh || node.userData.noBlacken) return;
      node.material = Array.isArray(node.material)
        ? node.material.map(blacken) : blacken(node.material);
    });
    ensureParticles();
    refreshLights();
    applyDoors(); // puertas abiertas
  }

  // ------------------------------------------------- actualización visual
  // state {speed, steerAngle, wheelSpin, bodyRoll, bodyPitch, suspension}
  // con las convenciones de physics.js/main.js V1: steerAngle>0 derecha
  // (pivote.rotation.y = -steerAngle), bodyPitch>0 morro arriba
  // (rotation.x = -bodyPitch), bodyRoll tal cual en rotation.z y
  // suspension = desplazamiento vertical de la carrocería en metros.
  function updateVisual(dt, state = {}) {
    dt = clamp(Number(dt) || 0, 0, 0.1);
    clock += dt;
    visualDriven = true;
    const speed = Number(state.speed) || 0;
    lastSpeed = speed;
    const steer = clamp(Number(state.steerAngle) || 0, -0.7, 0.7);
    if (state.wheelSpin !== undefined && state.wheelSpin !== null) {
      spin = Number(state.wheelSpin) || 0;
    } else {
      spin += (speed / (reg.wheelR || 0.35)) * dt;
    }
    for (const w of uniqueWheels) w.rotation.x = spin;
    for (const p of uniquePivots) p.rotation.y = -steer;
    if (reg.steering) reg.steering.rotation.z = steer * 2.4;
    let roll = clamp(Number(state.bodyRoll) || 0, -0.4, 0.4);
    if (type === 'motorcycle') { // inclinación en curva según giro/velocidad
      roll = clamp(roll + clamp(steer * Math.abs(speed) * 0.055, -0.55, 0.55),
        -0.65, 0.65);
      for (const p of uniquePivots) p.rotation.z = roll * 0.85;
    }
    bodyGroup.rotation.z = roll;
    bodyGroup.rotation.x = -clamp(Number(state.bodyPitch) || 0, -0.35, 0.35);
    const suspTarget = clamp(Number(state.suspension) || 0, -0.14, 0.18);
    susp = dt === 0 ? suspTarget : susp + (suspTarget - susp) * Math.min(1, dt * 16);
    bodyGroup.position.y = BODY_PIVOT_Y + susp;
    if (headOn && damage > 0.8 && !destroyed) { // faro dañado parpadea
      lights.head.emissiveIntensity =
        (Math.sin(clock * 37) + Math.sin(clock * 61) > 0.4) ? 0.25 : 1.6;
    }
    if (built.update) built.update(clock); // barra policial
    stepParticles(dt);
  }

  group.userData.type = type;
  group.userData.dimensions = dimensions;
  // main.js V1 llama userData.update(t) si existe: parpadeo policial y
  // partículas de tráfico (si updateVisual ya avanzó este frame, no dobla).
  group.userData.update = (t) => {
    if (built.update) built.update(t);
    const dt = lastUserT === null ? 0 : clamp(t - lastUserT, 0, 0.1);
    lastUserT = t;
    if (visualDriven) { visualDriven = false; return; }
    clock += dt;
    stepParticles(dt);
  };

  const vehicle = {
    group,
    type,
    dimensions,
    wheels: built.wheels,
    steerPivots: built.steerPivots,
    bodyGroup,
    steeringWheel: reg.steering,
    driverDoorPivot: reg.driverDoor,
    setBrakeLights(on) { brakeOn = !!on; refreshLights(); },
    setHeadlights(on) { headOn = !!on; refreshLights(); },
    setReverseLights(on) { reverseOn = !!on; refreshLights(); },
    setDriverDoor(t) { driverDoorT = clamp(Number(t) || 0, 0, 1); applyDoors(); },
    setDamage,
    setDestroyed,
    updateVisual,
    topSpeed: spec.topSpeed,
    acceleration: spec.acceleration,
  };
  Object.defineProperties(vehicle, {
    damage: { get: () => damage },
    destroyed: { get: () => destroyed },
    driverDoor: { get: () => driverDoorT },
  });
  return vehicle;
}
