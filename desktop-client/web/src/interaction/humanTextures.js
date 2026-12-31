import * as T from '../../vendor/three.module.js';

/* ------------------------------------------------------------------ */
/* Procedural PBR-style texture maps for the athlete (all canvas)      */
/* ------------------------------------------------------------------ */

function hash(ix, iy, seed) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

const smoother = t => t * t * (3 - 2 * t);

/** Tileable value noise with independent periods along u and v. */
function tileNoise(x, y, px, py, seed) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = smoother(x - x0), fy = smoother(y - y0);
  const wx = (v) => ((v % px) + px) % px;
  const wy = (v) => ((v % py) + py) % py;
  const a = hash(wx(x0), wy(y0), seed), b = hash(wx(x0 + 1), wy(y0), seed);
  const c = hash(wx(x0), wy(y0 + 1), seed), d = hash(wx(x0 + 1), wy(y0 + 1), seed);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/** Tileable fbm in [0, 1]. `pu`/`pv` are integer lattice periods. */
function fbm(u, v, pu, pv, octaves, seed) {
  let sum = 0, amp = 0.5, norm = 0, a = pu, b = pv;
  for (let o = 0; o < octaves; o++) {
    sum += amp * tileNoise(u * a, v * b, a, b, seed + o * 31);
    norm += amp;
    amp *= 0.5;
    a *= 2;
    b *= 2;
  }
  return sum / norm;
}

function finishTex(tex, { repeat = true, srgb = false, flipY = true } = {}) {
  tex.wrapS = repeat ? T.RepeatWrapping : T.ClampToEdgeWrapping;
  tex.wrapT = repeat ? T.RepeatWrapping : T.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.flipY = flipY;
  if (srgb) tex.colorSpace = T.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function drawCanvas(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  return canvas;
}

/** Per-pixel RGB texture from fn(u, v) -> [r, g, b] (0..255, u/v in [0,1)). */
function pixelTexture(w, h, fn, opts) {
  const canvas = drawCanvas(w, h, (ctx) => {
    const img = ctx.createImageData(w, h);
    const d = img.data;
    const p = [0, 0, 0];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        fn((x + 0.5) / w, (y + 0.5) / h, p);
        const i = (y * w + x) * 4;
        d[i] = p[0]; d[i + 1] = p[1]; d[i + 2] = p[2]; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
  return finishTex(new T.CanvasTexture(canvas), opts);
}

/** Tangent-space normal map from a tileable height function (0..1). */
function normalTexture(size, heightFn, strength, opts) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) h[y * size + x] = heightFn((x + 0.5) / size, (y + 0.5) / size);
  }
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  const k = strength * size * 0.5;
  const canvas = drawCanvas(size, size, (ctx) => {
    const img = ctx.createImageData(size, size);
    const d = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        // +u is canvas right; +v is canvas up (y - 1).
        const dx = (at(x + 1, y) - at(x - 1, y)) * k;
        const dy = (at(x, y - 1) - at(x, y + 1)) * k;
        const il = 1 / Math.hypot(dx, dy, 1);
        const i = (y * size + x) * 4;
        d[i] = Math.round((-dx * il * 0.5 + 0.5) * 255);
        d[i + 1] = Math.round((-dy * il * 0.5 + 0.5) * 255);
        d[i + 2] = Math.round((il * 0.5 + 0.5) * 255);
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
  return finishTex(new T.CanvasTexture(canvas), { srgb: false, ...opts });
}

/** Soft elliptical tint, used to paint the face/hairline. */
function blob(ctx, x, y, rx, ry, rgb, a, rot = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(rx, ry);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, `rgba(${rgb},${a})`);
  g.addColorStop(0.55, `rgba(${rgb},${a * 0.6})`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const memo = new Map();
const cached = (key, build) => {
  if (!memo.has(key)) memo.set(key, build());
  return memo.get(key);
};

/* ------------------------------------------------------------------ */
/* Skin                                                                */
/* ------------------------------------------------------------------ */
export function skinMaps() {
  return cached('skin', () => {
    const albedo = drawCanvas(512, 512, (c, w, h) => {
      c.fillStyle = 'rgb(141,91,64)';
      c.fillRect(0, 0, w, h);
      // Warm/cool blood-flush mottling: blotches wrap horizontally.
      for (let i = 0; i < 90; i++) {
        const x = hash(i, 1, 7) * w, y = hash(i, 2, 7) * h;
        const r = 22 + hash(i, 3, 7) * 62;
        const warm = hash(i, 4, 7) > 0.45;
        for (const dx of [-w, 0, w]) {
          blob(c, x + dx, y, r, r * (0.5 + hash(i, 5, 7) * 0.6), warm ? '188,114,88' : '106,66,50', 0.042);
        }
      }
      // Fine pores and freckles.
      const img = c.getImageData(0, 0, w, h);
      const d = img.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const n = tileNoise((x / w) * 160, (y / h) * 160, 160, 160, 11);
          const m = fbm(x / w, y / h, 12, 12, 2, 23);
          const f = 0.95 + 0.08 * n + 0.06 * m;
          const i = (y * w + x) * 4;
          d[i] = Math.min(255, d[i] * f);
          d[i + 1] = Math.min(255, d[i + 1] * f);
          d[i + 2] = Math.min(255, d[i + 2] * f);
        }
      }
      c.putImageData(img, 0, 0);
    });

    // Pores + fine skin creases; kept shallow so limbs do not look orange-peel.
    const normalMap = normalTexture(512, (u, v) => (
      0.55 * tileNoise(u * 160, v * 160, 160, 160, 41) +
      0.45 * tileNoise(u * 96, v * 96, 96, 96, 53)
    ), 0.006);

    // Roughness: matte skin with slightly oilier (glossier) patches.
    const roughnessMap = pixelTexture(256, 256, (u, v, p) => {
      const n = fbm(u, v, 5, 5, 3, 71);
      const sweat = tileNoise(u * 13, v * 13, 13, 13, 89);
      const r = 0.60 - 0.17 * n - 0.07 * Math.max(0, sweat - 0.62) * 3;
      const c = Math.round(Math.min(1, Math.max(0.28, r)) * 255);
      p[0] = p[1] = p[2] = c;
    }, { repeat: true, srgb: false });

    return {
      map: finishTex(new T.CanvasTexture(albedo), { srgb: true }),
      normalMap,
      roughnessMap,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Head / face albedo (sphere-mapped skull)                            */
/* ------------------------------------------------------------------ */
export function faceMap() {
  return cached('face', () => {
    const canvas = drawCanvas(512, 512, (c, w, h) => {
      c.fillStyle = 'rgb(141,91,64)';
      c.fillRect(0, 0, w, h);
      // Same mottling language as skinMaps so nose/ears/lids blend in.
      for (let i = 0; i < 70; i++) {
        const x = hash(i, 11, 13) * w, y = hash(i, 12, 13) * h;
        const r = 16 + hash(i, 13, 13) * 44;
        const warm = hash(i, 14, 13) > 0.5;
        for (const dx of [-w, 0, w]) {
          blob(c, x + dx, y, r, r * 0.7, warm ? '196,112,84' : '108,64,46', 0.05);
        }
      }
      // Forehead: light T-zone highlight.
      blob(c, 128, 186, 64, 28, '226,170,134', 0.12);
      // Temples and eye sockets: cooler, slightly recessed shadow.
      blob(c, 92, 212, 26, 26, '86,52,38', 0.24);
      blob(c, 164, 212, 26, 26, '86,52,38', 0.24);
      blob(c, 98, 240, 19, 11, '58,32,22', 0.36);
      blob(c, 158, 240, 19, 11, '58,32,22', 0.36);
      // Upper-lid crease and lash shadow hugging the top of the eye opening.
      for (const s of [-1, 1]) {
        c.strokeStyle = 'rgba(52,30,22,0.42)';
        c.lineWidth = 3.2;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(128 + s * 15, 236);
        c.quadraticCurveTo(128 + s * 29, 227, 128 + s * 43, 235);
        c.stroke();
        c.strokeStyle = 'rgba(36,22,18,0.5)';
        c.lineWidth = 1.4;
        c.beginPath();
        c.moveTo(128 + s * 18, 234.5);
        c.quadraticCurveTo(128 + s * 29, 229.5, 128 + s * 40, 234);
        c.stroke();
      }
      // Cheekbones and mid-face warmth.
      blob(c, 92, 288, 30, 24, '214,136,104', 0.16);
      blob(c, 164, 288, 30, 24, '214,136,104', 0.16);
      blob(c, 82, 318, 26, 22, '182,96,72', 0.13);
      blob(c, 174, 318, 26, 22, '182,96,72', 0.13);
      // Nose bridge highlight and nostril shadows.
      blob(c, 128, 262, 6, 24, '232,182,148', 0.24);
      blob(c, 121, 299, 5, 3.5, '58,30,22', 0.5);
      blob(c, 135, 299, 5, 3.5, '58,30,22', 0.5);
      blob(c, 128, 297, 4, 8, '70,38,28', 0.26);
      // Lips: muted, with a soft vermilion border and dark mouth line.
      c.save();
      c.translate(128, 335);
      c.scale(21, 5.5);
      c.beginPath();
      c.arc(0, 0, 1, 0, Math.PI * 2);
      c.fillStyle = 'rgba(104,54,46,0.62)';
      c.fill();
      c.restore();
      blob(c, 121, 332, 10, 3, '84,40,34', 0.58);
      blob(c, 135, 332, 10, 3, '84,40,34', 0.58);
      blob(c, 128, 340, 12, 3.5, '108,52,44', 0.52);
      blob(c, 128, 348, 14, 4, '70,40,30', 0.25);
      c.fillStyle = 'rgba(46,24,18,0.62)';
      c.beginPath();
      c.ellipse(128, 336, 16.5, 1.3, 0, 0, Math.PI * 2);
      c.fill();
      // Brows: arc above each eye socket.
      c.strokeStyle = 'rgba(40,26,18,0.42)';
      c.lineWidth = 4;
      c.lineCap = 'round';
      for (const s of [-1, 1]) {
        c.beginPath();
        c.moveTo(128 + s * 16, 212);
        c.quadraticCurveTo(128 + s * 30, 203, 128 + s * 46, 211);
        c.stroke();
      }
      // Stubble / beard shadow along the jaw, chin and upper lip.
      for (let i = 0; i < 3; i++) {
        blob(c, 128, 352 + i * 12, 66 - i * 8, 26 - i * 3, '46,38,44', 0.13);
      }
      blob(c, 128, 372, 46, 14, '52,40,44', 0.22);
      blob(c, 128, 316, 26, 7, '58,44,46', 0.14);
      blob(c, 80, 372, 20, 30, '44,36,42', 0.22);
      blob(c, 176, 372, 20, 30, '44,36,42', 0.22);
      // Under-chin / neck shadow keeps the jaw from looking pasted on.
      blob(c, 128, 470, 84, 46, '58,36,28', 0.30);
      // Soften the hairline.
      blob(c, 128, 168, 80, 10, '40,28,22', 0.22);
      // A few small skin details: mole and faint scar-like asymmetry.
      blob(c, 86, 302, 2.6, 2.6, '60,38,30', 0.65);
      blob(c, 178, 256, 1.8, 1.8, '74,46,34', 0.5);
    });
    return finishTex(new T.CanvasTexture(canvas), { repeat: false, srgb: true });
  });
}

/* ------------------------------------------------------------------ */
/* Eye                                                                 */
/* ------------------------------------------------------------------ */
export function eyeMap() {
  return cached('eye', () => {
    const canvas = drawCanvas(256, 128, (c, w, h) => {
      // Sclera: not pure white, shaded pink toward the lids and edges.
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#54463d');
      g.addColorStop(0.24, '#7b6a5b');
      g.addColorStop(0.42, '#66574b');
      g.addColorStop(0.62, '#857566');
      g.addColorStop(1, '#53453c');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      // Faint veins at the outer sclera.
      c.strokeStyle = 'rgba(170,80,70,0.22)';
      c.lineWidth = 0.8;
      for (let i = 0; i < 14; i++) {
        const x0 = (hash(i, 5, 3) * 2 - 1) * 112 + 64;
        const y0 = 20 + hash(i, 6, 3) * 88;
        c.beginPath();
        c.moveTo(x0, y0);
        c.quadraticCurveTo(x0 + (64 - x0) * 0.25, y0 + (64 - y0) * 0.5 + 6, x0 + (64 - x0) * 0.5, y0 + (64 - y0) * 0.5);
        c.stroke();
      }
      const cx = 64, cy = 64, R = 25;
      // Iris body: hazel-brown with a darker limbal ring and lighter collarette.
      const ig = c.createRadialGradient(cx, cy, 2, cx, cy, R);
      ig.addColorStop(0, '#22130a');
      ig.addColorStop(0.36, '#4f321c');
      ig.addColorStop(0.62, '#654222');
      ig.addColorStop(0.86, '#3f2612');
      ig.addColorStop(1, '#160d07');
      c.fillStyle = ig;
      c.beginPath();
      c.arc(cx, cy, R, 0, Math.PI * 2);
      c.fill();
      // Iris fibres.
      c.strokeStyle = 'rgba(210,160,90,0.22)';
      c.lineWidth = 0.7;
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * Math.PI * 2 + hash(i, 9, 3) * 0.1;
        const r0 = 7 + hash(i, 8, 3) * 2, r1 = R - 2 - hash(i, 7, 3) * 3;
        c.beginPath();
        c.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        c.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        c.stroke();
      }
      // Limbal ring and pupil.
      c.strokeStyle = 'rgba(16,10,6,0.75)';
      c.lineWidth = 2.2;
      c.beginPath();
      c.arc(cx, cy, R - 1, 0, Math.PI * 2);
      c.stroke();
      c.fillStyle = '#070605';
      c.beginPath();
      c.arc(cx, cy, 8.2, 0, Math.PI * 2);
      c.fill();
      // Upper-lid shadow: the lid sits in front of the top of the globe, so
      // the upper sclera and iris sit in shade instead of showing a full ring.
      c.save();
      c.beginPath();
      c.ellipse(64, 44, 34, 12, 0, 0, Math.PI * 2);
      c.fillStyle = 'rgba(26,17,12,0.5)';
      c.fill();
      c.restore();
      // Lower lid shadow, much lighter.
      c.save();
      c.beginPath();
      c.ellipse(64, 86, 30, 6, 0, 0, Math.PI * 2);
      c.fillStyle = 'rgba(30,20,14,0.22)';
      c.fill();
      c.restore();
      // Corneal catchlight (the env map adds a moving highlight on top).
      blob(c, cx + 6, cy - 6, 3.3, 2.6, '255,252,244', 0.78);
    });
    return finishTex(new T.CanvasTexture(canvas), { repeat: false, srgb: true });
  });
}

/* ------------------------------------------------------------------ */
/* Hair                                                                */
/* ------------------------------------------------------------------ */
export function hairMaps() {
  return cached('hair', () => {
    const albedo = pixelTexture(256, 256, (u, v, p) => {
      const strands = tileNoise(u * 180, v * 6, 180, 6, 5);
      const clumps = tileNoise(u * 40, v * 4, 40, 4, 17);
      const k = 0.6 + 0.4 * strands * (0.7 + 0.4 * clumps);
      p[0] = Math.min(255, 26 * k + 4);
      p[1] = Math.min(255, 20 * k + 3);
      p[2] = Math.min(255, 17 * k + 2);
    }, { repeat: true, srgb: true });
    const normalMap = normalTexture(256, (u, v) => (
      0.7 * tileNoise(u * 200, v * 6, 200, 6, 5) +
      0.3 * tileNoise(u * 64, v * 5, 64, 5, 17)
    ), 0.03);
    return { map: albedo, normalMap };
  });
}

/* ------------------------------------------------------------------ */
/* Sportswear fabrics                                                  */
/* ------------------------------------------------------------------ */
export function ribMaps() {
  return cached('rib', () => {
    const normalMap = normalTexture(128, (u, v) => (
      0.72 * Math.pow(Math.abs(Math.sin(u * Math.PI * 16)), 0.8) +
      0.28 * tileNoise(u * 32, v * 8, 32, 8, 21)
    ), 0.035);
    return { normalMap };
  });
}

export function shoeMaps() {
  return cached('shoe', () => {
    // Engineered knit upper: fine diagonal diamonds.
    const normalMap = normalTexture(256, (u, v) => {
      const a = Math.sin((u + v) * Math.PI * 48), b = Math.sin((u - v) * Math.PI * 48);
      return 0.5 + 0.22 * a * b + 0.18 * (tileNoise(u * 64, v * 64, 64, 64, 29) - 0.5);
    }, 0.02);
    const soleNormal = normalTexture(128, (u, v) => (
      0.5 + 0.34 * Math.sign(Math.sin(u * Math.PI * 18)) * Math.sin(v * Math.PI * 8) * 0.5 +
      0.2 * (tileNoise(u * 24, v * 24, 24, 24, 33) - 0.5)
    ), 0.028);
    return { normalMap, soleNormal };
  });
}

/** Dispose every cached texture (stage teardown). */
export function disposeHumanTextures() {
  for (const v of memo.values()) {
    if (v?.isTexture) v.dispose();
    else if (v && typeof v === 'object') for (const t of Object.values(v)) if (t?.isTexture) t.dispose();
  }
  memo.clear();
}
