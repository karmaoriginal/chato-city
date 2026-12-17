// Chato City — edificios e interiores procedurales (V2).
// Torres con fachada texturizada + lobby, casas entrables con interior completo
// y tiendas entrables según el letrero. Sin assets externos: geometría
// instanciada (un InstancedMesh por tipo de geometría/material, color por
// instancia) y texturas canvas compartidas, para rendir en Android; solo las
// hojas de puerta y los cristales rompibles son meshes propios.
// Convenciones: frente = +Z local, origen en el suelo y centro de la planta,
// colisionadores AABB locales {minX,maxX,minZ,maxZ,height}, rotaciones de
// edificio en múltiplos de 90°.
// V2: devuelve además doors[] interactivos (ver addDoor; principal primero,
// cerrada al inicio, locked si no entrable; el hueco del muro queda libre y
// main pone el bloqueador si está cerrada), enterable y breakWindowAt(pos).
// Hitboxes auditadas: solo muros, barandillas (con hueco en la puerta) y
// muebles grandes a su tamaño visual; nada en porche/escalones/plantas/buzón.
// Navegabilidad verificada por BFS radio 0.45 desde la calle a cada estancia.
import * as THREE from '../../lib/three.module.js';

// ---------------------------------------------------------------- utilidades
function rngFrom(seed) {
  let a = (Math.floor(Math.abs(seed || 1)) >>> 0) || 987654321;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = (r, min, max) => min + r() * (max - min);
const pick = (r, arr) => arr[Math.floor(r() * arr.length) % arr.length];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const _col = new THREE.Color();
function shade(hex, f) { _col.setHex(hex); _col.multiplyScalar(f); return _col.getHex(); }
function mixHex(a, b, t) {
  const ca = new THREE.Color(a), cb = new THREE.Color(b);
  return ca.lerp(cb, t).getHex();
}
const css = (hex) => '#' + (hex >>> 0).toString(16).padStart(6, '0');

// ------------------------------------------------------------- texturas canvas
const texCache = new Map();
function canvasTex(key, w, h, draw) {
  if (texCache.has(key)) return texCache.get(key);
  let tex = null;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  texCache.set(key, tex);
  return tex;
}
function speckle(ctx, r, w, h, colors, n, sMax = 3) {
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = colors[Math.floor(r() * colors.length)];
    const s = 1 + r() * sMax;
    ctx.fillRect(r() * w, r() * h, s, s);
  }
}

const grassTex = () => canvasTex('grass', 256, 256, (ctx, w, h) => {
  const r = rngFrom(11); ctx.fillStyle = '#4d8f3f'; ctx.fillRect(0, 0, w, h);
  speckle(ctx, r, w, h, ['#57a047', '#417c35', '#63b054', '#4a8a3c', '#6fbf5a'], 3200, 4);
});
const concreteTex = () => canvasTex('concrete', 256, 256, (ctx, w, h) => {
  const r = rngFrom(22); ctx.fillStyle = '#a8adb2'; ctx.fillRect(0, 0, w, h);
  speckle(ctx, r, w, h, ['#b4b9be', '#9ba1a7', '#c0c5ca'], 1400);
  ctx.strokeStyle = 'rgba(70,76,84,.6)'; ctx.lineWidth = 3;
  for (let i = 0; i <= 2; i++) {
    ctx.beginPath(); ctx.moveTo(i * w / 2, 0); ctx.lineTo(i * w / 2, h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * h / 2); ctx.lineTo(w, i * h / 2); ctx.stroke();
  }
});
const gravelTex = () => canvasTex('gravel', 256, 256, (ctx, w, h) => {
  const r = rngFrom(33); ctx.fillStyle = '#6d6a66'; ctx.fillRect(0, 0, w, h);
  speckle(ctx, r, w, h, ['#7d7a74', '#5c5955', '#8b8880', '#4f4d4a'], 3600, 5);
});
const woodFloorTex = () => canvasTex('woodfloor', 512, 512, (ctx, w, h) => {
  const r = rngFrom(44);
  const rows = 8, rh = h / rows;
  for (let i = 0; i < rows; i++) {
    const tone = 0.86 + r() * 0.3;
    ctx.fillStyle = css(shade(0xb07a45, tone)); ctx.fillRect(0, i * rh, w, rh);
    // vetas
    for (let g = 0; g < 26; g++) {
      ctx.strokeStyle = `rgba(90,52,24,${0.08 + r() * 0.16})`;
      ctx.lineWidth = 1 + r() * 1.6;
      const y = i * rh + r() * rh;
      ctx.beginPath(); ctx.moveTo(0, y);
      ctx.bezierCurveTo(w * 0.3, y + rand(r, -3, 3), w * 0.7, y + rand(r, -3, 3), w, y);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(60,34,16,.85)'; ctx.fillRect(0, i * rh, w, 2.5);
    const joint = r() * w; ctx.fillRect(joint, i * rh, 2.5, rh);
    ctx.fillStyle = 'rgba(255,220,170,.16)'; ctx.fillRect(0, i * rh + 2.5, w, 2);
  }
});
const tileTex = (key, base, grout, n = 8) => canvasTex(key, 256, 256, (ctx, w, h) => {
  const r = rngFrom(key.length * 77 + n);
  ctx.fillStyle = grout; ctx.fillRect(0, 0, w, h);
  const s = w / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    ctx.fillStyle = css(shade(base, 0.92 + r() * 0.16));
    ctx.fillRect(i * s + 2, j * s + 2, s - 4, s - 4);
    ctx.fillStyle = 'rgba(255,255,255,.18)';
    ctx.fillRect(i * s + 2, j * s + 2, s - 4, 5);
  }
});
const roofTex = () => canvasTex('rooftile', 256, 256, (ctx, w, h) => {
  const r = rngFrom(55);
  ctx.fillStyle = '#8a8a8a'; ctx.fillRect(0, 0, w, h); // gris: se tiñe con el color del tejado
  const rows = 6, cols = 8, rh = h / rows, cw = w / cols;
  for (let j = 0; j < rows; j++) {
    for (let i = -1; i < cols + 1; i++) {
      const x = i * cw + (j % 2 ? cw / 2 : 0), y = j * rh;
      const tone = 0.78 + r() * 0.42;
      ctx.fillStyle = css(shade(0x9a9a9a, tone));
      ctx.beginPath();
      ctx.moveTo(x, y); ctx.lineTo(x + cw, y); ctx.lineTo(x + cw, y + rh * 0.72);
      ctx.arc(x + cw / 2, y + rh * 0.72, cw / 2, 0, Math.PI);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(40,40,40,.45)'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.20)'; ctx.fillRect(x + 3, y + 2, 4, rh * 0.6);
    }
    ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(0, j * rh + rh - 4, w, 4);
  }
});
const brickTex = () => canvasTex('brick', 256, 256, (ctx, w, h) => {
  const r = rngFrom(66);
  ctx.fillStyle = '#cbb9a4'; ctx.fillRect(0, 0, w, h);
  const rows = 10, bh = h / rows, bw = w / 4;
  for (let j = 0; j < rows; j++) for (let i = -1; i < 5; i++) {
    const x = i * bw + (j % 2 ? bw / 2 : 0);
    ctx.fillStyle = css(shade(0xa85a44, 0.82 + r() * 0.36));
    ctx.fillRect(x + 2, j * bh + 2, bw - 4, bh - 4);
    ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(x + 2, j * bh + 2, bw - 4, 3);
  }
});
const awningTex = () => canvasTex('awning', 256, 128, (ctx, w, h) => {
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 ? '#f4f1ea' : '#8f8f8f'; // gris se tiñe
    ctx.fillRect(i * w / 8, 0, w / 8, h);
    ctx.fillStyle = 'rgba(0,0,0,.14)'; ctx.fillRect(i * w / 8, 0, 3, h);
  }
});
const marbleTex = () => canvasTex('marble', 256, 256, (ctx, w, h) => {
  const r = rngFrom(88);
  ctx.fillStyle = '#eceae6'; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 22; i++) {
    ctx.strokeStyle = `rgba(120,128,140,${0.12 + r() * 0.3})`;
    ctx.lineWidth = 0.8 + r() * 2;
    ctx.beginPath();
    let x = r() * w, y = 0; ctx.moveTo(x, y);
    while (y < h) { y += 18 + r() * 30; x += rand(r, -26, 26); ctx.lineTo(x, y); }
    ctx.stroke();
  }
  speckle(ctx, r, w, h, ['#f6f4f0', '#ddd9d2'], 500);
});
const solarTex = () => canvasTex('solar', 256, 256, (ctx, w, h) => {
  ctx.fillStyle = '#16283f'; ctx.fillRect(0, 0, w, h);
  const n = 6, s = w / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const g = ctx.createLinearGradient(i * s, j * s, (i + 1) * s, (j + 1) * s);
    g.addColorStop(0, '#2c5f96'); g.addColorStop(0.5, '#1b3f68'); g.addColorStop(1, '#2a6aa8');
    ctx.fillStyle = g; ctx.fillRect(i * s + 2, j * s + 2, s - 4, s - 4);
  }
  ctx.strokeStyle = '#c8ccd2'; ctx.lineWidth = 6; ctx.strokeRect(3, 3, w - 6, h - 6);
});
const garageTex = () => canvasTex('garage', 512, 384, (ctx, w, h) => {
  const r = rngFrom(99);
  ctx.fillStyle = '#d8d4cc'; ctx.fillRect(0, 0, w, h);
  speckle(ctx, r, w, h, ['#e2ded6', '#ccc8c0'], 700);
  const rows = 4, rh = h / rows;
  for (let j = 0; j < rows; j++) {
    ctx.strokeStyle = 'rgba(90,88,84,.8)'; ctx.lineWidth = 4;
    ctx.strokeRect(14, j * rh + 10, w - 28, rh - 20);
    ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(14, j * rh + 10, w - 28, 5);
    if (j === 0) { // ventanitas superiores
      for (let i = 0; i < 4; i++) {
        const x = 40 + i * (w - 80) / 4;
        ctx.fillStyle = '#33475c'; ctx.fillRect(x, j * rh + 22, (w - 80) / 4 - 22, rh - 44);
        ctx.fillStyle = 'rgba(180,220,255,.5)';
        ctx.beginPath(); ctx.moveTo(x + 8, j * rh + rh - 22); ctx.lineTo(x + 44, j * rh + 22);
        ctx.lineTo(x + 66, j * rh + 22); ctx.lineTo(x + 30, j * rh + rh - 22); ctx.fill();
      }
    } else {
      for (let i = 0; i < 4; i++) {
        const x = 34 + i * (w - 68) / 4;
        ctx.strokeStyle = 'rgba(110,108,102,.55)'; ctx.lineWidth = 3;
        ctx.strokeRect(x, j * rh + 20, (w - 68) / 4 - 18, rh - 40);
      }
    }
  }
  ctx.fillStyle = '#555'; ctx.fillRect(w / 2 - 34, h - rh / 2 - 6, 68, 12); // manija
});
function signTex(text, bg, fg, aspect = 4.57) {
  const ch = Math.max(80, Math.min(640, Math.round(1024 / aspect)));
  return canvasTex(`sign|${text}|${bg}|${fg}|${ch}`, 1024, ch, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, css(shade(bg, 1.18))); g.addColorStop(1, css(shade(bg, 0.78)));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = css(fg); ctx.lineWidth = Math.max(4, h * 0.03);
    ctx.strokeRect(h * 0.06, h * 0.06, w - h * 0.12, h - h * 0.12);
    ctx.fillStyle = css(fg);
    let size = h * 0.54;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    do { ctx.font = `900 ${size}px Arial, sans-serif`; size -= 4; }
    while (ctx.measureText(text).width > w - h * 0.9 && size > 24);
    ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 4;
    ctx.fillText(text, w / 2, h / 2 + 4);
    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    for (const x of [h * 0.24, w - h * 0.24]) { // bombillas decorativas
      ctx.beginPath(); ctx.arc(x, h / 2, h * 0.07, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.75)';
      ctx.beginPath(); ctx.arc(x - h * 0.025, h / 2 - h * 0.025, h * 0.025, 0, 7); ctx.fill();
      ctx.fillStyle = css(fg);
    }
  });
}
function posterTex(title, sub, bg, fg) {
  return canvasTex(`poster|${title}|${bg}`, 256, 384, (ctx, w, h) => {
    const r = rngFrom(title.length * 131 + bg % 997);
    ctx.fillStyle = css(bg); ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = css(shade(bg, 1.25));
    ctx.beginPath(); ctx.arc(w * (0.25 + r() * 0.5), h * 0.34, 62 + r() * 30, 0, 7); ctx.fill();
    ctx.fillStyle = css(fg);
    ctx.beginPath(); ctx.arc(w / 2, h * 0.34, 34, 0, 7); ctx.fill();
    ctx.textAlign = 'center';
    ctx.font = '900 40px Arial'; ctx.fillText(title, w / 2, h * 0.68);
    ctx.font = '700 24px Arial'; ctx.fillText(sub, w / 2, h * 0.68 + 42);
    ctx.fillRect(38, h - 52, w - 76, 7);
  });
}
function menuTex(title, aspect = 1.33) {
  const mh = Math.max(220, Math.min(720, Math.round(512 / aspect)));
  return canvasTex(`menu|${title}|${mh}`, 512, mh, (ctx, w, h) => {
    const r = rngFrom(4242);
    ctx.fillStyle = '#26302b'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#c9a86a'; ctx.lineWidth = 6; ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.fillStyle = '#f2e3c6'; ctx.textAlign = 'center';
    ctx.font = '900 46px Georgia, serif'; ctx.fillText(title, w / 2, 66);
    ctx.fillRect(70, 88, w - 140, 3);
    const items = ['Especial de la casa', 'Clásico', 'Deluxe', 'Vegetariano', 'Dulce', 'Bebida fresca'];
    ctx.font = '600 27px Georgia, serif';
    items.forEach((it, i) => {
      const y = 138 + i * 40;
      ctx.textAlign = 'left'; ctx.fillStyle = '#e8e2d2'; ctx.fillText(it, 48, y);
      ctx.textAlign = 'right'; ctx.fillStyle = '#f7c948';
      ctx.fillText('$' + (35 + Math.floor(r() * 90)), w - 48, y);
      ctx.fillStyle = 'rgba(232,226,210,.4)';
      for (let x = 330; x < w - 120; x += 14) ctx.fillRect(x, y - 4, 6, 2);
    });
  });
}
function artTex(variant) {
  return canvasTex(`art|${variant}`, 384, 288, (ctx, w, h) => {
    const r = rngFrom(1000 + variant * 37);
    const skies = [['#f7c98b', '#e88ca0'], ['#9fd3e8', '#e8f4f8'], ['#2c3e63', '#7a5a8c'], ['#f2e3c6', '#cfe0c8']];
    const [a, b] = skies[variant % skies.length];
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, a); g.addColorStop(1, b);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = variant % 4 === 2 ? '#f6efdc' : '#ffdf8a';
    ctx.beginPath(); ctx.arc(w * (0.25 + r() * 0.5), h * 0.32, 30 + r() * 16, 0, 7); ctx.fill();
    for (let layer = 0; layer < 3; layer++) {
      ctx.fillStyle = css(shade([0x5a7d5a, 0x44604e, 0x2f4a3c][layer], 0.9 + r() * 0.25));
      ctx.beginPath(); ctx.moveTo(0, h);
      const base = h * (0.52 + layer * 0.16);
      for (let x = 0; x <= w; x += 32) ctx.lineTo(x, base - Math.abs(Math.sin(x * 0.02 + layer * 2 + r())) * h * 0.2);
      ctx.lineTo(w, h); ctx.fill();
    }
    if (variant % 2) { // casitas
      for (let i = 0; i < 4; i++) {
        const x = 30 + r() * (w - 90), y = h * (0.68 + r() * 0.16), s = 22 + r() * 18;
        ctx.fillStyle = '#f6efe2'; ctx.fillRect(x, y, s, s * 0.8);
        ctx.fillStyle = '#a84a3a';
        ctx.beginPath(); ctx.moveTo(x - 4, y); ctx.lineTo(x + s / 2, y - s * 0.55); ctx.lineTo(x + s + 4, y); ctx.fill();
        ctx.fillStyle = '#f7c948'; ctx.fillRect(x + s * 0.35, y + s * 0.3, s * 0.28, s * 0.34);
      }
    }
  });
}
function tvTex(variant) {
  return canvasTex(`tv|${variant}`, 512, 288, (ctx, w, h) => {
    const r = rngFrom(2000 + variant * 91);
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#1b4f8a'); g.addColorStop(0.55, '#2f9fd8'); g.addColorStop(1, '#f2994a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffdf8a'; ctx.beginPath(); ctx.arc(w * 0.78, h * 0.3, 42, 0, 7); ctx.fill();
    for (let i = 0; i < 14; i++) { // skyline
      const bw = 26 + r() * 44, bh = 60 + r() * 130, x = i * (w / 13) - 10;
      ctx.fillStyle = css(shade(0x22344d, 0.8 + r() * 0.5));
      ctx.fillRect(x, h - bh, bw, bh);
      ctx.fillStyle = '#ffd98a';
      for (let k = 0; k < 12; k++) if (r() < 0.6) ctx.fillRect(x + 4 + r() * (bw - 10), h - bh + 6 + r() * (bh - 14), 4, 5);
    }
    ctx.fillStyle = 'rgba(10,16,28,.72)'; ctx.fillRect(0, h - 62, w, 62);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'left';
    ctx.font = '900 38px Arial'; ctx.fillText('CHATO TV', 22, h - 20);
    ctx.font = '700 24px Arial'; ctx.fillStyle = '#ffd166';
    ctx.fillText('EN VIVO · Chato City', 238, h - 22);
  });
}
function rugTex(variant) {
  return canvasTex(`rug|${variant}`, 384, 288, (ctx, w, h) => {
    const pals = [[0x8c3b3b, 0xf2e3c6, 0x3b5a7d], [0x3b5a7d, 0xf2e3c6, 0xc98f4e], [0x4a6b4f, 0xf6efdc, 0x8c5a3b], [0x6b4a7d, 0xf2e3c6, 0xf7c948]];
    const [bg, fg, ac] = pals[variant % pals.length];
    ctx.fillStyle = css(bg); ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = css(fg); ctx.lineWidth = 10; ctx.strokeRect(16, 16, w - 32, h - 32);
    ctx.strokeStyle = css(ac); ctx.lineWidth = 5; ctx.strokeRect(38, 38, w - 76, h - 76);
    ctx.fillStyle = css(fg);
    for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) {
      const x = 70 + i * (w - 140) / 4, y = 62 + j * (h - 124) / 3;
      ctx.beginPath();
      ctx.moveTo(x, y - 17); ctx.lineTo(x + 13, y); ctx.lineTo(x, y + 17); ctx.lineTo(x - 13, y);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = css(ac); ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 7); ctx.fill();
      ctx.fillStyle = css(fg);
    }
  });
}
function shelfTex(kind) {
  return canvasTex(`shelf|${kind}`, 512, 160, (ctx, w, h) => {
    const r = rngFrom(kind === 'books' ? 777 : 888);
    ctx.fillStyle = kind === 'books' ? '#5a4030' : '#d8dde2'; ctx.fillRect(0, 0, w, h);
    const rows = 1, rh = h / rows;
    const cols = [0xd23b3b, 0x2b6fd2, 0xf7c948, 0x3fae5a, 0xff7a1a, 0x8a4fd2, 0x18b8c9, 0xf2f2f2, 0xe86a92];
    for (let j = 0; j < rows; j++) {
      const shelfY = (j + 1) * rh - 12;
      let x = 14;
      while (x < w - 30) {
        const bw = kind === 'books' ? 16 + r() * 20 : 30 + r() * 42;
        const bh = rh * (0.55 + r() * 0.32);
        ctx.fillStyle = css(pick(r, cols));
        ctx.fillRect(x, shelfY - bh, bw, bh);
        ctx.fillStyle = 'rgba(255,255,255,.75)';
        if (kind === 'books') { ctx.fillRect(x + 3, shelfY - bh + 8, bw - 6, 4); ctx.fillRect(x + 3, shelfY - 16, bw - 6, 4); }
        else { ctx.fillRect(x + 4, shelfY - bh + bh * 0.34, bw - 8, bh * 0.3); }
        ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(x + bw - 4, shelfY - bh, 4, bh);
        x += bw + 3 + r() * 7;
      }
      ctx.fillStyle = kind === 'books' ? '#3d2b1f' : '#8b939c';
      ctx.fillRect(0, shelfY, w, 12);
      ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.fillRect(0, shelfY, w, 3);
    }
  });
}
const welcomeTex = () => canvasTex('welcome', 256, 160, (ctx, w, h) => {
  ctx.fillStyle = '#7a5a3e'; ctx.fillRect(0, 0, w, h);
  const r = rngFrom(3131); speckle(ctx, r, w, h, ['#8a6a4a', '#6a4e34'], 900, 4);
  ctx.strokeStyle = '#f2e3c6'; ctx.lineWidth = 5; ctx.strokeRect(12, 12, w - 24, h - 24);
  ctx.fillStyle = '#f2e3c6'; ctx.textAlign = 'center';
  ctx.font = '900 37px Georgia, serif'; ctx.fillText('BIENVENIDO', w / 2, h / 2 + 13);
});
function beddingTex(variant) {
  return canvasTex(`bed|${variant}`, 256, 256, (ctx, w, h) => {
    const cols = [0x7db3d9, 0xe89ab0, 0x9fd3a8, 0xf2cf8b];
    ctx.fillStyle = css(cols[variant % cols.length]); ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    for (let i = 0; i < 6; i++) ctx.fillRect(0, i * h / 6, w, 9);
    ctx.fillStyle = 'rgba(255,255,255,.8)';
    const r = rngFrom(500 + variant);
    for (let i = 0; i < 26; i++) { ctx.beginPath(); ctx.arc(r() * w, r() * h, 4 + r() * 5, 0, 7); ctx.fill(); }
  });
}
// Fachada de torre: mosaico 4 columnas x 6 pisos + mapa emisivo (ventanas encendidas)
const facadeCache = new Map();
function facadeTextures(color, variant) {
  const key = `${color}|${variant}`;
  if (facadeCache.has(key)) return facadeCache.get(key);
  let out = null;
  if (typeof document !== 'undefined') {
    const W = 512, H = 768, cols = 4, rows = 6, cw = W / cols, ch = H / rows;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const e = document.createElement('canvas'); e.width = W; e.height = H;
    const ctx = c.getContext('2d'), ectx = e.getContext('2d');
    const r = rngFrom(color % 100000 + variant * 7919);
    ctx.fillStyle = css(color); ctx.fillRect(0, 0, W, H);
    speckle(ctx, r, W, H, [css(shade(color, 1.07)), css(shade(color, 0.93)), css(shade(color, 1.13))], 2600, 4);
    ectx.fillStyle = '#000'; ectx.fillRect(0, 0, W, H);
    for (let j = 0; j < rows; j++) {
      // banda entre pisos
      ctx.fillStyle = css(shade(color, 0.8)); ctx.fillRect(0, j * ch + ch - 7, W, 7);
      ctx.fillStyle = css(shade(color, 1.16)); ctx.fillRect(0, j * ch, W, 4);
      for (let i = 0; i < cols; i++) {
        const x = i * cw, y = j * ch;
        ctx.fillStyle = css(shade(color, 0.88)); ctx.fillRect(x, y, 5, ch); // junta vertical
        const glassy = variant === 0;
        const mx = glassy ? 13 : 26, my = glassy ? 14 : 24;
        const ww = cw - mx * 2, wh = ch - my * 2 - (glassy ? 0 : 14);
        const wx = x + mx, wy = y + my;
        // marco y antepecho
        ctx.fillStyle = css(shade(color, 0.62)); ctx.fillRect(wx - 6, wy - 6, ww + 12, wh + 12);
        ctx.fillStyle = css(shade(color, 1.22)); ctx.fillRect(wx - 9, wy + wh + 6, ww + 18, 7);
        const lit = r() < 0.34;
        const g = ctx.createLinearGradient(wx, wy, wx + ww, wy + wh);
        if (lit) { g.addColorStop(0, '#ffe3a3'); g.addColorStop(1, '#f2a54d'); }
        else if (r() < 0.5) { g.addColorStop(0, '#9fc6dd'); g.addColorStop(0.5, '#4a708c'); g.addColorStop(1, '#2c4a63'); }
        else { g.addColorStop(0, '#5a7d96'); g.addColorStop(1, '#22384d'); }
        ctx.fillStyle = g; ctx.fillRect(wx, wy, ww, wh);
        if (lit) {
          const eg = ectx.createLinearGradient(wx, wy, wx, wy + wh);
          eg.addColorStop(0, '#ffd98a'); eg.addColorStop(1, '#e88a3a');
          ectx.fillStyle = eg; ectx.fillRect(wx, wy, ww, wh);
          if (r() < 0.6) { // silueta / cortina
            ctx.fillStyle = 'rgba(120,70,30,.55)';
            ctx.fillRect(wx, wy, ww * (0.25 + r() * 0.3), wh);
            ectx.fillStyle = 'rgba(0,0,0,.55)';
            ectx.fillRect(wx, wy, ww * 0.4, wh);
          }
        } else {
          ctx.fillStyle = 'rgba(210,235,255,.4)'; // reflejo diagonal
          ctx.beginPath();
          ctx.moveTo(wx + ww * 0.12, wy + wh); ctx.lineTo(wx + ww * 0.52, wy);
          ctx.lineTo(wx + ww * 0.74, wy); ctx.lineTo(wx + ww * 0.34, wy + wh);
          ctx.fill();
          if (r() < 0.45) { // persiana
            ctx.fillStyle = 'rgba(230,228,220,.75)';
            const bh = wh * (0.3 + r() * 0.45);
            ctx.fillRect(wx, wy, ww, bh);
            ctx.fillStyle = 'rgba(120,118,110,.5)';
            for (let ly = wy + 5; ly < wy + bh; ly += 7) ctx.fillRect(wx, ly, ww, 2);
          }
        }
        // parteluces
        ctx.fillStyle = css(shade(color, 0.55));
        ctx.fillRect(wx + ww / 2 - 2.5, wy, 5, wh);
        ctx.fillRect(wx, wy + wh * 0.42, ww, 4);
        if (!glassy && r() < 0.3) { // unidad AC bajo la ventana
          const ax = wx + ww * 0.18, ay = wy + wh + 16;
          ctx.fillStyle = '#c9ced4'; ctx.fillRect(ax, ay, ww * 0.55, 24);
          ctx.strokeStyle = 'rgba(90,96,104,.8)'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(ax + ww * 0.27, ay + 12, 8.5, 0, 7); ctx.stroke();
          ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(ax, ay + 20, ww * 0.55, 4);
        }
      }
    }
    const mk = (cv) => {
      const t = new THREE.CanvasTexture(cv);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    out = { map: mk(c), emissive: mk(e) };
  }
  facadeCache.set(key, out);
  return out;
}

// ------------------------------------------------- lote instanciado (Batch)
// Agrupa todas las piezas estáticas por geometría+material+sombra y las emite
// como InstancedMesh con color por instancia: cientos de detalles por edificio
// con ~15-20 draw calls.
const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
  cone: new THREE.ConeGeometry(0.5, 1, 10),
  sph: new THREE.IcosahedronGeometry(0.5, 0),
  plane: new THREE.PlaneGeometry(1, 1),
  torus: new THREE.TorusGeometry(0.5, 0.09, 6, 14),
};
const MAT = {
  solid: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.74, metalness: 0.04 }),
  plane: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.02, side: THREE.FrontSide }),
  planeDouble: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.02, side: THREE.DoubleSide }),
  glow: new THREE.MeshBasicMaterial({ color: 0xffffff }),
  glass: new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.08, metalness: 0.15, transparent: true, opacity: 0.34,
    side: THREE.DoubleSide, depthWrite: false,
  }),
};
const texMatCache = new Map();
function texMat(tex, o = {}) {
  const key = `${tex.uuid}|${o.double ? 'd' : 'f'}|${o.glow ? 'g' : ''}|${o.rough ?? ''}`;
  if (!texMatCache.has(key)) {
    texMatCache.set(key, o.glow
      ? new THREE.MeshBasicMaterial({ map: tex, side: o.double ? THREE.DoubleSide : THREE.FrontSide })
      : new THREE.MeshStandardMaterial({
        map: tex, roughness: o.rough ?? 0.8, metalness: 0.03,
        side: o.double ? THREE.DoubleSide : THREE.FrontSide,
      }));
  }
  return texMatCache.get(key);
}

const tintMatCache = new Map();
function tintedTexMat(tex, color, double = false) {
  if (!tex) return new THREE.MeshStandardMaterial({ color, roughness: 0.85, side: double ? THREE.DoubleSide : THREE.FrontSide });
  const key = `${tex.uuid}|${color}|${double}`;
  if (!tintMatCache.has(key)) {
    tintMatCache.set(key, new THREE.MeshStandardMaterial({
      map: tex, color, roughness: 0.88, side: double ? THREE.DoubleSide : THREE.FrontSide,
    }));
  }
  return tintMatCache.get(key);
}
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _v = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
class Batch {
  constructor() { this.buckets = new Map(); this.extras = []; }
  add(geo, matKey, mat, color, sx, sy, sz, x, y, z, o = {}) {
    const shadow = o.shadow || 'receive';
    const key = `${geo}|${matKey}|${shadow}`;
    let bucket = this.buckets.get(key);
    if (!bucket) { bucket = { geo, mat, shadow, items: [] }; this.buckets.set(key, bucket); }
    _e.set(o.rx || 0, o.ry || 0, o.rz || 0, 'YXZ');
    _q.setFromEuler(_e);
    _m4.compose(_v.set(x, y, z), _q, _s.set(Math.max(sx, 0.001), Math.max(sy, 0.001), Math.max(sz, 0.001)));
    bucket.items.push({ m: _m4.clone(), c: color === undefined ? 0xffffff : color });
  }
  box(color, w, h, d, x, y, z, o) { this.add('box', 'solid', MAT.solid, color, w, h, d, x, y, z, o); }
  cyl(color, dia, h, x, y, z, o = {}) { this.add('cyl', 'solid', MAT.solid, color, dia, h, o.dz ?? dia, x, y, z, o); }
  cone(color, dia, h, x, y, z, o = {}) { this.add('cone', 'solid', MAT.solid, color, dia, h, o.dz ?? dia, x, y, z, o); }
  sph(color, dx, dy, dz, x, y, z, o) { this.add('sph', 'solid', MAT.solid, color, dx, dy, dz, x, y, z, o); }
  torus(color, dia, x, y, z, o) { this.add('torus', 'solid', MAT.solid, color, dia, dia, dia, x, y, z, o); }
  plane(color, w, h, x, y, z, o = {}) {
    this.add('plane', o.double ? 'planeDouble' : 'plane', o.double ? MAT.planeDouble : MAT.plane, color, w, h, 1, x, y, z, o);
  }
  glowBox(color, w, h, d, x, y, z, o = {}) { this.add('box', 'glow', MAT.glow, color, w, h, d, x, y, z, { ...o, shadow: 'none' }); }
  glowPlane(color, w, h, x, y, z, o = {}) { this.add('plane', 'glow', MAT.glow, color, w, h, 1, x, y, z, { ...o, shadow: 'none' }); }
  glowSph(color, dx, dy, dz, x, y, z, o = {}) { this.add('sph', 'glow', MAT.glow, color, dx, dy, dz, x, y, z, { ...o, shadow: 'none' }); }
  glowCyl(color, dia, h, x, y, z, o = {}) { this.add('cyl', 'glow', MAT.glow, color, dia, h, o.dz ?? dia, x, y, z, { ...o, shadow: 'none' }); }
  glassPlane(color, w, h, x, y, z, o = {}) { this.add('plane', 'glass', MAT.glass, color, w, h, 1, x, y, z, { ...o, shadow: 'none' }); }
  glassBox(color, w, h, d, x, y, z, o = {}) { this.add('box', 'glass', MAT.glass, color, w, h, d, x, y, z, { ...o, shadow: 'none' }); }
  texPlane(tex, w, h, x, y, z, o = {}) {
    if (!tex) { this.plane(o.fallback ?? 0xcccccc, w, h, x, y, z, o); return; }
    this.add('plane', `tex|${tex.uuid}|${o.double ? 'd' : 'f'}|${o.glow ? 'g' : ''}`,
      texMat(tex, o), o.tint ?? 0xffffff, w, h, 1, x, y, z, o);
  }
  texBox(tex, w, h, d, x, y, z, o = {}) {
    if (!tex) { this.box(o.fallback ?? 0xcccccc, w, h, d, x, y, z, o); return; }
    this.add('box', `tex|${tex.uuid}`, texMat(tex, o), o.tint ?? 0xffffff, w, h, d, x, y, z, o);
  }
  mesh(m) { this.extras.push(m); return m; }
  finish(group) {
    for (const bucket of this.buckets.values()) {
      const inst = new THREE.InstancedMesh(GEO[bucket.geo], bucket.mat, bucket.items.length);
      bucket.items.forEach((it, i) => { inst.setMatrixAt(i, it.m); inst.setColorAt(i, _c.setHex(it.c)); });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.castShadow = bucket.shadow === 'both' || bucket.shadow === 'cast';
      inst.receiveShadow = bucket.shadow === 'both' || bucket.shadow === 'receive';
      if (inst.computeBoundingSphere) inst.computeBoundingSphere();
      group.add(inst);
    }
    for (const m of this.extras) group.add(m);
    return group;
  }
}

// Marco local: origen + giro Y. Todo mueble/pared se modela mirando a +Z local.
class L {
  constructor(b, x = 0, y = 0, z = 0, ry = 0) {
    this.b = b; this.x = x; this.y = y; this.z = z; this.ry = ry;
    this.cos = Math.cos(ry); this.sin = Math.sin(ry);
  }
  pt(lx, ly, lz) {
    return [this.x + lx * this.cos + lz * this.sin, this.y + ly, this.z - lx * this.sin + lz * this.cos];
  }
  sub(lx, ly, lz, ry = 0) { const p = this.pt(lx, ly, lz); return new L(this.b, p[0], p[1], p[2], this.ry + ry); }
  _o(o = {}) { return { ...o, ry: this.ry + (o.ry || 0) }; }
  box(color, w, h, d, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.box(color, w, h, d, p[0], p[1], p[2], this._o(o)); }
  cyl(color, dia, h, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.cyl(color, dia, h, p[0], p[1], p[2], this._o(o)); }
  cone(color, dia, h, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.cone(color, dia, h, p[0], p[1], p[2], this._o(o)); }
  sph(color, dx, dy, dz, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.sph(color, dx, dy, dz, p[0], p[1], p[2], this._o(o)); }
  torus(color, dia, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.torus(color, dia, p[0], p[1], p[2], this._o(o)); }
  plane(color, w, h, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.plane(color, w, h, p[0], p[1], p[2], this._o(o)); }
  glowBox(color, w, h, d, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.glowBox(color, w, h, d, p[0], p[1], p[2], this._o(o)); }
  glowPlane(color, w, h, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.glowPlane(color, w, h, p[0], p[1], p[2], this._o(o)); }
  glowSph(color, dx, dy, dz, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.glowSph(color, dx, dy, dz, p[0], p[1], p[2], this._o(o)); }
  glowCyl(color, dia, h, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.glowCyl(color, dia, h, p[0], p[1], p[2], this._o(o)); }
  glassPlane(color, w, h, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.glassPlane(color, w, h, p[0], p[1], p[2], this._o(o)); }
  glassBox(color, w, h, d, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.glassBox(color, w, h, d, p[0], p[1], p[2], this._o(o)); }
  texPlane(tex, w, h, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.texPlane(tex, w, h, p[0], p[1], p[2], this._o(o)); }
  texBox(tex, w, h, d, lx, ly, lz, o) { const p = this.pt(lx, ly, lz); this.b.texBox(tex, w, h, d, p[0], p[1], p[2], this._o(o)); }
}

// Plano individual con repetición UV (fachadas, suelos, césped…)
function uvPlane(b, tex, w, h, repX, repY, x, y, z, o = {}) {
  if (!tex) { b.plane(o.fallback ?? 0xbbbbbb, w, h, x, y, z, o); return null; }
  const geo = new THREE.PlaneGeometry(w, h);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * repX, uv.getY(i) * repY);
  const m = new THREE.Mesh(geo, o.material || texMat(tex, o));
  m.position.set(x, y, z);
  m.rotation.order = 'YXZ';
  m.rotation.set(o.rx || 0, o.ry || 0, o.rz || 0);
  m.castShadow = !!o.cast; m.receiveShadow = o.receive !== false;
  b.mesh(m);
  return m;
}
function floorPlane(b, tex, w, d, x, z, y, repScale = 4, o = {}) {
  return uvPlane(b, tex, w, d, w / repScale, d / repScale, x, y, z, { ...o, rx: -Math.PI / 2 });
}

// ------------------------------------------------------------- colisionadores
function col(list, minX, maxX, minZ, maxZ, height) {
  if (maxX - minX > 0.02 && maxZ - minZ > 0.02) list.push({ minX, maxX, minZ, maxZ, height });
}
function colBox(list, x, z, w, d, height, ry = 0) {
  const swap = Math.abs(Math.sin(ry)) > 0.7;
  const hw = (swap ? d : w) / 2, hd = (swap ? w : d) / 2;
  col(list, x - hw, x + hw, z - hd, z + hd, height);
}
// Colisionadores de un muro (marco theta/dist) dejando hueco en las puertas.
function wallColliders(list, theta, dist, uMin, uMax, doors, height, thick = 0.4) {
  const cos = Math.cos(theta), sin = Math.sin(theta);
  const cuts = (doors || []).map((d) => [d.u - d.w / 2, d.u + d.w / 2]).sort((a, b2) => a[0] - b2[0]);
  const segs = [];
  let cur = uMin;
  for (const [a, b2] of cuts) { if (a > cur) segs.push([cur, Math.min(a, uMax)]); cur = Math.max(cur, b2); }
  if (cur < uMax) segs.push([cur, uMax]);
  for (const [a, b2] of segs) {
    const pts = [[a, dist - thick / 2], [a, dist + thick / 2], [b2, dist - thick / 2], [b2, dist + thick / 2]]
      .map(([u, n]) => [u * cos + n * sin, -u * sin + n * cos]);
    col(list, Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0])),
      Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1])), height);
  }
}

// ---------------------------------------------------------- muros con huecos
// Muro en marco theta (0=frente +Z, PI=trasero, PI/2=derecha +X, -PI/2=izquierda).
// openings: [{u,w,bottom,top}] en coordenadas del muro. Huecos reales.
function addWall(b, theta, length, height, dist, openings, color, o = {}) {
  const thick = o.thick ?? 0.35, baseY = o.baseY ?? 0;
  const uMin = o.uMin ?? -length / 2, uMax = o.uMax ?? length / 2;
  const l = new L(b, 0, 0, 0, theta);
  const ops = [...(openings || [])].sort((a, b2) => a.u - b2.u);
  const segs = []; // [u1,u2,y1,y2]
  let cur = uMin;
  for (const op of ops) {
    const a = op.u - op.w / 2, b2 = op.u + op.w / 2;
    if (a > cur) segs.push([cur, a, 0, height]);
    if (op.bottom > 0.01) segs.push([a, b2, 0, op.bottom]);
    if (op.top < height - 0.01) segs.push([a, b2, op.top, height]);
    cur = Math.max(cur, b2);
  }
  if (cur < uMax) segs.push([cur, uMax, 0, height]);
  for (const [a, b2, y1, y2] of segs) {
    const w = b2 - a, h = y2 - y1;
    if (w <= 0.01 || h <= 0.01) continue;
    l.box(color, w, h, thick, (a + b2) / 2, baseY + (y1 + y2) / 2, dist, { shadow: o.shadow || 'both' });
    if (o.interior !== undefined && o.interior !== null) {
      l.plane(o.interior, w, h, (a + b2) / 2, baseY + (y1 + y2) / 2, dist - thick / 2 - 0.021, { ry: Math.PI });
      if (o.interiorBoth) {
        l.plane(o.interiorBoth === true ? o.interior : o.interiorBoth, w, h,
          (a + b2) / 2, baseY + (y1 + y2) / 2, dist + thick / 2 + 0.021, {});
      }
      if (y1 < 0.05 && h > 0.3) { // rodapié
        l.box(o.trim ?? 0xf4f1ea, w, 0.15, 0.05, (a + b2) / 2, baseY + 0.075, dist - thick / 2 - 0.045, {});
        if (o.interiorBoth) l.box(o.trim ?? 0xf4f1ea, w, 0.15, 0.05, (a + b2) / 2, baseY + 0.075, dist + thick / 2 + 0.045, {});
      }
    }
  }
  return l;
}

// Ventana con marco, parteluces, alféizar y extras. dist = cara exterior del muro.
function addWindow(b, theta, u, y, dist, w, h, o = {}) {
  const l = new L(b, 0, 0, 0, theta);
  const frame = o.frame ?? 0xf4f1ea;
  const fake = !!o.fake; // ventana de planta alta sin hueco real
  const gz = fake ? dist + 0.045 : dist - 0.17;
  if (fake) l.plane(o.dark ?? 0x2c3a48, w, h, u, y, dist + 0.018, {});
  // marco
  l.box(frame, w + 0.18, 0.13, 0.16, u, y + h / 2 + 0.03, dist + 0.02, {});
  l.box(frame, w + 0.18, 0.13, 0.16, u, y - h / 2 - 0.03, dist + 0.02, {});
  l.box(frame, 0.13, h + 0.18, 0.16, u - w / 2 - 0.03, y, dist + 0.02, {});
  l.box(frame, 0.13, h + 0.18, 0.16, u + w / 2 + 0.03, y, dist + 0.02, {});
  // alféizar con goterón
  l.box(shade(frame, 0.94), w + 0.34, 0.09, 0.3, u, y - h / 2 - 0.13, dist + 0.09, {});
  // cristal y parteluces (rompible: mesh propio registrado, fuera del batch)
  if (o.registry && !fake) {
    const p = l.pt(u, y, gz);
    const pane = new THREE.Mesh(GEO.plane, MAT.glass);
    pane.scale.set(w, h, 1);
    pane.position.set(p[0], p[1], p[2]);
    pane.rotation.y = theta;
    b.mesh(pane);
    registerPane(o.registry, pane, p[0], p[1], p[2], w, h, theta);
  } else {
    l.glassPlane(o.frosted ? 0xdceef2 : (o.glass ?? 0x9fc6dd), w, h, u, y, gz, {});
  }
  const mull = o.mullions ?? Math.max(1, Math.round(w / 0.9));
  for (let i = 1; i < mull; i++) {
    l.box(frame, 0.055, h, 0.07, u - w / 2 + (w / mull) * i, y, gz + 0.02, {});
  }
  if (mull === 1) l.box(frame, 0.055, h, 0.07, u, y, gz + 0.02, {});
  l.box(frame, w, 0.055, 0.07, u, y + h * 0.16, gz + 0.02, {});
  if (o.arch) { // remate semicircular decorativo
    l.torus(frame, w * 0.72, u, y + h / 2 + 0.1, dist + 0.03, {});
    l.box(frame, 0.16, 0.34, 0.14, u, y + h / 2 + 0.32, dist + 0.03, {}); // clave
  }
  // cortinas
  if (o.curtain) {
    const cz = fake ? dist + 0.032 : dist - 0.46;
    const closed = o.curtainClosed;
    const panelW = closed ? w / 2 + 0.06 : Math.min(0.55, w * 0.3);
    if (!fake) {
      l.cyl(0x8a8f96, 0.045, w + 0.55, u, y + h / 2 + 0.22, cz, { rz: Math.PI / 2 });
      l.sph(0xc9a86a, 0.11, 0.11, 0.11, u - w / 2 - 0.3, y + h / 2 + 0.22, cz, {});
      l.sph(0xc9a86a, 0.11, 0.11, 0.11, u + w / 2 + 0.3, y + h / 2 + 0.22, cz, {});
    }
    for (const s of [-1, 1]) {
      const cx = u + s * (w / 2 - panelW / 2 + 0.04);
      const folds = 4;
      for (let i = 0; i < folds; i++) {
        const fx = cx - panelW / 2 + (i + 0.5) * panelW / folds;
        l.box(shade(o.curtain, i % 2 ? 0.88 : 1.06), panelW / folds + 0.012, h + 0.34, 0.055,
          fx, y - 0.04, cz + (i % 2 ? 0.028 : -0.01), {});
      }
      if (!closed) l.torus(0xc9a86a, 0.16, u + s * (w / 2 - 0.05), y - h * 0.08, cz + 0.05, { rx: Math.PI / 2 });
    }
  }
  if (o.blind) { // persiana interior a media altura
    const bz = fake ? dist + 0.03 : dist - 0.4;
    const bh = h * (o.blind === true ? 0.45 : o.blind);
    l.box(0xece8de, w - 0.06, bh, 0.04, u, y + h / 2 - bh / 2, bz, {});
    for (let i = 1; i < 6; i++) l.box(0xcac4b4, w - 0.06, 0.022, 0.05, u, y + h / 2 - bh * i / 6, bz, {});
    l.box(0xd8d2c4, w - 0.02, 0.07, 0.07, u, y + h / 2 - bh, bz, {});
  }
  if (o.shutters) {
    for (const s of [-1, 1]) {
      const sx = u + s * (w / 2 + 0.36);
      l.box(o.shutters, 0.52, h + 0.1, 0.06, sx, y, dist + 0.05, { shadow: 'both' });
      for (let i = 0; i < 5; i++) {
        l.box(shade(o.shutters, 0.78), 0.44, 0.035, 0.03, sx, y - h / 2 + 0.16 + i * (h - 0.3) / 4, dist + 0.09, { rx: 0.5 });
      }
      l.box(shade(o.shutters, 1.12), 0.52, 0.09, 0.075, sx, y + h / 2 - 0.02, dist + 0.05, {});
      l.box(shade(o.shutters, 1.12), 0.52, 0.09, 0.075, sx, y - h / 2 + 0.02, dist + 0.05, {});
    }
  }
  if (o.flowerBox) {
    const fy = y - h / 2 - 0.32;
    l.box(o.flowerBox, w * 0.92, 0.3, 0.34, u, fy, dist + 0.2, {});
    l.box(0x4a3626, w * 0.88, 0.06, 0.3, u, fy + 0.16, dist + 0.2, {});
    const r = o.rng || rngFrom(u * 100 + y * 10);
    const n = Math.max(3, Math.round(w * 1.5));
    for (let i = 0; i < n; i++) {
      const fx = u - w * 0.42 + (w * 0.84) * (n === 1 ? 0.5 : i / (n - 1));
      l.sph(shade(0x3f7d34, rand(r, 0.85, 1.2)), 0.34, 0.3, 0.34, fx, fy + 0.3, dist + 0.2, {});
      for (let k = 0; k < 2; k++) {
        l.sph(pick(r, [0xe86a92, 0xf7c948, 0xd23b3b, 0xffffff, 0xff8a5c]), 0.11, 0.11, 0.11,
          fx + rand(r, -0.13, 0.13), fy + 0.42 + rand(r, 0, 0.1), dist + 0.2 + rand(r, -0.1, 0.14), {});
      }
    }
  }
  if (o.acUnit) {
    const ax = u + w * 0.22, ay = y - h / 2 - 0.55;
    l.box(0xc9ced4, 0.85, 0.62, 0.42, ax, ay, dist + 0.24, { shadow: 'both' });
    l.cyl(0x596068, 0.44, 0.05, ax, ay, dist + 0.46, { rx: Math.PI / 2 });
    l.torus(0x9aa1a9, 0.46, ax, ay, dist + 0.47, {});
    for (let i = 0; i < 3; i++) l.box(0x9aa1a9, 0.8, 0.03, 0.03, ax, ay - 0.18 + i * 0.18, dist + 0.46, {});
  }
}

// ------------------------------------------------- V2: puertas y ventanas
// Materiales de color compartidos para hojas de puerta (meshes reales, no
// instanciados: la hoja debe poder girar en su pivote).
const colorMatCache = new Map();
function colorMat(hex, rough = 0.7) {
  const key = `${hex}|${rough}`;
  if (!colorMatCache.has(key)) {
    colorMatCache.set(key, new THREE.MeshStandardMaterial({ color: hex, roughness: rough, metalness: 0.05 }));
  }
  return colorMatCache.get(key);
}
// Registro de cristales rompibles del frente: cada cristal es un mesh propio
// (no instanciado) para poder ocultarlo al romperlo sin tocar el batch.
function makeWindowRegistry(group) { return { group, list: [] }; }
function registerPane(reg, mesh, x, y, z, w, h, theta) {
  if (reg) reg.list.push({ mesh, x, y, z, w, h, theta, broken: false });
}
// breakWindowAt(localPos {x,y?,z}) -> true si rompió el cristal frontal más
// cercano (dentro de su marco + margen). Deja esquirlas en el marco y en el
// suelo interior. Solo cristales reales del frente/escaparate: las ventanas
// falsas de planta alta no se registran (detrás hay muro macizo).
function makeBreakWindowAt(reg) {
  return function breakWindowAt(localPos) {
    if (!localPos || !reg) return false;
    let best = null, bestD = Infinity;
    for (const p of reg.list) {
      if (p.broken) continue;
      const dy = localPos.y === undefined ? 0 : (p.y - localPos.y) * 0.7;
      const d = Math.hypot(p.x - localPos.x, p.z - (localPos.z ?? p.z), dy);
      if (d < Math.max(p.w, p.h) * 0.62 + 0.55 && d < bestD) { best = p; bestD = d; }
    }
    if (!best) return false;
    best.broken = true;
    best.mesh.visible = false;
    const g = new THREE.Group();
    g.position.set(best.x, best.y, best.z);
    g.rotation.y = best.theta;
    const r = rngFrom(Math.floor((best.x + 60) * 131 + (best.z + 60) * 17 + best.y * 7) + 5);
    const shard = (sx, sy, x, y, z, o = {}) => {
      const m = new THREE.Mesh(GEO.plane, MAT.glass);
      m.scale.set(sx, sy, 1); m.position.set(x, y, z);
      m.rotation.set(o.rx || 0, o.ry || 0, o.rz || 0);
      g.add(m);
    };
    // esquirlas pegadas al marco
    for (let i = 0; i < 14; i++) {
      const edge = Math.floor(r() * 4);
      const along = rand(r, -0.48, 0.48);
      const x = edge < 2 ? along * best.w : (edge === 2 ? -best.w / 2 + 0.06 : best.w / 2 - 0.06);
      const y = edge < 2 ? (edge === 0 ? -best.h / 2 + 0.07 : best.h / 2 - 0.07) : along * best.h;
      shard(rand(r, 0.12, 0.42), rand(r, 0.1, 0.36), x, y, 0, { rz: rand(r, -0.7, 0.7) });
    }
    // trozos caídos dentro (lado -Z local del cristal)
    for (let i = 0; i < 8; i++) {
      shard(rand(r, 0.15, 0.4), rand(r, 0.12, 0.3),
        rand(r, -best.w / 2, best.w / 2), -best.y + 0.06, rand(r, -1.1, -0.25),
        { rx: -Math.PI / 2, rz: rand(r, 0, 3) });
    }
    reg.group.add(g);
    return true;
  };
}
// Colisionador de barandilla (segmento alineado a ejes, grosor fino). Solo
// tramos reales; el hueco de la escalera/puerta queda libre a propósito.
function railingCollider(list, x1, z1, x2, z2, height = 0.95) {
  const t = 0.07;
  if (Math.abs(z2 - z1) < 0.01 && Math.abs(x2 - x1) > 0.3) {
    col(list, Math.min(x1, x2), Math.max(x1, x2), z1 - t, z1 + t, height);
  } else if (Math.abs(x2 - x1) < 0.01 && Math.abs(z2 - z1) > 0.3) {
    col(list, x1 - t, x1 + t, Math.min(z1, z2), Math.max(z1, z2), height);
  }
}

// Puerta interactiva V2: marco instanciado + hoja(s) en pivote real (mesh
// propio, NO fusionado ni instanciado). Devuelve
// {pivot, pivots, position:{x,z} local, width, height, isOpen, openAmount,
//  locked, name, setOpen(t)}; setOpen(0..1) gira la hoja hacia dentro (-n)
// y actualiza isOpen (t>=0.5). Cerrada al inicio; si locked, setOpen no abre
// (edificio no entrable: main no debe poner bloqueador ni prompt).
// El hueco del colisionador de muro queda libre: main pone el bloqueador
// cuando la puerta está cerrada.
function addDoor(b, theta, u, dist, w, h, o = {}) {
  const l = new L(b, 0, 0, 0, theta);
  const frame = o.frame ?? 0xf4f1ea, color = o.color ?? 0x7a4a30;
  const baseY = o.baseY ?? 0;
  l.box(frame, 0.16, h + 0.1, 0.42, u - w / 2 - 0.05, baseY + h / 2, dist - 0.1, {});
  l.box(frame, 0.16, h + 0.1, 0.42, u + w / 2 + 0.05, baseY + h / 2, dist - 0.1, {});
  l.box(frame, w + 0.26, 0.16, 0.42, u, baseY + h + 0.05, dist - 0.1, {});
  l.box(0x8b939c, w + 0.2, 0.07, 0.55, u, baseY + 0.035, dist - 0.05, {}); // umbral
  const leaves = o.double ? 2 : 1;
  const leafW = w / leaves;
  const pivots = [];
  for (let i = 0; i < leaves; i++) {
    // Bisagra en la jamba; la hoja se modela en el pivote extendiéndose +X
    // local desde la bisagra. s=+1 hoja hacia +u, s=-1 hacia -u (pivote
    // girado PI). Abrir = girar hacia -n (dentro): rotation.y = base + s*t*max.
    const s = o.double ? (i === 0 ? 1 : -1) : (o.hinge === 1 ? -1 : 1);
    const hingeU = o.double ? u + (i === 0 ? -w / 2 : w / 2) : u - s * w / 2;
    const pivot = new THREE.Group();
    pivot.name = 'door-leaf-pivot';
    const pp = l.pt(hingeU, baseY, dist - 0.12);
    pivot.position.set(pp[0], pp[1], pp[2]);
    const base = theta + (s < 0 ? Math.PI : 0);
    pivot.rotation.y = base;
    const mat = colorMat(color), darkMat = colorMat(shade(color, 0.82));
    const frameMat = colorMat(frame);
    const brass = colorMat(0xc9a86a, 0.35);
    const part = (geo, m, sx, sy, sz, x, y, z, rot = {}) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.scale.set(sx, sy, sz);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rot.rx || 0, rot.ry || 0, rot.rz || 0);
      mesh.castShadow = rot.shadow !== false;
      mesh.receiveShadow = true;
      pivot.add(mesh);
      return mesh;
    };
    if (o.glass) {
      // hoja acristalada con bastidor
      part(GEO.box, mat, leafW, 0.14, 0.08, leafW / 2, h - 0.07, 0);
      part(GEO.box, mat, leafW, 0.34, 0.08, leafW / 2, 0.17, 0);
      part(GEO.box, mat, 0.12, h, 0.08, 0.06, h / 2, 0);
      part(GEO.box, mat, 0.12, h, 0.08, leafW - 0.06, h / 2, 0);
      part(GEO.box, mat, leafW - 0.1, 0.09, 0.09, leafW / 2, h * 0.42, 0);
      part(GEO.plane, MAT.glass, leafW - 0.16, h - 0.55, 1, leafW / 2, h / 2 + 0.1, 0, { shadow: false });
      // tirador vertical junto al canto libre
      part(GEO.cyl, brass, 0.05, 0.85, 0.05, leafW - 0.2, 1.15, 0.11);
      part(GEO.cyl, brass, 0.05, 0.85, 0.05, leafW - 0.2, 1.15, -0.11);
    } else {
      part(GEO.box, mat, leafW - 0.04, h - 0.04, 0.09, leafW / 2, h / 2, 0);
      // paneles moldurados en ambas caras
      for (const out of [0.062, -0.062]) {
        for (const [py, ph] of [[h * 0.72, h * 0.38], [h * 0.26, h * 0.34]]) {
          part(GEO.box, darkMat, leafW * 0.62, ph, 0.035, leafW / 2, py, out);
        }
      }
      if (o.lite) { // ventanita superior
        part(GEO.plane, MAT.glass, leafW * 0.44, h * 0.2, 1, leafW / 2, h * 0.8, 0.01, { shadow: false });
        part(GEO.box, frameMat, leafW * 0.44 + 0.08, 0.06, 0.1, leafW / 2, h * 0.8 + h * 0.1 + 0.03, 0.01);
        part(GEO.box, frameMat, leafW * 0.44 + 0.08, 0.06, 0.1, leafW / 2, h * 0.8 - h * 0.1 - 0.03, 0.01);
      }
      // mirilla + buzón en la cara exterior (+Z local), no en interiores
      if (!o.plain) {
        part(GEO.cyl, brass, 0.06, 0.05, 0.06, leafW / 2, 1.62, 0.07, { rx: Math.PI / 2 });
        part(GEO.box, colorMat(0xb08d4f, 0.4), leafW * 0.42, 0.09, 0.04, leafW / 2, 0.42, 0.07);
      }
    }
    // manijas en ambas caras, junto al canto libre
    const handleY = Math.min(1.05, h - 0.45);
    part(GEO.sph, brass, 0.11, 0.11, 0.11, leafW - 0.16, handleY, 0.1);
    part(GEO.sph, brass, 0.11, 0.11, 0.11, leafW - 0.16, handleY, -0.1);
    b.mesh(pivot);
    pivots.push({ pivot, base, s });
  }
  const doorPos = l.pt(u, 0, dist);
  const maxAngle = o.maxAngle ?? 1.92; // ~110°: despeja el hueco sin pegar a muebles
  const door = {
    pivot: pivots[0].pivot,
    pivots: pivots.map((p) => p.pivot),
    position: { x: doorPos[0], z: doorPos[2] },
    width: w, height: h,
    isOpen: false, openAmount: 0,
    locked: !!o.locked,
    name: o.name || 'puerta',
    setOpen(t) {
      const tt = door.locked ? 0 : clamp(t ?? 0, 0, 1);
      door.openAmount = tt;
      door.isOpen = tt >= 0.5;
      for (const p of pivots) p.pivot.rotation.y = p.base + p.s * tt * maxAngle;
      return door.isOpen;
    },
  };
  if (o.number !== undefined) {
    l.texPlane(signTex(String(o.number), 0x33475c, 0xf2e3c6, 2.2), 0.52, 0.24, u + w / 2 + 0.55, baseY + 1.85, dist + 0.04, { fallback: 0x33475c });
  }
  if (o.lantern) {
    for (const s of [-1, 1]) {
      const lx = u + s * (w / 2 + 0.55);
      l.box(0x2e343b, 0.2, 0.34, 0.2, lx, baseY + 2.35, dist + 0.16, {});
      l.glowBox(0xffd98a, 0.14, 0.24, 0.14, lx, baseY + 2.35, dist + 0.16, {});
      l.cone(0x2e343b, 0.34, 0.16, lx, baseY + 2.6, dist + 0.16, {});
    }
  }
  return door;
}

// Barandilla entre dos puntos del marco local l (x,z), base en y.
function addRailing(l, x1, z1, x2, z2, y, height, color, o = {}) {
  const dx = x2 - x1, dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  if (len < 0.05) return;
  const yaw = Math.atan2(-dz, dx);
  const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
  l.box(color, len, 0.07, 0.09, mx, y + height, mz, { ry: yaw });
  l.box(color, len, 0.05, 0.06, mx, y + 0.12, mz, { ry: yaw });
  const n = Math.max(2, Math.round(len / (o.spacing ?? 0.58)));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    l.cyl(color, o.postDia ?? 0.045, height, x1 + dx * t, y + height / 2, z1 + dz * t, {});
  }
  for (const [px, pz] of [[x1, z1], [x2, z2]]) {
    l.box(color, 0.11, height + 0.08, 0.11, px, y + height / 2, pz, {});
    l.sph(color, 0.13, 0.13, 0.13, px, y + height + 0.08, pz, {});
  }
}
function addSteps(l, cx, zFront, width, count, color, o = {}) {
  const dir = o.dir ?? 1; // +1 desciende hacia +Z local
  for (let i = 0; i < count; i++) {
    const topY = (o.topY ?? 0.45) - i * 0.15;
    l.box(shade(color, 1 - i * 0.04), width, topY, 0.34, cx, topY / 2, zFront + dir * (i * 0.32 + 0.17), { shadow: 'both' });
  }
}
function addPlant(l, x, z, scale = 1, o = {}) {
  const r = o.rng || rngFrom(Math.floor(x * 131 + z * 17 + scale * 100));
  const y = o.y ?? 0;
  if (o.pot !== false) {
    l.cyl(o.potColor ?? 0xa85a44, 0.52 * scale, 0.5 * scale, x, y + 0.25 * scale, z, { dz: 0.52 * scale });
    l.torus(shade(o.potColor ?? 0xa85a44, 1.15), 0.54 * scale, x, y + 0.5 * scale, z, { rx: Math.PI / 2 });
    l.cyl(0x4a3626, 0.46 * scale, 0.06, x, y + 0.5 * scale, z, {});
  }
  const baseY = y + (o.pot === false ? 0 : 0.5 * scale);
  for (let i = 0; i < 3; i++) {
    const a = r() * Math.PI * 2;
    l.cyl(0x4a6b3a, 0.05 * scale, 0.7 * scale, x + Math.cos(a) * 0.12 * scale, baseY + 0.32 * scale,
      z + Math.sin(a) * 0.12 * scale, { rx: Math.sin(a) * 0.4, rz: Math.cos(a) * 0.4 });
  }
  const greens = [0x3f7d34, 0x4d8f3f, 0x35702c, 0x5aa047];
  const blobs = o.blobs ?? 4;
  for (let i = 0; i < blobs; i++) {
    const a = (i / blobs) * Math.PI * 2 + r();
    const rr = i === 0 ? 0 : 0.3 * scale;
    l.sph(shade(pick(r, greens), rand(r, 0.85, 1.2)), rand(r, 0.55, 0.85) * scale, rand(r, 0.5, 0.75) * scale,
      rand(r, 0.55, 0.85) * scale, x + Math.cos(a) * rr, baseY + (0.72 + (i === 0 ? 0.34 : r() * 0.2)) * scale,
      z + Math.sin(a) * rr, {});
  }
  if (o.flowers) {
    for (let i = 0; i < 5; i++) {
      const a = r() * Math.PI * 2;
      l.sph(pick(r, [0xe86a92, 0xf7c948, 0xffffff, 0xff8a5c]), 0.13 * scale, 0.13 * scale, 0.13 * scale,
        x + Math.cos(a) * 0.42 * scale, baseY + rand(r, 0.7, 1.15) * scale, z + Math.sin(a) * 0.42 * scale, {});
    }
  }
}
function addHedge(l, x, z, w, d, h, r) {
  l.box(0x35702c, w, h * 0.72, d, x, h * 0.36, z, { shadow: 'both' });
  const n = Math.max(3, Math.round(Math.max(w, d) / 1.15));
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const hx = w >= d ? x - w / 2 + w * t : x + rand(r, -0.14, 0.14);
    const hz = w >= d ? z + rand(r, -0.14, 0.14) : z - d / 2 + d * t;
    l.sph(shade(pick(r, [0x3f7d34, 0x4d8f3f, 0x35702c]), rand(r, 0.85, 1.18)),
      rand(r, 0.8, 1.15), h * rand(r, 0.75, 1), rand(r, 0.8, 1.15), hx, h * 0.78, hz, {});
  }
}
function addPendant(l, x, z, ceilY, drop, color, o = {}) {
  l.cyl(0x3a3f46, 0.16, 0.07, x, ceilY - 0.035, z, {});
  l.cyl(0x3a3f46, 0.03, drop, x, ceilY - drop / 2, z, {});
  const sy = ceilY - drop;
  if (o.globe) {
    l.glowSph(0xffe9bb, 0.42, 0.42, 0.42, x, sy - 0.14, z, {});
    l.cyl(0xc9a86a, 0.12, 0.12, x, sy + 0.1, z, {});
  } else {
    l.cone(color, 0.62, 0.4, x, sy - 0.1, z, {});
    l.glowCyl(0xffdf9e, 0.4, 0.07, x, sy - 0.28, z, {});
    l.glowSph(0xfff2cf, 0.17, 0.17, 0.17, x, sy - 0.36, z, {});
  }
}
function addTableLamp(l, x, y, z, color) {
  l.cyl(0x8a8f96, 0.3, 0.05, x, y + 0.025, z, {});
  l.cyl(0x8a8f96, 0.045, 0.42, x, y + 0.26, z, {});
  l.cone(color, 0.46, 0.36, x, y + 0.6, z, {});
  l.glowCyl(0xffe2a8, 0.3, 0.05, x, y + 0.45, z, {});
}
function addFloorLamp(l, x, z, color) {
  l.cyl(0x3a3f46, 0.42, 0.05, x, 0.025, z, {});
  l.cyl(0x3a3f46, 0.05, 1.55, x, 0.8, z, {});
  l.cone(color, 0.58, 0.46, x, 1.78, z, {});
  l.glowCyl(0xffe2a8, 0.38, 0.06, x, 1.6, z, {});
  l.glowSph(0xfff2cf, 0.16, 0.16, 0.16, x, 1.56, z, {});
}
function addArt(l, x, y, z, w, h, variant, o = {}) {
  const s = l.sub(x, 0, z, o.ry || 0);
  s.box(o.frame ?? 0x5a4030, w + 0.1, h + 0.1, 0.06, 0, y, 0, {});
  s.texPlane(artTex(variant), w, h, 0, y, 0.04, { fallback: 0x9fc6dd });
  s.box(0xffffff, w + 0.02, 0.035, 0.065, 0, y + h / 2 + 0.03, 0, {}); // paspartú superior
}
function addMirror(l, x, y, z, w, h, o = {}) {
  const s = l.sub(x, 0, z, o.ry || 0);
  s.box(o.frame ?? 0xc9a86a, w + 0.1, h + 0.1, 0.06, 0, y, 0, {});
  s.plane(0xcfe6ef, w, h, 0, y, 0.04, {});
  s.glassPlane(0xffffff, w * 0.34, h * 0.92, -w * 0.2, y, 0.055, { rz: 0.35 });
}
function addClock(l, x, y, z, o = {}) {
  const s = l.sub(x, 0, z, o.ry || 0);
  s.cyl(0x3a3f46, 0.62, 0.07, 0, y, 0, { rx: Math.PI / 2 });
  s.cyl(0xf8f6f0, 0.54, 0.08, 0, y, 0.005, { rx: Math.PI / 2 });
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2;
    s.box(0x3a3f46, 0.035, i % 3 ? 0.06 : 0.1, 0.02, Math.sin(a) * 0.22, y + Math.cos(a) * 0.22, 0.05, { rz: -a });
  }
  s.box(0x22262b, 0.045, 0.17, 0.02, 0.05, y + 0.045, 0.055, { rz: -1.15 });
  s.box(0x22262b, 0.035, 0.24, 0.02, -0.035, y + 0.1, 0.055, { rz: 0.35 });
  s.sph(0xd23b3b, 0.06, 0.06, 0.06, 0, y, 0.06, {});
}
function addRug(l, x, z, w, d, variant, o = {}) {
  const y = o.y ?? 0.035;
  if (d > w * 1.8 || w > d * 1.8) { // pasillera: patrón repetido, no estirado
    const p = l.pt(x, y, z);
    uvPlane(l.b, rugTex(variant), w, d, Math.max(1, Math.round(w / 1.6)), Math.max(1, Math.round(d / 1.2)),
      p[0], p[1], p[2], { rx: -Math.PI / 2, ry: l.ry + (o.ry || 0), fallback: 0x8c3b3b });
  } else {
    l.texPlane(rugTex(variant), w, d, x, y, z, { rx: -Math.PI / 2, ry: o.ry || 0, fallback: 0x8c3b3b });
  }
  l.box(0x000000, w, 0.012, d, x, (o.y ?? 0.035) - 0.014, z, { ry: o.ry || 0 });
}

// ------------------------------------------------------------- mobiliario
function addChair(l, x, z, ry, color, o = {}) {
  const s = l.sub(x, 0, z, ry);
  const wood = o.wood ?? 0x7a5236;
  s.box(color, 0.52, 0.09, 0.5, 0, 0.47, 0, {}); // asiento acolchado
  s.box(wood, 0.54, 0.05, 0.52, 0, 0.42, 0, {});
  for (const [lx, lz] of [[-0.22, -0.21], [0.22, -0.21], [-0.22, 0.21], [0.22, 0.21]]) {
    s.cyl(wood, 0.055, 0.44, lx, 0.22, lz, {});
  }
  for (const lx of [-0.22, 0.22]) s.box(wood, 0.06, 0.62, 0.06, lx, 0.78, -0.24, { rx: -0.08 });
  s.box(color, 0.5, 0.34, 0.08, 0, 0.88, -0.27, { rx: -0.08 }); // respaldo
  s.box(shade(color, 1.1), 0.42, 0.24, 0.04, 0, 0.88, -0.225, { rx: -0.08 });
  if (o.arms) for (const lx of [-0.3, 0.3]) {
    s.box(wood, 0.07, 0.06, 0.46, lx, 0.68, 0, {});
    s.box(wood, 0.06, 0.22, 0.06, lx, 0.56, 0.18, {});
  }
}
function addSofa(l, x, z, ry, width, color, o = {}) {
  const s = l.sub(x, 0, z, ry);
  const d = 1.05;
  s.box(shade(color, 0.92), width, 0.42, d, 0, 0.34, 0, { shadow: 'both' }); // base
  s.box(color, width, 0.72, 0.26, 0, 0.82, -d / 2 + 0.13, { shadow: 'both' }); // respaldo
  for (const sx of [-1, 1]) {
    s.box(color, 0.3, 0.34, d, sx * (width / 2 - 0.15), 0.72, 0, { shadow: 'both' }); // brazos
    s.box(shade(color, 1.08), 0.32, 0.09, d * 0.92, sx * (width / 2 - 0.15), 0.93, 0, {});
  }
  const seats = Math.max(2, Math.round(width / 0.95));
  const seatW = (width - 0.62) / seats;
  for (let i = 0; i < seats; i++) {
    const cx = -((seats - 1) * seatW) / 2 + i * seatW;
    s.box(shade(color, 1.07), seatW - 0.06, 0.2, d - 0.38, cx, 0.62, 0.1, { rx: 0.04 });
    s.box(shade(color, 1.03), seatW - 0.07, 0.52, 0.18, cx, 0.92, -d / 2 + 0.34, { rx: -0.14 });
    s.box(shade(color, 0.8), seatW - 0.06, 0.025, 0.03, cx, 0.73, d / 2 - 0.16, {}); // costura
  }
  const r = o.rng || rngFrom(Math.floor(x * 57 + z * 91));
  const pillowCols = o.pillows ?? [0xf7c948, 0xe86a92, 0x18b8c9, 0xf2f2f2];
  for (let i = 0; i < Math.min(3, seats); i++) {
    const px = -width / 2 + 0.62 + i * (width - 1.24) / Math.max(1, Math.min(3, seats) - 1 || 1);
    s.box(pick(r, pillowCols), 0.46, 0.46, 0.16, px, 0.88, -d / 2 + 0.48,
      { rx: -0.22, rz: rand(r, -0.18, 0.18), ry: rand(r, -0.15, 0.15) });
  }
  // manta sobre un brazo
  const blanket = pick(r, [0xd2695a, 0x5a8ab0, 0xe8c87a]);
  s.box(blanket, 0.4, 0.06, 0.85, width / 2 - 0.15, 1.0, 0.05, {});
  s.box(blanket, 0.05, 0.52, 0.85, width / 2 + 0.02, 0.74, 0.05, {});
  s.box(shade(blanket, 1.15), 0.4, 0.065, 0.14, width / 2 - 0.15, 1.005, 0.42, {});
  for (const [lx, lz] of [[-width / 2 + 0.18, -d / 2 + 0.15], [width / 2 - 0.18, -d / 2 + 0.15],
    [-width / 2 + 0.18, d / 2 - 0.15], [width / 2 - 0.18, d / 2 - 0.15]]) {
    s.cyl(0x4a3626, 0.09, 0.16, lx, 0.08, lz, {});
  }
  return { w: width, d };
}
function addArmchair(l, x, z, ry, color, o = {}) {
  const s = l.sub(x, 0, z, ry);
  s.box(shade(color, 0.92), 0.98, 0.4, 0.95, 0, 0.34, 0, { shadow: 'both' });
  s.box(color, 0.98, 0.78, 0.24, 0, 0.86, -0.36, { rx: -0.1, shadow: 'both' });
  for (const sx of [-1, 1]) s.box(color, 0.24, 0.3, 0.95, sx * 0.37, 0.7, 0, {});
  s.box(shade(color, 1.08), 0.56, 0.19, 0.62, 0, 0.6, 0.08, {});
  s.box(o.pillow ?? 0xf7c948, 0.4, 0.4, 0.14, 0.08, 0.84, -0.2, { rx: -0.2, rz: 0.14 });
  s.box(0x7a5236, 0.7, 0.07, 0.5, 0, 0.3, 0.72, {}); // reposapiés
  s.box(shade(color, 1.05), 0.66, 0.13, 0.46, 0, 0.4, 0.72, {});
  for (const [lx, lz] of [[-0.4, -0.38], [0.4, -0.38], [-0.4, 0.38], [0.4, 0.38]]) s.cyl(0x4a3626, 0.08, 0.16, lx, 0.08, lz, {});
}
function addTable(l, x, z, ry, w, d, o = {}) {
  const s = l.sub(x, 0, z, ry);
  const wood = o.wood ?? 0x8a623e, topY = o.height ?? 0.76;
  if (o.round) {
    s.cyl(wood, w, 0.07, 0, topY, 0, { shadow: 'both' });
    s.cyl(shade(wood, 0.8), 0.16, topY - 0.05, 0, (topY - 0.05) / 2, 0, {});
    s.cyl(shade(wood, 0.8), w * 0.52, 0.06, 0, 0.03, 0, {});
    s.torus(shade(wood, 1.15), w * 0.97, 0, topY + 0.02, 0, { rx: Math.PI / 2 });
  } else {
    s.box(wood, w, 0.08, d, 0, topY, 0, { shadow: 'both' });
    s.box(shade(wood, 1.12), w * 0.96, 0.025, d * 0.92, 0, topY + 0.05, 0, {});
    s.box(shade(wood, 0.82), w - 0.24, 0.12, d - 0.24, 0, topY - 0.1, 0, {}); // faldón
    for (const [lx, lz] of [[-w / 2 + 0.14, -d / 2 + 0.14], [w / 2 - 0.14, -d / 2 + 0.14],
      [-w / 2 + 0.14, d / 2 - 0.14], [w / 2 - 0.14, d / 2 - 0.14]]) {
      s.box(shade(wood, 0.85), 0.1, topY - 0.04, 0.1, lx, (topY - 0.04) / 2, lz, {});
    }
    if (o.shelf) s.box(shade(wood, 0.9), w - 0.3, 0.05, d - 0.3, 0, 0.22, 0, {});
  }
  return topY + 0.06;
}
function addBooks(l, x, y, z, length, r, o = {}) {
  // fila de libros/productos de colores sobre una balda (marco local l, eje X)
  let cx = x - length / 2;
  const cols = o.colors ?? [0xd23b3b, 0x2b6fd2, 0xf7c948, 0x3fae5a, 0xff7a1a, 0x8a4fd2, 0x18b8c9, 0xe86a92, 0xf2f2f2, 0x7a5236];
  while (cx < x + length / 2 - 0.08) {
    if (r() < 0.08) { cx += 0.14; continue; } // hueco
    const bw = rand(r, 0.06, 0.13), bh = rand(r, 0.24, 0.38) * (o.scale ?? 1);
    const lean = r() < 0.06 ? 0.16 : 0;
    l.box(pick(r, cols), bw, bh, o.depth ?? 0.24, cx + bw / 2, y + bh / 2, z, { rz: lean });
    cx += bw + 0.012;
  }
}
function addBookshelf(l, x, z, ry, w, h, r, o = {}) {
  if (w > 6.5) o = { ...o, textureOnly: true };
  const s = l.sub(x, 0, z, ry);
  const wood = o.wood ?? 0x6b4a30, d = 0.42;
  s.box(shade(wood, 0.85), w, h, 0.06, 0, h / 2, -d / 2 + 0.03, { shadow: 'both' }); // fondo
  for (const sx of [-1, 1]) s.box(wood, 0.07, h, d, sx * (w / 2 - 0.035), h / 2, 0, { shadow: 'both' });
  s.box(wood, w + 0.12, 0.09, d + 0.1, 0, h + 0.045, 0, {}); // cornisa
  s.box(wood, w, 0.16, d, 0, 0.08, 0, {}); // zócalo
  const shelves = Math.max(2, Math.floor(h / 0.62));
  for (let i = 0; i < shelves; i++) {
    const y = 0.18 + i * (h - 0.3) / shelves;
    s.box(wood, w - 0.1, 0.055, d - 0.04, 0, y, 0, {});
    if (o.textureOnly) {
      s.texPlane(shelfTex('books'), w - 0.16, (h - 0.3) / shelves - 0.06, 0, y + (h - 0.3) / shelves / 2, -d / 2 + 0.1,
        { fallback: 0x5a4030 });
    } else if (i % 3 === 2 && w > 1.6) {
      addBooks(s, -w / 4, y + 0.03, 0.02, w / 2 - 0.2, r);
      addPlant(s, w / 4 + 0.1, 0.02, 0.62, { y: y + 0.03, rng: r });
      s.box(0xc98f4e, 0.34, 0.26, 0.28, w / 2 - 0.34, y + 0.16, 0.02, { ry: 0.2 }); // caja
    } else {
      addBooks(s, 0, y + 0.03, 0.02, w - 0.3, r);
    }
  }
  return { w, d };
}
function addTV(l, x, z, ry, w, variant, o = {}) {
  const s = l.sub(x, 0, z, ry);
  if (o.stand !== false) {
    const wood = o.wood ?? 0x5a4632;
    s.box(wood, w + 0.5, 0.52, 0.5, 0, 0.34, 0, { shadow: 'both' }); // mueble TV
    s.box(shade(wood, 1.15), w + 0.58, 0.06, 0.56, 0, 0.63, 0, {});
    for (const sx of [-1, 1]) {
      s.box(shade(wood, 0.8), (w + 0.4) / 2 - 0.06, 0.4, 0.03, sx * (w + 0.44) / 4, 0.34, 0.26, {});
      s.cyl(0xc9a86a, 0.035, 0.3, sx * 0.14, 0.34, 0.29, { rz: Math.PI / 2 });
    }
    for (const [lx, lz] of [[-w / 2, -0.18], [w / 2, -0.18], [-w / 2, 0.18], [w / 2, 0.18]]) {
      s.cyl(0x3a2c1e, 0.07, 0.1, lx, 0.05, lz, {});
    }
    s.box(0x22262b, 0.9, 0.09, 0.16, 0, 0.72, 0.12, {}); // barra de sonido
    s.glowBox(0x51e07a, 0.05, 0.03, 0.02, 0.38, 0.72, 0.21, {});
  }
  const ty = o.y ?? 1.42;
  s.box(0x14181d, w + 0.09, w * 0.5625 + 0.09, 0.07, 0, ty, o.stand === false ? 0 : -0.08, { shadow: 'both' });
  s.texPlane(tvTex(variant), w, w * 0.5625, 0, ty, (o.stand === false ? 0 : -0.08) + 0.045,
    { glow: true, fallback: 0x2f9fd8 });
  s.glowBox(0xff5252, 0.045, 0.03, 0.02, w / 2 - 0.1, ty - w * 0.28 - 0.02, (o.stand === false ? 0 : -0.08) + 0.045, {});
  if (o.stand !== false) {
    s.box(0x22262b, 0.5, 0.05, 0.34, 0, 0.69, -0.08, {});
    s.box(0x22262b, 0.12, ty - w * 0.28 - 0.72, 0.08, 0, (ty - w * 0.28 + 0.72) / 2, -0.12, {});
  }
}
function addShelfUnit(l, x, z, ry, w, h, r, o = {}) {
  // estantería comercial con productos (o textura si detail bajo)
  const s = l.sub(x, 0, z, ry);
  const frame = o.frame ?? 0xe8ecf0, d = o.depth ?? 0.62;
  s.box(shade(frame, 0.82), w, h, 0.07, 0, h / 2, -d / 2 + 0.035, { shadow: 'both' });
  for (const sx of [-1, 1]) s.box(frame, 0.08, h, d, sx * (w / 2 - 0.04), h / 2, 0, { shadow: 'both' });
  s.box(o.accent ?? 0xd23b3b, w + 0.06, 0.3, d + 0.06, 0, h + 0.12, 0, {}); // copete
  if (o.label) s.texPlane(signTex(o.label, o.accent ?? 0xd23b3b, 0xffffff, 12), Math.min(w * 0.8, 3.4), 0.26, 0, h + 0.12, d / 2 + 0.045, { fallback: 0xd23b3b });
  s.box(shade(frame, 0.7), w, 0.18, d, 0, 0.09, 0, {});
  const rows = Math.max(3, Math.floor(h / 0.55));
  const cols = [0xd23b3b, 0x2b6fd2, 0xf7c948, 0x3fae5a, 0xff7a1a, 0x8a4fd2, 0x18b8c9, 0xe86a92, 0xf2f2f2];
  for (let i = 0; i < rows; i++) {
    const y = 0.22 + i * (h - 0.35) / rows;
    s.box(frame, w - 0.08, 0.05, d - 0.05, 0, y, 0.01, {});
    s.box(0xf7c948, w - 0.12, 0.07, 0.03, 0, y - 0.045, d / 2 - 0.01, {}); // tira de precios
    if (o.textureOnly) {
      s.texPlane(shelfTex('products'), w - 0.18, (h - 0.35) / rows - 0.05, 0, y + (h - 0.35) / rows / 2, -d / 2 + 0.12,
        { fallback: 0xd8dde2 });
    } else {
      // fondo texturizado de productos + fila frontal geométrica espaciada
      s.texPlane(shelfTex('products'), w - 0.18, (h - 0.35) / rows - 0.05, 0,
        y + (h - 0.35) / rows / 2, -d / 2 + 0.12, { fallback: 0xd8dde2 });
      let cx = -w / 2 + 0.3;
      while (cx < w / 2 - 0.45) {
        const pw = rand(r, 0.4, 0.68), ph = rand(r, 0.3, 0.46);
        const colr = pick(r, cols);
        if (r() < 0.22) { // botellas
          const n = 3;
          for (let k = 0; k < n; k++) {
            const bx = cx + 0.1 + k * 0.19;
            s.cyl(colr, 0.15, ph, bx, y + 0.025 + ph / 2, 0.1, {});
            s.cyl(shade(colr, 0.65), 0.07, 0.1, bx, y + 0.07 + ph, 0.1, {});
          }
        } else { // cajas de producto con etiqueta
          s.box(colr, pw, ph, 0.36, cx + pw / 2, y + 0.025 + ph / 2, 0.07, {});
          s.box(0xffffff, pw * 0.7, ph * 0.42, 0.02, cx + pw / 2, y + 0.025 + ph * 0.55, 0.26, {});
          if (r() < 0.35) s.box(shade(colr, 1.1), pw * 0.9, ph * 0.78, 0.32, cx + pw / 2, y + 0.05 + ph * 1.3, 0.05, {});
        }
        cx += pw + rand(r, 0.22, 0.5);
      }
    }
  }
  return { w, d };
}
function addCounter(l, x, z, ry, w, o = {}) {
  const s = l.sub(x, 0, z, ry);
  const body = o.color ?? 0x4a5a6b, d = o.depth ?? 0.85, h = o.height ?? 1.08;
  s.box(body, w, h - 0.08, d, 0, (h - 0.08) / 2 + 0.04, 0, { shadow: 'both' });
  s.texBox(marbleTex(), w + 0.14, 0.09, d + 0.14, 0, h + 0.0, 0, { fallback: 0xeceae6 });
  s.box(shade(body, 0.72), w, 0.12, d + 0.02, 0, 0.06, 0, {}); // zócalo
  const panels = Math.max(2, Math.round(w / 1.1));
  for (let i = 0; i < panels; i++) {
    const px = -w / 2 + (i + 0.5) * w / panels;
    s.box(shade(body, 1.14), w / panels - 0.16, h - 0.42, 0.035, px, h / 2, d / 2 + 0.012, {});
    s.box(o.accent ?? 0xf7c948, w / panels - 0.3, 0.06, 0.04, px, h - 0.26, d / 2 + 0.015, {});
  }
  if (o.register) {
    const rx = o.registerX ?? w / 2 - 0.65;
    s.box(0x2e343b, 0.52, 0.34, 0.46, rx, h + 0.22, -0.08, {}); // caja registradora
    s.box(0x454e59, 0.46, 0.06, 0.36, rx, h + 0.42, -0.08, { rx: -0.18 });
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
      s.box(0xd8dde2, 0.07, 0.02, 0.07, rx - 0.15 + i * 0.1, h + 0.455 - j * 0.012, -0.16 + j * 0.1, { rx: -0.18 });
    }
    s.box(0x14181d, 0.56, 0.4, 0.05, rx, h + 0.78, -0.3, { rx: -0.1 }); // pantalla
    s.glowPlane(0x9fe8c9, 0.48, 0.32, rx, h + 0.78, -0.27, { rx: -0.1 });
    s.cyl(0x2e343b, 0.07, 0.3, rx, h + 0.55, -0.3, {});
    s.box(0xf2f2f2, 0.16, 0.22, 0.02, rx + 0.42, h + 0.3, -0.05, { rx: 0.3 }); // recibo
    s.box(0x22262b, 0.3, 0.05, 0.22, rx - 0.62, h + 0.07, 0.1, {}); // datáfono
    s.glowPlane(0x51e07a, 0.2, 0.12, rx - 0.62, h + 0.1, 0.1, { rx: -Math.PI / 2 + 0.25 });
  }
  return { w, d };
}
function addStool(l, x, z, color) {
  l.cyl(color, 0.44, 0.09, x, 0.78, z, {});
  l.cyl(shade(color, 0.85), 0.4, 0.06, x, 0.72, z, {});
  l.cyl(0x8a8f96, 0.07, 0.68, x, 0.38, z, {});
  l.torus(0x8a8f96, 0.42, x, 0.24, z, { rx: Math.PI / 2 });
  l.cyl(0x596068, 0.46, 0.05, x, 0.025, z, {});
}

// ==================================================================== TORRE
export function createTower(opts = {}) {
  const r = rngFrom(opts.seed ?? 1234);
  const width = opts.width ?? 34, depth = opts.depth ?? 34;
  const floors = Math.max(4, Math.round(opts.floors ?? (opts.height ? opts.height / 3.4 : 14)));
  const height = opts.height ?? floors * 3.4;
  const color = opts.color ?? 0xb8c4ce;
  const variant = Math.floor(r() * 3); // 0 cristal, 1 balcones, 2 clásico
  const group = new THREE.Group();
  const doors = [];
  const windows = makeWindowRegistry(group);
  const b = new Batch();
  const l = new L(b);
  const lobbyH = 4.4;
  const accent = pick(r, [0x2b6fd2, 0xc98f4e, 0x3fae8a, 0x8a4fd2, 0xd2695a]);
  const trim = shade(color, 1.18), dark = shade(color, 0.66);

  // plaza, jardineras, bolardos
  floorPlane(b, concreteTex(), width + 16, depth + 16, 0, 0, 0.03, 7, { fallback: 0xa8adb2 });
  floorPlane(b, tileTex('plazaTile', 0x9aa4ae, '#6d757e', 6), width + 6, 7, 0, depth / 2 + 4.4, 0.055, 3.4, { fallback: 0x9aa4ae });
  for (const sx of [-1, 1]) {
    const px = sx * (width / 2 - 3.4);
    l.box(0x8b939c, 5.6, 0.72, 1.7, px, 0.36, depth / 2 + 3.4, { shadow: 'both' });
    l.box(0x4a3626, 5.3, 0.1, 1.45, px, 0.74, depth / 2 + 3.4, {});
    addHedge(l, px, depth / 2 + 3.4, 5.2, 1.3, 1.05, r);
    addPlant(l, sx * (width / 2 + 2.6), depth / 2 + 3.2, 1.25, { rng: r, flowers: true });
    // banco de plaza
    const bx = sx * (width / 2 - 8.5);
    for (let i = 0; i < 4; i++) l.box(0x8a623e, 2.6, 0.07, 0.16, bx, 0.52, depth / 2 + 5.6 + i * 0.2, {});
    for (let i = 0; i < 3; i++) l.box(0x8a623e, 2.6, 0.16, 0.06, bx, 0.78 + i * 0.24, depth / 2 + 6.32, { rx: -0.16 });
    for (const lx of [-1.05, 1.05]) l.box(0x3a3f46, 0.12, 0.52, 0.72, bx + lx, 0.26, depth / 2 + 5.92, {});
  }
  for (let i = -3; i <= 3; i++) {
    if (!i) continue;
    l.cyl(0x596068, 0.24, 0.85, i * 2.6, 0.43, depth / 2 + 7.6, {});
    l.glowCyl(0xffd98a, 0.25, 0.09, i * 2.6, 0.72, depth / 2 + 7.6, {});
    l.sph(0x596068, 0.26, 0.18, 0.26, i * 2.6, 0.9, depth / 2 + 7.6, {});
  }

  // núcleo superior + fachadas texturizadas en las 4 caras
  const bodyH = height - lobbyH;
  l.box(dark, width - 0.5, bodyH, depth - 0.5, 0, lobbyH + bodyH / 2, 0, { shadow: 'both' });
  const facade = facadeTextures(color, variant);
  let facadeMat = null;
  if (facade) {
    facadeMat = new THREE.MeshStandardMaterial({
      map: facade.map, emissive: 0xffc37a, emissiveMap: facade.emissive, emissiveIntensity: 0.85,
      roughness: 0.62, metalness: 0.08,
    });
  }
  const colsF = Math.max(4, Math.round(width / 3.4)), colsS = Math.max(4, Math.round(depth / 3.4));
  const rows = Math.max(2, floors - 1);
  const faces = [
    { w: width, x: 0, z: depth / 2 + 0.02, ry: 0, cols: colsF },
    { w: width, x: 0, z: -depth / 2 - 0.02, ry: Math.PI, cols: colsF },
    { w: depth, x: width / 2 + 0.02, z: 0, ry: Math.PI / 2, cols: colsS },
    { w: depth, x: -width / 2 - 0.02, z: 0, ry: -Math.PI / 2, cols: colsS },
  ];
  for (const f of faces) {
    uvPlane(b, facade ? facade.map : null, f.w, bodyH, f.cols / 4, rows / 6,
      f.x, lobbyH + bodyH / 2, f.z, { ry: f.ry, material: facadeMat, fallback: color });
  }
  // pilastras de esquina y bandas entre pisos
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    l.box(trim, 0.85, bodyH, 0.85, sx * (width / 2 - 0.1), lobbyH + bodyH / 2, sz * (depth / 2 - 0.1), { shadow: 'both' });
    l.box(dark, 1.05, 0.5, 1.05, sx * (width / 2 - 0.1), lobbyH + 0.25, sz * (depth / 2 - 0.1), {});
  }
  const floorH = bodyH / rows;
  for (let i = 1; i < rows; i++) {
    const y = lobbyH + i * floorH;
    l.box(trim, width + 0.24, 0.2, 0.24, 0, y, depth / 2 + 0.06, {});
    l.box(trim, width + 0.24, 0.2, 0.24, 0, y, -depth / 2 - 0.06, {});
    l.box(trim, 0.24, 0.2, depth + 0.24, width / 2 + 0.06, y, 0, {});
    l.box(trim, 0.24, 0.2, depth + 0.24, -width / 2 - 0.06, y, 0, {});
  }
  // balcones acristalados (variante residencial)
  if (variant === 1) {
    for (let i = 1; i < rows; i += 2) {
      const y = lobbyH + i * floorH + 0.12;
      for (let cix = 0; cix < colsF; cix += 2) {
        const bx = -width / 2 + (cix + 0.5) * width / colsF;
        if (r() < 0.22) continue;
        l.box(trim, 3.0, 0.22, 1.5, bx, y, depth / 2 + 0.78, { shadow: 'both' });
        l.glassBox(0xa8d4e8, 3.0, 0.95, 0.07, bx, y + 0.58, depth / 2 + 1.5, {});
        l.glassBox(0xa8d4e8, 0.07, 0.95, 1.44, bx - 1.48, y + 0.58, depth / 2 + 0.78, {});
        l.glassBox(0xa8d4e8, 0.07, 0.95, 1.44, bx + 1.48, y + 0.58, depth / 2 + 0.78, {});
        l.box(0x8a8f96, 3.06, 0.07, 0.1, bx, y + 1.08, depth / 2 + 1.5, {});
        if (r() < 0.55) addPlant(l, bx + rand(r, -1, 1), depth / 2 + 1.15, 0.72, { y: y + 0.11, rng: r, flowers: r() < 0.5 });
        if (r() < 0.4) { // silla + mesita
          l.box(0xf2f2f2, 0.55, 0.07, 0.55, bx - 0.85, y + 0.5, depth / 2 + 0.85, {});
          l.box(0xf2f2f2, 0.55, 0.6, 0.07, bx - 0.85, y + 0.82, depth / 2 + 0.6, { rx: -0.14 });
          l.cyl(0x8a623e, 0.5, 0.06, bx + 0.75, y + 0.62, depth / 2 + 0.9, {});
          l.cyl(0x596068, 0.07, 0.5, bx + 0.75, y + 0.36, depth / 2 + 0.9, {});
        }
      }
    }
  }
  if (variant === 2) { // toldos/AC geométricos en fachada clásica
    for (let i = 0; i < Math.round(rows * 1.6); i++) {
      const side = r() < 0.6 ? 1 : -1;
      const ax = rand(r, -width / 2 + 3, width / 2 - 3);
      const ay = lobbyH + rand(r, 1.5, bodyH - 1.5);
      l.box(0xc9ced4, 0.95, 0.7, 0.5, ax, ay, side * (depth / 2 + 0.28), { shadow: 'both' });
      l.cyl(0x596068, 0.5, 0.06, ax, ay, side * (depth / 2 + 0.54), { rx: Math.PI / 2 });
      l.torus(0x9aa1a9, 0.52, ax, ay, side * (depth / 2 + 0.55), {});
    }
  }

  // cornisa, pretil y azotea equipada
  l.box(trim, width + 1.1, 0.55, depth + 1.1, 0, height + 0.2, 0, { shadow: 'both' });
  l.box(dark, width + 0.55, 0.4, depth + 0.55, 0, height + 0.62, 0, { shadow: 'both' });
  l.box(accent, width + 1.16, 0.16, depth + 1.16, 0, height - 0.32, 0, {});
  floorPlane(b, gravelTex(), width - 0.6, depth - 0.6, 0, 0, height + 0.84, 5, { fallback: 0x6d6a66 });
  for (const [px, pz, pw, pd] of [[0, depth / 2 - 0.25, width, 0.5], [0, -depth / 2 + 0.25, width, 0.5],
    [width / 2 - 0.25, 0, 0.5, depth], [-width / 2 + 0.25, 0, 0.5, depth]]) {
    l.box(shade(color, 0.92), pw, 1.0, pd, px, height + 1.3, pz, { shadow: 'both' });
    l.box(trim, pw === width ? pw + 0.16 : 0.66, 0.14, pd === depth ? pd + 0.16 : 0.66, px, height + 1.86, pz, {});
  }
  const roofY = height + 0.84;
  // caseta de ascensor
  const pentX = -width * 0.22, pentZ = -depth * 0.18;
  l.box(shade(color, 0.94), 7.5, 3.1, 6, pentX, roofY + 1.55, pentZ, { shadow: 'both' });
  l.box(dark, 8.1, 0.35, 6.6, pentX, roofY + 3.28, pentZ, { shadow: 'both' });
  l.box(0x596068, 1.3, 2.3, 0.12, pentX + 1.8, roofY + 1.15, pentZ + 3.04, {});
  l.glowBox(0xffd98a, 0.5, 0.12, 0.06, pentX + 1.8, roofY + 2.5, pentZ + 3.06, {});
  for (let i = 0; i < 4; i++) l.box(0x454e59, 1.7, 0.09, 0.06, pentX - 2.2, roofY + 1.4 + i * 0.34, pentZ + 3.04, { rx: 0.5 });
  // equipos AC con ventiladores y conductos
  for (let i = 0; i < 4; i++) {
    const ax = width * (0.08 + i * 0.13), az = -depth * 0.3 + (i % 2) * depth * 0.34;
    l.box(0xb9c0c8, 3.4, 1.7, 2.4, ax, roofY + 0.95, az, { shadow: 'both' });
    l.box(0x9aa1a9, 3.55, 0.16, 2.55, ax, roofY + 1.86, az, {});
    for (const fx of [-0.85, 0.85]) {
      l.cyl(0x3a4048, 1.25, 0.14, ax + fx, roofY + 1.98, az, {});
      l.torus(0x7d858f, 1.3, ax + fx, roofY + 2.06, az, { rx: Math.PI / 2 });
      for (let bl = 0; bl < 3; bl++) l.box(0x596068, 1.1, 0.04, 0.2, ax + fx, roofY + 2.05, az, { ry: bl * Math.PI / 3 });
    }
    l.cyl(0x9aa1a9, 0.42, 2.6, ax - 2.2, roofY + 0.55, az, { rz: Math.PI / 2 });
  }
  // respiraderos, tuberías, depósito de agua o paneles solares
  for (let i = 0; i < 3; i++) {
    const vx = -width * 0.38 + i * width * 0.14, vz = depth * 0.32;
    l.cyl(0xaab2ba, 0.55, 1.5, vx, roofY + 0.75, vz, {});
    l.cone(0x8b939c, 0.95, 0.55, vx, roofY + 1.78, vz, {});
  }
  if (r() < 0.55) {
    const tx = width * 0.3, tz = depth * 0.28;
    for (const [lx, lz] of [[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]]) {
      l.box(0x6b4a30, 0.24, 2.4, 0.24, tx + lx, roofY + 1.2, tz + lz, { shadow: 'both' });
    }
    l.cyl(0x9a6a4a, 4.4, 3.4, tx, roofY + 4.1, tz, { shadow: 'both' });
    for (let i = 0; i < 3; i++) l.torus(0x6b4a30, 4.46, tx, roofY + 2.9 + i * 1.2, tz, { rx: Math.PI / 2 });
    l.cone(0x7a4a38, 5.0, 1.7, tx, roofY + 6.65, tz, { shadow: 'both' });
    l.cyl(0x596068, 0.16, 3.2, tx + 2.35, roofY + 2.6, tz, {});
  } else {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
      const px = width * 0.14 + i * 4.4, pz = depth * 0.2 + j * 3.6;
      l.box(0x8a8f96, 3.9, 0.12, 2.7, px, roofY + 0.85, pz, { rx: -0.42, shadow: 'both' });
      l.texPlane(solarTex(), 3.7, 2.5, px, roofY + 0.93, pz - 0.06, { rx: -Math.PI / 2 - 0.42, fallback: 0x1b3f68 });
      l.box(0x596068, 0.14, 0.75, 0.14, px - 1.6, roofY + 0.38, pz + 0.9, {});
      l.box(0x596068, 0.14, 0.35, 0.14, px + 1.6, roofY + 0.18, pz - 0.9, {});
    }
  }
  // antena con baliza
  const antX = width * 0.4, antZ = -depth * 0.4;
  l.cyl(0x8a8f96, 0.14, 9.5, antX, roofY + 4.75, antZ, {});
  for (let i = 0; i < 4; i++) {
    const ay = roofY + 5.6 + i * 1.15, aw = 2.5 - i * 0.45;
    l.cyl(0x8a8f96, 0.06, aw, antX, ay, antZ, { rz: Math.PI / 2 });
    l.cyl(0x8a8f96, 0.06, aw * 0.8, antX, ay, antZ, { rx: Math.PI / 2 });
  }
  l.sph(0xd8dde2, 1.5, 1.5, 0.55, antX - 1.6, roofY + 2.6, antZ + 1.2, { rx: -0.7, ry: 0.6 }); // parabólica
  l.cyl(0x596068, 0.09, 1.8, antX - 1.6, roofY + 0.9, antZ + 1.2, {});
  l.glowSph(0xff4040, 0.34, 0.34, 0.34, antX, roofY + 9.65, antZ, {});

  // ---------- planta baja: lobby acristalado (no entrable) ----------
  const wallT = 0.4;
  // muros laterales/trasero de planta baja con ventanales
  addWall(b, Math.PI, width, lobbyH, depth / 2 - wallT / 2, [], shade(color, 0.96), { thick: wallT });
  addWall(b, Math.PI / 2, depth - wallT * 2, lobbyH, width / 2 - wallT / 2, [], shade(color, 0.96), { thick: wallT });
  addWall(b, -Math.PI / 2, depth - wallT * 2, lobbyH, width / 2 - wallT / 2, [], shade(color, 0.96), { thick: wallT });
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const wz = -depth / 2 + (i + 0.5) * depth / 3;
      l.glassPlane(0x9fc6dd, depth / 3 - 1.6, 3.1, sx * (width / 2 + 0.03), 2.15, wz, { ry: sx * Math.PI / 2 });
      l.box(dark, 0.14, 3.3, 0.16, sx * (width / 2 + 0.04), 2.15, wz - depth / 6 + 0.4, {});
      l.box(dark, 0.14, 0.16, depth / 3 - 1.2, sx * (width / 2 + 0.04), 3.78, wz, {});
      l.box(dark, 0.14, 0.16, depth / 3 - 1.2, sx * (width / 2 + 0.04), 0.52, wz, {});
    }
  }
  // interior del lobby visible tras el cristal
  floorPlane(b, marbleTex(), width - 1, depth - 1, 0, 0, 0.09, 6, { fallback: 0xeceae6 });
  l.box(0x6b4a30, width * 0.72, lobbyH - 0.3, 0.24, 0, lobbyH / 2, depth / 2 - 6.4, {}); // fondo de madera
  for (let i = 0; i < 18; i++) {
    l.box(shade(0x8a623e, 0.85 + (i % 3) * 0.14), 0.32, lobbyH - 0.5, 0.1,
      -width * 0.34 + i * width * 0.68 / 17, lobbyH / 2, depth / 2 - 6.22, {});
  }
  const towerName = opts.signText || pick(r, ['TORRE CHATO', 'EDIFICIO SOL', 'TORRE FARO', 'RESIDENCIAL ALBA', 'TORRE NORTE', 'EDIFICIO BRISA']);
  l.texPlane(signTex(towerName, accent, 0xffffff, 9.5), Math.min(11, width * 0.42), 1.15, 0, 3.35, depth / 2 - 6.1, { fallback: accent });
  for (const sx of [-1, 1]) { // ascensores
    const ex = sx * width * 0.27;
    l.box(0xb9c0c8, 1.7, 2.7, 0.14, ex, 1.35, depth / 2 - 6.18, {});
    l.box(0x596068, 0.05, 2.7, 0.16, ex, 1.35, depth / 2 - 6.17, {});
    l.glowBox(0xf7c948, 0.4, 0.13, 0.06, ex, 2.92, depth / 2 - 6.15, {});
  }
  addCounter(l, 0, depth / 2 - 4.1, 0, 6.4, { color: 0x33475c, accent, register: false });
  l.box(0x22262b, 0.9, 0.6, 0.06, -1.9, 1.62, depth / 2 - 4.35, { rx: -0.08 }); // monitor recepción
  l.glowPlane(0x9fd3e8, 0.8, 0.5, -1.9, 1.62, depth / 2 - 4.31, { rx: -0.08 });
  addSofa(l, -width * 0.3, depth / 2 - 3.1, Math.PI / 2, 3.1, accent, { rng: r });
  addArmchair(l, width * 0.3, depth / 2 - 2.2, -Math.PI / 2 + 0.4, shade(accent, 1.15), {});
  addArmchair(l, width * 0.3, depth / 2 - 4.3, -Math.PI / 2 - 0.4, shade(accent, 0.9), {});
  addTable(l, width * 0.3 - 1.15, depth / 2 - 3.25, 0, 1.15, 1.15, { round: true, wood: 0x6b4a30 });
  addRug(l, width * 0.3 - 0.7, depth / 2 - 3.25, 4.4, 3.4, Math.floor(r() * 4));
  addPlant(l, -width * 0.42, depth / 2 - 1.5, 1.5, { rng: r });
  addPlant(l, width * 0.42, depth / 2 - 1.5, 1.5, { rng: r });
  for (let i = -2; i <= 2; i++) addPendant(l, i * width * 0.16, depth / 2 - 3.2, lobbyH - 0.05, 0.85, 0xc9a86a, { globe: i % 2 === 0 });
  // cristalera frontal con montantes y puertas
  const glassW = width - 3.2;
  l.box(shade(color, 0.96), width, lobbyH - 3.9, wallT, 0, (lobbyH + 3.9) / 2, depth / 2 - wallT / 2, { shadow: 'both' });
  for (const sx of [-1, 1]) l.box(shade(color, 0.96), 1.6, lobbyH, wallT, sx * (width / 2 - 0.8), lobbyH / 2, depth / 2 - wallT / 2, { shadow: 'both' });
  l.box(dark, glassW + 0.3, 0.34, 0.5, 0, 0.17, depth / 2 - 0.2, {});
  const panes = Math.max(5, Math.round(glassW / 3.4));
  for (let i = 0; i <= panes; i++) {
    const mx = -glassW / 2 + i * glassW / panes;
    l.box(0x2e343b, 0.16, 3.9, 0.22, mx, 1.95, depth / 2 - 0.12, {});
  }
  l.box(0x2e343b, glassW, 0.18, 0.22, 0, 3.86, depth / 2 - 0.12, {});
  l.box(0x2e343b, glassW, 0.12, 0.22, 0, 2.85, depth / 2 - 0.12, {});
  for (let i = 0; i < panes; i++) {
    const mx = -glassW / 2 + (i + 0.5) * glassW / panes;
    if (Math.abs(mx) < 1.9) continue; // hueco de puertas
    const pane = new THREE.Mesh(GEO.plane, MAT.glass);
    pane.scale.set(glassW / panes - 0.14, 3.72, 1);
    pane.position.set(mx, 1.98, depth / 2 - 0.14);
    b.mesh(pane);
    registerPane(windows, pane, mx, 1.98, depth / 2 - 0.14, glassW / panes - 0.14, 3.72, 0);
  }
  doors.push(addDoor(b, 0, 0, depth / 2, 3.4, 2.85,
    { double: true, glass: true, color: 0x2e343b, frame: 0x2e343b, locked: true, name: 'lobby' }));
  // marquesina de entrada con tirantes, letrero y escalinata
  l.box(dark, 11.5, 0.32, 4.6, 0, 4.15, depth / 2 + 2.1, { shadow: 'both' });
  l.box(accent, 11.5, 0.5, 0.24, 0, 3.92, depth / 2 + 4.32, {});
  l.texPlane(signTex(towerName, shade(accent, 0.85), 0xffffff, 9.3), 8.6, 0.92, 0, 4.62, depth / 2 + 0.65,
    { fallback: accent });
  l.box(dark, 9.0, 1.15, 0.34, 0, 4.62, depth / 2 + 0.42, { shadow: 'both' });
  for (const sx of [-1, 1]) {
    l.cyl(0x8a8f96, 0.09, 4.6, sx * 5.1, 4.85, depth / 2 + 2.2, { rx: 1.08 });
    l.cyl(0x596068, 0.3, 3.95, sx * 5.3, 1.98, depth / 2 + 4.0, { shadow: 'both' });
    l.cyl(0x454e59, 0.46, 0.22, sx * 5.3, 0.11, depth / 2 + 4.0, {});
    l.glowCyl(0xffd98a, 0.34, 0.08, sx * 5.3, 3.72, depth / 2 + 4.0, {});
  }
  for (let i = 0; i < 4; i++) l.glowCyl(0xffe2a8, 0.3, 0.06, -4.2 + i * 2.8, 3.97, depth / 2 + 2.4, {});
  addSteps(l, 0, depth / 2 + 0.1, 8.5, 3, 0x9aa1a9, { topY: 0.42 });
  // mástil con bandera
  const flagX = -width / 2 - 3.4, flagZ = depth / 2 + 5.2;
  l.cyl(0xd8dde2, 0.11, 10.5, flagX, 5.25, flagZ, { shadow: 'both' });
  l.sph(0xc9a86a, 0.24, 0.24, 0.24, flagX, 10.62, flagZ, {});
  l.cyl(0x8b939c, 0.7, 0.5, flagX, 0.25, flagZ, {});
  for (let i = 0; i < 3; i++) {
    l.plane([accent, 0xffffff, shade(accent, 0.75)][i], 1.05, 1.5, flagX + 0.58 + i * 1.02, 9.72 - i * 0.09, flagZ,
      { double: true, ry: Math.sin(i * 1.2) * 0.22 });
  }

  b.finish(group);
  return {
    group,
    colliders: [{ minX: -width / 2, maxX: width / 2, minZ: -depth / 2, maxZ: depth / 2, height }],
    width, depth, height,
    doorPosition: { x: 0, z: depth / 2 },
    doors, enterable: false,
    breakWindowAt: makeBreakWindowAt(windows),
  };
}

// Tejado a dos aguas: dos faldones con teja (FrontSide hacia fuera, para que
// la cámara pueda ver el interior desde arriba) + hastiales triangulares.
function addGableRoof(b, localW, localD, eaveY, roofH, color, wallColor, ry) {
  const hw = localW / 2 + 0.75, hd = localD / 2 + 0.75;
  const A = [-hw, eaveY, hd], B = [hw, eaveY, hd], C = [hw, eaveY + roofH, 0], D = [-hw, eaveY + roofH, 0];
  const E = [hw, eaveY, -hd], F = [-hw, eaveY, -hd];
  const slope = Math.hypot(hd, roofH);
  const quads = [
    { pts: [A, B, C, D], v: 0 }, { pts: [E, F, D, C], v: 0 },
  ];
  const pos = [], nor = [], uv = [], idx = [];
  let vi = 0;
  for (const q of quads) {
    const [p0, p1, p2, p3] = q.pts;
    const u1 = new THREE.Vector3().subVectors(new THREE.Vector3(...p1), new THREE.Vector3(...p0));
    const u2 = new THREE.Vector3().subVectors(new THREE.Vector3(...p3), new THREE.Vector3(...p0));
    const n = new THREE.Vector3().crossVectors(u1, u2).normalize();
    for (const p of q.pts) { pos.push(...p); nor.push(n.x, n.y, n.z); }
    const ru = localW / 2.1, rv = slope / 2.1;
    uv.push(0, 0, ru, 0, ru, rv, 0, rv);
    idx.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
    vi += 4;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const tex = roofTex();
  const mat = tex
    ? new THREE.MeshStandardMaterial({ map: tex, color, roughness: 0.9, side: THREE.FrontSide })
    : new THREE.MeshStandardMaterial({ color, roughness: 0.9, side: THREE.FrontSide });
  const roof = new THREE.Mesh(geo, mat);
  roof.castShadow = true; roof.receiveShadow = true;
  roof.rotation.y = ry;
  b.mesh(roof);
  // hastiales
  const gableMat = new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.85, side: THREE.DoubleSide });
  for (const sx of [-1, 1]) {
    const gx = sx * (localW / 2 - 0.16);
    const g = new THREE.BufferGeometry();
    const verts = sx > 0
      ? [gx, eaveY - 0.05, -localD / 2 + 0.16, gx, eaveY + roofH - 0.04, 0, gx, eaveY - 0.05, localD / 2 - 0.16]
      : [gx, eaveY - 0.05, -localD / 2 + 0.16, gx, eaveY - 0.05, localD / 2 - 0.16, gx, eaveY + roofH - 0.04, 0];
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([sx, 0, 0, sx, 0, 0, sx, 0, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0.5, 1, 1, 0], 2));
    const m = new THREE.Mesh(g, gableMat);
    m.castShadow = true; m.receiveShadow = true; m.rotation.y = ry;
    b.mesh(m);
  }
  return { hw, hd, slope, alpha: Math.atan2(roofH, hd) };
}

// ===================================================================== CASA
export function createHouse(opts = {}) {
  const r = rngFrom(opts.seed ?? 5678);
  const width = opts.width ?? 20, depth = opts.depth ?? 18;
  const height = opts.height ?? 7.2;
  const enterable = opts.enterable !== false;
  const color = opts.color ?? 0xf2e3c6;
  const group = new THREE.Group();
  const doors = [];
  const windows = makeWindowRegistry(group);
  const b = new Batch();
  const l = new L(b);
  const colliders = [];
  const trim = 0xf6f1e6;
  const roofColor = pick(r, [0xa84a3a, 0x7a4a3a, 0x4a5a6b, 0x8c5a3b, 0x5a6b52, 0x94503e]);
  const accent = pick(r, [0x2b6fd2, 0xc0392b, 0x2e7d5b, 0xe67e22, 0x6b4a7d, 0x177e89]);
  const shutterColor = pick(r, [accent, shade(color, 0.62), 0x4a6b52, 0x5a4632]);
  const paint = pick(r, [0xf3ead8, 0xe8efe4, 0xf6e8e0, 0xe4ecf4]);
  const paintAccent = pick(r, [0xd9e6dd, 0xf2d8c9, 0xd6e2ef, 0xe9ddf2]);
  const curtainColor = pick(r, [0xf2e3c6, 0xe8b4b8, 0xa8c8dd, 0xcfe0c8, 0xf7d9a0]);
  const sofaColor = pick(r, [0x5a7d9a, 0x8c5a6b, 0x5f8266, 0xb07a4a, 0x6b6ba8]);
  const ceilY = 3.35, wallT = 0.35;
  const artV = Math.floor(r() * 4), rugV = Math.floor(r() * 4);
  const innerW = width - wallT * 2, innerD = depth - wallT * 2;
  const doorX = -width * 0.36, backDoorX = -width * 0.02;
  const partX = width * 0.12, partZ = -depth * 0.08;
  const fullPorch = r() < 0.55;
  const hasGarage = r() < 0.38;
  const hasBalcony = height > 6.3 && r() < 0.42;

  // jardín, camino y patio
  floorPlane(b, grassTex(), width + 15, depth + 15, 0, 0, 0.03, 6, { fallback: 0x4d8f3f });
  floorPlane(b, concreteTex(), 2.3, 7.5, doorX, depth / 2 + 5.6, 0.06, 2.3, { fallback: 0xa8adb2 });
  for (let i = 0; i < 5; i++) {
    l.box(shade(0xb9c0c8, 0.94 + (i % 2) * 0.09), 1.7, 0.09, 0.95, doorX + (i % 2 ? 0.14 : -0.14), 0.1, depth / 2 + 3.4 + i * 1.25, { ry: (i % 2 ? 0.05 : -0.05) });
  }
  floorPlane(b, tileTex('patioTile', 0xb08a6a, '#8a6a52', 5), width * 0.62, 5.6, -width * 0.08, -depth / 2 - 3.1, 0.06, 3, { fallback: 0xb08a6a });

  // cimiento y muros con huecos reales
  l.box(0x8b8f94, width + 0.5, 0.55, depth + 0.5, 0, 0.27, 0, { shadow: 'both' });
  l.box(0x6d7278, width + 0.56, 0.12, depth + 0.56, 0, 0.56, 0, {});
  const winY = 1.78, winH = 1.72;
  const frontOps = [
    { u: doorX, w: 1.18, bottom: 0, top: 2.38 },
    { u: doorX + 1.12, w: 0.56, bottom: 0.55, top: 2.38 },
    { u: -width * 0.08, w: 3.4, bottom: winY - winH / 2, top: winY + winH / 2 },
    { u: width * 0.28, w: 1.7, bottom: 1.15, top: 2.55 },
    { u: width * 0.43, w: 1.15, bottom: winY - 0.7, top: winY + 0.7 },
  ];
  const backOps = [
    { u: width * 0.32, w: 2.7, bottom: 1.25, top: 2.6 },   // cocina (u=-x)
    { u: -backDoorX, w: 1.1, bottom: 0, top: 2.3 },
    { u: -width * 0.3, w: 2.9, bottom: winY - winH / 2, top: winY + winH / 2 }, // dormitorio
    { u: -width * 0.44, w: 1.05, bottom: winY - 0.65, top: winY + 0.65 },
  ];
  const rightOps = [ // theta PI/2: u=-z
    { u: -depth * 0.26, w: 1.6, bottom: 1.2, top: 2.55 },  // baño
    { u: depth * 0.28, w: 2.2, bottom: winY - winH / 2, top: winY + winH / 2 }, // dormitorio
  ];
  const leftOps = [ // theta -PI/2: u=z
    { u: depth * 0.24, w: 2.3, bottom: winY - winH / 2, top: winY + winH / 2 }, // salón
    { u: -depth * 0.3, w: 1.9, bottom: 1.25, top: 2.6 },   // cocina
  ];
  const wallOpts = { thick: wallT, interior: enterable ? paint : null, trim };
  addWall(b, 0, width, height, depth / 2 - wallT / 2, frontOps, color, wallOpts);
  addWall(b, Math.PI, width, height, depth / 2 - wallT / 2, backOps, color, wallOpts);
  addWall(b, Math.PI / 2, depth - wallT * 2, height, width / 2 - wallT / 2, rightOps, color, wallOpts);
  addWall(b, -Math.PI / 2, depth - wallT * 2, height, width / 2 - wallT / 2, leftOps, color, wallOpts);
  if (!enterable) {
    l.box(0x3a332c, width - 1.1, height - 0.5, depth - 1.1, 0, (height - 0.5) / 2, 0);
  }
  // molduras exteriores: esquinas, banda entre plantas, friso, zócalo
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    l.box(trim, 0.5, height, 0.5, sx * (width / 2 - 0.08), height / 2, sz * (depth / 2 - 0.08), { shadow: 'both' });
    for (let i = 0; i < Math.floor(height / 0.85); i++) {
      l.box(shade(trim, i % 2 ? 0.92 : 1.03), 0.58, 0.34, 0.58, sx * (width / 2 - 0.08), 0.62 + i * 0.85, sz * (depth / 2 - 0.08), {});
    }
    // bajante
    l.cyl(0xd8dde2, 0.13, height - 0.4, sx * (width / 2 + 0.16), height / 2, sz * (depth / 2 - 0.55), {});
    l.cyl(0xd8dde2, 0.13, 0.7, sx * (width / 2 + 0.16), 0.32, sz * (depth / 2 - 0.55) + sz * 0.24, { rx: sz * 0.8 });
  }
  for (const [bw, bd, bx, bz] of [[width + 0.3, 0.34, 0, depth / 2], [width + 0.3, 0.34, 0, -depth / 2],
    [0.34, depth + 0.3, width / 2, 0], [0.34, depth + 0.3, -width / 2, 0]]) {
    l.box(trim, bw, 0.3, bd, bx, 3.52, bz, { shadow: 'both' });
    l.box(trim, bw, 0.42, bd, bx, height - 0.24, bz, { shadow: 'both' });
    l.box(shade(color, 0.9), bw, 0.2, bd, bx, 0.62, bz, {});
  }

  // ventanas planta baja (reales) y planta alta (falsas con cortina)
  const winOpts = { frame: trim, curtain: curtainColor, curtainClosed: !enterable, rng: r };
  const frontWinOpts = { ...winOpts, registry: windows }; // cristales del frente rompibles
  addWindow(b, 0, doorX + 1.12, 1.47, depth / 2, 0.56, 1.83, { ...frontWinOpts, mullions: 1, blind: enterable ? 0.4 : false });
  addWindow(b, 0, -width * 0.08, winY, depth / 2, 3.4, winH,
    { ...frontWinOpts, shutters: fullPorch ? null : shutterColor, flowerBox: fullPorch ? null : 0x7a4a30 });
  addWindow(b, 0, width * 0.28, 1.85, depth / 2, 1.7, 1.4, { ...frontWinOpts, frosted: true, blind: 0.65, curtain: null });
  addWindow(b, 0, width * 0.43, winY, depth / 2, 1.15, 1.4, { ...frontWinOpts, shutters: shutterColor });
  addWindow(b, Math.PI, width * 0.32, 1.93, depth / 2, 2.7, 1.35, { ...winOpts, blind: enterable ? 0.35 : false, curtain: null });
  addWindow(b, Math.PI, -width * 0.3, winY, depth / 2, 2.9, winH, { ...winOpts, shutters: shutterColor, flowerBox: 0x7a4a30 });
  addWindow(b, Math.PI, -width * 0.44, winY, depth / 2, 1.05, 1.3, { ...winOpts });
  addWindow(b, Math.PI / 2, -depth * 0.26, 1.88, width / 2, 1.6, 1.35, { ...winOpts, frosted: true, blind: 0.6, curtain: null });
  addWindow(b, Math.PI / 2, depth * 0.28, winY, width / 2, 2.2, winH, { ...winOpts, shutters: shutterColor, acUnit: true });
  addWindow(b, -Math.PI / 2, depth * 0.24, winY, width / 2, 2.3, winH, { ...winOpts, shutters: shutterColor, flowerBox: 0x7a4a30 });
  addWindow(b, -Math.PI / 2, -depth * 0.3, 1.93, width / 2, 1.9, 1.35, { ...winOpts, blind: enterable ? 0.3 : false, curtain: null });
  if (height > 5.7) {
    const uy = clamp(height - 1.6, 4.75, 6.3);
    const upOpts = { frame: trim, fake: true, curtain: curtainColor, curtainClosed: r() < 0.4, rng: r };
    for (const fx of [-0.36, -0.08, 0.28, 0.43]) {
      if (hasBalcony && Math.abs(fx - 0.18) < 0.14) continue;
      addWindow(b, 0, width * fx, uy, depth / 2, fx === -0.08 ? 2.4 : 1.45, 1.55, { ...upOpts, shutters: r() < 0.6 ? shutterColor : null });
    }
    for (const fx of [-0.32, 0.02, 0.3]) addWindow(b, Math.PI, width * fx, uy, depth / 2, 1.6, 1.55, upOpts);
    for (const fz of [-0.26, 0.26]) {
      addWindow(b, Math.PI / 2, depth * fz, uy, width / 2, 1.6, 1.55, upOpts);
      addWindow(b, -Math.PI / 2, depth * fz, uy, width / 2, 1.6, 1.55, { ...upOpts, flowerBox: r() < 0.5 ? 0x7a4a30 : null });
    }
  }

  // puertas principal y trasera: cerradas al inicio; bloqueadas si no entrable
  doors.push(addDoor(b, 0, doorX, depth / 2, 1.18, 2.38, {
    color: accent, frame: trim, lite: true, lantern: true,
    locked: !enterable, name: 'principal', number: 12 + Math.floor(r() * 180),
  }));
  doors.push(addDoor(b, Math.PI, -backDoorX, depth / 2, 1.1, 2.3, {
    color: shade(accent, 0.9), frame: trim, glass: true,
    locked: !enterable, name: 'trasera',
  }));
  l.texPlane(welcomeTex(), 1.5, 0.95, doorX, 0.52, depth / 2 + 1.05, { rx: -Math.PI / 2, fallback: 0x7a5a3e });
  // buzón y timbre
  l.box(0x33475c, 0.62, 0.34, 0.3, doorX - 1.15, 1.25, depth / 2 + 0.22, { shadow: 'both' });
  l.cyl(0x33475c, 0.34, 0.62, doorX - 1.15, 1.44, depth / 2 + 0.22, { rz: Math.PI / 2, dz: 0.3 });
  l.box(0xd23b3b, 0.05, 0.3, 0.05, doorX - 0.8, 1.5, depth / 2 + 0.22, { rz: -0.5 });
  l.glowBox(0xffd98a, 0.09, 0.14, 0.05, doorX + 0.82, 1.45, depth / 2 + 0.05, {});

  // ---------- tejado, buhardillas, chimenea, paneles ----------
  const ridgeX = width >= depth * 0.92;
  const localW = ridgeX ? width : depth, localD = ridgeX ? depth : width;
  const roofH = clamp(localD * 0.3, 2.3, 3.9);
  const roofRy = ridgeX ? 0 : Math.PI / 2;
  const roofInfo = addGableRoof(b, localW, localD, height, roofH, roofColor, color, roofRy);
  const rl = new L(b, 0, 0, 0, roofRy);
  // cumbrera y aleros con canalón
  rl.cyl(shade(roofColor, 0.82), 0.34, localW + 1.5, 0, height + roofH + 0.05, 0, { rz: Math.PI / 2, shadow: 'both' });
  for (let i = 0; i < Math.round(localW / 0.85); i++) {
    rl.sph(shade(roofColor, 0.9 + (i % 2) * 0.14), 0.42, 0.3, 0.42, -localW / 2 - 0.4 + i * 0.85, height + roofH + 0.16, 0, {});
  }
  for (const sz of [-1, 1]) {
    rl.box(trim, localW + 1.56, 0.34, 0.12, 0, height - 0.12, sz * (localD / 2 + 0.72), { shadow: 'both' }); // fascia
    rl.cyl(0xd8dde2, 0.24, localW + 1.5, 0, height - 0.34, sz * (localD / 2 + 0.8), { rz: Math.PI / 2 }); // canalón
    for (const sx of [-1, 1]) { // remates inclinados del hastial
      const rakeLen = Math.hypot(localD / 2 + 0.75, roofH);
      rl.box(trim, 0.14, 0.3, rakeLen, sx * (localW / 2 + 0.72), height + roofH / 2,
        sz * (localD / 4 + 0.36), { rx: sz * roofInfo.alpha });
    }
    // respiraderos de cumbrera / tubo de ventilación
    rl.cyl(0x9aa1a9, 0.22, 0.85, localW * (sz > 0 ? 0.34 : -0.12), height + roofH * 0.62, sz * localD * 0.2, {});
    rl.cone(0x7d858f, 0.42, 0.3, localW * (sz > 0 ? 0.34 : -0.12), height + roofH * 0.62 + 0.55, sz * localD * 0.2, {});
  }
  // óculo / rejilla en hastiales
  for (const sx of [-1, 1]) {
    rl.cyl(trim, 0.85, 0.14, sx * (localW / 2 + 0.02), height + roofH * 0.48, 0, { rz: Math.PI / 2 });
    rl.cyl(0x33475c, 0.68, 0.16, sx * (localW / 2 + 0.03), height + roofH * 0.48, 0, { rz: Math.PI / 2 });
    for (let i = -1; i <= 1; i++) rl.box(trim, 0.05, 0.07, 0.62, sx * (localW / 2 + 0.12), height + roofH * 0.48 + i * 0.2, 0, {});
  }
  // buhardillas en el faldón frontal
  const dormers = localW > 15 ? [-0.27, 0.27] : [0];
  for (const df of dormers) {
    if (r() < 0.18) continue;
    const dx = localW * df, dz = localD * 0.3;
    const dy = height + roofH * (1 - dz / (localD / 2 + 0.75)) - 0.55;
    const dl = rl.sub(dx, 0, dz);
    dl.box(color, 1.9, 1.75, 1.7, 0, dy + 0.6, -0.35, { shadow: 'both' });
    dl.box(trim, 2.1, 0.16, 0.14, 0, dy + 1.52, 0.52, {});
    dl.plane(0x2c3a48, 1.15, 1.3, 0, dy + 0.72, 0.515, {});
    dl.plane(curtainColor, 0.34, 1.3, -0.4, dy + 0.72, 0.53, {});
    dl.plane(curtainColor, 0.34, 1.3, 0.4, dy + 0.72, 0.53, {});
    dl.glassPlane(0xa8d4e8, 1.15, 1.3, 0, dy + 0.72, 0.56, {});
    dl.box(trim, 0.07, 1.3, 0.06, 0, dy + 0.72, 0.58, {});
    dl.box(trim, 1.3, 0.1, 0.24, 0, dy + 0.02, 0.56, {});
    for (const sx of [-1, 1]) {
      dl.texBox(roofTex(), 1.45, 0.12, 2.2, sx * 0.58, dy + 1.86, -0.3,
        { rz: sx * -0.62, tint: roofColor, shadow: 'both', fallback: roofColor });
      dl.box(shade(color, 0.9), 0.1, 1.5, 1.7, sx * 0.98, dy + 0.55, -0.35, {});
    }
    dl.cyl(shade(roofColor, 0.82), 0.2, 2.2, 0, dy + 2.24, -0.3, { rx: Math.PI / 2 });
  }
  // chimenea de ladrillo con sombrerete
  const chimX = localW * 0.36;
  rl.texBox(brickTex(), 1.05, roofH + 2.2, 1.05, chimX, height + roofH / 2 + 0.55, 0,
    { shadow: 'both', fallback: 0xa85a44 });
  rl.box(0x8b8f94, 1.4, 0.22, 1.4, chimX, height + roofH + 1.72, 0, { shadow: 'both' });
  rl.box(0x6d7278, 1.25, 0.3, 1.25, chimX, height + roofH + 0.62, 0, { rx: 0 }); // babero
  for (const ox of [-0.26, 0.26]) {
    rl.cyl(0xb08a6a, 0.36, 0.62, chimX + ox, height + roofH + 2.1, 0, {});
    rl.torus(0x8a6a52, 0.38, chimX + ox, height + roofH + 2.4, 0, { rx: Math.PI / 2 });
  }
  // paneles solares en el faldón trasero
  if (r() < 0.5) {
    for (let i = 0; i < 3; i++) {
      const px = -localW * 0.3 + i * 3.1, pz = -localD * 0.24;
      const py = height + roofH * (1 - Math.abs(pz) / (localD / 2 + 0.75)) + 0.16;
      rl.box(0x8a8f96, 2.9, 0.1, 2.0, px, py, pz, { rx: -roofInfo.alpha, shadow: 'both' });
      rl.texPlane(solarTex(), 2.75, 1.85, px, py + 0.07, pz + 0.03, { rx: -Math.PI / 2 - roofInfo.alpha, fallback: 0x1b3f68 });
    }
  }
  // antena parabólica en pared lateral
  l.cyl(0x596068, 0.08, 0.9, width / 2 + 0.4, height - 1.1, -depth * 0.34, { rz: Math.PI / 2 });
  l.sph(0xd8dde2, 0.55, 1.35, 1.35, width / 2 + 0.85, height - 0.95, -depth * 0.34, { rz: -0.5 });
  l.cyl(0x596068, 0.05, 0.85, width / 2 + 1.05, height - 0.85, -depth * 0.34, { rz: 1.1 });

  // ---------- porche ----------
  const porchW = fullPorch ? width * 0.8 : 5.6;
  const porchX = fullPorch ? -width * 0.04 : doorX + 0.4;
  const porchD = 2.7, porchZ = depth / 2 + porchD / 2;
  l.box(0x9a7a56, porchW, 0.42, porchD + 0.3, porchX, 0.24, porchZ, { shadow: 'both' }); // tarima
  for (let i = 0; i < Math.round(porchW / 0.98); i++) {
    l.box(shade(0x8a6a48, i % 2 ? 0.92 : 1.05), 0.9, 0.05, porchD + 0.24,
      porchX - porchW / 2 + 0.5 + i * 0.98, 0.475, porchZ, {});
  }
  l.box(shade(color, 0.88), porchW + 0.24, 0.34, 0.18, porchX, 0.2, porchZ + porchD / 2 + 0.18, {});
  addSteps(l, doorX, depth / 2 + porchD + 0.28, 2.5, 3, 0x9aa1a9, { topY: 0.45 });
  const colXs = [];
  const nCols = Math.max(2, Math.round(porchW / 3.6) + 1);
  for (let i = 0; i < nCols; i++) colXs.push(porchX - porchW / 2 + 0.45 + i * (porchW - 0.9) / (nCols - 1));
  for (const cx of colXs) {
    l.box(trim, 0.52, 0.3, 0.52, cx, 0.62, depth / 2 + porchD - 0.32, {});
    l.cyl(trim, 0.34, 2.25, cx, 1.9, depth / 2 + porchD - 0.32, { shadow: 'both' });
    l.torus(shade(trim, 0.9), 0.4, cx, 0.86, depth / 2 + porchD - 0.32, { rx: Math.PI / 2 });
    l.box(trim, 0.54, 0.26, 0.54, cx, 3.08, depth / 2 + porchD - 0.32, {});
  }
  // techo del porche
  uvPlane(b, roofTex(), porchW + 0.9, porchD + 1.05, (porchW + 0.9) / 2.1, (porchD + 1.05) / 2.1,
    porchX, 3.46, porchZ + 0.12, { rx: -Math.PI / 2 + 0.17, material: tintedTexMat(roofTex(), roofColor, true), cast: true, fallback: roofColor });
  l.box(trim, porchW + 0.9, 0.3, 0.14, porchX, 3.16, depth / 2 + porchD + 0.52, { shadow: 'both' });
  l.cyl(0xd8dde2, 0.2, porchW + 0.85, porchX, 2.98, depth / 2 + porchD + 0.58, { rz: Math.PI / 2 });
  l.box(0xf0e8d8, porchW - 0.2, 0.07, porchD + 0.4, porchX, 3.24, porchZ, { rx: 0.17 }); // cielo raso
  for (let i = 0; i < Math.round(porchW / 1.1); i++) {
    l.box(0xd8cdb4, 0.09, 0.1, porchD + 0.3, porchX - porchW / 2 + 0.6 + i * 1.1, 3.2, porchZ, { rx: 0.17 });
  }
  // barandillas con hueco en la escalera
  const railY = 0.5, railZ = depth / 2 + porchD - 0.32;
  addRailing(l, porchX - porchW / 2 + 0.2, railZ, doorX - 1.45, railZ, railY, 0.82, trim);
  addRailing(l, doorX + 1.45, railZ, porchX + porchW / 2 - 0.2, railZ, railY, 0.82, trim);
  addRailing(l, porchX - porchW / 2 + 0.2, depth / 2 + 0.25, porchX - porchW / 2 + 0.2, railZ, railY, 0.82, trim);
  addRailing(l, porchX + porchW / 2 - 0.2, depth / 2 + 0.25, porchX + porchW / 2 - 0.2, railZ, railY, 0.82, trim);
  // colisionadores de barandilla: mismos tramos, hueco de 2.9 m en la puerta
  railingCollider(colliders, porchX - porchW / 2 + 0.2, railZ, doorX - 1.45, railZ);
  railingCollider(colliders, doorX + 1.45, railZ, porchX + porchW / 2 - 0.2, railZ);
  railingCollider(colliders, porchX - porchW / 2 + 0.2, depth / 2 + 0.25, porchX - porchW / 2 + 0.2, railZ);
  railingCollider(colliders, porchX + porchW / 2 - 0.2, depth / 2 + 0.25, porchX + porchW / 2 - 0.2, railZ);
  // columpio / mecedoras / macetas del porche
  if (fullPorch) {
    const swX = porchX + porchW * 0.3, swZ = depth / 2 + 1.25;
    for (const sx of [-1, 1]) {
      l.cyl(0x596068, 0.04, 1.7, swX + sx * 0.95, 2.35, swZ - 0.3, { rx: 0.24 });
      l.cyl(0x596068, 0.04, 1.7, swX + sx * 0.95, 2.35, swZ + 0.34, { rx: -0.24 });
    }
    l.box(0x8a623e, 2.15, 0.1, 0.72, swX, 1.02, swZ, { shadow: 'both' });
    l.box(sofaColor, 2.0, 0.16, 0.62, swX, 1.14, swZ, {});
    l.box(0x8a623e, 2.15, 0.72, 0.1, swX, 1.5, swZ - 0.36, { rx: -0.14 });
    l.box(shade(sofaColor, 1.08), 1.95, 0.5, 0.13, swX, 1.52, swZ - 0.3, { rx: -0.14 });
    for (const sx of [-1, 1]) l.box(0x8a623e, 0.12, 0.42, 0.72, swX + sx * 1.05, 1.32, swZ, {});
    l.box(0xf7c948, 0.44, 0.44, 0.15, swX - 0.62, 1.42, swZ - 0.18, { rx: -0.2, rz: 0.15 });
    addPlant(l, porchX - porchW / 2 + 0.85, depth / 2 + 0.85, 1.05, { y: 0.5, rng: r, flowers: true });
    addPlant(l, porchX + porchW / 2 - 0.85, depth / 2 + 0.85, 1.05, { y: 0.5, rng: r, flowers: true });
  } else {
    addPlant(l, doorX - 2.1, depth / 2 + 1.15, 1.0, { y: 0.5, rng: r, flowers: true });
    // mecedora
    const rx0 = doorX + 2.15, rz0 = depth / 2 + 1.35;
    l.box(0x8a623e, 0.72, 0.08, 0.66, rx0, 0.95, rz0, {});
    l.box(0x8a623e, 0.72, 0.85, 0.08, rx0, 1.42, rz0 - 0.34, { rx: -0.16 });
    for (const sx of [-1, 1]) {
      l.box(0x7a5236, 0.08, 0.5, 0.08, rx0 + sx * 0.3, 0.72, rz0 + 0.26, {});
      l.box(0x7a5236, 0.08, 0.5, 0.08, rx0 + sx * 0.3, 0.72, rz0 - 0.26, {});
      l.box(0x7a5236, 0.09, 0.07, 0.95, rx0 + sx * 0.32, 0.52, rz0, { rx: 0.06 });
      l.box(0x8a623e, 0.09, 0.07, 0.6, rx0 + sx * 0.36, 1.24, rz0, {});
    }
  }
  // farol colgante del porche
  addPendant(l, doorX + 1.6, depth / 2 + 1.5, 3.22, 0.5, 0x2e343b, { globe: true });

  // mirador (bay window) si el porche no es completo
  if (!fullPorch) {
    const bx = -width * 0.08, bz = depth / 2;
    l.box(shade(color, 0.94), 3.9, 0.85, 1.05, bx, 0.45, bz + 0.5, { shadow: 'both' });
    l.box(trim, 4.05, 0.16, 1.2, bx, 0.94, bz + 0.5, {});
    l.glassBox(0xa8d4e8, 3.3, 1.72, 0.08, bx, winY, bz + 1.0, {});
    for (const sx of [-1, 1]) {
      const side = l.sub(bx + sx * 1.82, 0, bz + 0.52, sx * 0.72);
      side.glassBox(0xa8d4e8, 1.05, 1.72, 0.08, 0, winY, 0, {});
      side.box(trim, 1.12, 0.13, 0.14, 0, winY + 0.92, 0, {});
      side.box(trim, 1.12, 0.13, 0.14, 0, winY - 0.92, 0, {});
      l.box(trim, 0.16, 1.95, 0.16, bx + sx * 1.68, winY, bz + 1.0, {});
    }
    for (let i = -1; i <= 1; i++) l.box(trim, 0.09, 1.72, 0.1, bx + i * 1.1, winY, bz + 1.02, {});
    l.box(trim, 3.4, 0.09, 0.1, bx, winY + 0.3, bz + 1.02, {});
    l.box(trim, 4.1, 0.18, 1.3, bx, winY + 0.98, bz + 0.5, {});
    l.texBox(roofTex(), 4.35, 0.14, 1.65, bx, winY + 1.32, bz + 0.42,
      { rx: 0.42, tint: roofColor, shadow: 'both', fallback: roofColor });
    colBox(colliders, bx, bz + 0.52, 4.0, 1.15, 2.9);
  }

  // balcón superior
  if (hasBalcony) {
    const bx = width * 0.18, by = 4.05, bz = depth / 2;
    l.box(trim, 4.6, 0.26, 1.7, bx, by, bz + 0.85, { shadow: 'both' });
    for (const sx of [-1.7, 0, 1.7]) {
      l.box(shade(trim, 0.88), 0.22, 0.85, 0.22, bx + sx, by - 0.55, bz + 0.75, { rx: 0.6 });
    }
    addRailing(l, bx - 2.2, bz + 1.62, bx + 2.2, bz + 1.62, by + 0.13, 0.92, 0x3a4048, { spacing: 0.3 });
    addRailing(l, bx - 2.2, bz + 0.15, bx - 2.2, bz + 1.62, by + 0.13, 0.92, 0x3a4048, { spacing: 0.3 });
    addRailing(l, bx + 2.2, bz + 0.15, bx + 2.2, bz + 1.62, by + 0.13, 0.92, 0x3a4048, { spacing: 0.3 });
    // puerta balconera falsa
    for (const sx of [-1, 1]) {
      l.box(trim, 1.06, 2.5, 0.14, bx + sx * 0.56, by + 1.38, bz + 0.05, {});
      l.glassPlane(0xa8d4e8, 0.86, 2.05, bx + sx * 0.56, by + 1.55, bz + 0.13, {});
      l.plane(curtainColor, 0.3, 2.05, bx + sx * 0.56 - sx * 0.26, by + 1.55, bz + 0.11, {});
      l.sph(0xc9a86a, 0.09, 0.09, 0.09, bx + sx * 0.14, by + 1.25, bz + 0.16, {});
    }
    addPlant(l, bx - 1.75, bz + 1.25, 0.8, { y: by + 0.13, rng: r, flowers: true });
    addPlant(l, bx + 1.75, bz + 1.25, 0.8, { y: by + 0.13, rng: r, flowers: true });
    l.box(0xf2f2f2, 0.6, 0.07, 0.6, bx + 0.9, by + 0.62, bz + 0.95, {});
    l.box(0xf2f2f2, 0.6, 0.65, 0.07, bx + 0.9, by + 0.95, bz + 0.68, { rx: -0.18 });
  }

  // ---------- garaje adosado ----------
  if (hasGarage) {
    const gw = 6.6, gd = depth * 0.64;
    const gx = width / 2 + gw / 2 - 0.15, gz = depth / 2 - gd / 2 + 0.55;
    const gh = 3.6;
    l.box(shade(color, 0.97), gw, gh, gd, gx, gh / 2, gz, { shadow: 'both' });
    l.box(trim, gw + 0.3, 0.34, gd + 0.3, gx, gh + 0.1, gz, { shadow: 'both' });
    uvPlane(b, roofTex(), gw + 0.85, gd + 1.0, (gw + 0.85) / 2.1, (gd + 1.0) / 2.1,
      gx, gh + 0.76, gz, { rx: -Math.PI / 2 + 0.14, material: tintedTexMat(roofTex(), roofColor, true), cast: true, fallback: roofColor });
    l.box(trim, gw + 0.85, 0.3, 0.14, gx, gh + 0.34, gz + gd / 2 + 0.48, {});
    l.cyl(0xd8dde2, 0.2, gw + 0.8, gx, gh + 0.16, gz + gd / 2 + 0.55, { rz: Math.PI / 2 });
    // puerta de garaje con paneles
    l.box(trim, 4.9, 2.85, 0.18, gx, 1.48, gz + gd / 2 + 0.03, {});
    l.texPlane(garageTex(), 4.55, 2.6, gx, 1.42, gz + gd / 2 + 0.14, { fallback: 0xd8d4cc });
    l.box(0x2e343b, 0.34, 0.5, 0.16, gx + 2.85, 2.35, gz + gd / 2 + 0.12, {});
    l.glowBox(0xffd98a, 0.24, 0.36, 0.1, gx + 2.85, 2.35, gz + gd / 2 + 0.16, {});
    // ventana lateral y puerta de servicio
    addWindow(b, Math.PI / 2, -(gz - 1.5), 2.0, gx + gw / 2, 1.7, 1.15,
      { frame: trim, fake: true, curtain: curtainColor, curtainClosed: true, rng: r });
    // entrada de coches
    floorPlane(b, concreteTex(), gw - 0.4, 8.6, gx, gz + gd / 2 + 4.5, 0.065, 3, { fallback: 0xa8adb2 });
    for (let i = 0; i < 4; i++) l.box(0x8b939c, gw - 0.6, 0.04, 0.14, gx, 0.09, gz + gd / 2 + 1.4 + i * 2.1, {});
    // canasta de baloncesto sobre la puerta
    l.box(0xf2f2f2, 1.5, 1.05, 0.08, gx - 1.7, gh + 0.62, gz + gd / 2 + 0.62, { shadow: 'both' });
    l.box(0xd23b3b, 0.62, 0.5, 0.04, gx - 1.7, gh + 0.48, gz + gd / 2 + 0.67, {});
    l.box(0xf2f2f2, 0.46, 0.36, 0.045, gx - 1.7, gh + 0.48, gz + gd / 2 + 0.68, {});
    l.torus(0xe67e22, 0.48, gx - 1.7, gh + 0.28, gz + gd / 2 + 0.95, { rx: Math.PI / 2 });
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      l.cyl(0xf2f2f2, 0.025, 0.42, gx - 1.7 + Math.cos(a) * 0.17, gh + 0.05, gz + gd / 2 + 0.95 + Math.sin(a) * 0.17,
        { rx: Math.sin(a) * 0.35, rz: -Math.cos(a) * 0.35 });
    }
    l.sph(0xe67e22, 0.42, 0.42, 0.42, gx + 2.2, 0.24, gz + gd / 2 + 2.6, {});
    colBox(colliders, gx, gz, gw, gd, gh + 0.6);
  }

  // ---------- jardín y patio ----------
  // arbustos y flores pegados a la fachada
  for (let i = 0; i < 7; i++) {
    const hx = -width / 2 + 1.6 + i * (width - 3.2) / 6;
    if (Math.abs(hx - doorX) < 2.2 || (fullPorch && Math.abs(hx) < porchW / 2)) continue;
    addHedge(l, hx, depth / 2 + 0.85, 2.5, 1.0, 0.95, r);
    for (let k = 0; k < 4; k++) {
      l.sph(pick(r, [0xe86a92, 0xf7c948, 0xffffff, 0xff8a5c]), 0.16, 0.16, 0.16,
        hx + rand(r, -1, 1), rand(r, 0.75, 1.05), depth / 2 + rand(r, 0.5, 1.2), {});
    }
  }
  addHedge(l, -width / 2 - 1.1, depth * 0.1, 1.1, depth * 0.72, 1.15, r);
  if (!hasGarage) addHedge(l, width / 2 + 1.1, -depth * 0.08, 1.1, depth * 0.66, 1.15, r);
  // arbolito ornamental + luces de camino + buzón de pie
  const treeX = -width / 2 - 3.6, treeZ = depth / 2 + 4.6;
  l.cyl(0x6b4a30, 0.42, 2.6, treeX, 1.3, treeZ, { shadow: 'both' });
  for (let i = 0; i < 4; i++) {
    const a = i / 4 * Math.PI * 2 + 0.5;
    l.cyl(0x6b4a30, 0.16, 1.7, treeX + Math.cos(a) * 0.55, 3.05, treeZ + Math.sin(a) * 0.55,
      { rx: Math.sin(a) * 0.65, rz: -Math.cos(a) * 0.65 });
  }
  for (let i = 0; i < 7; i++) {
    const a = r() * Math.PI * 2, rr = i === 0 ? 0 : rand(r, 0.7, 1.5);
    l.sph(shade(pick(r, [0x3f7d34, 0x4d8f3f, 0x5aa047]), rand(r, 0.85, 1.18)),
      rand(r, 1.9, 2.7), rand(r, 1.6, 2.2), rand(r, 1.9, 2.7),
      treeX + Math.cos(a) * rr, 4.15 + (i === 0 ? 0.75 : rand(r, -0.25, 0.45)), treeZ + Math.sin(a) * rr, { shadow: 'both' });
  }
  for (let i = 0; i < 10; i++) {
    const a = r() * Math.PI * 2;
    l.sph(pick(r, [0xe86a92, 0xf7c948, 0xffffff]), 0.2, 0.2, 0.2,
      treeX + Math.cos(a) * rand(r, 1.1, 1.9), rand(r, 3.5, 5.1), treeZ + Math.sin(a) * rand(r, 1.1, 1.9), {});
  }
  l.torus(0x8a6a48, 1.7, treeX, 0.1, treeZ, { rx: Math.PI / 2 });
  for (let i = 0; i < 4; i++) {
    for (const sx of [-1, 1]) {
      const px = doorX + sx * 1.55, pz = depth / 2 + 3.9 + i * 1.7;
      l.cyl(0x3a4048, 0.09, 0.55, px, 0.28, pz, {});
      l.glowCyl(0xffd98a, 0.2, 0.24, px, 0.66, pz, {});
      l.cone(0x3a4048, 0.34, 0.18, px, 0.86, pz, {});
    }
  }
  // unidad AC exterior y contador
  l.box(0xb9c0c8, 1.25, 1.0, 0.85, -width / 2 - 0.75, 0.55, -depth * 0.32, { shadow: 'both' });
  l.cyl(0x3a4048, 0.78, 0.08, -width / 2 - 0.75, 1.08, -depth * 0.32, {});
  l.torus(0x7d858f, 0.82, -width / 2 - 0.75, 1.13, -depth * 0.32, { rx: Math.PI / 2 });
  l.box(0x9aa1a9, 0.55, 0.85, 0.24, -width / 2 - 0.14, 1.55, -depth * 0.12, {});
  l.glassPlane(0xbfe0ee, 0.34, 0.4, -width / 2 - 0.27, 1.72, -depth * 0.12, { ry: -Math.PI / 2 });
  // pérgola y muebles de patio trasero
  const patioX = -width * 0.08, patioZ = -depth / 2 - 3.2;
  for (const [px, pz] of [[-3.6, -2.2], [3.6, -2.2], [-3.6, 2.2], [3.6, 2.2]]) {
    l.box(0x8a623e, 0.24, 2.85, 0.24, patioX + px, 1.43, patioZ + pz, { shadow: 'both' });
  }
  for (let i = 0; i < 6; i++) {
    l.box(0x9a744e, 8.1, 0.14, 0.3, patioX, 2.95, patioZ - 2.4 + i * 0.96, { shadow: 'both' });
  }
  for (const sx of [-1, 1]) l.box(0x8a623e, 0.2, 0.24, 5.3, patioX + sx * 3.6, 2.72, patioZ, {});
  addTable(l, patioX - 1.2, patioZ, 0, 2.6, 2.6, { round: true, wood: 0x7a5a3e });
  for (let i = 0; i < 4; i++) {
    const a = i / 4 * Math.PI * 2 + 0.4;
    addChair(l, patioX - 1.2 + Math.cos(a) * 1.95, patioZ + Math.sin(a) * 1.95, -a + Math.PI / 2 + Math.PI, 0x5a8ab0, {});
  }
  l.cyl(0xd8dde2, 0.09, 2.9, patioX - 1.2, 1.45, patioZ, {});
  l.cone(pick(r, [0xe86a5a, 0x5a8ab0, 0xf2c14e]), 3.6, 1.0, patioX - 1.2, 3.05, patioZ, { shadow: 'both' });
  l.sph(0xf6efdc, 0.22, 0.22, 0.22, patioX - 1.2, 3.62, patioZ, {});
  colBox(colliders, patioX - 1.2, patioZ, 2.4, 2.4, 1);
  // barbacoa
  const grillX = patioX + 2.9, grillZ = patioZ - 1.4;
  l.box(0x2e343b, 1.35, 0.62, 0.85, grillX, 0.82, grillZ, { shadow: 'both' });
  l.sph(0x3a4048, 1.4, 0.72, 0.9, grillX, 1.28, grillZ, {});
  l.cyl(0x596068, 0.14, 0.5, grillX + 0.45, 1.62, grillZ, {});
  l.cyl(0x8a623e, 0.07, 0.8, grillX, 1.22, grillZ + 0.52, { rz: Math.PI / 2 });
  for (const [lx, lz] of [[-0.55, -0.32], [0.55, -0.32], [-0.55, 0.32], [0.55, 0.32]]) {
    l.cyl(0x596068, 0.06, 0.62, grillX + lx, 0.31, grillZ + lz, {});
  }
  l.box(0x8a623e, 0.75, 0.06, 0.7, grillX + 1.05, 0.92, grillZ, {});
  colBox(colliders, grillX, grillZ, 1.5, 1.0, 1.4);
  addPlant(l, patioX + 3.3, patioZ + 1.9, 1.1, { rng: r, flowers: true });
  addPlant(l, patioX - 3.3, patioZ + 1.9, 1.1, { rng: r, flowers: true });

  // colisionadores de muros (hueco solo en puertas)
  wallColliders(colliders, 0, depth / 2 - wallT / 2, -width / 2, width / 2,
    enterable ? [{ u: doorX, w: 1.32 }] : [], height, wallT + 0.04);
  wallColliders(colliders, Math.PI, depth / 2 - wallT / 2, -width / 2, width / 2,
    enterable ? [{ u: -backDoorX, w: 1.24 }] : [], height, wallT + 0.04);
  wallColliders(colliders, Math.PI / 2, width / 2 - wallT / 2, -depth / 2, depth / 2, [], height, wallT + 0.04);
  wallColliders(colliders, -Math.PI / 2, width / 2 - wallT / 2, -depth / 2, depth / 2, [], height, wallT + 0.04);

  // ============================================================ INTERIOR CASA
  if (enterable) {
    const fs = clamp(Math.min(width / 17, depth / 16), 0.68, 1);
    const fk = Math.pow(fs, 3); // isla/comedor/armarios: encogen más o sellan pasillos
    const bedDoorZ = -depth * 0.22, bathDoorZ = depth * 0.1;
    // suelos y techo (visible solo desde dentro: la cámara ve el interior)
    floorPlane(b, woodFloorTex(), innerW, innerD, 0, 0, 0.07, 5.2, { fallback: 0xb07a45 });
    floorPlane(b, tileTex('bathTile', 0xbfe0e4, '#8fb4ba', 7), width / 2 - partX - 0.2, depth / 2 - partZ - 0.2,
      (partX + width / 2) / 2, (partZ + depth / 2) / 2, 0.09, 2.6, { fallback: 0xbfe0e4 });
    floorPlane(b, tileTex('kitchenTile', 0xd8cfc0, '#b0a48e', 6), width * 0.52, depth * 0.34,
      -width * 0.24, -depth * 0.31, 0.085, 2.8, { fallback: 0xd8cfc0 });
    b.plane(0xf6f1e6, innerW + 0.4, innerD + 0.4, 0, ceilY, 0, { rx: Math.PI / 2 });
    for (let i = 0; i < 5; i++) { // vigas vistas
      l.box(0x7a5a3e, innerW, 0.2, 0.24, 0, ceilY - 0.1, -innerD / 2 + 1.4 + i * (innerD - 2.8) / 4, {});
    }
    // tabiques con puertas reales
    addWall(b, Math.PI / 2, innerD, ceilY, partX, [
      { u: -bedDoorZ, w: 1.28, bottom: 0, top: 2.22 },
      { u: -bathDoorZ, w: 1.28, bottom: 0, top: 2.22 },
    ], paintAccent, { thick: 0.18, interior: paint, interiorBoth: paintAccent, trim });
    addWall(b, 0, innerW, ceilY, partZ, [], paintAccent,
      { thick: 0.18, uMin: partX, uMax: innerW / 2, interior: paintAccent, interiorBoth: paint, trim });
    doors.push(addDoor(b, Math.PI / 2, -bedDoorZ, partX + 0.09, 1.28, 2.22,
      { color: 0xf0e8d8, frame: trim, name: 'dormitorio', plain: true }));
    doors.push(addDoor(b, Math.PI / 2, -bathDoorZ, partX + 0.09, 1.28, 2.22,
      { color: 0xf0e8d8, frame: trim, name: 'bano', plain: true }));
    wallColliders(colliders, Math.PI / 2, partX, -innerD / 2, innerD / 2,
      [{ u: -bedDoorZ, w: 1.38 }, { u: -bathDoorZ, w: 1.38 }], ceilY, 0.24);
    wallColliders(colliders, 0, partZ, partX, innerW / 2, [], ceilY, 0.24);

    // ---------- recibidor ----------
    const entryX = doorX + 2.6;
    addRug(l, doorX + 0.4, depth / 2 - 1.7, 2.6, 1.7, rugV);
    addTable(l, entryX, innerD / 2 - 0.42, Math.PI, 1.9, 0.5, { height: 0.88, wood: 0x6b4a30, shelf: true });
    colBox(colliders, entryX, innerD / 2 - 0.42, 1.9, 0.52, 0.95);
    addMirror(l, entryX, 2.0, innerD / 2 - 0.06, 1.15, 1.25, { ry: Math.PI });
    addPlant(l, entryX - 0.65, innerD / 2 - 0.42, 0.55, { y: 0.97, rng: r });
    l.box(0xc98f4e, 0.42, 0.1, 0.3, entryX + 0.45, 1.0, innerD / 2 - 0.42, { ry: 0.3 }); // bandeja llaves
    l.sph(0xc9a86a, 0.09, 0.05, 0.09, entryX + 0.42, 1.07, innerD / 2 - 0.42, {});
    // perchero y zapatero en pared izquierda
    const hookZ = depth * 0.36;
    l.box(0x8a623e, 0.08, 0.3, 2.0, -innerW / 2 + 0.1, 1.78, hookZ, {});
    for (let i = 0; i < 4; i++) {
      const hz = hookZ - 0.75 + i * 0.5;
      l.cyl(0xc9a86a, 0.045, 0.24, -innerW / 2 + 0.22, 1.78, hz, { rz: Math.PI / 2 });
      if (i % 2 === 0) {
        l.cone(pick(r, [0xd2695a, 0x5a8ab0, 0xf2c14e]), 0.52, 0.3, -innerW / 2 + 0.3, 1.86, hz, {}); // gorra
        l.cyl(pick(r, [0xd2695a, 0x5a8ab0]), 0.5, 0.05, -innerW / 2 + 0.34, 1.74, hz, {});
      } else {
        l.box(pick(r, [0x5f8266, 0x8c5a6b, 0x4a5a7d]), 0.34, 0.95, 0.5, -innerW / 2 + 0.3, 1.22, hz, { rz: 0.05 }); // abrigo
        l.box(0x3a3f46, 0.36, 0.14, 0.52, -innerW / 2 + 0.3, 1.74, hz, {});
      }
    }
    l.box(0x6b4a30, 0.42, 0.09, 1.9, -innerW / 2 + 0.28, 0.48, hookZ, {});
    l.box(0x6b4a30, 0.42, 0.09, 1.9, -innerW / 2 + 0.28, 0.16, hookZ, {});
    for (let i = 0; i < 4; i++) {
      const sz = hookZ - 0.7 + i * 0.46;
      for (const sy of [0.24, 0.56]) {
        if (r() < 0.22) continue;
        const shoe = pick(r, [0xd23b3b, 0xf2f2f2, 0x33475c, 0xe67e22]);
        l.box(shoe, 0.34, 0.13, 0.15, -innerW / 2 + 0.28, sy, sz, {});
        l.box(0xffffff, 0.36, 0.045, 0.17, -innerW / 2 + 0.28, sy - 0.075, sz, {});
      }
    }
    colBox(colliders, -innerW / 2 + 0.28, hookZ, 0.5, 2.0, 0.6);
    addPendant(l, doorX + 1.2, depth / 2 - 1.9, ceilY, 0.72, 0xc9a86a, { globe: true });

    // ---------- salón ----------
    const livX = -width * 0.11, livZ = depth * 0.24;
    addRug(l, livX, livZ, 6.9 * fs, 4.9 * fs, rugV);
    addSofa(l, livX, livZ + 1.95, Math.PI, 4.7 * fs, sofaColor, { rng: r });
    colBox(colliders, livX, livZ + 1.95, 4.7 * fs, 1.08, 1.05);
    addTV(l, livX, livZ - 2.35, 0, 2.7 * fs, Math.floor(r() * 3));
    colBox(colliders, livX, livZ - 2.35, 2.7 * fs + 0.58, 0.58, 0.75);
    const coffeeY = addTable(l, livX, livZ + 0.1, 0, 2.1 * fs, 1.05, { height: 0.44, wood: 0x7a5236, shelf: true });
    colBox(colliders, livX, livZ + 0.1, 2.1 * fs, 1.05, 0.55);
    l.box(0xd2695a, 0.5, 0.07, 0.36, livX - 0.55, coffeeY + 0.035, livZ, { ry: 0.24 });
    l.box(0x5a8ab0, 0.44, 0.06, 0.32, livX - 0.52, coffeeY + 0.1, livZ + 0.02, { ry: -0.12 });
    l.cyl(0xf2f2f2, 0.17, 0.15, livX + 0.55, coffeeY + 0.075, livZ - 0.18, {}); // taza
    l.torus(0xf2f2f2, 0.13, livX + 0.66, coffeeY + 0.08, livZ - 0.18, { ry: Math.PI / 2 });
    l.cyl(0x6b4a30, 0.15, 0.02, livX + 0.55, coffeeY + 0.15, livZ - 0.18, {});
    l.box(0x22262b, 0.09, 0.035, 0.3, livX + 0.82, coffeeY + 0.02, livZ + 0.22, { ry: 0.5 }); // mando
    l.cyl(0xc98f4e, 0.52, 0.16, livX + 0.05, coffeeY + 0.08, livZ + 0.28, {}); // frutero
    for (let i = 0; i < 5; i++) {
      l.sph(pick(r, [0xe67e22, 0xd23b3b, 0xf7c948, 0x9fd356]), 0.17, 0.17, 0.17,
        livX + rand(r, -0.16, 0.24), coffeeY + 0.2 + (i > 3 ? 0.13 : 0), livZ + 0.28 + rand(r, -0.13, 0.13), {});
    }
    addArmchair(l, livX - 3.6 * fs, livZ + 0.7, Math.PI / 2 + 0.42, shade(sofaColor, 1.14), {});
    colBox(colliders, livX - 3.6 * fs, livZ + 0.7, 1.08, 1.08, 1);
    addTable(l, livX + 3.15 * fs, livZ + 1.95, 0, 0.85, 0.85, { round: true, height: 0.62, wood: 0x6b4a30 });
    addTableLamp(l, livX + 3.15 * fs, 0.7, livZ + 1.95, pick(r, [0xf2e3c6, 0xe8b4b8, 0xa8c8dd]));
    addFloorLamp(l, livX - 3.9 * fs, livZ + 2.6, 0xf2e3c6);
    addBookshelf(l, -innerW / 2 + 0.3, depth * 0.05, Math.PI / 2, 3.4 * fs, 2.5, r);
    colBox(colliders, -innerW / 2 + 0.3, depth * 0.05, 0.5, 3.4 * fs, 2.5);
    addPlant(l, partX - 0.85, depth * 0.4, 1.45, { rng: r });
    addArt(l, partX - 0.14, 1.95, depth * 0.24, 1.7, 1.25, artV, { ry: -Math.PI / 2 });
    addArt(l, -width * 0.3, 2.05, innerD / 2 - 0.06, 1.35, 1.0, artV + 1, { ry: Math.PI });
    addClock(l, partX - 0.14, 2.45, depth * 0.34, { ry: -Math.PI / 2 });
    // ventilador de techo del salón
    l.cyl(0x596068, 0.07, 0.5, livX, ceilY - 0.25, livZ, {});
    l.sph(0x8a8f96, 0.42, 0.3, 0.42, livX, ceilY - 0.55, livZ, {});
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * Math.PI * 2 + 0.4;
      l.box(0x9a744e, 1.55, 0.035, 0.34, livX + Math.cos(a) * 0.95, ceilY - 0.52, livZ + Math.sin(a) * 0.95,
        { ry: -a, rz: 0.1 });
    }
    l.glowSph(0xffe9bb, 0.34, 0.3, 0.34, livX, ceilY - 0.82, livZ, {});

    // ---------- cocina ----------
    const cabColor = pick(r, [0x5f7d6b, 0x4a6b8a, 0xe8e2d4, 0x7d5a4a, 0x3f5a52]);
    const kitchenRun = (x, z, ry, length, o = {}) => {
      const s = l.sub(x, 0, z, ry);
      s.box(shade(cabColor, 0.78), length, 0.14, 0.66, 0, 0.07, 0, {}); // zócalo
      s.box(cabColor, length, 0.78, 0.68, 0, 0.53, 0, { shadow: 'both' });
      const units = Math.max(2, Math.round(length / 0.92));
      for (let i = 0; i < units; i++) {
        const ux = -length / 2 + (i + 0.5) * length / units;
        s.box(shade(cabColor, 1.1), length / units - 0.09, 0.52, 0.035, ux, 0.42, 0.355, {});
        s.box(shade(cabColor, 0.9), length / units - 0.09, 0.17, 0.035, ux, 0.8, 0.355, {}); // cajón
        s.cyl(0xc9a86a, 0.035, 0.34, ux, 0.8, 0.4, { rz: Math.PI / 2 });
        s.sph(0xc9a86a, 0.055, 0.055, 0.055, ux + length / units / 2 - 0.16, 0.62, 0.4, {});
      }
      s.texBox(marbleTex(), length + 0.08, 0.07, 0.78, 0, 0.955, 0.02, { fallback: 0xeceae6 });
      // salpicadero de azulejo
      {
        const bp = s.pt(0, 1.35, -0.36);
        uvPlane(b, tileTex('backsplash', 0xa8c8c0, '#7d9a92', 6), length, 0.72,
          length / 1.1, 0.72 / 1.1, bp[0], bp[1], bp[2], { ry: s.ry, fallback: 0xa8c8c0 });
      }
      if (o.uppers !== false) {
        const upLen = length * (o.upperFrac ?? 0.72);
        const ux0 = o.upperX ?? -length * 0.1;
        s.box(cabColor, upLen, 0.95, 0.42, ux0, 2.42, -0.14, { shadow: 'both' });
        const uu = Math.max(2, Math.round(upLen / 0.92));
        for (let i = 0; i < uu; i++) {
          const ux = ux0 - upLen / 2 + (i + 0.5) * upLen / uu;
          s.box(shade(cabColor, 1.12), upLen / uu - 0.08, 0.82, 0.03, ux, 2.42, 0.085, {});
          s.cyl(0xc9a86a, 0.03, 0.26, ux, 2.06, 0.12, { rz: Math.PI / 2 });
        }
        s.glowBox(0xffe2a8, upLen - 0.2, 0.035, 0.05, ux0, 1.93, 0.02, {}); // luz bajo mueble
        s.box(shade(cabColor, 0.85), upLen + 0.14, 0.09, 0.5, ux0, 2.94, -0.14, {});
      }
      return s;
    };
    const backRunLen = width * 0.44;
    kitchenRun(-width * 0.27, -innerD / 2 + 0.42, 0, backRunLen, { upperFrac: 0.55, upperX: -width * 0.1 });
    kitchenRun(-innerW / 2 + 0.42, -depth * 0.26, Math.PI / 2, depth * 0.42, { upperFrac: 0.8 });
    colBox(colliders, -width * 0.27, -innerD / 2 + 0.42, backRunLen, 0.82, 1);
    colBox(colliders, -innerW / 2 + 0.42, -depth * 0.26, 0.82, depth * 0.42, 1);
    // fregadero bajo la ventana trasera + grifo
    const sinkX = -width * 0.32, sinkZ = -innerD / 2 + 0.42;
    l.box(0x596068, 1.15, 0.1, 0.58, sinkX, 0.97, sinkZ, {});
    l.box(0x3a4048, 1.0, 0.16, 0.46, sinkX, 0.94, sinkZ, {});
    l.box(0x9fd3e8, 0.92, 0.03, 0.4, sinkX, 0.99, sinkZ, {});
    l.cyl(0xc9ced4, 0.07, 0.42, sinkX, 1.2, sinkZ - 0.3, {});
    l.cyl(0xc9ced4, 0.055, 0.5, sinkX, 1.42, sinkZ - 0.08, { rx: Math.PI / 2 });
    l.cyl(0xc9ced4, 0.05, 0.18, sinkX, 1.34, sinkZ + 0.16, {});
    l.box(0xc9ced4, 0.3, 0.05, 0.07, sinkX + 0.22, 1.12, sinkZ - 0.3, {});
    l.box(0xf2c14e, 0.24, 0.07, 0.16, sinkX + 0.78, 1.03, sinkZ + 0.1, { ry: 0.4 }); // esponja
    l.cyl(0x3fae5a, 0.11, 0.3, sinkX - 0.78, 1.14, sinkZ - 0.18, {}); // detergente
    // vitrocerámica + horno en el tramo lateral
    const stoveZ = -depth * 0.3, stoveX = -innerW / 2 + 0.42;
    l.box(0x14181d, 0.66, 0.05, 1.05, stoveX, 1.0, stoveZ, {});
    for (const [ox, oz, od] of [[-0.16, -0.28, 0.3], [0.16, -0.28, 0.24], [-0.16, 0.28, 0.24], [0.16, 0.28, 0.34]]) {
      l.cyl(0x2e343b, od, 0.025, stoveX + ox, 1.035, stoveZ + oz, {});
      l.torus(0x596068, od * 0.82, stoveX + ox, 1.045, stoveZ + oz, { rx: Math.PI / 2 });
    }
    l.box(0x22262b, 0.05, 0.62, 0.95, stoveX + 0.36, 0.5, stoveZ, {});
    l.glassPlane(0x33475c, 0.72, 0.42, stoveX + 0.395, 0.48, stoveZ, { ry: Math.PI / 2 });
    l.cyl(0xc9ced4, 0.045, 0.85, stoveX + 0.44, 0.88, stoveZ, { rx: Math.PI / 2 });
    for (let i = 0; i < 4; i++) l.cyl(0xc9ced4, 0.075, 0.06, stoveX + 0.38, 0.92, stoveZ - 0.36 + i * 0.24, { rz: Math.PI / 2 });
    l.box(0xe86a5a, 0.04, 0.5, 0.34, stoveX + 0.47, 0.58, stoveZ + 0.24, {}); // paño
    // olla y sartén
    l.cyl(0xb9c0c8, 0.4, 0.26, stoveX - 0.16, 1.17, stoveZ - 0.28, {});
    l.cyl(0x8b939c, 0.42, 0.05, stoveX - 0.16, 1.32, stoveZ - 0.28, {});
    l.sph(0x3a3f46, 0.09, 0.09, 0.09, stoveX - 0.16, 1.39, stoveZ - 0.28, {});
    l.cyl(0x2e343b, 0.44, 0.09, stoveX + 0.16, 1.08, stoveZ + 0.28, {});
    l.box(0x2e343b, 0.34, 0.04, 0.08, stoveX + 0.48, 1.1, stoveZ + 0.28, {});
    // campana extractora
    l.box(0xb9c0c8, 0.6, 0.14, 1.2, stoveX - 0.05, 1.98, stoveZ, {});
    l.cone(0xaab2ba, 0.95, 0.55, stoveX - 0.05, 2.3, stoveZ, { dz: 1.35 });
    l.box(0xb9c0c8, 0.44, 0.75, 0.6, stoveX - 0.12, 2.9, stoveZ, {});
    // nevera grande de doble puerta
    const fridgeX = width * 0.055, fridgeZ = -innerD / 2 + 0.52;
    l.box(0xd8dde2, 1.45, 2.35, 0.92, fridgeX, 1.18, fridgeZ, { shadow: 'both' });
    for (const sx of [-1, 1]) {
      l.box(0xc9ced4, 0.68, 1.5, 0.05, fridgeX + sx * 0.36, 1.62, fridgeZ + 0.47, {});
      l.box(0xc9ced4, 0.68, 0.72, 0.05, fridgeX + sx * 0.36, 0.45, fridgeZ + 0.47, {});
      l.cyl(0x8b939c, 0.045, 0.85, fridgeX + sx * 0.09, 1.62, fridgeZ + 0.55, {});
    }
    l.box(0x33475c, 0.34, 0.5, 0.06, fridgeX - 0.38, 1.5, fridgeZ + 0.5, {}); // dispensador
    l.glowBox(0x9fd3e8, 0.2, 0.1, 0.03, fridgeX - 0.38, 1.72, fridgeZ + 0.53, {});
    for (let i = 0; i < 6; i++) { // imanes y notas
      l.box(pick(r, [0xd23b3b, 0xf7c948, 0x3fae5a, 0xffffff]), 0.13, 0.16, 0.02,
        fridgeX + rand(r, 0.14, 0.62), rand(r, 1.15, 2.15), fridgeZ + 0.51, { rz: rand(r, -0.2, 0.2) });
    }
    colBox(colliders, fridgeX, fridgeZ, 1.48, 0.96, 2.35);
    // microondas, cafetera, tostadora, utensilios sobre la encimera
    const mwX = -width * 0.44, mwZ = -innerD / 2 + 0.45;
    l.box(0x2e343b, 0.85, 0.52, 0.55, mwX, 1.26, mwZ, {});
    l.glassPlane(0x1c2836, 0.58, 0.36, mwX - 0.08, 1.26, mwZ + 0.29, {});
    l.glowBox(0x51e07a, 0.16, 0.08, 0.02, mwX + 0.32, 1.42, mwZ + 0.29, {});
    const cfX = -width * 0.16;
    l.box(0x3a3f46, 0.5, 0.62, 0.55, cfX, 1.31, mwZ, {});
    l.cyl(0xbfe0ee, 0.34, 0.3, cfX, 1.16, mwZ + 0.34, {});
    l.cyl(0x5a3620, 0.31, 0.2, cfX, 1.12, mwZ + 0.34, {});
    l.glowBox(0xff5252, 0.07, 0.05, 0.02, cfX + 0.16, 1.52, mwZ + 0.29, {});
    l.box(0xd8dde2, 0.48, 0.3, 0.32, -innerW / 2 + 0.45, 1.15, -depth * 0.12, { ry: Math.PI / 2 });
    l.box(0xe8c87a, 0.3, 0.16, 0.05, -innerW / 2 + 0.45, 1.36, -depth * 0.12, { ry: Math.PI / 2, rz: 0.06 });
    l.box(0x8a623e, 0.34, 0.42, 0.24, -width * 0.2, 1.21, mwZ - 0.05, {}); // bloque cuchillos
    for (let i = 0; i < 3; i++) l.box(0x3a3f46, 0.05, 0.3, 0.05, -width * 0.2 - 0.09 + i * 0.09, 1.52, mwZ - 0.05, { rz: rand(r, -0.14, 0.14) });
    l.box(0xc9a06a, 0.62, 0.04, 0.42, -width * 0.36, 1.02, -innerD / 2 + 0.85, { ry: 0.2 }); // tabla
    l.sph(0xd23b3b, 0.16, 0.16, 0.16, -width * 0.37, 1.12, -innerD / 2 + 0.82, {});
    l.sph(0x3fae5a, 0.15, 0.15, 0.15, -width * 0.34, 1.11, -innerD / 2 + 0.92, {});
    // isla con taburetes
    const islX = -innerW / 2 + 1.88 + 1.975 * fk, islZ = -depth * 0.235;
    l.box(cabColor, 3.7 * fk, 0.86, 1.15, islX, 0.47, islZ, { shadow: 'both' });
    sIslandPanels(l, islX, islZ, cabColor);
    function sIslandPanels(ll, ix, iz, cc) {
      for (let i = 0; i < 4; i++) {
        const px = ix + (-1.35 + i * 0.9) * fk;
        ll.box(shade(cc, 1.1), 0.78 * fk, 0.62, 0.035, px, 0.48, iz + 0.59, {});
        ll.cyl(0xc9a86a, 0.03, 0.3, px, 0.74, iz + 0.63, { rz: Math.PI / 2 });
        ll.box(shade(cc, 0.92), 0.78 * fk, 0.62, 0.035, px, 0.48, iz - 0.59, {});
      }
    }
    l.texBox(marbleTex(), 3.95 * fk, 0.09, 1.5, islX, 0.95, islZ, { fallback: 0xeceae6 });
    colBox(colliders, islX, islZ, 3.95 * fk, 1.5, 1);
    for (let i = 0; i < 3; i++) addStool(l, islX + (-1.25 + i * 1.25) * fk, islZ + 1.25, pick(r, [0xc98f4e, 0x5a7d9a, 0x8c5a6b]));
    addPendant(l, islX - 1.1 * fk, islZ, ceilY, 0.95, 0x2e343b);
    addPendant(l, islX + 1.1 * fk, islZ, ceilY, 0.95, 0x2e343b);
    l.cyl(0xc98f4e, 0.6, 0.18, islX + 0.9, 1.09, islZ, {});
    for (let i = 0; i < 6; i++) l.sph(pick(r, [0xe67e22, 0xf7c948, 0x9fd356]), 0.19, 0.19, 0.19,
      islX + 0.9 + rand(r, -0.2, 0.2), 1.24 + (i > 3 ? 0.15 : 0), islZ + rand(r, -0.16, 0.16), {});
    l.box(0xf6efdc, 0.55, 0.05, 0.42, islX - 1.1, 1.08, islZ - 0.1, { rx: -0.5 }); // libro de recetas
    l.box(0xd2695a, 0.57, 0.03, 0.44, islX - 1.1, 1.05, islZ - 0.08, { rx: -0.5 });

    // ---------- comedor ----------
    const dinX = -width * 0.06 + (1 - fk) * 0.9, dinZ = -depth * 0.21;
    addRug(l, dinX, dinZ, 4.9 * fk, 3.6 * fk, artV + 1);
    const dinY = addTable(l, dinX, dinZ, 0, 3.3 * fk, 1.75, { height: 0.78, wood: 0x7a5236 });
    colBox(colliders, dinX, dinZ, 3.3 * fk, 1.75, 0.85);
    for (let i = 0; i < 3; i++) {
      const cx = dinX + (-1.15 + i * 1.15) * fk;
      addChair(l, cx, dinZ + 1.42, Math.PI, pick(r, [0xe8ddc8, 0xd9c8a8, 0xb8c8b0]), {});
      addChair(l, cx, dinZ - 1.42, 0, pick(r, [0xe8ddc8, 0xd9c8a8, 0xb8c8b0]), {});
      for (const sz of [-1, 1]) {
        l.box(0x8c5a6b, 0.52, 0.02, 0.38, cx, dinY + 0.012, dinZ + sz * 0.55, {});
        l.cyl(0xf8f6f0, 0.34, 0.035, cx, dinY + 0.04, dinZ + sz * 0.55, {});
        l.cyl(0xd8dde2, 0.22, 0.03, cx, dinY + 0.06, dinZ + sz * 0.55, {});
        l.cyl(0xbfe0ee, 0.11, 0.18, cx + 0.3, dinY + 0.1, dinZ + sz * 0.42, {});
      }
    }
    addChair(l, dinX - 2.15 * fk, dinZ, Math.PI / 2, 0xe8ddc8, { arms: true });
    addChair(l, dinX + 2.15 * fk, dinZ, -Math.PI / 2, 0xe8ddc8, { arms: true });
    l.cyl(0x5a8ab0, 0.3, 0.5, dinX, dinY + 0.25, dinZ, {}); // jarrón
    for (let i = 0; i < 7; i++) {
      const a = r() * Math.PI * 2;
      l.cyl(0x4a7d3a, 0.03, 0.55, dinX + Math.cos(a) * 0.1, dinY + 0.72, dinZ + Math.sin(a) * 0.1,
        { rx: Math.sin(a) * 0.4, rz: -Math.cos(a) * 0.4 });
      l.sph(pick(r, [0xe86a92, 0xf7c948, 0xffffff, 0xd2695a]), 0.2, 0.2, 0.2,
        dinX + Math.cos(a) * 0.24, dinY + 1.0 + rand(r, 0, 0.14), dinZ + Math.sin(a) * 0.24, {});
    }
    addPendant(l, dinX - 0.85, dinZ, ceilY, 0.85, 0xc9a86a, { globe: true });
    addPendant(l, dinX + 0.85, dinZ, ceilY, 0.85, 0xc9a86a, { globe: true });
    // aparador contra el tabique + arte (omitido en casas muy pequeñas:
    // sellaría el pasillo hacia la puerta del dormitorio)
    const sideX = partX - 0.42, sideZ = -depth * 0.02;
    if (fs >= 0.92) {
      l.box(0x6b4a30, 0.55, 0.95, 2.4, sideX, 0.52, sideZ, { shadow: 'both' });
      l.box(0x8a623e, 0.62, 0.07, 2.54, sideX, 1.03, sideZ, {});
      for (let i = 0; i < 3; i++) {
        l.box(0x7a5236, 0.04, 0.72, 0.64, sideX - 0.29, 0.52, sideZ - 0.75 + i * 0.75, {});
        l.sph(0xc9a86a, 0.06, 0.06, 0.06, sideX - 0.33, 0.52, sideZ - 0.75 + i * 0.75, {});
      }
      colBox(colliders, sideX, sideZ, 0.62, 2.4, 1.05);
      addPlant(l, sideX, sideZ + 0.85, 0.6, { y: 1.07, rng: r });
      l.cyl(0xc9a86a, 0.16, 0.42, sideX, 1.28, sideZ - 0.85, {});
      l.glowSph(0xffe9bb, 0.13, 0.2, 0.13, sideX, 1.56, sideZ - 0.85, {});
    }
    addArt(l, partX - 0.14, 2.05, sideZ, 1.9, 1.3, artV + 2, { ry: -Math.PI / 2 });
    // pasillo: alfombra larga y apliques
    addRug(l, partX - 1.15, depth * 0.02, 1.5, depth * 0.62, rugV + 3);
    for (const az of [-depth * 0.16, depth * 0.3]) {
      l.box(0xc9a86a, 0.1, 0.34, 0.18, partX - 0.16, 2.25, az, {});
      l.glowBox(0xffe2a8, 0.09, 0.24, 0.13, partX - 0.22, 2.25, az, {});
    }

    // ---------- dormitorio ----------
    const bedX = width * 0.3, bedZ = -innerD / 2 + 2.15;
    const bedW = 2.75 * fs, bedL = 3.9;
    addRug(l, bedX, bedZ + 0.5, 4.6, 5.2, rugV);
    const bedWood = 0x6b4a30;
    l.box(bedWood, bedW + 0.24, 0.42, bedL, bedX, 0.32, bedZ, { shadow: 'both' }); // base
    l.box(shade(bedWood, 0.9), bedW + 0.34, 1.55, 0.2, bedX, 0.95, bedZ - bedL / 2 + 0.02, { shadow: 'both' }); // cabecero
    for (let i = 0; i < 5; i++) {
      l.box(shade(bedWood, 1.14), 0.34, 1.28, 0.07, bedX - bedW / 2 + 0.32 + i * (bedW - 0.64) / 4, 0.98, bedZ - bedL / 2 + 0.14, {});
    }
    l.box(bedWood, bedW + 0.24, 0.72, 0.16, bedX, 0.55, bedZ + bedL / 2 - 0.02, {}); // piecero
    l.box(0xf8f6f0, bedW, 0.34, bedL - 0.16, bedX, 0.68, bedZ, {}); // colchón
    const blanketCol = pick(r, [0x7db3d9, 0xe89ab0, 0x9fd3a8, 0xf2cf8b, 0xb8a8dd]);
    l.texBox(beddingTex(rugV), bedW + 0.14, 0.2, bedL * 0.68, bedX, 0.86, bedZ + bedL * 0.14,
      { fallback: blanketCol });
    l.box(0xffffff, bedW + 0.1, 0.13, 0.62, bedX, 0.9, bedZ - bedL * 0.18, { rx: 0.1 }); // sábana doblada
    l.box(shade(blanketCol, 0.82), bedW + 0.16, 0.14, 0.55, bedX, 0.9, bedZ + bedL * 0.42, {}); // manta pie
    for (const sx of [-1, 1]) {
      l.box(0xffffff, 0.92, 0.24, 0.58, bedX + sx * bedW * 0.25, 0.96, bedZ - bedL / 2 + 0.62, { rx: -0.28 });
      l.box(shade(blanketCol, 1.1), 0.52, 0.52, 0.17, bedX + sx * bedW * 0.25, 0.98, bedZ - bedL / 2 + 1.05,
        { rx: -0.3, rz: sx * 0.12 });
    }
    colBox(colliders, bedX, bedZ, bedW + 0.3, bedL + 0.1, 1);
    for (const sx of [-1, 1]) { // mesitas de noche
      const nx = bedX + sx * (bedW / 2 + 0.62), nz = bedZ - bedL / 2 + 0.55;
      l.box(bedWood, 0.85, 0.62, 0.62, nx, 0.38, nz, { shadow: 'both' });
      l.box(shade(bedWood, 1.14), 0.92, 0.06, 0.68, nx, 0.72, nz, {});
      l.box(shade(bedWood, 0.85), 0.68, 0.2, 0.04, nx, 0.52, nz + 0.32, {});
      l.sph(0xc9a86a, 0.06, 0.06, 0.06, nx, 0.52, nz + 0.36, {});
      addTableLamp(l, nx, 0.75, nz - 0.08, pick(r, [0xf2e3c6, 0xe8b4b8]));
      l.box(pick(r, [0xd2695a, 0x5a8ab0]), 0.36, 0.06, 0.27, nx + sx * 0.12, 0.79, nz + 0.18, { ry: rand(r, -0.4, 0.4) });
      colBox(colliders, nx, nz, 0.88, 0.66, 0.8);
    }
    l.box(0x22262b, 0.3, 0.16, 0.08, bedX - bedW / 2 - 0.62, 0.84, bedZ - bedL / 2 + 0.82, {}); // despertador
    l.glowPlane(0xff7a5c, 0.24, 0.1, bedX - bedW / 2 - 0.62, 0.84, bedZ - bedL / 2 + 0.87, {});
    // armario empotrado con espejo en pared derecha
    const wardZ = -depth * 0.24, wardLen = 4.9 * fk;
    l.box(0xe8ddc8, 0.78, 2.72, wardLen, innerW / 2 - 0.42, 1.36, wardZ, { shadow: 'both' });
    l.box(0xd8c8a8, 0.88, 0.16, wardLen + 0.16, innerW / 2 - 0.42, 2.8, wardZ, {});
    for (let i = 0; i < 4; i++) {
      const dz = wardZ - wardLen / 2 + (i + 0.5) * wardLen / 4;
      if (i === 1) {
        l.plane(0xcfe6ef, wardLen / 4 - 0.18, 2.2, innerW / 2 - 0.83, 1.42, dz, { ry: -Math.PI / 2 });
        l.glassPlane(0xffffff, 0.3, 2.0, innerW / 2 - 0.85, 1.42, dz - 0.14, { ry: -Math.PI / 2, rz: 0.3 });
      } else {
        l.box(0xf0e6d2, 0.05, 2.42, wardLen / 4 - 0.14, innerW / 2 - 0.83, 1.36, dz, {});
        l.box(0xe0d0b0, 0.055, 1.9, wardLen / 4 - 0.42, innerW / 2 - 0.845, 1.36, dz, {});
      }
      l.cyl(0xc9a86a, 0.04, 0.55, innerW / 2 - 0.9, 1.3, dz + wardLen / 8 - 0.12, {});
    }
    colBox(colliders, innerW / 2 - 0.42, wardZ, 0.82, wardLen, 2.72);
    // cómoda + espejo + escritorio
    const dressX = partX + 0.5, dressZ = -depth * 0.36;
    l.box(bedWood, 0.62, 1.05, 2.7 * fk, dressX, 0.58, dressZ, { shadow: 'both' });
    l.box(shade(bedWood, 1.14), 0.7, 0.07, 2.84 * fk, dressX, 1.14, dressZ, {});
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
      l.box(shade(bedWood, 0.88), 0.04, 0.4, 0.78 * fk, dressX + 0.33, 0.36 + j * 0.48, dressZ + (-0.88 + i * 0.88) * fk, {});
      l.sph(0xc9a86a, 0.055, 0.055, 0.055, dressX + 0.37, 0.36 + j * 0.48, dressZ + (-0.88 + i * 0.88) * fk, {});
    }
    colBox(colliders, dressX, dressZ, 0.72, 2.8 * fk, 1.15);
    addMirror(l, partX + 0.14, 2.1, dressZ, 1.5, 1.15, { ry: Math.PI / 2 });
    addPlant(l, dressX, dressZ + 1.05, 0.58, { y: 1.18, rng: r });
    l.box(0xe86a92, 0.34, 0.12, 0.26, dressX, 1.24, dressZ - 0.9, { ry: 0.2 }); // joyero
    const deskX = width * 0.42, deskZ = partZ - 1.05;
    addTable(l, deskX, deskZ, Math.PI, 2.0, 0.85, { height: 0.78, wood: 0x8a623e });
    colBox(colliders, deskX, deskZ, 2.0, 0.9, 0.85);
    addChair(l, deskX, deskZ - 0.95, 0, 0x5a7d9a, { arms: true });
    l.box(0xb9c0c8, 0.62, 0.04, 0.44, deskX - 0.25, 0.87, deskZ, {}); // portátil
    l.box(0x2e343b, 0.62, 0.44, 0.035, deskX - 0.25, 1.08, deskZ + 0.22, { rx: 0.22 });
    l.glowPlane(0x9fd3e8, 0.54, 0.36, deskX - 0.25, 1.08, deskZ + 0.2, { rx: 0.22, ry: Math.PI });
    addTableLamp(l, deskX + 0.72, 0.85, deskZ + 0.12, 0xa8c8dd);
    addBooks(l, deskX + 0.35, 0.85, deskZ - 0.18, 0.55, r, { depth: 0.2 });
    addArt(l, bedX, 2.35, -innerD / 2 + 0.06, 2.2, 1.05, artV, {});
    addPlant(l, partX + 0.85, -innerD / 2 + 0.85, 1.25, { rng: r });
    addPendant(l, bedX, bedZ + 0.4, ceilY, 0.62, 0xe8b4b8, { globe: true });
    // banqueta a los pies de la cama + cesta
    l.box(shade(blanketCol, 0.9), 2.2, 0.34, 0.55, bedX, 0.42, bedZ + bedL / 2 + 0.62, { shadow: 'both' });
    for (const sx of [-1, 1]) l.cyl(bedWood, 0.07, 0.28, bedX + sx * 0.95, 0.14, bedZ + bedL / 2 + 0.62, {});
    l.cyl(0xc9a06a, 0.62, 0.55, bedX + bedW / 2 + 0.75, 0.28, bedZ + bedL / 2 + 0.4, {});
    l.sph(0xf2e3c6, 0.52, 0.36, 0.52, bedX + bedW / 2 + 0.75, 0.62, bedZ + bedL / 2 + 0.4, {});

    // ---------- baño ----------
    const bathTileCol = 0xdceef0;
    // alicatado bajo en paredes del baño
    l.plane(bathTileCol, depth / 2 - partZ, 1.45, innerW / 2 - 0.04, 0.78, (partZ + depth / 2) / 2, { ry: -Math.PI / 2 });
    l.plane(bathTileCol, width / 2 - partX, 1.45, (partX + width / 2) / 2, 0.78, innerD / 2 - 0.04, { ry: Math.PI });
    l.plane(bathTileCol, width / 2 - partX, 1.45, (partX + width / 2) / 2, 0.78, partZ + 0.16, {});
    l.box(0x8fb4ba, 0.06, 0.09, depth / 2 - partZ, innerW / 2 - 0.05, 1.54, (partZ + depth / 2) / 2, {});
    // bañera exenta ovalada
    const tubX = width * 0.38, tubZ = depth * 0.3;
    l.cyl(0xf8f6f0, 1.55 * fs, 0.72, tubX, 0.44, tubZ, { dz: 2.9 * fs, shadow: 'both' });
    l.cyl(0xd8e8ec, 1.34 * fs, 0.1, tubX, 0.78, tubZ, { dz: 2.68 * fs });
    l.cyl(0x9fd3e8, 1.22 * fs, 0.06, tubX, 0.76, tubZ, { dz: 2.52 * fs });
    for (let i = 0; i < 9; i++) { // espuma
      l.sph(0xffffff, rand(r, 0.2, 0.4), 0.16, rand(r, 0.2, 0.4),
        tubX + rand(r, -0.42, 0.42), 0.84, tubZ + rand(r, -1.0, 1.0), {});
    }
    for (const [lx, lz] of [[-0.55, -1.15], [0.55, -1.15], [-0.55, 1.15], [0.55, 1.15]]) {
      l.sph(0xc9a86a, 0.18, 0.22, 0.18, tubX + lx, 0.1, tubZ + lz, {});
    }
    l.cyl(0xc9ced4, 0.07, 0.95, tubX, 0.48, tubZ - 1.62, {}); // grifo de pie
    l.cyl(0xc9ced4, 0.055, 0.55, tubX, 0.98, tubZ - 1.38, { rx: Math.PI / 2 });
    l.cyl(0xc9ced4, 0.05, 0.2, tubX, 0.9, tubZ - 1.14, {});
    l.sph(0xf7c948, 0.24, 0.2, 0.3, tubX + 0.3, 0.88, tubZ + 0.7, {}); // patito
    l.sph(0xf7c948, 0.17, 0.17, 0.17, tubX + 0.3, 1.02, tubZ + 0.82, {});
    l.cone(0xe67e22, 0.13, 0.16, tubX + 0.3, 1.0, tubZ + 0.97, { rx: Math.PI / 2 });
    colBox(colliders, tubX, tubZ, 1.6 * fs, 2.95 * fs, 0.85);
    addRug(l, tubX - 1.35, tubZ, 1.1, 2.6, 2);
    // ducha acristalada en esquina
    const shX = innerW / 2 - 1.05, shZ = partZ + 1.25;
    floorPlane(b, tileTex('showerTile', 0x9fc8d4, '#6d9aa8', 8), 2.0, 2.3, shX, shZ, 0.11, 1.6, { fallback: 0x9fc8d4 });
    l.glassBox(0xbfe0ee, 0.06, 2.25, 2.3, shX - 1.0, 1.18, shZ, {});
    l.glassBox(0xbfe0ee, 2.0, 2.25, 0.06, shX, 1.18, shZ + 1.15, {});
    l.box(0x8a8f96, 0.09, 2.32, 0.09, shX - 1.0, 1.2, shZ + 1.15, {});
    l.box(0x8a8f96, 2.05, 0.08, 0.09, shX, 2.34, shZ + 1.15, {});
    l.box(0x8a8f96, 0.09, 0.08, 2.35, shX - 1.0, 2.34, shZ, {});
    l.cyl(0xc9ced4, 0.06, 1.15, innerW / 2 - 0.22, 1.95, shZ - 0.5, {});
    l.cyl(0xc9ced4, 0.05, 0.75, innerW / 2 - 0.55, 2.52, shZ - 0.5, { rz: Math.PI / 2 });
    l.cyl(0xb9c0c8, 0.42, 0.07, innerW / 2 - 0.92, 2.5, shZ - 0.5, {}); // alcachofa lluvia
    l.cyl(0xc9ced4, 0.14, 0.08, innerW / 2 - 0.1, 1.25, shZ - 0.5, { rz: Math.PI / 2 });
    l.box(0x8a623e, 0.55, 0.09, 1.5, innerW / 2 - 0.35, 0.52, shZ + 0.35, {}); // banco ducha
    for (let i = 0; i < 3; i++) {
      l.cyl(pick(r, [0x18b8c9, 0xe86a92, 0xf7c948]), 0.13, 0.34, innerW / 2 - 0.28, 0.74, shZ - 0.75 + i * 0.24, {});
    }
    colBox(colliders, shX, shZ, 2.05, 2.35, 2.3);
    // mueble lavabo doble contra el tabique
    const vanX = partX + 0.52, vanZ = depth * 0.27;
    l.box(0x5a7d8a, 0.85, 0.82, 3.0, vanX, 0.47, vanZ, { shadow: 'both' });
    l.texBox(marbleTex(), 0.98, 0.08, 3.16, vanX, 0.92, vanZ, { fallback: 0xeceae6 });
    for (let i = 0; i < 3; i++) {
      l.box(0x6b8f9c, 0.04, 0.62, 0.84, vanX + 0.44, 0.47, vanZ - 0.98 + i * 0.98, {});
      l.cyl(0xc9a86a, 0.03, 0.3, vanX + 0.48, 0.72, vanZ - 0.98 + i * 0.98, { rx: Math.PI / 2 });
    }
    for (const sz of [-1, 1]) {
      const bz = vanZ + sz * 0.78;
      l.cyl(0xf8f6f0, 0.62, 0.2, vanX + 0.05, 1.02, bz, { dz: 0.62 });
      l.cyl(0xd8e8ec, 0.5, 0.06, vanX + 0.05, 1.1, bz, {});
      l.cyl(0xc9ced4, 0.055, 0.36, vanX - 0.3, 1.14, bz, {});
      l.cyl(0xc9ced4, 0.045, 0.4, vanX - 0.14, 1.32, bz, { rz: Math.PI / 2 });
      l.box(0x18b8c9, 0.16, 0.26, 0.16, vanX - 0.28, 1.09, bz + 0.42, {}); // vaso cepillos
      l.cyl(0xd23b3b, 0.035, 0.3, vanX - 0.28, 1.3, bz + 0.42, { rz: 0.24 });
      l.cyl(0x2b6fd2, 0.035, 0.3, vanX - 0.24, 1.3, bz + 0.46, { rz: -0.2 });
    }
    colBox(colliders, vanX, vanZ, 1.0, 3.1, 1.05);
    addMirror(l, partX + 0.14, 1.95, vanZ - 0.78, 0.95, 1.25, { ry: Math.PI / 2 });
    addMirror(l, partX + 0.14, 1.95, vanZ + 0.78, 0.95, 1.25, { ry: Math.PI / 2 });
    for (const sz of [-1.55, 0, 1.55]) {
      l.glowSph(0xffe9bb, 0.17, 0.17, 0.17, partX + 0.3, 2.78, vanZ + sz * 0.72, {});
      l.cyl(0xc9a86a, 0.04, 0.22, partX + 0.18, 2.78, vanZ + sz * 0.72, { rz: Math.PI / 2 });
    }
    // inodoro
    const wcX = partX + 0.62, wcZ = depth * 0.42;
    l.box(0xf8f6f0, 0.42, 0.72, 0.78, wcX - 0.28, 0.78, wcZ, { shadow: 'both' }); // cisterna
    l.box(0xe8ecee, 0.46, 0.07, 0.84, wcX - 0.28, 1.17, wcZ, {});
    l.cyl(0xc9ced4, 0.16, 0.05, wcX - 0.28, 1.23, wcZ, {});
    l.cyl(0xf8f6f0, 0.72, 0.42, wcX + 0.22, 0.3, wcZ, { dz: 0.62, shadow: 'both' }); // taza
    l.torus(0xffffff, 0.62, wcX + 0.24, 0.55, wcZ, { rx: Math.PI / 2 });
    l.cyl(0xd8e8ec, 0.44, 0.05, wcX + 0.24, 0.53, wcZ, { dz: 0.4 });
    l.cyl(0xf8f6f0, 0.4, 0.3, wcX + 0.05, 0.15, wcZ, { dz: 0.44 });
    l.cyl(0xffffff, 0.17, 0.24, partX + 0.3, 0.78, wcZ + 0.62, { rx: Math.PI / 2 }); // papel
    l.box(0xffffff, 0.02, 0.34, 0.17, partX + 0.3, 0.56, wcZ + 0.72, {});
    colBox(colliders, wcX + 0.1, wcZ, 1.05, 0.85, 1.1);
    // toallero, toallas, estantería, cesta de ropa
    l.cyl(0xc9ced4, 0.045, 1.5, innerW / 2 - 0.18, 1.62, depth * 0.08, { rx: Math.PI / 2 });
    for (let i = 0; i < 2; i++) {
      const tz = depth * 0.08 - 0.4 + i * 0.8;
      l.box(pick(r, [0xa8d4e8, 0xf2d8e0, 0xcfe8d4]), 0.07, 0.95, 0.62, innerW / 2 - 0.2, 1.16, tz, {});
      l.box(0xffffff, 0.075, 0.14, 0.62, innerW / 2 - 0.2, 0.78, tz, {});
    }
    const shelfX = width * 0.44, shelfZ = innerD / 2 - 0.32;
    for (let i = 0; i < 3; i++) {
      l.box(0x8a623e, 1.7, 0.07, 0.5, shelfX, 0.75 + i * 0.62, shelfZ, {});
      for (let k = 0; k < 3; k++) {
        l.cyl(pick(r, [0xffffff, 0xa8d4e8, 0xf2d8e0, 0xcfe8d4]), 0.3, 0.52,
          shelfX - 0.52 + k * 0.52, 0.94 + i * 0.62, shelfZ, { rz: Math.PI / 2 });
      }
    }
    l.cyl(0xc9a06a, 0.72, 0.85, partX + 0.8, 0.43, depth * 0.11, {});
    l.sph(0xa8c8dd, 0.6, 0.4, 0.6, partX + 0.8, 0.92, depth * 0.11, {});
    l.sph(0xf2d8e0, 0.45, 0.34, 0.45, partX + 0.68, 1.02, depth * 0.11 + 0.14, {});
    addPlant(l, innerW / 2 - 0.75, innerD / 2 - 0.75, 1.05, { rng: r });
    addPendant(l, (partX + width / 2) / 2, depth * 0.22, ceilY, 0.55, 0xbfe0ee, { globe: true });
    addArt(l, (partX + width / 2) / 2, 2.15, partZ + 0.16, 1.25, 0.95, artV + 1, {});
  }

  b.finish(group);
  return {
    group, colliders, width, depth, height,
    doorPosition: { x: doorX, z: depth / 2 },
    doors, enterable,
    breakWindowAt: makeBreakWindowAt(windows),
  };
}

// ==================================================================== TIENDA
export function createShop(opts = {}) {
  const r = rngFrom(opts.seed ?? 9012);
  const width = opts.width ?? 30, depth = opts.depth ?? 26;
  const height = opts.height ?? 9;
  const enterable = opts.enterable !== false;
  const signText = (opts.signText || 'TIENDA CHATO').toUpperCase();
  const norm = signText.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const kind =
    /GYM|GIMNASIO|FIT/.test(norm) ? 'gym' :
    /CAFE|PIZZA|TACOS|HELADOS|RESTAURANTE|BAR\b|COMIDA/.test(norm) ? 'food' :
    /LIBROS|LIBRERIA/.test(norm) ? 'books' :
    /ROPA|MODA/.test(norm) ? 'clothes' :
    /FARMACIA/.test(norm) ? 'pharmacy' :
    /BARBERIA|PELUQUERIA/.test(norm) ? 'barber' : 'retail';
  const palettes = {
    retail: [0x2b6fd2, 0xf7c948], food: [0xc0392b, 0xf6efdc], gym: [0x22262b, 0xe63b3b],
    books: [0x3f5a4a, 0xf2e3c6], clothes: [0x4a3566, 0xf2d8e8], pharmacy: [0x1e8a5a, 0xffffff],
    barber: [0x26355c, 0xf2e3c6],
  };
  const [brand, brandFg] = palettes[kind];
  const color = opts.color ?? 0xf2e3c6;
  const group = new THREE.Group();
  const doors = [];
  const windows = makeWindowRegistry(group);
  const b = new Batch();
  const l = new L(b);
  const colliders = [];
  const trim = 0xf6f1e6;
  const wallT = 0.38;
  const innerW = width - wallT * 2, innerD = depth - wallT * 2;
  const ceilY = clamp(height - 1.5, 4.6, 5.6);
  const doorX = 0;
  const paint = kind === 'gym' ? 0xd8dde2 : kind === 'food' ? 0xf6ead8 : 0xf0ece2;
  const detail = enterable;

  // acera / plaza frontal
  floorPlane(b, concreteTex(), width + 15, depth + 15, 0, 0, 0.03, 7, { fallback: 0xa8adb2 });
  floorPlane(b, tileTex('shopPlaza', shade(brand, 1.6), '#8b939c', 6), width + 4, 6.4, 0, depth / 2 + 3.6, 0.055, 3.2,
    { fallback: 0xa8adb2 });
  l.box(brand, width + 4, 0.09, 0.35, 0, 0.07, depth / 2 + 6.7, {});

  // muros: escaparate con huecos reales, laterales y trasero con puerta de servicio
  const frontOps = [
    { u: -width * 0.275, w: width * 0.37, bottom: 0.45, top: 3.55 },
    { u: doorX, w: 2.3, bottom: 0, top: 3.05 },
    { u: width * 0.275, w: width * 0.37, bottom: 0.45, top: 3.55 },
  ];
  const sideOps = [
    { u: -depth * 0.24, w: 4.6, bottom: 1.5, top: 3.4 },
    { u: depth * 0.26, w: 3.4, bottom: 1.9, top: 3.4 },
  ];
  const backOps = [
    { u: width * 0.34, w: 1.15, bottom: 0, top: 2.3 },
    { u: -width * 0.18, w: 3.2, bottom: 2.1, top: 3.4 },
    { u: width * 0.12, w: 2.0, bottom: 2.3, top: 3.4 },
  ];
  const wallOpts = { thick: wallT, interior: paint, trim };
  addWall(b, 0, width, height, depth / 2 - wallT / 2, frontOps, color, wallOpts);
  addWall(b, Math.PI, width, height, depth / 2 - wallT / 2, backOps, shade(color, 0.96), wallOpts);
  addWall(b, Math.PI / 2, depth - wallT * 2, height, width / 2 - wallT / 2, sideOps, color, wallOpts);
  addWall(b, -Math.PI / 2, depth - wallT * 2, height, width / 2 - wallT / 2,
    sideOps.map((o) => ({ ...o, u: -o.u })), color, wallOpts);
  // zócalo, pilastras y bandas de fachada
  l.box(0x6d7278, width + 0.4, 0.55, depth + 0.4, 0, 0.27, 0, { shadow: 'both' });
  l.box(brand, width + 0.46, 0.12, depth + 0.46, 0, 0.56, 0, {});
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    l.box(shade(color, 0.9), 0.72, height, 0.72, sx * (width / 2 - 0.1), height / 2, sz * (depth / 2 - 0.1), { shadow: 'both' });
    l.box(brand, 0.84, 0.5, 0.84, sx * (width / 2 - 0.1), 3.78, sz * (depth / 2 - 0.1), {});
  }
  for (const [bw, bd, bx, bz] of [[width + 0.34, 0.36, 0, depth / 2], [width + 0.34, 0.36, 0, -depth / 2],
    [0.36, depth + 0.34, width / 2, 0], [0.36, depth + 0.34, -width / 2, 0]]) {
    l.box(trim, bw, 0.34, bd, bx, height - 0.42, bz, { shadow: 'both' });
    l.box(brand, bw, 0.18, bd, bx, 3.72, bz, {});
  }
  // ventanas planta alta (oficinas) y laterales
  if (height > 7.6) {
    const uy = clamp(height - 1.85, 5.9, 8.6);
    const nUp = Math.max(4, Math.round(width / 5.2));
    for (let i = 0; i < nUp; i++) {
      const ux = -width / 2 + (i + 0.5) * width / nUp;
      addWindow(b, 0, ux, uy, depth / 2, 2.3, 1.7,
        { frame: trim, fake: true, curtain: 0xe8e2d4, curtainClosed: r() < 0.45, blind: r() < 0.4 ? 0.5 : false, rng: r, acUnit: r() < 0.25 });
    }
    for (const theta of [Math.PI / 2, -Math.PI / 2]) {
      for (const fz of [-0.28, 0.05, 0.34]) {
        addWindow(b, theta, depth * fz, uy, width / 2, 2.0, 1.6,
          { frame: trim, fake: true, curtain: 0xe8e2d4, curtainClosed: r() < 0.5, rng: r });
      }
    }
  }
  // cristaleras laterales/traseras
  for (const theta of [Math.PI / 2, -Math.PI / 2]) {
    const sgn = theta > 0 ? 1 : -1;
    for (const op of sideOps) {
      const u = sgn > 0 ? op.u : -op.u;
      addWindow(b, theta, u, (op.bottom + op.top) / 2, width / 2, op.w, op.top - op.bottom,
        { frame: 0x2e343b, blind: 0.3, rng: r });
    }
  }
  addWindow(b, Math.PI, -width * 0.18, 2.75, depth / 2, 3.2, 1.3, { frame: 0x2e343b, blind: 0.55, rng: r });
  addWindow(b, Math.PI, width * 0.12, 2.85, depth / 2, 2.0, 1.1, { frame: 0x2e343b, frosted: true, rng: r });
  doors.push(addDoor(b, Math.PI, width * 0.34, depth / 2, 1.15, 2.3,
    { color: 0x596068, frame: trim, locked: !enterable, name: 'servicio' }));

  // ---------- escaparate ----------
  for (const sx of [-1, 1]) {
    const cx = sx * width * 0.275, cw = width * 0.37;
    l.box(0x2e343b, cw + 0.24, 0.2, 0.34, cx, 3.62, depth / 2 - 0.08, {});
    l.box(0x2e343b, cw + 0.24, 0.18, 0.4, cx, 0.4, depth / 2 - 0.05, {});
    l.box(brand, cw, 0.42, 0.1, cx, 0.22, depth / 2 + 0.04, {}); // faldón de marca
    const panes = Math.max(3, Math.round(cw / 2.6));
    for (let i = 0; i <= panes; i++) {
      l.box(0x2e343b, 0.14, 3.15, 0.2, cx - cw / 2 + i * cw / panes, 2.0, depth / 2 - 0.14, {});
    }
    l.box(0x2e343b, cw, 0.12, 0.18, cx, 2.72, depth / 2 - 0.14, {});
    for (let i = 0; i < panes; i++) {
      const px = cx - cw / 2 + (i + 0.5) * cw / panes;
      const pane = new THREE.Mesh(GEO.plane, MAT.glass);
      pane.scale.set(cw / panes - 0.12, 3.02, 1);
      pane.position.set(px, 2.0, depth / 2 - 0.16);
      b.mesh(pane);
      registerPane(windows, pane, px, 2.0, depth / 2 - 0.16, cw / panes - 0.12, 3.02, 0);
    }
    // plataforma de exhibición tras el cristal (mueble grande: con colisionador)
    l.box(0xf0ece2, cw - 0.5, 0.42, 1.5, cx, 0.24, depth / 2 - 1.25, { shadow: 'both' });
    l.box(brand, cw - 0.5, 0.09, 1.54, cx, 0.48, depth / 2 - 1.25, {});
    if (enterable) colBox(colliders, cx, depth / 2 - 1.25, cw - 0.5, 1.5, 0.55);
  }
  doors.unshift(addDoor(b, 0, doorX, depth / 2, 2.3, 3.05, {
    double: true, glass: true, color: 0x2e343b, frame: 0x2e343b,
    locked: !enterable, name: 'principal', maxAngle: 1.78,
  }));
  l.box(0x2e343b, 2.7, 0.55, 0.3, doorX, 3.32, depth / 2 - 0.1, {});
  l.glassPlane(0xa8d4e8, 2.3, 0.42, doorX, 3.32, depth / 2 - 0.12, {});
  l.texPlane(signTex(enterable ? 'ABIERTO' : 'CERRADO', enterable ? 0x1e8a5a : 0xc0392b, 0xffffff),
    1.35, 0.34, doorX + 2.15, 2.15, depth / 2 - 0.3,
    { glow: true, fallback: enterable ? 0x1e8a5a : 0xc0392b });
  l.texPlane(posterTex(kind === 'food' ? '¡NUEVO!' : kind === 'gym' ? 'ENTRENA' : 'OFERTA',
    kind === 'food' ? 'pruébalo hoy' : kind === 'gym' ? 'sin matrícula' : 'hasta -50%', brand, brandFg),
    1.25, 1.85, -width * 0.4, 2.05, depth / 2 - 0.34, { fallback: brand });
  l.texPlane(posterTex('CHATO', 'city · 24h', shade(brand, 0.8), 0xffffff),
    1.25, 1.85, width * 0.4, 2.05, depth / 2 - 0.34, { fallback: brand });

  // toldo a rayas con cenefa ondulada y tirantes
  const awnW = width * 0.9, awnY = 3.98;
  uvPlane(b, awningTex(), awnW, 2.5, awnW / 6.8, 1, 0, awnY, depth / 2 + 1.18,
    { rx: -Math.PI / 2 + 0.34, material: tintedTexMat(awningTex(), brand, true), cast: true, fallback: brand });
  uvPlane(b, awningTex(), awnW, 0.52, awnW / 6.8, 1, 0, awnY - 0.62, depth / 2 + 2.32,
    { material: tintedTexMat(awningTex(), brand, true), cast: true, fallback: brand });
  const scallops = Math.round(awnW / 0.85);
  for (let i = 0; i < scallops; i++) {
    l.sph(i % 2 ? 0xf4f1ea : brand, 0.82, 0.42, 0.18, -awnW / 2 + 0.45 + i * 0.85, awnY - 0.9, depth / 2 + 2.32, {});
  }
  for (const sx of [-1, -0.34, 0.34, 1]) {
    l.cyl(0x596068, 0.05, 2.5, sx * awnW * 0.46, awnY + 0.28, depth / 2 + 1.15, { rx: 1.18 });
  }
  // letrero principal + banderola perpendicular
  const signY = clamp(4.95, 4.6, height - 1.15);
  l.box(shade(brand, 0.82), width * 0.82, 1.42, 0.5, 0, signY, depth / 2 + 0.22, { shadow: 'both' });
  l.texPlane(signTex(signText, brand, brandFg, width * 0.63), width * 0.78, 1.24, 0, signY, depth / 2 + 0.5,
    { glow: true, fallback: brand });
  l.glowBox(0xffd98a, width * 0.82, 0.09, 0.12, 0, signY + 0.76, depth / 2 + 0.3, {});
  l.glowBox(0xffd98a, width * 0.82, 0.09, 0.12, 0, signY - 0.76, depth / 2 + 0.3, {});
  for (const sx of [-1, 1]) {
    l.box(shade(brand, 0.7), 0.4, 1.1, 0.42, sx * width * 0.43, signY, depth / 2 + 0.2, {});
    l.glowSph(0xffe2a8, 0.3, 0.3, 0.3, sx * width * 0.43, signY + 0.82, depth / 2 + 0.2, {});
  }
  const bladeX = width / 2 - 1.4;
  l.cyl(0x2e343b, 0.07, 2.3, bladeX, signY + 0.95, depth / 2 + 1.05, { rx: Math.PI / 2 });
  l.cyl(0x2e343b, 0.05, 1.5, bladeX, signY + 0.45, depth / 2 + 1.95, {});
  l.box(shade(brand, 0.85), 0.18, 1.7, 2.1, bladeX, signY - 0.55, depth / 2 + 1.95, { shadow: 'both' });
  l.texPlane(signTex(signText.split(' ')[0], brand, brandFg, 1.3), 1.95, 1.5, bladeX + 0.11, signY - 0.55, depth / 2 + 1.95,
    { ry: Math.PI / 2, glow: true, fallback: brand });
  l.texPlane(signTex(signText.split(' ')[0], brand, brandFg, 1.3), 1.95, 1.5, bladeX - 0.11, signY - 0.55, depth / 2 + 1.95,
    { ry: -Math.PI / 2, glow: true, fallback: brand });

  // ---------- azotea ----------
  l.box(trim, width + 0.7, 0.5, depth + 0.7, 0, height + 0.16, 0, { shadow: 'both' });
  floorPlane(b, gravelTex(), width - 0.8, depth - 0.8, 0, 0, height + 0.43, 5, { fallback: 0x6d6a66 });
  for (const [px, pz, pw, pd] of [[0, depth / 2 - 0.28, width, 0.55], [0, -depth / 2 + 0.28, width, 0.55],
    [width / 2 - 0.28, 0, 0.55, depth], [-width / 2 + 0.28, 0, 0.55, depth]]) {
    l.box(shade(color, 0.94), pw, 0.95, pd, px, height + 0.85, pz, { shadow: 'both' });
    l.box(brand, pw === width ? pw + 0.14 : 0.68, 0.13, pd === depth ? pd + 0.14 : 0.68, px, height + 1.38, pz, {});
  }
  const roofY = height + 0.43;
  for (let i = 0; i < 3; i++) {
    const ax = -width * 0.32 + i * width * 0.3, az = -depth * 0.22 + (i % 2) * depth * 0.3;
    l.box(0xb9c0c8, 3.6, 1.65, 2.5, ax, roofY + 0.9, az, { shadow: 'both' });
    l.box(0x9aa1a9, 3.75, 0.15, 2.65, ax, roofY + 1.8, az, {});
    for (const fx of [-0.9, 0.9]) {
      l.cyl(0x3a4048, 1.3, 0.14, ax + fx, roofY + 1.92, az, {});
      l.torus(0x7d858f, 1.36, ax + fx, roofY + 2.0, az, { rx: Math.PI / 2 });
    }
    l.cyl(0x9aa1a9, 0.45, 3.2, ax + 3.1, roofY + 0.55, az, { rz: Math.PI / 2 });
  }
  // extractor de cocina / ventilación
  const ventX = width * 0.34, ventZ = -depth * 0.32;
  l.cyl(0xaab2ba, 0.85, 1.7, ventX, roofY + 0.85, ventZ, { shadow: 'both' });
  l.cone(0x8b939c, 1.5, 0.7, ventX, roofY + 2.05, ventZ, {});
  l.cyl(0x596068, 0.3, 2.6, ventX - 2.2, roofY + 1.3, ventZ, {});
  l.sph(0x8b939c, 0.72, 0.72, 0.72, ventX - 2.2, roofY + 2.75, ventZ, {});
  // letrero de azotea sobre estructura
  if (r() < 0.6) {
    for (const sx of [-1, 1]) l.box(0x596068, 0.22, 2.6, 0.22, sx * width * 0.24, roofY + 1.3, depth / 2 - 2.2, {});
    l.box(0x596068, width * 0.56, 0.18, 0.18, 0, roofY + 2.35, depth / 2 - 2.2, {});
    l.box(shade(brand, 0.85), width * 0.58, 1.5, 0.3, 0, roofY + 3.3, depth / 2 - 2.2, { shadow: 'both' });
    l.texPlane(signTex(signText, brand, brandFg, width * 0.42), width * 0.55, 1.32, 0, roofY + 3.3, depth / 2 - 2.02,
      { glow: true, fallback: brand });
  }

  // ---------- exterior según tipo ----------
  for (const sx of [-1, 1]) {
    addPlant(l, sx * (width / 2 - 1.6), depth / 2 + 2.9, 1.3, { rng: r, flowers: true });
    l.box(0x8b939c, 1.5, 0.62, 1.5, sx * (width / 2 - 1.6), 0.31, depth / 2 + 2.9, {});
  }
  // papelera y aparcabicis
  l.cyl(0x3f5a52, 0.72, 1.05, -width / 2 + 2.2, 0.53, depth / 2 + 4.6, {});
  l.torus(0x2e4a42, 0.74, -width / 2 + 2.2, 1.08, depth / 2 + 4.6, { rx: Math.PI / 2 });
  l.cyl(0x22262b, 0.62, 0.08, -width / 2 + 2.2, 1.02, depth / 2 + 4.6, {});
  for (let i = 0; i < 4; i++) {
    const bx = width / 2 - 5.4 + i * 1.25;
    l.torus(0x8a8f96, 0.95, bx, 0.48, depth / 2 + 4.9, {});
  }
  if (kind === 'food') {
    for (const [tx, tz] of [[-width * 0.3, depth / 2 + 4.3], [-width * 0.13, depth / 2 + 4.6],
      [width * 0.16, depth / 2 + 4.4], [width * 0.32, depth / 2 + 4.2]]) {
      addTable(l, tx, tz, 0, 1.5, 1.5, { round: true, height: 0.78, wood: 0xf0ece2 });
      addChair(l, tx - 1.15, tz, Math.PI / 2, brand, {});
      addChair(l, tx + 1.15, tz, -Math.PI / 2, brand, {});
      l.cyl(0xd8dde2, 0.07, 2.5, tx, 1.25, tz, {});
      l.cone(brand, 2.9, 0.85, tx, 2.62, tz, { shadow: 'both' });
      l.sph(0xf6efdc, 0.18, 0.18, 0.18, tx, 3.12, tz, {});
      colBox(colliders, tx, tz, 1.5, 1.5, 0.85);
    }
    // pizarra menú en la acera
    const mbX = doorX + 3.1, mbZ = depth / 2 + 3.4;
    l.box(0x6b4a30, 1.15, 1.55, 0.09, mbX, 0.82, mbZ, { rx: -0.18, shadow: 'both' });
    l.texPlane(menuTex('MENÚ', 0.74), 1.0, 1.35, mbX, 0.84, mbZ + 0.07, { rx: -0.18, fallback: 0x26302b });
    l.box(0x6b4a30, 1.15, 1.55, 0.09, mbX, 0.82, mbZ - 0.42, { rx: 0.18 });
  } else if (kind === 'retail' || kind === 'pharmacy') {
    // máquina expendedora + cajas + expositor de calle
    const vmX = -width / 2 + 1.7, vmZ = depth / 2 + 1.35;
    l.box(brand, 1.35, 2.25, 0.95, vmX, 1.13, vmZ, { shadow: 'both' });
    l.glassPlane(0xbfe0ee, 0.82, 1.55, vmX - 0.16, 1.32, vmZ + 0.49, {});
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
      l.cyl(pick(r, [0xd23b3b, 0x2b6fd2, 0xf7c948, 0x3fae5a]), 0.15, 0.3,
        vmX - 0.42 + j * 0.27, 0.78 + i * 0.42, vmZ + 0.42, {});
    }
    l.glowBox(0x9fe8c9, 0.3, 0.22, 0.05, vmX + 0.44, 1.72, vmZ + 0.49, {});
    l.box(0x22262b, 0.9, 0.42, 0.06, vmX - 0.1, 0.32, vmZ + 0.49, {});
    colBox(colliders, vmX, vmZ, 1.45, 1.05, 2.25);
    for (let i = 0; i < 5; i++) {
      const cx = width / 2 - 2.6 + (i % 2) * 1.05, cz = depth / 2 + 1.5 + Math.floor(i / 2) * 0.4;
      l.box(pick(r, [0xc98f4e, 0x8a623e, 0x5a8ab0]), 0.95, 0.52, 0.95, cx, 0.27 + Math.floor(i / 3) * 0.54, cz,
        { ry: rand(r, -0.16, 0.16), shadow: 'both' });
    }
    if (kind === 'pharmacy') { // cruz luminosa
      l.glowBox(0x2ee08a, 0.42, 1.5, 0.3, width / 2 - 0.9, 4.6, depth / 2 + 0.85, {});
      l.glowBox(0x2ee08a, 1.5, 0.42, 0.3, width / 2 - 0.9, 4.6, depth / 2 + 0.85, {});
      l.box(0xf2f2f2, 1.7, 1.7, 0.16, width / 2 - 0.9, 4.6, depth / 2 + 0.62, {});
    }
  } else if (kind === 'barber') {
    // poste de barbero giratorio (estático) a rayas
    const px = doorX + 2.6, pz = depth / 2 + 1.15;
    l.cyl(0x2e343b, 0.5, 0.18, px, 0.09, pz, {});
    l.cyl(0xd8dde2, 0.16, 0.5, px, 0.4, pz, {});
    for (let i = 0; i < 7; i++) {
      l.cyl([0xd23b3b, 0xf2f2f2, 0x2b6fd2][i % 3], 0.44, 0.24, px, 0.78 + i * 0.24, pz, { rz: 0.0 });
    }
    l.sph(0xc9a86a, 0.34, 0.34, 0.34, px, 2.62, pz, {});
    l.cyl(0x2e343b, 0.56, 0.14, px, 2.42, pz, {});
  } else if (kind === 'books') {
    // carrito de libros de segunda mano
    const cx = doorX - 3.6, cz = depth / 2 + 2.6;
    l.box(0x6b4a30, 2.4, 0.12, 1.1, cx, 0.78, cz, { shadow: 'both' });
    l.box(0x6b4a30, 2.4, 0.12, 1.1, cx, 0.3, cz, {});
    for (const sx of [-1, 1]) l.box(0x5a4030, 0.1, 0.95, 1.1, cx + sx * 1.18, 0.55, cz, {});
    addBooks(l, cx, 0.85, cz, 2.1, r, { depth: 0.62 });
    addBooks(l, cx, 0.37, cz, 2.1, r, { depth: 0.62 });
    for (const sx of [-1, 1]) l.cyl(0x2e343b, 0.3, 0.09, cx + sx * 0.95, 0.15, cz + 0.42, { rx: Math.PI / 2 });
    colBox(colliders, cx, cz, 2.5, 1.2, 1.2);
  } else if (kind === 'gym') {
    l.texPlane(posterTex('SIN', 'matrícula', 0xe63b3b, 0xffffff), 1.7, 2.55, width / 2 + 0.06, 2.4, depth * 0.1,
      { ry: Math.PI / 2, fallback: 0xe63b3b });
  } else if (kind === 'clothes') {
    // perchero de saldos en la acera
    const rx0 = doorX - 4.2, rz0 = depth / 2 + 2.7;
    for (const sx of [-1, 1]) l.cyl(0x8a8f96, 0.07, 1.75, rx0 + sx * 1.35, 0.88, rz0, {});
    l.cyl(0x8a8f96, 0.06, 2.85, rx0, 1.78, rz0, { rz: Math.PI / 2 });
    for (let i = 0; i < 8; i++) {
      l.box(pick(r, [0xe86a92, 0x5a8ab0, 0xf7c948, 0x3fae5a, 0xf2f2f2, 0x8a4fd2]), 0.3, 0.95, 0.09,
        rx0 - 1.18 + i * 0.34, 1.26, rz0, { rz: rand(r, -0.05, 0.05) });
    }
    l.texPlane(signTex('SALDOS', 0xd23b3b, 0xffffff), 1.5, 0.42, rx0, 2.12, rz0, { glow: true, fallback: 0xd23b3b });
    colBox(colliders, rx0, rz0, 2.9, 0.5, 1.8);
  }

  // colisionadores de muros
  wallColliders(colliders, 0, depth / 2 - wallT / 2, -width / 2, width / 2,
    enterable ? [{ u: doorX, w: 2.36 }] : [], height, wallT + 0.04);
  wallColliders(colliders, Math.PI, depth / 2 - wallT / 2, -width / 2, width / 2,
    enterable ? [{ u: width * 0.34, w: 1.28 }] : [], height, wallT + 0.04);
  wallColliders(colliders, Math.PI / 2, width / 2 - wallT / 2, -depth / 2, depth / 2, [], height, wallT + 0.04);
  wallColliders(colliders, -Math.PI / 2, width / 2 - wallT / 2, -depth / 2, depth / 2, [], height, wallT + 0.04);

  // ============================================================ INTERIOR TIENDA
  if (enterable) {
    const floorTexByKind = {
      retail: () => tileTex('retailFloor', 0xe4e0d4, '#b8b2a2', 6),
      pharmacy: () => tileTex('pharmFloor', 0xf2f4f2, '#b9cdc2', 7),
      food: () => woodFloorTex(),
      books: () => woodFloorTex(),
      clothes: () => concreteTex(),
      gym: () => tileTex('gymFloor', 0x3c4249, '#262b31', 5),
      barber: () => tileTex('barberFloor', 0xe8e4da, '#4a4a52', 8),
    };
    floorPlane(b, floorTexByKind[kind](), innerW, innerD, 0, 0, 0.07, kind === 'food' || kind === 'books' ? 5.2 : 3.4,
      { fallback: 0xd8d2c4 });
    b.plane(kind === 'gym' ? 0x454e59 : 0xf6f1e6, innerW + 0.4, innerD + 0.4, 0, ceilY, 0,
      { rx: Math.PI / 2 });
    // vigas, conductos y luminarias
    for (let i = 0; i < 4; i++) {
      l.box(kind === 'gym' ? 0x2e343b : 0xd8cfc0, innerW, 0.26, 0.3, 0, ceilY - 0.13, -innerD / 2 + 2.6 + i * (innerD - 5.2) / 3, {});
    }
    l.cyl(0xb9c0c8, 0.72, innerD - 3, -width * 0.3, ceilY - 0.55, 0, { rx: Math.PI / 2 });
    l.cyl(0xb9c0c8, 0.55, innerW - 4, 0, ceilY - 0.5, -depth * 0.3, { rz: Math.PI / 2 });
    for (let i = 0; i < 5; i++) {
      l.torus(0x9aa1a9, 0.76, -width * 0.3, ceilY - 0.55, -innerD / 2 + 3 + i * (innerD - 6) / 4, {});
    }
    const lightRows = [-0.32, 0, 0.32];
    for (const fx of lightRows) {
      for (let i = 0; i < 4; i++) {
        const lx = width * fx, lz = -innerD / 2 + 3 + i * (innerD - 6) / 3;
        if (kind === 'food' || kind === 'books' || kind === 'barber') {
          addPendant(l, lx, lz, ceilY, 0.95, brand, { globe: kind === 'barber' });
        } else {
          l.box(0x2e343b, 0.14, 0.1, 2.2, lx, ceilY - 0.32, lz, {});
          l.glowBox(0xfff2cf, 0.3, 0.07, 2.05, lx, ceilY - 0.42, lz, {});
          l.cyl(0x596068, 0.04, 0.3, lx, ceilY - 0.15, lz - 0.9, {});
          l.cyl(0x596068, 0.04, 0.3, lx, ceilY - 0.15, lz + 0.9, {});
        }
      }
    }
    // pared de fondo de marca + carteles
    l.plane(shade(brand, 1.45), innerW, ceilY, 0, ceilY / 2, -innerD / 2 + 0.05, {});
    l.box(brand, innerW, 0.5, 0.1, 0, ceilY - 0.55, -innerD / 2 + 0.1, {});
    l.texPlane(signTex(signText, brand, brandFg, 11), Math.min(12, width * 0.5), 1.05, 0, ceilY - 0.55, -innerD / 2 + 0.17,
      { glow: true, fallback: brand });
    const posterWords = {
      retail: [['OFERTA', '2x1 hoy'], ['FRESCO', 'cada día'], ['CHATO', 'precios bajos']],
      food: [['MENÚ', 'del día'], ['DULCE', 'recién hecho'], ['CAFÉ', 'de especialidad']],
      gym: [['FUERZA', 'entrena duro'], ['CARDIO', 'quema calorías'], ['YOGA', 'clases diarias']],
      books: [['LEE', 'más libros'], ['NOVEDAD', 'esta semana'], ['CLÁSICOS', 'imprescindibles']],
      clothes: [['NUEVA', 'colección'], ['SALDOS', 'hasta -50%'], ['MODA', 'urbana']],
      pharmacy: [['SALUD', 'cuídate'], ['VITAMINAS', 'energía diaria'], ['DERMO', 'piel sana']],
      barber: [['CORTE', 'clásico'], ['BARBA', 'afeitado pro'], ['ESTILO', 'desde 2010']],
    }[kind];
    posterWords.forEach(([t1, t2], i) => {
      const pz = -depth * 0.28 + i * depth * 0.27;
      const pTex = posterTex(posterWords[i % 2][0], posterWords[i % 2][1], i % 2 ? shade(brand, 0.85) : brand, brandFg);
      l.box(0x2e343b, 0.07, 2.0, 1.42, -innerW / 2 + 0.06, 2.35, pz, {});
      l.texPlane(pTex, 1.3, 1.9, -innerW / 2 + 0.11, 2.35, pz, { ry: Math.PI / 2, fallback: brand });
      l.box(0x2e343b, 0.07, 2.0, 1.42, innerW / 2 - 0.06, 2.35, pz + depth * 0.1, {});
      l.texPlane(pTex, 1.3, 1.9, innerW / 2 - 0.11, 2.35, pz + depth * 0.1, { ry: -Math.PI / 2, fallback: brand });
    });
    // arcos de seguridad en la puerta + alfombra de entrada
    for (const sx of [-1, 1]) {
      l.box(0xd8dde2, 0.34, 1.55, 0.5, doorX + sx * 1.55, 0.78, depth / 2 - 1.7, { shadow: 'both' });
      l.glowBox(0x51e07a, 0.2, 0.12, 0.3, doorX + sx * 1.55, 1.62, depth / 2 - 1.7, {});
    }
    l.box(brand, 3.4, 0.04, 1.9, doorX, 0.1, depth / 2 - 1.6, {});

    const colIf = (x, z, w, d, h, ry = 0) => { if (enterable) colBox(colliders, x, z, w, d, h, ry); };
    const mannequin = (x, z, ry, outfit, o = {}) => {
      const s = l.sub(x, o.y ?? 0, z, ry);
      s.cyl(0x2e343b, 0.62, 0.07, 0, 0.04, 0, {});
      s.cyl(0x8a8f96, 0.06, 0.85, 0, 0.48, 0, {});
      s.sph(0xe8d8c8, 0.52, 0.78, 0.34, 0, 1.28, 0, {}); // torso
      s.box(outfit, 0.56, 0.72, 0.38, 0, 1.3, 0, {}); // prenda
      s.box(shade(outfit, 1.15), 0.58, 0.16, 0.4, 0, 1.62, 0, {});
      s.cyl(0x8a8f96, 0.09, 0.22, 0, 1.78, 0, {});
      s.sph(0xe8d8c8, 0.34, 0.42, 0.34, 0, 2.05, 0, {}); // cabeza
      if (!o.bald) s.sph(o.hair ?? 0x4a3626, 0.37, 0.3, 0.37, 0, 2.18, -0.03, {});
      for (const sx of [-1, 1]) {
        s.cyl(0xe8d8c8, 0.13, 0.78, sx * 0.36, 1.24, 0.04, { rz: sx * 0.22 });
        s.sph(0xe8d8c8, 0.14, 0.16, 0.14, sx * 0.45, 0.88, 0.04, {});
      }
      if (o.skirt) s.cone(outfit, 0.95, 0.75, 0, 0.78, 0, {});
    };
    const fridgeCase = (x, z, ry, length) => {
      const s = l.sub(x, 0, z, ry);
      s.box(0xe8ecf0, length, 2.25, 0.85, 0, 1.13, 0, { shadow: 'both' });
      s.box(brand, length, 0.42, 0.9, 0, 2.42, 0, {});
      s.texPlane(signTex(kind === 'pharmacy' ? 'FRÍO · SALUD' : 'BEBIDAS FRÍAS', brand, brandFg, 12),
        Math.min(length * 0.8, 4.5), 0.36, 0, 2.42, 0.47, { glow: true, fallback: brand });
      const doors = Math.max(2, Math.round(length / 1.5));
      for (let i = 0; i < doors; i++) {
        const dx = -length / 2 + (i + 0.5) * length / doors;
        s.box(0x2e343b, length / doors - 0.1, 1.95, 0.08, dx, 1.12, 0.42, {});
        s.glassPlane(0xbfe0ee, length / doors - 0.24, 1.8, dx, 1.12, 0.47, {});
        for (let row = 0; row < 4; row++) {
          s.box(0xd8dde2, length / doors - 0.3, 0.04, 0.5, dx, 0.42 + row * 0.48, 0.14, {});
          for (let k = 0; k < 4; k++) {
            s.cyl(pick(r, [0xd23b3b, 0x2b6fd2, 0xf7c948, 0x3fae5a, 0xff7a1a]), 0.14, 0.34,
              dx - length / doors / 2 + 0.32 + k * (length / doors - 0.55) / 3, 0.62 + row * 0.48, 0.16, {});
          }
        }
        s.cyl(0x8a8f96, 0.04, 0.8, dx + length / doors / 2 - 0.18, 1.15, 0.52, {});
      }
      s.glowBox(0xbfe8ff, length - 0.3, 0.06, 0.06, 0, 2.14, 0.46, {});
      colIf(x, z, length, 0.92, 2.3, ry);
    };
    const crateStack = (x, z, ry, label) => {
      const s = l.sub(x, 0, z, ry);
      for (let lvl = 0; lvl < 3; lvl++) {
        s.box(0x8a623e, 2.3 - lvl * 0.25, 0.42, 1.25, 0, 0.24 + lvl * 0.46, 0, { shadow: 'both' });
        for (let i = 0; i < 6; i++) {
          s.sph(pick(r, [0xe67e22, 0xd23b3b, 0x9fd356, 0xf7c948]), 0.3, 0.28, 0.3,
            -0.85 + (i % 3) * 0.62 + lvl * 0.1, 0.56 + lvl * 0.46, -0.28 + Math.floor(i / 3) * 0.56, {});
        }
      }
      s.box(0xf6efdc, 1.15, 0.42, 0.05, 0, 1.72, 0.35, { rx: -0.24 });
      s.texPlane(signTex(label, 0xf7c948, 0x5a4030, 3.1), 1.05, 0.34, 0, 1.72, 0.39, { rx: -0.24, fallback: 0xf7c948 });
      colIf(x, z, 2.4, 1.35, 1.5, ry);
    };
    const checkout = (x, z, ry) => {
      const s = l.sub(x, 0, z, ry);
      s.box(0x454e59, 3.6, 0.92, 1.05, 0, 0.5, 0, { shadow: 'both' }); // cinta
      s.box(0x22262b, 2.5, 0.08, 0.78, -0.42, 1.0, 0, {});
      for (let i = 0; i < 7; i++) s.box(0x3a4048, 0.07, 0.03, 0.78, -1.55 + i * 0.38, 1.05, 0, {});
      s.box(brand, 3.6, 0.22, 1.1, 0, 0.18, 0, {});
      for (let i = 0; i < 5; i++) {
        s.box(pick(r, [0xd23b3b, 0xf7c948, 0x3fae5a, 0x2b6fd2]), rand(r, 0.26, 0.44), rand(r, 0.24, 0.42), 0.34,
          -1.45 + i * 0.52, 1.22, rand(r, -0.16, 0.16), { ry: rand(r, -0.3, 0.3) });
      }
      addCounter(s, 2.35, 0, 0, 1.7, { color: brand, accent: 0xf7c948, register: true, registerX: 0.25, depth: 1.05 });
      // bolsas y cestas
      for (let i = 0; i < 3; i++) {
        s.box(0xf2f2f2, 0.42, 0.55, 0.3, 2.1 + i * 0.5, 0.3, 0.85, { ry: rand(r, -0.2, 0.2) });
        s.torus(brand, 0.3, 2.1 + i * 0.5, 0.62, 0.85, {});
      }
      for (let i = 0; i < 4; i++) {
        s.box(0xd23b3b, 0.62, 0.14, 0.46, -2.35, 0.16 + i * 0.15, 0.75, {});
        s.box(0x8c2b2b, 0.66, 0.05, 0.5, -2.35, 0.24 + i * 0.15, 0.75, {});
      }
      colIf(x + Math.cos(ry) * 0.7, z - Math.sin(ry) * 0.7, 5.05, 1.2, 1.1, ry);
    };

    if (kind === 'retail' || kind === 'pharmacy') {
      // estanterías perimetrales y góndolas con pasillos
      addShelfUnit(l, -innerW / 2 + 0.48, -depth * 0.08, Math.PI / 2, depth * 0.58, 2.5, r,
        { accent: brand, label: kind === 'pharmacy' ? 'CUIDADO' : 'DESPENSA', textureOnly: !detail });
      colIf(-innerW / 2 + 0.48, -depth * 0.08, 0.68, depth * 0.58, 2.5);
      fridgeCase(innerW / 2 - 0.55, -depth * 0.14, -Math.PI / 2, depth * 0.5);
      addShelfUnit(l, -width * 0.1, -innerD / 2 + 0.5, 0, width * 0.36, 2.5, r,
        { accent: brand, label: kind === 'pharmacy' ? 'VITAMINAS' : 'OFERTAS', textureOnly: !detail });
      colIf(-width * 0.1, -innerD / 2 + 0.5, width * 0.36, 0.68, 2.5);
      addShelfUnit(l, width * 0.26, -innerD / 2 + 0.5, 0, width * 0.3, 2.5, r,
        { accent: shade(brand, 0.85), label: kind === 'pharmacy' ? 'DERMO' : 'HOGAR', textureOnly: !detail });
      colIf(width * 0.26, -innerD / 2 + 0.5, width * 0.3, 0.68, 2.5);
      for (const gx of [-width * 0.24, width * 0.24]) {
        addShelfUnit(l, gx - 0.36, -depth * 0.1, Math.PI / 2, depth * 0.46, 1.85, r,
          { accent: brand, textureOnly: !detail });
        addShelfUnit(l, gx + 0.36, -depth * 0.1, -Math.PI / 2, depth * 0.46, 1.85, r,
          { accent: shade(brand, 0.85), textureOnly: !detail });
        colIf(gx, -depth * 0.1, 1.42, depth * 0.46, 1.9);
        // cartel colgante de pasillo
        l.cyl(0x596068, 0.035, 0.8, gx, ceilY - 0.4, depth * 0.16, {});
        l.texPlane(signTex(gx < 0 ? 'ALIMENTOS' : 'HOGAR Y MÁS', brand, brandFg), 2.6, 0.55,
          gx, ceilY - 1.05, depth * 0.16, { double: true, glow: true, fallback: brand });
      }
      crateStack(-width * 0.3, depth * 0.3, 0.12, kind === 'pharmacy' ? 'SALUD' : 'FRUTA $25');
      crateStack(width * 0.32, depth * 0.32, -0.1, kind === 'pharmacy' ? 'OFERTA' : 'VERDURA');
      checkout(width * 0.3, depth * 0.36, Math.PI);
      if (kind === 'pharmacy') {
        addCounter(l, -width * 0.32, depth * 0.36, Math.PI, 4.6, { color: 0xf2f4f2, accent: brand, register: true });
        colIf(-width * 0.32, depth * 0.36, 4.6, 0.95, 1.1);
        l.glowBox(0x2ee08a, 0.34, 1.25, 0.2, -width * 0.32, 2.6, depth * 0.36 - 0.7, {});
        l.glowBox(0x2ee08a, 1.25, 0.34, 0.2, -width * 0.32, 2.6, depth * 0.36 - 0.7, {});
      }
      addPlant(l, -width * 0.42, depth * 0.38, 1.15, { rng: r });
    } else if (kind === 'food') {
      const isPizza = /PIZZA/.test(norm), isTacos = /TACOS/.test(norm), isIce = /HELADOS/.test(norm);
      // mostrador trasero con vitrina
      addCounter(l, width * 0.02, -innerD / 2 + 2.5, 0, width * 0.52,
        { color: 0x5a4030, accent: 0xf7c948, register: true, registerX: width * 0.19, depth: 1.0, height: 1.12 });
      colIf(width * 0.02, -innerD / 2 + 2.5, width * 0.52, 1.1, 1.15);
      const caseX = -width * 0.13, caseZ = -innerD / 2 + 2.5;
      l.box(0x8a623e, 4.6, 0.14, 1.0, caseX, 1.22, caseZ, {});
      l.glassBox(0xbfe0ee, 4.6, 0.72, 0.95, caseX, 1.66, caseZ, {});
      l.box(0xc9a86a, 4.7, 0.09, 1.05, caseX, 2.06, caseZ, {});
      for (let row = 0; row < 2; row++) {
        l.box(0xf6efdc, 4.4, 0.05, 0.8, caseX, 1.38 + row * 0.36, caseZ, {});
        for (let i = 0; i < 7; i++) {
          const px = caseX - 1.9 + i * 0.63;
          if (isIce) {
            l.cyl(pick(r, [0xe86a92, 0xf7c948, 0x9fd3a8, 0x8a5a3b, 0xffffff]), 0.42, 0.3, px, 1.56 + row * 0.36, caseZ, {});
            l.sph(pick(r, [0xe86a92, 0xf7c948, 0xffffff]), 0.36, 0.24, 0.36, px, 1.74 + row * 0.36, caseZ, {});
          } else {
            l.cyl(0xf2f2f2, 0.44, 0.05, px, 1.43 + row * 0.36, caseZ, {});
            l.sph(pick(r, [0xe8a86a, 0xd2695a, 0xf2cf8b, 0x8a5a3b]), 0.36, 0.24, 0.36, px, 1.56 + row * 0.36, caseZ, {});
            l.sph(0xd23b3b, 0.13, 0.13, 0.13, px, 1.7 + row * 0.36, caseZ, {});
          }
        }
      }
      // menús sobre el mostrador
      for (const mx of [-width * 0.3, -width * 0.08, width * 0.14]) {
        l.box(0x6b4a30, 3.5, 1.9, 0.12, mx, 3.55, -innerD / 2 + 0.55, {});
        l.texPlane(menuTex(isPizza ? 'PIZZAS' : isTacos ? 'TACOS' : isIce ? 'HELADOS' : 'MENÚ', 1.92),
          3.3, 1.72, mx, 3.55, -innerD / 2 + 0.63, { fallback: 0x26302b });
      }
      // cocina visible: horno / plancha / máquina de café
      const kitX = width * 0.33, kitZ = -innerD / 2 + 1.15;
      if (isPizza) {
        l.box(0xa85a44, 3.4, 2.5, 1.7, kitX, 1.25, kitZ, { shadow: 'both' });
        uvPlane(b, brickTex(), 3.4, 2.5, 1.7, 1.25, kitX, 1.25, kitZ + 0.86, { fallback: 0xa85a44 });
        l.box(0x2e2018, 1.9, 1.15, 0.2, kitX, 1.15, kitZ + 0.88, {});
        l.glowPlane(0xff8a3a, 1.6, 0.85, kitX, 1.12, kitZ + 0.99, {});
        for (let i = 0; i < 5; i++) l.cone(pick(r, [0xffb36b, 0xff7a1a, 0xf7c948]), 0.3, 0.65,
          kitX - 0.6 + i * 0.3, 0.95, kitZ + 0.95, {});
        l.cyl(0x8b939c, 0.34, 1.6, kitX + 1.15, 3.1, kitZ, {});
        for (let i = 0; i < 3; i++) {
          l.cyl(0xe8c87a, 0.72, 0.07, kitX - 2.6, 1.28 + i * 0.09, kitZ + 1.35, {});
          l.cyl(0xd2695a, 0.62, 0.04, kitX - 2.6, 1.33 + i * 0.09, kitZ + 1.35, {});
        }
      } else if (isTacos) {
        l.box(0xb9c0c8, 3.6, 1.05, 1.5, kitX, 0.62, kitZ, { shadow: 'both' });
        l.box(0x3a4048, 3.3, 0.09, 1.25, kitX, 1.18, kitZ, {}); // comal
        for (let i = 0; i < 6; i++) {
          l.cyl(0xf2d8a0, 0.42, 0.035, kitX - 1.3 + (i % 3) * 1.1, 1.25, kitZ - 0.3 + Math.floor(i / 3) * 0.62, {});
          l.sph(0x8a5a3b, 0.3, 0.14, 0.3, kitX - 1.3 + (i % 3) * 1.1, 1.31, kitZ - 0.3 + Math.floor(i / 3) * 0.62, {});
        }
        l.cyl(0xd8dde2, 0.85, 1.25, kitX + 2.35, 0.72, kitZ, {}); // trompo
        l.cone(0xb06a3e, 0.95, 1.5, kitX + 2.35, 1.85, kitZ, { rx: Math.PI });
        l.sph(0xf7c948, 0.42, 0.42, 0.42, kitX + 2.35, 2.75, kitZ, {}); // piña
      } else {
        // máquina de espresso + molino + tazas
        l.box(0xb9c0c8, 1.9, 0.72, 0.85, kitX, 1.55, kitZ + 0.55, { shadow: 'both' });
        l.box(0x2e343b, 1.9, 0.2, 0.85, kitX, 1.98, kitZ + 0.55, {});
        for (const ox of [-0.5, 0.5]) {
          l.cyl(0x596068, 0.2, 0.24, kitX + ox, 1.32, kitZ + 0.95, {});
          l.cyl(0xffffff, 0.17, 0.14, kitX + ox, 1.13, kitZ + 0.98, {});
          l.cyl(0x5a3620, 0.15, 0.03, kitX + ox, 1.2, kitZ + 0.98, {});
        }
        l.cyl(0x3a3f46, 0.42, 0.85, kitX - 1.65, 1.62, kitZ + 0.5, {});
        l.cone(0x6b4a30, 0.62, 0.55, kitX - 1.65, 2.3, kitZ + 0.5, {});
        for (let i = 0; i < 5; i++) l.cyl(0xf2f2f2, 0.17, 0.13, kitX - 0.75 + i * 0.38, 2.15, kitZ + 0.55, {});
        l.box(0x5a4030, 3.4, 1.12, 1.05, kitX - 0.4, 0.6, kitZ + 0.55, { shadow: 'both' });
      }
      colIf(kitX, kitZ + 0.4, 4.2, 1.9, 2.2);
      // estantería de tazas/productos y nevera de bebidas
      addShelfUnit(l, -innerW / 2 + 0.48, -depth * 0.18, Math.PI / 2, depth * 0.42, 2.3, r,
        { accent: brand, label: 'PARA LLEVAR', textureOnly: !detail });
      colIf(-innerW / 2 + 0.48, -depth * 0.18, 0.68, depth * 0.42, 2.3);
      fridgeCase(innerW / 2 - 0.55, -depth * 0.2, -Math.PI / 2, depth * 0.36);
      // mesas, sillas y reservados
      const tableSpots = [[-0.3, 0.28], [-0.11, 0.3], [0.13, 0.29], [0.31, 0.27],
        [-0.28, 0.02], [0.02, 0.04], [0.28, 0.0], [-0.14, -0.2], [0.18, -0.22]];
      for (const [fx, fz] of tableSpots) {
        const tx = width * fx, tz = depth * fz;
        if (Math.abs(tx - doorX) < 2.2 && tz > depth * 0.2) continue;
        const round = r() < 0.55;
        const ty = addTable(l, tx, tz, r() * 0.6, round ? 1.55 : 1.8, round ? 1.55 : 1.25,
          { round, height: 0.78, wood: pick(r, [0x8a623e, 0xf0ece2, 0x6b4a30]) });
        const nCh = detail ? 4 : 2;
        for (let i = 0; i < nCh; i++) {
          const a = i / nCh * Math.PI * 2 + 0.4;
          addChair(l, tx + Math.cos(a) * 1.25, tz + Math.sin(a) * 1.25, -a - Math.PI / 2, pick(r, [brand, 0xe8ddc8, 0x5a7d6b]), {});
        }
        l.cyl(0xffffff, 0.34, 0.04, tx - 0.35, ty + 0.03, tz + 0.2, {});
        l.cyl(0xffffff, 0.17, 0.14, tx + 0.38, ty + 0.08, tz - 0.22, {});
        l.cyl(0x5a3620, 0.15, 0.03, tx + 0.38, ty + 0.15, tz - 0.22, {});
        l.cyl(0x5a8ab0, 0.16, 0.34, tx, ty + 0.17, tz, {});
        l.sph(pick(r, [0xe86a92, 0xf7c948, 0xffffff]), 0.24, 0.24, 0.24, tx, ty + 0.46, tz, {});
        colIf(tx, tz, 1.7, 1.7, 0.85);
      }
      for (let i = 0; i < 2; i++) { // reservados junto a la pared derecha
        const bz = depth * (0.3 - i * 0.24), bx = innerW / 2 - 1.15;
        l.box(brand, 1.15, 1.25, 2.5, bx + 0.45, 0.72, bz, { shadow: 'both' });
        l.box(shade(brand, 1.14), 0.95, 0.22, 2.3, bx + 0.35, 0.55, bz, {});
        addTable(l, bx - 0.75, bz, 0, 1.15, 2.1, { height: 0.78, wood: 0xf0ece2 });
        addChair(l, bx - 1.85, bz - 0.55, Math.PI / 2, 0xe8ddc8, {});
        addChair(l, bx - 1.85, bz + 0.55, Math.PI / 2, 0xe8ddc8, {});
        colIf(bx - 0.2, bz, 2.6, 2.5, 1.3);
      }
      addPlant(l, -width * 0.42, depth * 0.38, 1.3, { rng: r });
      addPlant(l, width * 0.42, -depth * 0.02, 1.15, { rng: r });
    } else if (kind === 'gym') {
      const treadmill = (x, z, ry) => {
        const s = l.sub(x, 0, z, ry);
        s.box(0x2e343b, 0.95, 0.28, 2.5, 0, 0.22, 0, { shadow: 'both' });
        s.box(0x14181d, 0.72, 0.07, 2.15, 0, 0.39, -0.08, {}); // banda
        s.box(0xe63b3b, 0.95, 0.1, 0.4, 0, 0.4, 1.05, {});
        for (const sx of [-1, 1]) {
          s.box(0x454e59, 0.11, 1.25, 0.11, sx * 0.44, 0.95, 1.08, { rx: -0.16 });
          s.box(0x2e343b, 0.1, 0.08, 0.85, sx * 0.46, 1.52, 0.78, {});
        }
        s.box(0x22262b, 1.05, 0.62, 0.14, 0, 1.72, 1.18, { rx: -0.14 });
        s.glowPlane(0x51c8e0, 0.82, 0.42, 0, 1.74, 1.1, { rx: -0.14, ry: Math.PI });
        s.glowBox(0xff5252, 0.3, 0.07, 0.03, 0, 1.42, 1.12, {});
        colIf(x, z, 1.05, 2.6, 1.9, ry);
      };
      const bike = (x, z, ry) => {
        const s = l.sub(x, 0, z, ry);
        s.box(0x454e59, 0.55, 0.16, 1.5, 0, 0.12, 0, {});
        s.cyl(0xe63b3b, 0.72, 0.14, 0, 0.55, 0.42, { rx: 0, rz: Math.PI / 2, dz: 0.72 });
        s.cyl(0x2e343b, 0.09, 0.95, 0, 0.85, 0.18, { rx: 0.5 });
        s.box(0x22262b, 0.42, 0.11, 0.5, 0, 1.18, -0.32, {}); // sillín
        s.cyl(0x8a8f96, 0.07, 0.75, 0, 1.25, 0.52, { rx: -0.25 });
        s.cyl(0x2e343b, 0.06, 0.72, 0, 1.62, 0.62, { rz: Math.PI / 2 });
        s.box(0x22262b, 0.5, 0.36, 0.08, 0, 1.78, 0.58, { rx: -0.2 });
        s.glowPlane(0x51c8e0, 0.4, 0.26, 0, 1.78, 0.53, { rx: -0.2, ry: Math.PI });
        for (const sx of [-1, 1]) {
          s.box(0x596068, 0.3, 0.06, 0.16, sx * 0.34, 0.42, -0.05, {});
          s.cyl(0x596068, 0.05, 0.42, sx * 0.2, 0.52, -0.05, { rz: sx * 0.7 });
        }
        colIf(x, z, 0.8, 1.6, 1.8, ry);
      };
      for (let i = 0; i < 5; i++) treadmill(-width * 0.34 + i * width * 0.17, depth * 0.32, 0);
      for (let i = 0; i < 5; i++) bike(-width * 0.34 + i * width * 0.17, depth * 0.1, 0);
      // zona de pesas con espejos
      l.plane(0xcfe6ef, depth * 0.52, 2.3, -innerW / 2 + 0.07, 1.85, -depth * 0.18, { ry: Math.PI / 2 });
      for (let i = 0; i < 5; i++) l.box(0x2e343b, 0.08, 2.42, 0.12, -innerW / 2 + 0.08, 1.85, -depth * 0.42 + i * depth * 0.12, {});
      l.box(0x2e343b, 0.1, 0.14, depth * 0.54, -innerW / 2 + 0.08, 3.05, -depth * 0.18, {});
      // rack de mancuernas
      const rackX = -innerW / 2 + 1.0, rackZ = -depth * 0.18;
      for (const lvl of [0.42, 0.95]) {
        l.box(0x454e59, 0.62, 0.1, depth * 0.44, rackX, lvl, rackZ, { shadow: 'both' });
        for (let i = 0; i < 8; i++) {
          const dz = rackZ - depth * 0.19 + i * depth * 0.055;
          const ds = 0.3 + (i % 4) * 0.07;
          l.cyl(0x8a8f96, 0.06, 0.42, rackX, lvl + 0.22, dz, { rz: Math.PI / 2 });
          l.cyl(0x22262b, ds, 0.13, rackX - 0.24, lvl + 0.22, dz, { rz: Math.PI / 2 });
          l.cyl(0x22262b, ds, 0.13, rackX + 0.24, lvl + 0.22, dz, { rz: Math.PI / 2 });
        }
      }
      for (const sz of [-1, 1]) l.box(0x454e59, 0.62, 1.15, 0.12, rackX, 0.58, rackZ + sz * depth * 0.22, {});
      colIf(rackX, rackZ, 0.8, depth * 0.46, 1.3);
      // bancos y rack de sentadillas
      for (let i = 0; i < 3; i++) {
        const bx = -width * 0.22 + i * width * 0.2, bz = -depth * 0.16;
        l.box(0xe63b3b, 0.55, 0.16, 1.9, bx, 0.62, bz, { shadow: 'both' });
        l.box(0x454e59, 0.4, 0.5, 0.14, bx, 0.3, bz - 0.75, {});
        l.box(0x454e59, 0.4, 0.5, 0.14, bx, 0.3, bz + 0.75, {});
        colIf(bx, bz, 0.7, 2.0, 0.75);
      }
      const sqX = width * 0.3, sqZ = -depth * 0.3;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        l.box(0x2e343b, 0.16, 2.6, 0.16, sqX + sx * 1.05, 1.3, sqZ + sz * 0.75, { shadow: 'both' });
      }
      l.box(0x2e343b, 2.3, 0.16, 0.16, sqX, 2.62, sqZ - 0.75, {});
      l.box(0x2e343b, 2.3, 0.16, 0.16, sqX, 2.62, sqZ + 0.75, {});
      l.cyl(0xb9c0c8, 0.07, 3.1, sqX, 1.85, sqZ - 0.75, { rz: Math.PI / 2 }); // barra
      for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) {
        l.cyl(0x22262b, 0.85 - i * 0.14, 0.11, sqX + sx * (1.28 + i * 0.13), 1.85, sqZ - 0.75, { rz: Math.PI / 2 });
      }
      l.box(0x454e59, 2.5, 0.09, 2.0, sqX, 0.12, sqZ, {});
      colIf(sqX, sqZ, 2.7, 1.9, 2.6);
      // colchonetas, pelotas, taquillas, recepción
      for (let i = 0; i < 4; i++) {
        l.box(pick(r, [0x5a8ab0, 0xe86a92, 0x3fae8a, 0xf2c14e]), 1.9, 0.07, 0.75,
          (i % 2 ? 1 : -1) * width * 0.42, 0.12 + Math.floor(i / 2) * 0.09, depth * 0.3, { ry: rand(r, -0.14, 0.14) });
      }
      for (let i = 0; i < 4; i++) {
        l.sph(pick(r, [0xe63b3b, 0x2b6fd2, 0xf7c948, 0x8a4fd2]), 0.85, 0.85, 0.85,
          innerW / 2 - 1.0, 0.5 + Math.floor(i / 2) * 0.82, depth * 0.02 + (i % 2) * 1.0, {});
      }
      l.box(0x596068, 0.6, 2.15, 1.9, innerW / 2 - 0.35, 1.08, depth * 0.07, { shadow: 'both' });
      colIf(innerW / 2 - 0.35, depth * 0.07, 0.64, 1.9, 2.15);
      const lockZ = -innerD / 2 + 0.45;
      l.box(0x5a7d9a, width * 0.52, 2.25, 0.65, width * 0.02, 1.13, lockZ, { shadow: 'both' });
      for (let i = 0; i < 10; i++) {
        const lx = width * 0.02 - width * 0.24 + (i + 0.5) * width * 0.52 / 10;
        l.box(0x6b8fb0, width * 0.048, 1.0, 0.05, lx, 1.68, lockZ + 0.35, {});
        l.box(0x6b8fb0, width * 0.048, 1.0, 0.05, lx, 0.6, lockZ + 0.35, {});
        for (let v = 0; v < 3; v++) l.box(0x3f5a73, width * 0.032, 0.045, 0.055, lx, 2.02 - v * 0.13, lockZ + 0.35, {});
        l.sph(0xd8dde2, 0.06, 0.06, 0.06, lx + width * 0.016, 1.35, lockZ + 0.4, {});
      }
      colIf(width * 0.02, lockZ, width * 0.52, 0.72, 2.25);
      addCounter(l, width * 0.34, depth * 0.36, Math.PI, 4.4, { color: 0x22262b, accent: 0xe63b3b, register: true });
      colIf(width * 0.34, depth * 0.36, 4.4, 0.95, 1.1);
      l.cyl(0xd8dde2, 0.5, 1.15, width * 0.42, 0.58, -depth * 0.05, {}); // fuente de agua
      l.cyl(0x9fd3e8, 0.42, 0.62, width * 0.42, 1.48, -depth * 0.05, {});
    } else if (kind === 'books') {
      addBookshelf(l, -innerW / 2 + 0.32, -depth * 0.12, Math.PI / 2, depth * 0.62, 3.1, r, { textureOnly: !detail });
      colIf(-innerW / 2 + 0.32, -depth * 0.12, 0.52, depth * 0.62, 3.1);
      addBookshelf(l, innerW / 2 - 0.32, -depth * 0.12, -Math.PI / 2, depth * 0.62, 3.1, r, { textureOnly: !detail });
      colIf(innerW / 2 - 0.32, -depth * 0.12, 0.52, depth * 0.62, 3.1);
      addBookshelf(l, -width * 0.07, -innerD / 2 + 0.32, 0, width * 0.36, 3.1, r, { textureOnly: !detail });
      colIf(-width * 0.07, -innerD / 2 + 0.32, width * 0.36, 0.52, 3.1);
      addBookshelf(l, width * 0.28, -innerD / 2 + 0.32, 0, width * 0.3, 3.1, r, { textureOnly: !detail });
      colIf(width * 0.28, -innerD / 2 + 0.32, width * 0.3, 0.52, 3.1);
      for (const gx of [-width * 0.22, width * 0.22]) {
        addBookshelf(l, gx - 0.28, -depth * 0.08, Math.PI / 2, depth * 0.42, 2.0, r, { textureOnly: !detail });
        addBookshelf(l, gx + 0.28, -depth * 0.08, -Math.PI / 2, depth * 0.42, 2.0, r, { textureOnly: !detail });
        colIf(gx, -depth * 0.08, 1.04, depth * 0.42, 2.0);
      }
      // mesas de lectura con lámparas verdes
      for (const [fx, fz] of [[-0.24, 0.3], [0.2, 0.31], [0, 0.08]]) {
        const tx = width * fx, tz = depth * fz;
        addRug(l, tx, tz, 4.6, 3.4, Math.floor(r() * 4));
        addTable(l, tx, tz, 0, 3.4, 1.7, { height: 0.78, wood: 0x6b4a30 });
        colIf(tx, tz, 3.4, 1.7, 0.85);
        for (let i = 0; i < 3; i++) {
          const cx = tx - 1.15 + i * 1.15;
          addChair(l, cx, tz + 1.4, Math.PI, 0x7a5236, {});
          addChair(l, cx, tz - 1.4, 0, 0x7a5236, {});
          l.box(pick(r, [0xd2695a, 0x5a8ab0, 0x3f5a4a]), 0.5, 0.07, 0.36, cx, 0.88, tz + 0.35, { ry: rand(r, -0.4, 0.4) });
          l.box(0xf6efdc, 0.46, 0.04, 0.32, cx, 0.9, tz - 0.35, { ry: rand(r, -0.3, 0.3) });
        }
        for (const lx of [-0.85, 0.85]) {
          l.cyl(0xc9a86a, 0.3, 0.05, tx + lx, 0.87, tz, {});
          l.cyl(0xc9a86a, 0.045, 0.42, tx + lx, 1.08, tz, {});
          l.sph(0x2e7d5b, 0.52, 0.3, 0.34, tx + lx, 1.34, tz, {});
          l.glowBox(0xffe2a8, 0.4, 0.05, 0.24, tx + lx, 1.24, tz, {});
        }
      }
      addArmchair(l, -width * 0.38, depth * 0.36, Math.PI / 2 + 0.5, 0x8c5a4a, {});
      colIf(-width * 0.38, depth * 0.36, 1.08, 1.08, 1);
      addArmchair(l, width * 0.38, depth * 0.36, -Math.PI / 2 - 0.5, 0x3f5a4a, {});
      colIf(width * 0.38, depth * 0.36, 1.08, 1.08, 1);
      addFloorLamp(l, -width * 0.42, depth * 0.28, 0xf2e3c6);
      // escalera de biblioteca
      const ladX = -innerW / 2 + 1.05, ladZ = -depth * 0.3;
      for (const sz of [-0.42, 0.42]) l.box(0x8a623e, 0.09, 3.3, 0.09, ladX, 1.62, ladZ + sz, { rz: 0.24 });
      for (let i = 0; i < 7; i++) l.box(0x9a744e, 0.34, 0.06, 0.92, ladX - 0.36 + i * 0.115, 0.42 + i * 0.44, ladZ, {});
      addCounter(l, width * 0.32, depth * 0.37, Math.PI, 4.2, { color: 0x3f5a4a, accent: 0xf2e3c6, register: true });
      colIf(width * 0.32, depth * 0.37, 4.2, 0.95, 1.1);
      crateStack(-width * 0.17, depth * 0.4, 0.1, 'NOVEDADES');
    } else if (kind === 'clothes') {
      const rack = (x, z, ry, length) => {
        const s = l.sub(x, 0, z, ry);
        for (const sx of [-1, 1]) {
          s.cyl(0x8a8f96, 0.07, 1.85, sx * (length / 2 - 0.1), 0.93, 0, {});
          s.box(0x596068, 0.12, 0.08, 0.95, sx * (length / 2 - 0.1), 0.05, 0, {});
          s.cyl(0x2e343b, 0.16, 0.08, sx * (length / 2 - 0.1), 0.08, 0.42, { rx: Math.PI / 2 });
          s.cyl(0x2e343b, 0.16, 0.08, sx * (length / 2 - 0.1), 0.08, -0.42, { rx: Math.PI / 2 });
        }
        s.cyl(0xb9c0c8, 0.055, length, 0, 1.86, 0, { rz: Math.PI / 2 });
        s.box(0xe8e2d4, length - 0.2, 0.07, 0.8, 0, 0.32, 0, {});
        const n = Math.floor(length / 0.34);
        for (let i = 0; i < n; i++) {
          const gx = -length / 2 + 0.3 + i * (length - 0.6) / Math.max(1, n - 1);
          const garment = pick(r, [0xe86a92, 0x5a8ab0, 0xf7c948, 0x3fae5a, 0xf2f2f2, 0x8a4fd2, 0xd2695a, 0x33475c]);
          s.cyl(0x8a8f96, 0.03, 0.2, gx, 1.78, 0, {});
          s.box(garment, 0.3, rand(r, 0.85, 1.25), 0.1, gx, 1.18, 0, { rz: rand(r, -0.04, 0.04) });
          s.box(shade(garment, 1.14), 0.32, 0.18, 0.11, gx, 1.68, 0, {});
        }
        for (let i = 0; i < Math.floor(length / 0.8); i++) {
          s.box(pick(r, [0xe86a92, 0x5a8ab0, 0xf2f2f2]), 0.55, 0.22, 0.5,
            -length / 2 + 0.6 + i * 0.8, 0.47, 0, {});
        }
        colIf(x, z, length, 0.95, 1.9, ry);
      };
      rack(-width * 0.26, depth * 0.16, Math.PI / 2, depth * 0.44);
      rack(width * 0.26, depth * 0.16, Math.PI / 2, depth * 0.44);
      rack(-width * 0.26, -depth * 0.28, Math.PI / 2, depth * 0.34);
      const shopS = clamp(Math.min(width / 26, depth / 22), 0.7, 1);
      rack(width * 0.26, -depth * 0.16 + (1 - shopS) * 2.2, Math.PI / 2, depth * 0.3 * shopS);
      rack(0, -depth * 0.34, 0, width * 0.4 * shopS);
      // estanterías de ropa doblada y zapatos
      addShelfUnit(l, -innerW / 2 + 0.48, -depth * 0.05, Math.PI / 2, depth * 0.5, 2.4, r,
        { accent: brand, label: 'NUEVA TEMPORADA', textureOnly: !detail });
      colIf(-innerW / 2 + 0.48, -depth * 0.05, 0.68, depth * 0.5, 2.4);
      addShelfUnit(l, innerW / 2 - 0.48, -depth * 0.05, -Math.PI / 2, depth * 0.5, 2.4, r,
        { accent: brand, label: 'CALZADO', textureOnly: !detail });
      colIf(innerW / 2 - 0.48, -depth * 0.05, 0.68, depth * 0.5, 2.4);
      // maniquíes en plataforma central y escaparate (sin sellar la entrada:
      // queda pasillo entre plataforma y plataformas del escaparate)
      const platZ = depth * 0.24, platS = shopS;
      l.box(0xf0ece2, 5.2 * platS, 0.32, 2.6 * platS, 0, 0.18, platZ, { shadow: 'both' });
      l.box(brand, 5.2 * platS, 0.08, 2.6 * platS, 0, 0.38, platZ, {});
      mannequin(-1.7 * platS, platZ, 0.25, 0xe86a92, { y: 0.42, skirt: true });
      mannequin(0, platZ, 0, 0x33475c, { y: 0.42 });
      mannequin(1.7 * platS, platZ, -0.25, 0xf7c948, { y: 0.42, hair: 0x22262b });
      colIf(0, platZ, 5.3 * platS, 2.7 * platS, 1.2);
      mannequin(-width * 0.3, depth / 2 - 1.25, 0.15, 0x5a8ab0, { y: 0.52 });
      mannequin(-width * 0.18, depth / 2 - 1.25, -0.1, 0xd2695a, { y: 0.52, skirt: true });
      mannequin(width * 0.24, depth / 2 - 1.25, 0.1, 0x3fae8a, { y: 0.52 });
      // probadores con cortinas
      for (let i = 0; i < 3; i++) {
        const fx = width * 0.24 + i * 2.5, fz = -innerD / 2 + 1.35;
        l.box(0xe8e2d4, 0.12, 2.5, 2.2, fx - 1.15, 1.25, fz, {});
        l.box(0xe8e2d4, 2.4, 2.5, 0.12, fx, 1.25, fz - 1.05, {});
        l.cyl(0x8a8f96, 0.045, 2.3, fx, 2.42, fz + 1.05, { rz: Math.PI / 2 });
        for (let k = 0; k < 7; k++) {
          l.box(shade(brand, k % 2 ? 0.9 : 1.18), 0.3, 2.3, 0.07, fx - 0.95 + k * 0.32, 1.22, fz + 1.05 + (k % 2 ? 0.05 : -0.03), {});
        }
        addMirror(l, fx, 1.55, fz - 0.95, 0.95, 1.9, {});
        l.box(0x8a623e, 0.85, 0.45, 0.5, fx + 0.62, 0.24, fz - 0.55, {});
      }
      colIf(width * 0.24 + 2.5, -innerD / 2 + 1.35, 7.5, 2.3, 2.5);
      addMirror(l, width * 0.1, 1.6, -innerD / 2 + 1.1, 1.25, 2.3, { ry: 0.35 });
      const counterW = 4.2 * shopS;
      addCounter(l, width * 0.34, depth * 0.38, Math.PI, counterW, { color: brand, accent: 0xf2d8e8, register: true });
      colIf(width * 0.34, depth * 0.38, counterW, 0.95, 1.1);
      addPlant(l, -width * 0.42, depth * 0.4, 1.15, { rng: r, flowers: true });
    } else if (kind === 'barber') {
      const barberChair = (x, z, ry) => {
        const s = l.sub(x, 0, z, ry);
        s.cyl(0xb9c0c8, 0.78, 0.1, 0, 0.06, 0, {});
        s.cyl(0x8a8f96, 0.16, 0.55, 0, 0.38, 0, {});
        s.box(0x7a2e35, 0.78, 0.2, 0.78, 0, 0.74, 0, { shadow: 'both' });
        s.box(0x8c3a42, 0.78, 0.95, 0.2, 0, 1.32, -0.36, { rx: -0.14, shadow: 'both' });
        s.box(0xf2e3c6, 0.5, 0.3, 0.12, 0, 1.95, -0.46, { rx: -0.14 }); // reposacabezas
        for (const sx of [-1, 1]) {
          s.box(0x5a4632, 0.12, 0.09, 0.72, sx * 0.47, 1.08, 0.02, {});
          s.cyl(0x8a8f96, 0.045, 0.34, sx * 0.47, 0.9, 0.28, {});
        }
        s.box(0xb9c0c8, 0.62, 0.07, 0.42, 0, 0.3, 0.62, { rx: 0.35 }); // reposapiés
        s.box(0xf2f2f2, 0.7, 0.05, 0.66, 0, 0.86, 0.04, {}); // capa
        colIf(x, z, 1.05, 1.25, 1.6, ry);
      };
      for (let i = 0; i < 4; i++) {
        const cz = depth * 0.3 - i * depth * 0.2;
        barberChair(-innerW / 2 + 2.0, cz, -Math.PI / 2);
        // estación: espejo, encimera, herramientas
        addMirror(l, -innerW / 2 + 0.1, 1.95, cz, 1.45, 1.75, { ry: Math.PI / 2 });
        l.box(0x5a4030, 0.62, 0.92, 1.9, -innerW / 2 + 0.42, 0.48, cz, { shadow: 'both' });
        l.texBox(marbleTex(), 0.72, 0.07, 2.0, -innerW / 2 + 0.42, 0.98, cz, { fallback: 0xeceae6 });
        for (let k = 0; k < 4; k++) {
          l.cyl(pick(r, [0x18b8c9, 0xe86a92, 0xf7c948, 0x3a3f46]), 0.13, rand(r, 0.26, 0.42),
            -innerW / 2 + 0.42, 1.18, cz - 0.65 + k * 0.42, {});
        }
        l.box(0x2e343b, 0.3, 0.12, 0.42, -innerW / 2 + 0.42, 1.08, cz + 0.72, {}); // máquina
        l.glowSph(0xffe9bb, 0.15, 0.15, 0.15, -innerW / 2 + 0.32, 3.05, cz - 0.62, {});
        l.glowSph(0xffe9bb, 0.15, 0.15, 0.15, -innerW / 2 + 0.32, 3.05, cz + 0.62, {});
        colIf(-innerW / 2 + 0.42, cz, 0.8, 2.0, 1.05);
      }
      // sala de espera
      addSofa(l, innerW / 2 - 1.0, depth * 0.22, -Math.PI / 2, 4.4, 0x5a4030, { rng: r });
      colIf(innerW / 2 - 1.0, depth * 0.22, 1.1, 4.4, 1.05);
      addTable(l, innerW / 2 - 2.5, depth * 0.22, 0, 1.1, 2.2, { height: 0.46, wood: 0x6b4a30, shelf: true });
      colIf(innerW / 2 - 2.5, depth * 0.22, 1.1, 2.2, 0.55);
      for (let i = 0; i < 4; i++) {
        l.box(pick(r, [0xd2695a, 0x5a8ab0, 0xf7c948, 0x3f5a4a]), 0.42, 0.035, 0.56,
          innerW / 2 - 2.5 + rand(r, -0.2, 0.2), 0.56 + i * 0.012, depth * 0.22 - 0.7 + i * 0.45,
          { ry: rand(r, -0.4, 0.4) });
      }
      addShelfUnit(l, innerW / 2 - 0.48, -depth * 0.24, -Math.PI / 2, depth * 0.4, 2.3, r,
        { accent: brand, label: 'PRODUCTOS', textureOnly: !detail });
      colIf(innerW / 2 - 0.48, -depth * 0.24, 0.68, depth * 0.4, 2.3);
      addCounter(l, width * 0.3, depth * 0.38, Math.PI, 4.0, { color: brand, accent: 0xf2e3c6, register: true });
      colIf(width * 0.3, depth * 0.38, 4.0, 0.95, 1.1);
      // lavacabezas trasero
      for (let i = 0; i < 2; i++) {
        const lx = -width * 0.18 + i * width * 0.22, lz = -innerD / 2 + 1.5;
        l.box(0x7a2e35, 0.85, 0.55, 1.7, lx, 0.55, lz, { shadow: 'both' });
        l.box(0x8c3a42, 0.85, 0.85, 0.22, lx, 1.05, lz + 0.78, { rx: 0.5 });
        l.cyl(0xf8f6f0, 0.78, 0.42, lx, 0.92, lz - 0.95, { dz: 0.62 });
        l.cyl(0xc9ced4, 0.05, 0.5, lx + 0.3, 1.25, lz - 1.15, {});
        colIf(lx, lz, 1.0, 2.4, 1.1);
      }
      addPlant(l, width * 0.42, depth * 0.4, 1.15, { rng: r });
      addClock(l, 0, 3.1, -innerD / 2 + 0.14, {});
    }
    // plantas de escaparate para todos
    addPlant(l, -width * 0.42, depth / 2 - 1.3, 1.05, { rng: r, flowers: kind !== 'gym' });
    addPlant(l, width * 0.42, depth / 2 - 1.3, 1.05, { rng: r, flowers: kind !== 'gym' });
  } else {
    // cerrado: núcleo oscuro tras el cristal y persiana metálica bajada en
    // escaparate y puerta (nada de interior visible engañoso)
    l.box(0x2e2a26, width - 1.1, height - 0.6, depth - 1.1, 0, (height - 0.6) / 2, 0);
    for (const [sx, sw] of [[-width * 0.275, width * 0.37], [width * 0.275, width * 0.37], [0, 2.5]]) {
      l.box(0x9aa1a9, sw, 3.15, 0.09, sx, 1.98, depth / 2 - 0.3, { shadow: 'both' });
      for (let i = 0; i < 11; i++) {
        l.box(0x7d858f, sw, 0.055, 0.05, sx, 0.55 + i * 0.29, depth / 2 - 0.24, {});
      }
      l.box(0x596068, sw, 0.3, 0.22, sx, 3.68, depth / 2 - 0.3, {}); // cajón de persiana
    }
  }

  b.finish(group);
  return {
    group, colliders, width, depth, height,
    doorPosition: { x: doorX, z: depth / 2 },
    doors, enterable,
    breakWindowAt: makeBreakWindowAt(windows),
  };
}
