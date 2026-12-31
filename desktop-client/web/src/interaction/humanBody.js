import * as T from '../../vendor/three.module.js';
import { canvasMap, contact, mesh } from './materials.js';
import { BASE_Z, BONE_INDEX, DIM } from './humanRig.js';
import { eyeMap, faceMap, hairMaps, ribMaps, shoeMaps, skinMaps } from './humanTextures.js';

const V = T.Vector3;
const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/* ------------------------------------------------------------------ */
/* Geometry accumulator with 4-slot skinning weights                   */
/* ------------------------------------------------------------------ */
class SkinBuilder {
  constructor() {
    this.pos = [];
    this.uv = [];
    this.si = [];
    this.sw = [];
    this.idx = [];
  }

  vertex(x, y, z, u, v, weights) {
    const i = this.pos.length / 3;
    this.pos.push(x, y, z);
    this.uv.push(u, v);
    const w = weights.filter(([, x]) => x > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = w.reduce((acc, [, x]) => acc + x, 0) || 1;
    for (let k = 0; k < 4; k++) {
      this.si.push(w[k] ? w[k][0] : 0);
      this.sw.push(w[k] ? w[k][1] / sum : 0);
    }
    return i;
  }

  tri(a, b, c) { this.idx.push(a, b, c); }
  quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }

  build(averageSeams = []) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('skinIndex', new T.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new T.Float32BufferAttribute(this.sw, 4));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    if (averageSeams.length) {
      const n = g.attributes.normal;
      for (const [a, b] of averageSeams) {
        const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b);
        const l = Math.hypot(x, y, z) || 1;
        n.setXYZ(a, x / l, y / l, z / l);
        n.setXYZ(b, x / l, y / l, z / l);
      }
      n.needsUpdate = true;
    }
    return g;
  }
}

function skinned(root, skeleton, geometry, mat, name = '') {
  const m = new T.SkinnedMesh(geometry, mat);
  m.name = name;
  m.frustumCulled = false;
  m.castShadow = true;
  m.receiveShadow = true;
  root.add(m);
  m.bind(skeleton, new T.Matrix4());
  return m;
}

/* ------------------------------------------------------------------ */
/* Materials & procedural sportswear textures                          */
/* ------------------------------------------------------------------ */
function jerseyTexture() {
  const tex = canvasMap(1024, 512, c => {
    c.fillStyle = '#16181d';
    c.fillRect(0, 0, 1024, 512);
    // Subtle performance-mesh weave.
    for (let y = 0; y < 512; y += 4) {
      c.fillStyle = `rgba(255,255,255,${0.012 + 0.01 * Math.sin(y * 0.31)})`;
      c.fillRect(0, y, 1024, 1);
    }
    // Orange side panels with white piping (u = 0.25 / 0.75).
    for (const x of [256, 768]) {
      c.fillStyle = '#ff5a1a';
      c.fillRect(x - 15, 0, 30, 512);
      c.fillStyle = '#f6f2e9';
      c.fillRect(x - 21, 0, 4, 512);
      c.fillRect(x + 17, 0, 4, 512);
    }
    // Collar and hem trims: canvas top = collar (v=1), bottom = hem (v=0).
    c.fillStyle = '#ff5a1a';
    c.fillRect(0, 0, 1024, 13);
    c.fillRect(0, 495, 1024, 17);
    c.fillStyle = '#f6f2e9';
    c.fillRect(0, 17, 1024, 3);
    c.fillRect(0, 487, 1024, 4);

    const cream = '#f6f2e9';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    // Back print at u = 0.5.
    c.fillStyle = cream;
    c.font = '800 34px Arial, sans-serif';
    c.fillText('A I R B A L L', 512, 88);
    c.font = '900 208px "Arial Black", Arial, sans-serif';
    c.lineWidth = 8;
    c.strokeStyle = '#ff5a1a';
    c.strokeText('07', 512, 278);
    c.fillText('07', 512, 278);
    c.font = '700 22px Arial, sans-serif';
    c.fillStyle = 'rgba(246,242,233,0.78)';
    c.fillText('P E R F O R M A N C E', 512, 412);
    // Forehead print wraps across the seam at u = 0 / 1 (drawn at x=0 and x=1024).
    for (const x of [0, 1024]) {
      c.fillStyle = cream;
      c.font = '800 26px Arial, sans-serif';
      c.fillText('A I R B A L L', x, 82);
      c.font = '900 86px "Arial Black", Arial, sans-serif';
      c.fillText('07', x, 162);
    }
  });
  tex.wrapS = T.RepeatWrapping;
  return tex;
}

function shortsTexture() {
  const tex = canvasMap(512, 256, c => {
    c.fillStyle = '#16181d';
    c.fillRect(0, 0, 512, 256);
    for (let y = 0; y < 256; y += 4) {
      c.fillStyle = `rgba(255,255,255,${0.014 + 0.01 * Math.sin(y * 0.5)})`;
      c.fillRect(0, y, 512, 1);
    }
    // Side stripes at u = 0 (right leg outer) and u = 0.5 (left leg outer).
    for (const x of [-512, 0, 256, 512, 768]) {
      c.fillStyle = '#ff5a1a';
      c.fillRect(x - 13, 0, 26, 256);
      c.fillStyle = '#f6f2e9';
      c.fillRect(x - 3, 0, 6, 256);
    }
    // Hem band at v = 0 (canvas bottom).
    c.fillStyle = '#ff5a1a';
    c.fillRect(0, 243, 512, 13);
    c.fillStyle = '#f6f2e9';
    c.fillRect(0, 236, 512, 3);
  });
  tex.wrapS = T.RepeatWrapping;
  return tex;
}

function skinMaterial(env, overrides = {}) {
  const maps = skinMaps();
  return new T.MeshStandardMaterial({
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new T.Vector2(0.22, 0.22),
    roughnessMap: maps.roughnessMap,
    roughness: 1,
    metalness: 0,
    envMap: env || null,
    envMapIntensity: 0.3,
    ...overrides,
  });
}

function makeMaterials(env) {
  const rib = ribMaps();
  const shoe = shoeMaps();
  const hair = hairMaps();
  rib.normalMap.repeat.set(3, 1);
  // The large jersey/shorts surfaces dominate fragment cost on integrated GPUs:
  // keep their colour maps and gentle env response, leave normal maps to skin,
  // shoes, hair and the small knit accessories.
  const cloth = { roughness: 0.84, metalness: 0, envMap: env || null, envMapIntensity: 0.22 };
  return {
    // ---- Skin & face ----
    skin: skinMaterial(env),
    face: skinMaterial(env, { map: faceMap(), normalScale: new T.Vector2(0.16, 0.16) }),
    eye: new T.MeshPhysicalMaterial({
      map: eyeMap(), roughness: 0.3, metalness: 0, ior: 1.4,
      clearcoat: 0.2, clearcoatRoughness: 0.12, envMap: env || null, envMapIntensity: 0.3,
    }),
    hair: new T.MeshStandardMaterial({
      map: hair.map, normalMap: hair.normalMap, normalScale: new T.Vector2(0.85, 0.85),
      roughness: 0.6, metalness: 0, side: T.DoubleSide,
      envMap: env || null, envMapIntensity: 0.35,
    }),
    // ---- Performance sportswear ----
    jersey: new T.MeshStandardMaterial({ map: jerseyTexture(), ...cloth }),
    jerseyPlain: new T.MeshStandardMaterial({ color: 0x17191f, ...cloth }),
    accent: new T.MeshStandardMaterial({
      color: 0xff5a1a, roughness: 0.68, metalness: 0, envMap: env || null, envMapIntensity: 0.25,
    }),
    shorts: new T.MeshStandardMaterial({ map: shortsTexture(), ...cloth, side: T.DoubleSide }),
    shortsWaist: new T.MeshStandardMaterial({
      color: 0x16181d, normalMap: rib.normalMap, normalScale: new T.Vector2(0.3, 0.3),
      roughness: 0.82, metalness: 0, envMap: env || null, envMapIntensity: 0.2,
    }),
    sock: new T.MeshStandardMaterial({
      color: 0xf1eee6, normalMap: rib.normalMap, normalScale: new T.Vector2(0.4, 0.4),
      roughness: 0.92, metalness: 0, envMap: env || null, envMapIntensity: 0.2,
    }),
    band: new T.MeshStandardMaterial({
      color: 0xf3f0e8, normalMap: rib.normalMap, normalScale: new T.Vector2(0.45, 0.45),
      roughness: 0.86, metalness: 0, envMap: env || null, envMapIntensity: 0.22,
    }),
    // ---- Footwear ----
    shoeWhite: new T.MeshStandardMaterial({
      color: 0xf2efe8, normalMap: shoe.normalMap, normalScale: new T.Vector2(0.45, 0.45),
      roughness: 0.42, metalness: 0, envMap: env || null, envMapIntensity: 0.55,
    }),
    shoeBlack: new T.MeshStandardMaterial({
      color: 0x14161a, normalMap: shoe.normalMap, normalScale: new T.Vector2(0.35, 0.35),
      roughness: 0.46, metalness: 0, envMap: env || null, envMapIntensity: 0.5,
    }),
    sole: new T.MeshStandardMaterial({
      color: 0xe6e2d8, normalMap: shoe.soleNormal, normalScale: new T.Vector2(0.6, 0.6),
      roughness: 0.82, metalness: 0, envMap: env || null, envMapIntensity: 0.2,
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Body parts                                                          */
/* ------------------------------------------------------------------ */
function superRing(cx, cz, y, rx, rz, theta, e = 2.2) {
  const c = Math.cos(theta), s = Math.sin(theta);
  const p = 2 / e;
  return [cx + rx * Math.sign(c) * Math.abs(c) ** p, y, cz + rz * Math.sign(s) * Math.abs(s) ** p];
}

function torsoWeights(y) {
  const wHips = 1 - sstep(0.99, 1.11, y);
  const wChest = sstep(1.2, 1.36, y);
  let neck = sstep(1.555, 1.615, y) * 0.55;
  const chest = Math.max(0, wChest - neck);
  const spine = Math.max(0, 1 - wHips - chest - neck);
  return [[BONE_INDEX.hips, wHips], [BONE_INDEX.spine, spine], [BONE_INDEX.chest, chest], [BONE_INDEX.neck, neck]];
}

function buildTorso(rig, mats, root) {
  const b = new SkinBuilder();
  const N = 48;
  const rings = [
    // y, rx, rz, z-offset
    [0.975, 0.192, 0.128, 0.000],
    [1.00, 0.188, 0.126, 0.000],
    [1.05, 0.176, 0.118, -0.003],
    [1.10, 0.166, 0.110, -0.004],
    [1.16, 0.170, 0.112, -0.002],
    [1.22, 0.180, 0.118, 0.002],
    [1.28, 0.190, 0.124, 0.006],
    [1.34, 0.198, 0.128, 0.008],
    [1.40, 0.204, 0.130, 0.008],
    [1.45, 0.206, 0.126, 0.006],
    [1.49, 0.208, 0.118, 0.004],
    [1.52, 0.200, 0.110, 0.002],
    [1.545, 0.184, 0.102, 0.000],
    [1.565, 0.158, 0.094, -0.001],
    [1.585, 0.124, 0.086, -0.002],
    [1.60, 0.090, 0.077, -0.003],
    [1.612, 0.072, 0.070, -0.004],
  ];
  const grid = [];
  for (let i = 0; i < rings.length; i++) {
    const [y, rx, rz, zo] = rings[i];
    const w = torsoWeights(y);
    const row = [];
    for (let j = 0; j <= N; j++) {
      // Start at the back centre (u = 0.5) and go around the body.
      const theta = -Math.PI / 2 + (j / N) * Math.PI * 2;
      const [x, yy, z] = superRing(0, BASE_Z + zo, y, rx, rz, theta, 2.25);
      // Reverse u so prints read left-to-right from the rear (the game camera).
      const u = 0.5 - j / N;
      const v = (y - 0.975) / (1.612 - 0.975);
      row.push(b.vertex(x, yy, z, u, v, w));
    }
    grid.push(row);
  }
  const seams = [];
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < N; j++) {
      const a = grid[i][j], bb = grid[i + 1][j], c = grid[i + 1][j + 1], d = grid[i][j + 1];
      b.quad(a, bb, c, d);
    }
    seams.push([grid[i][0], grid[i][N]]);
  }
  // Collar rim: tuck the top ring inwards so it reads as fabric thickness.
  skinned(root, rig.skeleton, b.build(seams), mats.jersey, 'jersey');
}

function buildNeck(rig, mats, root) {
  const b = new SkinBuilder();
  const N = 24;
  const rows = [[1.545, 0.062], [1.58, 0.057], [1.62, 0.053], [1.66, 0.051], [1.70, 0.050], [1.73, 0.050]];
  const grid = [];
  for (const [y, r] of rows) {
    const wChest = 1 - sstep(1.545, 1.61, y);
    const wHead = sstep(1.65, 1.705, y);
    const wNeck = Math.max(0, 1 - wChest - wHead);
    const w = [[BONE_INDEX.chest, wChest], [BONE_INDEX.neck, wNeck], [BONE_INDEX.head, wHead]];
    const row = [];
    for (let j = 0; j < N; j++) {
      const theta = (j / N) * Math.PI * 2;
      row.push(b.vertex(Math.cos(theta) * r, y, BASE_Z - 0.004 + Math.sin(theta) * r * 1.04, j / N, (y - 1.545) / 0.185 * 0.5, w));
    }
    grid.push(row);
  }
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < N; j++) {
      const k = (j + 1) % N;
      b.quad(grid[i][j], grid[i + 1][j], grid[i + 1][k], grid[i][k]);
    }
  }
  skinned(root, rig.skeleton, b.build(), mats.skin, 'neck');
}

/**
 * Lofted limb tube along a list of stations. Each station is
 * { center, tangent, rx, rz, weights }. Ring frames are built with a fixed
 * reference so cross sections stay untwisted.
 */
function limbTube(b, stations, N, ref = new V(0, 0, 1), seam = false) {
  const grid = [];
  const t = new V(), u = new V(), v = new V();
  const n = stations.length;
  for (let i = 0; i < n; i++) {
    const st = stations[i];
    t.copy(st.tangent).normalize();
    u.crossVectors(ref, t);
    if (u.lengthSq() < 1e-5) u.set(1, 0, 0);
    u.normalize();
    v.crossVectors(t, u).normalize(); // right-handed: u x v = t
    const cols = seam ? N + 1 : N;
    const row = [];
    for (let j = 0; j < cols; j++) {
      const theta = (j / N) * Math.PI * 2;
      const rx = st.rx ?? st.r;
      const rz = st.rz ?? st.r;
      const px = st.center.x + u.x * Math.cos(theta) * rx + v.x * Math.sin(theta) * rz;
      const py = st.center.y + u.y * Math.cos(theta) * rx + v.y * Math.sin(theta) * rz;
      const pz = st.center.z + u.z * Math.cos(theta) * rx + v.z * Math.sin(theta) * rz;
      row.push(b.vertex(px, py, pz, j / N, st.v ?? i / (n - 1), st.weights));
    }
    grid.push(row);
  }
  const seams = [];
  // Right-handed frame (u, v, t): rings run proximal -> distal, so this
  // winding gives outward normals.
  for (let i = 0; i < n - 1; i++) {
    const cols = seam ? N + 1 : N;
    for (let j = 0; j < cols - (seam ? 1 : 0); j++) {
      const k = seam ? j + 1 : (j + 1) % N;
      const a = grid[i][j], bb = grid[i + 1][j], c = grid[i + 1][k], d = grid[i][k];
      b.tri(a, d, c);
      b.tri(a, c, bb);
    }
    if (seam) seams.push([grid[i][0], grid[i][N]]);
  }
  return { grid, seams };
}

function armFrameDirs(key, rig) {
  const du = rig.dirs.upperArm[key], df = rig.dirs.forearm[key];
  return { du, df };
}

function buildArm(rig, key, mats, root) {
  const s = key === 'L' ? -1 : 1;
  const shoulder = rig.rest[`upperArm${key}`];
  const { du, df } = armFrameDirs(key, rig);
  const upper = DIM.upperArm;
  const total = DIM.upperArm + DIM.forearm;
  const b = new SkinBuilder();

  // (distance along shoulder->elbow->wrist, radius)
  const profile = [
    [0.0, 0.056], [0.05, 0.057], [0.11, 0.054], [0.18, 0.050], [0.25, 0.046],
    [0.31, 0.0435], [0.335, 0.0425], [0.345, 0.0425], [0.358, 0.043],
    [0.39, 0.0455], [0.43, 0.047], [0.48, 0.044], [0.53, 0.040],
    [0.58, 0.036], [0.62, 0.0332], [0.65, 0.032],
  ];
  const stations = profile.map(([dist, r]) => {
    const center = new V();
    const tangent = new V();
    if (dist <= upper) {
      center.copy(shoulder).addScaledVector(du, dist);
    } else {
      const elbow = rig.rest[`forearm${key}`];
      center.copy(elbow).addScaledVector(df, dist - upper);
    }
    const blend = sstep(upper - 0.055, upper + 0.055, dist);
    tangent.copy(du).lerp(df, blend).normalize();
    const wFore = sstep(upper - 0.055, upper + 0.055, dist);
    const wHand = sstep(total - 0.03, total - 0.004, dist);
    const weights = [[BONE_INDEX[`upperArm${key}`], 1 - wFore], [BONE_INDEX[`forearm${key}`], wFore * (1 - wHand)], [BONE_INDEX[`hand${key}`], wHand]];
    return { center, tangent, r, weights };
  });
  const { grid, seams } = limbTube(b, stations, 20, new V(0, 0, 1), false);
  skinned(root, rig.skeleton, b.build(seams), mats.skin, `arm${key}`);

  // Sleeve cap over the deltoid (short-sleeve practice jersey).
  const sb = new SkinBuilder();
  const sleeveProfile = [
    [-0.030, 0.040], [-0.020, 0.052], [-0.006, 0.059], [0.016, 0.062],
    [0.050, 0.061], [0.090, 0.059], [0.118, 0.058],
  ];
  const sw = [[BONE_INDEX[`upperArm${key}`], 1]];
  const sStations = sleeveProfile.map(([dist, r]) => ({
    center: new V().copy(shoulder).addScaledVector(du, dist), tangent: du, r, weights: sw,
  }));
  const sleeve = limbTube(sb, sStations, 20, new V(0, 0, 1), false);
  // Close the shoulder end with a small fan so the cap reads as fabric, not a hole.
  const capCenter = sb.vertex(
    shoulder.x - du.x * 0.036, shoulder.y - du.y * 0.036, shoulder.z - du.z * 0.036, 0.5, 1, sw,
  );
  const first = sleeve.grid[0];
  for (let j = 0; j < 20; j++) {
    const k = (j + 1) % 20;
    sb.tri(capCenter, first[k], first[j]);
  }
  skinned(root, rig.skeleton, sb.build(sleeve.seams), mats.jerseyPlain, `sleeve${key}`);

  // Orange cuff band at the sleeve hem.
  const cb = new SkinBuilder();
  const cuff = [[0.100, 0.0595], [0.113, 0.059], [0.124, 0.0585]].map(([dist, r]) => ({
    center: new V().copy(shoulder).addScaledVector(du, dist), tangent: du, r, weights: sw,
  }));
  limbTube(cb, cuff, 20, new V(0, 0, 1), false);
  skinned(root, rig.skeleton, cb.build(), mats.accent, `cuff${key}`);

  // Wristband on the shooting forearm.
  const wb = new SkinBuilder();
  const bandW = [[BONE_INDEX[`forearm${key}`], 1]];
  const band = [[0.575, 0.0405], [0.59, 0.041], [0.615, 0.039]].map(([dist, r]) => ({
    center: new V().copy(rig.rest[`forearm${key}`]).addScaledVector(df, dist - DIM.upperArm), tangent: df, r, weights: bandW,
  }));
  limbTube(wb, band, 16, new V(0, 0, 1), false);
  skinned(root, rig.skeleton, wb.build(), key === 'R' ? mats.band : mats.accent, `band${key}`);
}

function buildLeg(rig, key, mats, root) {
  const s = key === 'L' ? -1 : 1;
  const b = new SkinBuilder();
  // (y, radius) bottom -> top; ring frames use world axes (like the torso).
  const profile = [
    [0.088, 0.036], [0.11, 0.038], [0.16, 0.042], [0.22, 0.048], [0.27, 0.055],
    [0.32, 0.063], [0.36, 0.068], [0.40, 0.069], [0.44, 0.066], [0.47, 0.063],
    [0.50, 0.061], [0.515, 0.061], [0.54, 0.062], [0.58, 0.067], [0.64, 0.075],
    [0.70, 0.082], [0.77, 0.089], [0.84, 0.093], [0.90, 0.093], [0.95, 0.090],
  ];
  const N = 24;
  const grid = [];
  const rows = profile.map(([y, r]) => {
    const x = s * (0.103 + (0.094 - 0.103) * sstep(0.088, 0.95, y));
    const z = BASE_Z + 0.004;
    const rx = r * 0.97, rz = r * 1.04;
    // Near the pelvis the exposed skin must follow the hips exactly like the
    // shorts shell, otherwise the thigh top pokes through the waistband when
    // the knees bend.
    const wHips = sstep(0.86, 0.97, y);
    const kneeT = sstep(DIM.kneeY - 0.058, DIM.kneeY + 0.058, y);
    const wThigh = kneeT * (1 - wHips);
    const lower = 1 - wHips - wThigh;
    const wFoot = (1 - sstep(0.088, 0.15, y)) * 0.45;
    const w = [
      [BONE_INDEX.hips, wHips],
      [BONE_INDEX[`thigh${key}`], wThigh],
      [BONE_INDEX[`shin${key}`], lower * (1 - wFoot)],
      [BONE_INDEX[`foot${key}`], lower * wFoot],
    ];
    const row = [];
    for (let j = 0; j < N; j++) {
      const theta = (j / N) * Math.PI * 2;
      const c = Math.cos(theta), sn = Math.sin(theta);
      // Slight anterior shift of the quadriceps / calf masses.
      const zc = z + (y > 0.6 ? 0.008 : -0.004);
      row.push(b.vertex(x + c * rx, y, zc + sn * rz, j / N, y, w));
    }
    grid.push(row);
    return row;
  });
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < N; j++) {
      const k = (j + 1) % N;
      b.quad(grid[i][j], grid[i + 1][j], grid[i + 1][k], grid[i][k]);
    }
  }
  skinned(root, rig.skeleton, b.build(), mats.skin, `leg${key}`);

  // Crew sock: same axis, 4.5 mm offset, weighted to the shin.
  const sb = new SkinBuilder();
  const sockRows = [0.092, 0.13, 0.18, 0.23, 0.27, 0.285];
  const sgrid = [];
  const radiusAt = y => {
    for (let i = 0; i < profile.length - 1; i++) {
      if (y >= profile[i][0] && y <= profile[i + 1][0]) {
        const t = (y - profile[i][0]) / (profile[i + 1][0] - profile[i][0]);
        return profile[i][1] + (profile[i + 1][1] - profile[i][1]) * t;
      }
    }
    return profile[profile.length - 1][1];
  };
  for (let i = 0; i < sockRows.length; i++) {
    const y = sockRows[i];
    const r = radiusAt(y) + 0.0045;
    const x = s * (0.103 + (0.094 - 0.103) * sstep(0.088, 0.95, y));
    const wFoot = (1 - sstep(0.088, 0.15, y)) * 0.45;
    const w = [[BONE_INDEX[`shin${key}`], 1 - wFoot], [BONE_INDEX[`foot${key}`], wFoot]];
    const row = [];
    for (let j = 0; j < N; j++) {
      const theta = (j / N) * Math.PI * 2;
      row.push(sb.vertex(x + Math.cos(theta) * r * 0.97, y, BASE_Z + (i < 3 ? 0 : 0.004) + Math.sin(theta) * r * 1.04, j / N, i / 5, w));
    }
    sgrid.push(row);
  }
  for (let i = 0; i < sockRows.length - 1; i++) {
    for (let j = 0; j < N; j++) {
      const k = (j + 1) % N;
      sb.quad(sgrid[i][j], sgrid[i + 1][j], sgrid[i + 1][k], sgrid[i][k]);
    }
  }
  skinned(root, rig.skeleton, sb.build(), mats.sock, `sock${key}`);
}

function buildShorts(rig, mats, root) {
  const N = 40;
  // Waist / hip shell.
  const wb = new SkinBuilder();
  const waist = [
    [0.862, 0.201, 0.136], [0.895, 0.199, 0.134], [0.94, 0.191, 0.128],
    [0.98, 0.180, 0.120], [1.02, 0.170, 0.111], [1.045, 0.164, 0.106],
  ];
  const wgrid = [];
  const ww = [[BONE_INDEX.hips, 1]];
  for (const [y, rx, rz] of waist) {
    const row = [];
    for (let j = 0; j < N; j++) {
      const theta = (j / N) * Math.PI * 2;
      const [x, yy, z] = superRing(0, BASE_Z, y, rx, rz, theta, 2.25);
      row.push(wb.vertex(x, yy, z, j / N, 0, ww));
    }
    wgrid.push(row);
  }
  for (let i = 0; i < waist.length - 1; i++) {
    for (let j = 0; j < N; j++) {
      const k = (j + 1) % N;
      wb.quad(wgrid[i][j], wgrid[i + 1][j], wgrid[i + 1][k], wgrid[i][k]);
    }
  }
  skinned(root, rig.skeleton, wb.build(), mats.shortsWaist, 'shorts-waist');

  // Two baggy legs, blended from pelvis to thigh.
  for (const key of ['L', 'R']) {
    const s = key === 'L' ? -1 : 1;
    const b = new SkinBuilder();
    const rowsDef = [
      [0.630, 0.123, 0.130], [0.68, 0.122, 0.128], [0.76, 0.120, 0.126],
      [0.84, 0.118, 0.126], [0.90, 0.116, 0.131], [0.965, 0.110, 0.130],
    ];
    const grid = [];
    const seam = [];
    for (const [y, rx, rz] of rowsDef) {
      const x0 = s * (0.094 + 0.008 * (0.965 - y) / 0.335);
      const wt = 1 - sstep(0.86, 0.97, y); // 1 at the bottom, 0 at the waist
      const w = [[BONE_INDEX[`thigh${key}`], wt], [BONE_INDEX.hips, 1 - wt]];
      const v = (y - 0.63) / (0.965 - 0.63);
      const row = [];
      for (let j = 0; j <= N; j++) {
        const theta = (j / N) * Math.PI * 2;
        const c = Math.cos(theta), sn = Math.sin(theta);
        const p = 2 / 2.1;
        row.push(b.vertex(
          x0 + rx * Math.sign(c) * Math.abs(c) ** p, y,
          BASE_Z + 0.006 + rz * Math.sign(sn) * Math.abs(sn) ** p,
          j / N, v, w,
        ));
      }
      grid.push(row);
    }
    for (let i = 0; i < rowsDef.length - 1; i++) {
      for (let j = 0; j < N; j++) {
        const a = grid[i][j], bb = grid[i + 1][j], c = grid[i + 1][j + 1], d = grid[i][j + 1];
        b.quad(a, bb, c, d);
      }
      seam.push([grid[i][0], grid[i][N]]);
    }
    skinned(root, rig.skeleton, b.build(seam), mats.shorts, `shorts${key}`);
  }
}

/* ------------------------------------------------------------------ */
/* Rigid bone attachments: head, hands, shoes                          */
/* ------------------------------------------------------------------ */
/**
 * Collapse a rigid bone attachment (head, hand, shoe) into one mesh per
 * material. Cuts ~45 tiny draw calls (and shadow draws) per frame.
 */
function mergeRigid(group) {
  group.updateWorldMatrix(true, true);
  const toLocal = new T.Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map();
  const meshes = [];
  group.traverse(o => { if (o.isMesh && !o.isSkinnedMesh) meshes.push(o); });
  for (const m of meshes) {
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    g.applyMatrix4(new T.Matrix4().multiplyMatrices(toLocal, m.matrixWorld));
    let bucket = buckets.get(m.material);
    if (!bucket) { bucket = { pos: [], nor: [], uv: [] }; buckets.set(m.material, bucket); }
    const p = g.attributes.position.array, n = g.attributes.normal.array, u = g.attributes.uv?.array;
    for (let i = 0; i < p.length; i++) { bucket.pos.push(p[i]); bucket.nor.push(n[i]); }
    if (u) for (let i = 0; i < u.length; i++) bucket.uv.push(u[i]); else for (let i = 0; i < p.length / 3 * 2; i++) bucket.uv.push(0);
    g.dispose();
  }
  for (const child of [...group.children]) group.remove(child);
  for (const [mat, b] of buckets) {
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(b.pos, 3));
    geo.setAttribute('normal', new T.Float32BufferAttribute(b.nor, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(b.uv, 2));
    const merged = new T.Mesh(geo, mat);
    merged.castShadow = true;
    merged.receiveShadow = true;
    group.add(merged);
  }
}

function ellipsoid(parent, mat, geo, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
  const m = mesh(parent, geo, mat, x, y, z);
  m.scale.set(sx, sy, sz);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function buildHead(rig, mats, root) {
  const group = new T.Group();
  group.name = 'head';
  rig.bones.head.add(group);
  group.position.set(0, -0.006, 0);
  group.scale.setScalar(1.06);
  const cx = 0, cy = 0.085, cz = 0.010; // head centre relative to head bone

  // Skull with tapered jaw.
  const skullGeo = new T.SphereGeometry(1, 36, 26);
  const pos = skullGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i), uy = pos.getY(i), uz = pos.getZ(i);
    const jaw = sstep(0.15, -0.95, uy); // 0 at cranium, 1 at chin
    const crown = sstep(0.55, 1.0, uy);
    const x = ux * 0.079 * (1 - 0.30 * jaw) * (1 - 0.05 * crown);
    const z = uz * 0.095 * (1 - 0.12 * jaw) + 0.004 * jaw;
    const y = uy * 0.112;
    pos.setXYZ(i, x, y, z);
  }
  skullGeo.computeVertexNormals();
  const skull = mesh(group, skullGeo, mats.face, cx, cy, cz);
  skull.castShadow = true;

  // Ears, nose, brows, eyes, mouth.
  const sph = new T.SphereGeometry(1, 16, 12);
  for (const s of [-1, 1]) {
    // Ear.
    ellipsoid(group, mats.skin, sph, s * 0.0795, cy + 0.000, cz - 0.004, 0.011, 0.028, 0.019, 0, 0, s * 0.12);
    // Eyeball sits almost flush with the socket; the painted lids, lash line
    // and iris do the shaping, with only a small glossy cap catching the env.
    ellipsoid(group, mats.eye, sph, s * 0.029, cy + 0.0122, cz + 0.0807, 0.0092, 0.0082, 0.0088);
    // Brow: slim ridge instead of a heavy slug.
    ellipsoid(group, mats.hair, sph, s * 0.0295, cy + 0.0325, cz + 0.0846, 0.0158, 0.0023, 0.0036, 0, 0, -s * 0.10);
  }
  // Nose: a tapered bridge and a modest tip; lips stay painted on the skin.
  ellipsoid(group, mats.skin, sph, 0, cy - 0.0055, cz + 0.0876, 0.0066, 0.0195, 0.0090, 0.16);
  ellipsoid(group, mats.skin, sph, 0, cy - 0.0240, cz + 0.0886, 0.0090, 0.0082, 0.0086, 0.10);

  // Hair cap following the skull with a natural hairline.
  const hb = new SkinBuilder();
  const seg = 64, ringsH = 16;
  const hgrid = [];
  for (let i = 0; i <= ringsH; i++) {
    const k = i / ringsH;
    const row = [];
    for (let j = 0; j <= seg; j++) {
      const alpha = (j / seg) * Math.PI * 2; // 0 = front (+Z)
      const front = Math.cos(alpha);
      const side = Math.abs(Math.sin(alpha));
      const back = Math.max(0, -front);
      // Hairline: forehead -> temples -> behind the ears -> nape, with a
      // slightly jagged edge so it does not read as a painted skullcap.
      const jag = 0.004 * Math.sin(alpha * 9 + 0.8) + 0.002 * Math.sin(alpha * 17 + 2.1);
      const phiMax = Math.PI * (0.288 + 0.105 * side ** 1.5 + 0.150 * back + jag);
      const phi = k * phiMax;
      const sx = Math.sin(phi) * Math.sin(alpha);
      const sz = Math.sin(phi) * Math.cos(alpha);
      const sy = Math.cos(phi);
      const grow = 1 + 0.008 * Math.sin(phi) + 0.004 * Math.sin(alpha * 11 + phi * 3);
      const x = sx * 0.085 * grow;
      const z = sz * 0.099 * grow - 0.003;
      const y = sy * 0.115 + 0.004;
      // Slight fade at the edges.
      row.push(hb.vertex(x, cy + y, cz + z, j / seg, k, []));
    }
    hgrid.push(row);
  }
  for (let i = 0; i < ringsH; i++) {
    for (let j = 0; j < seg; j++) {
      const a = hgrid[i][j], bb = hgrid[i + 1][j], c = hgrid[i + 1][j + 1], d = hgrid[i][j + 1];
      hb.quad(a, bb, c, d);
    }
  }
  const hairGeo = hb.build();
  const hair = new T.Mesh(hairGeo, mats.hair);
  hair.castShadow = true;
  hair.receiveShadow = true;
  group.add(hair);

  mergeRigid(group);
}

function buildHand(rig, key, mats, root) {
  const s = key === 'L' ? -1 : 1;
  const bone = rig.bones[`hand${key}`];
  const group = new T.Group();
  group.name = `hand${key}`;
  bone.add(group);

  // Local frame: +Y along the fingers, +Z = palm normal (faces the body),
  // +X completes the right-handed basis.
  const yAxis = rig.dirs.hand[key].clone().normalize();
  const zAxis = new V(-s, 0, 0);
  zAxis.addScaledVector(yAxis, -zAxis.dot(yAxis)).normalize();
  const xAxis = new V().crossVectors(yAxis, zAxis);
  group.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(xAxis, yAxis, zAxis));

  const sph = new T.SphereGeometry(1, 18, 14);
  // Wrist & palm.
  ellipsoid(group, mats.skin, sph, 0, 0.004, 0, 0.029, 0.032, 0.022);
  ellipsoid(group, mats.skin, sph, 0, 0.048, 0.001, 0.041, 0.052, 0.0155);
  // Thenar pad.
  ellipsoid(group, mats.skin, sph, -s * 0.026, 0.038, 0.010, 0.020, 0.030, 0.013, 0.1, 0, s * 0.4);

  // Fingers: index next to the thumb, pinky on the outside.
  const fingers = [
    { x: -s * 0.030, len: 0.074, r: 0.0098 },
    { x: -s * 0.010, len: 0.083, r: 0.0102 },
    { x: s * 0.010, len: 0.077, r: 0.0098 },
    { x: s * 0.029, len: 0.060, r: 0.0088 },
  ];
  for (const [i, f] of fingers.entries()) {
    const cap = new T.CapsuleGeometry(f.r, f.len - f.r * 2, 4, 10);
    const m = mesh(group, cap, mats.skin, f.x, 0.094 + f.len / 2, 0.004);
    m.rotation.x = 0.26 + i * 0.06; // relaxed curl towards the palm
    m.rotation.z = -s * f.x * 0.9;
    m.castShadow = true;
    // Knuckle bump on the back of the hand.
    ellipsoid(group, mats.skin, sph, f.x, 0.088, -0.004, f.r * 1.25, f.r * 1.25, f.r * 1.15);
  }
  // Thumb.
  const thumbPivot = new T.Group();
  thumbPivot.position.set(-s * 0.036, 0.028, 0.012);
  thumbPivot.rotation.set(0.55, 0, s * 0.82);
  group.add(thumbPivot);
  const thumbCap = new T.CapsuleGeometry(0.0112, 0.046, 4, 10);
  const thumb = mesh(thumbPivot, thumbCap, mats.skin, 0, 0.032, 0);
  thumb.castShadow = true;
  ellipsoid(thumbPivot, mats.skin, sph, 0, 0.004, 0, 0.016, 0.018, 0.016);

  // Wristband seam at the wrist.
  ellipsoid(group, key === 'R' ? mats.band : mats.accent, sph, 0, 0.000, 0, 0.031, 0.010, 0.025);
  mergeRigid(group);
}

function buildShoe(rig, key, mats, root) {
  const s = key === 'L' ? -1 : 1;
  const group = new T.Group();
  group.name = `shoe${key}`;
  rig.bones[`foot${key}`].add(group);
  group.rotation.y = Math.atan2(s * 0.20, 1); // toe-out matches rest foot direction
  const sph = new T.SphereGeometry(1, 22, 16);
  // Ground is 88 mm below the ankle joint.
  ellipsoid(group, mats.shoeBlack, sph, 0, -0.070, 0.052, 0.059, 0.019, 0.156); // outsole
  ellipsoid(group, mats.sole, sph, 0, -0.055, 0.052, 0.061, 0.027, 0.159); // midsole
  ellipsoid(group, mats.shoeWhite, sph, 0, -0.022, 0.046, 0.056, 0.050, 0.134); // upper
  ellipsoid(group, mats.shoeWhite, sph, 0, -0.036, 0.132, 0.053, 0.034, 0.055); // toe box
  ellipsoid(group, mats.shoeBlack, sph, 0, -0.010, -0.032, 0.052, 0.060, 0.058); // heel counter
  ellipsoid(group, mats.shoeWhite, sph, 0, 0.032, -0.012, 0.050, 0.050, 0.058); // padded collar
  ellipsoid(group, mats.accent, sph, 0, -0.027, 0.040, 0.0585, 0.016, 0.082); // side flash
  ellipsoid(group, mats.shoeBlack, sph, 0, 0.020, 0.044, 0.033, 0.018, 0.020); // tongue
  for (const z of [0.046, 0.074, 0.102]) {
    ellipsoid(group, mats.sole, sph, 0, 0.026, z, 0.028, 0.0045, 0.010); // laces
  }
  mergeRigid(group);
}

/* ------------------------------------------------------------------ */
/* Public builder                                                      */
/* ------------------------------------------------------------------ */
export function buildHumanBody(rig, scene, env = null) {
  const mats = makeMaterials(env);
  const root = rig.root;
  buildTorso(rig, mats, root);
  buildNeck(rig, mats, root);
  for (const key of ['L', 'R']) {
    buildArm(rig, key, mats, root);
    buildLeg(rig, key, mats, root);
    buildHand(rig, key, mats, root);
    buildShoe(rig, key, mats, root);
  }
  buildShorts(rig, mats, root);
  buildHead(rig, mats, root);

  // Ground contact shadows (scene-level so they stay on the floor).
  const shadows = {
    shade: contact(scene, 1.6, 0.46),
    feet: [contact(scene, 0.56, 0.62), contact(scene, 0.56, 0.62)],
  };
  shadows.shade.position.set(0, 0.004, BASE_Z + 0.02);
  shadows.shade.scale.set(0.92, 0.62, 1);
  shadows.feet[0].scale.set(0.62, 1, 1);
  shadows.feet[1].scale.set(0.62, 1, 1);
  shadows.feet[0].position.set(-0.15, 0.005, BASE_Z + 0.06);
  shadows.feet[1].position.set(0.15, 0.005, BASE_Z + 0.06);
  return { mats, shadows };
}
