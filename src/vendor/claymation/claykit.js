// claykit.js: plasticine for three.js.
//
// Everything a frame needs to read as a photographed clay model, and nothing about any one subject:
//   sculpt()    signed distance shapes -> a soft, lumpy mesh (pieces melt into each other like pressed clay)
//   clay()      a matte, waxy plasticine material with finger marks, prints and the stop-motion "boil"
//   bead()      glossy eyes and buttons, the one shiny thing on a clay model
//   claySet()   a sweep backdrop, a miniature-set light rig and soft contact shadows
//   Clock       stop-motion time: the world moves on twos (12 poses a second), never smoothly
//   squash()    volume-keeping squash and stretch
//
// Pinned to three 0.162.0 (the last release with WebGL1, which headless rendering needs); runs in the browser and
// headless in Node (scripts/render.mjs).

import * as THREE from 'three';

// ---------------------------------------------------------------------------------------------------------------
// 1. Shapes: signed distance functions. A shape is a function (x, y, z) -> distance, negative inside.

export const sd = {
  sphere: (cx, cy, cz, r) => (x, y, z) => Math.hypot(x - cx, y - cy, z - cz) - r,

  ellipsoid: (cx, cy, cz, rx, ry, rz) => (x, y, z) => {
    const px = (x - cx) / rx, py = (y - cy) / ry, pz = (z - cz) / rz;
    const k0 = Math.hypot(px, py, pz);
    const k1 = Math.hypot(px / rx, py / ry, pz / rz);
    return k1 === 0 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
  },

  // A coil or limb: a capsule from a to b, radius ra at a and rb at b.
  capsule: (a, b, ra, rb = ra) => (x, y, z) => {
    const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
    const pax = x - a[0], pay = y - a[1], paz = z - a[2];
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz)));
    const dx = pax - bax * h, dy = pay - bay * h, dz = paz - baz * h;
    return Math.hypot(dx, dy, dz) - (ra + (rb - ra) * h);
  },

  // A slab, block or brick with rounded edges. r is the corner radius: clay never has a sharp edge, keep r > 0.
  box: (cx, cy, cz, hx, hy, hz, r) => (x, y, z) => {
    const qx = Math.abs(x - cx) - hx + r, qy = Math.abs(y - cy) - hy + r, qz = Math.abs(z - cz) - hz + r;
    const o = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
    return o + Math.min(Math.max(qx, qy, qz), 0) - r;
  },

  // A ring or donut lying flat (in xz), major radius R, tube radius r.
  torus: (cx, cy, cz, R, r) => (x, y, z) => {
    const q = Math.hypot(x - cx, z - cz) - R;
    return Math.hypot(q, y - cy) - r;
  },

  // A rounded cylinder standing on y: a puck, a plate, a stem, a tower.
  cylinder: (cx, cy, cz, radius, halfHeight, r) => (x, y, z) => {
    const dx = Math.hypot(x - cx, z - cz) - radius + r, dy = Math.abs(y - cy) - halfHeight + r;
    return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - r;
  },

  // A rounded cone from base (radius rb at y = cy) to tip (radius rt at y = cy + h).
  cone: (cx, cy, cz, rb, rt, h) => sd.capsule([cx, cy + rb * 0.5, cz], [cx, cy + h - rt, cz], rb, rt),

  // A coil along a path of points (a snake, a hose, a tail, a rope, a handle, steam): one capsule per segment.
  // Segments far from the point are skipped, so long coils stay fast.
  coil: (points, r0, r1 = r0) => {
    const n = points.length - 1, segs = [];
    for (let i = 0; i < n; i++) {
      const a = points[i], b = points[i + 1], ra = r0 + (r1 - r0) * (i / n), rb = r0 + (r1 - r0) * ((i + 1) / n);
      const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      const bound = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2 + Math.max(ra, rb);
      segs.push({ f: sd.capsule(a, b, ra, rb), c, bound });
    }
    return (x, y, z) => {
      let d = Infinity;
      for (const s of segs) {
        const lower = Math.hypot(x - s.c[0], y - s.c[1], z - s.c[2]) - s.bound;
        if (lower < d) d = Math.min(d, s.f(x, y, z));
      }
      return d;
    };
  },

  // A flat spiral of rolled clay lying on y = cy (a coiled mat, a pot base, a cinnamon roll, a snail shell seen
  // from above): turns wound from radius r0 out to r1, each turn a tube of radius tube touching the last.
  spiral: (cx, cy, cz, r0, r1, tube, gap = 0) => {
    const b = (2 * tube + gap) / (Math.PI * 2);
    return (x, y, z) => {
      const dx = x - cx, dz = z - cz, r = Math.hypot(dx, dz), th = Math.atan2(dz, dx) + Math.PI;
      let best = Infinity;
      const n0 = Math.floor((r / b - th) / (Math.PI * 2));
      for (let n = n0 - 1; n <= n0 + 1; n++) {
        const ang = th + n * Math.PI * 2, rr = b * ang;
        if (rr < r0 - 1e-6 || rr > r1 + 1e-6) continue;
        best = Math.min(best, Math.hypot(r - rr, y - cy) - tube);
      }
      // the two ends: round caps
      const capA = r0 / b, capB = r1 / b;
      for (const ang of [capA, capB]) {
        const ex = Math.cos(ang - Math.PI) * b * ang, ez = Math.sin(ang - Math.PI) * b * ang;
        best = Math.min(best, Math.hypot(dx - ex, y - cy, dz - ez) - tube);
      }
      return best;
    };
  },
};

// Operators. k is how far two pieces melt into each other, in world units: 0 is a hard seam,
// a quarter of the smaller piece is a thumb-smoothed join.
export const op = {
  union: (...f) => (x, y, z) => { let d = Infinity; for (const g of f) d = Math.min(d, g(x, y, z)); return d; },
  blend: (k, ...f) => (x, y, z) => {
    let d = f[0](x, y, z);
    for (let i = 1; i < f.length; i++) {
      const e = f[i](x, y, z), h = Math.max(k - Math.abs(d - e), 0) / k;
      d = Math.min(d, e) - h * h * k * 0.25;
    }
    return d;
  },
  carve: (k, a, b) => (x, y, z) => { // a with b scooped out (a mouth, a hole, a dent from a tool)
    const d1 = a(x, y, z), d2 = -b(x, y, z), h = Math.max(k - Math.abs(d1 - d2), 0) / k;
    return Math.max(d1, d2) + h * h * k * 0.25;
  },
  intersect: (a, b) => (x, y, z) => Math.max(a(x, y, z), b(x, y, z)),
  // A patch pressed onto another piece (a belly, a cheek, a stripe, a label, icing): it follows the base surface
  // exactly, thickness proud of it, cut to the region shape with a rolled edge of radius k. Give it the base's
  // own shape so the two never fight; make thickness more than the base's lumps (0.03 to 0.06 at body size).
  skin: (base, region, thickness = 0.04, k = 0.03) => (x, y, z) => {
    const d1 = base(x, y, z) - thickness, d2 = region(x, y, z), h = Math.max(k - Math.abs(d1 - d2), 0) / k;
    return Math.max(d1, d2) + h * h * k * 0.25;
  },
  inflate: (f, r) => (x, y, z) => f(x, y, z) - r,
  move: (f, dx, dy, dz) => (x, y, z) => f(x - dx, y - dy, z - dz),
  rotateY: (f, a) => { const c = Math.cos(-a), s = Math.sin(-a); return (x, y, z) => f(c * x + s * z, y, -s * x + c * z); },
  rotateX: (f, a) => { const c = Math.cos(-a), s = Math.sin(-a); return (x, y, z) => f(x, c * y - s * z, s * y + c * z); },
  rotateZ: (f, a) => { const c = Math.cos(-a), s = Math.sin(-a); return (x, y, z) => f(c * x - s * y, s * x + c * y, z); },
  // Stretch a shape along each axis about the origin (a flattened ball is scale(sphere, 1, 0.6, 1)).
  scale: (f, sx, sy, sz) => { const m = Math.min(sx, sy, sz); return (x, y, z) => f(x / sx, y / sy, z / sz) * m; },
  // Squash a shape by bulging it sideways as it gets shorter (sy < 1 squashes, > 1 stretches) about the base y0.
  squash: (f, sy, y0 = 0) => { const sx = 1 / Math.sqrt(sy); return (x, y, z) => f(x / sx, y0 + (y - y0) / sy, z / sx) * Math.min(sx, sy); },
};

// ---------------------------------------------------------------------------------------------------------------
// 2. Hand-made irregularity, baked into the shape. Nothing made by hand is symmetric or perfectly round.

function hash3(x, y, z, seed) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, y, z, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a, b, t) => a + (b - a) * t;
  const c = (i, j, k) => hash3(xi + i, yi + j, zi + k, seed);
  return l(l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v),
           l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v), w) * 2 - 1;
}
export function noise3(x, y, z, seed = 0) { return vnoise(x, y, z, seed); }

// lumps: a few millimetres of uneven pressure all over. size is the lump spacing, amount its depth (world units).
// dents: thumb presses, n of them, each a shallow round hollow.
export function handmade(f, { seed = 1, size = 0.35, amount = 0.012, dents = 0, dentSize = 0.12, bounds = null } = {}) {
  const pres = [];
  if (dents && bounds) {
    const [x0, y0, z0, x1, y1, z1] = bounds;
    for (let i = 0; i < dents * 6 && pres.length < dents; i++) {
      const p = [x0 + (x1 - x0) * hash3(i, 1, 7, seed), y0 + (y1 - y0) * hash3(i, 2, 7, seed), z0 + (z1 - z0) * hash3(i, 3, 7, seed)];
      if (Math.abs(f(p[0], p[1], p[2])) < dentSize * 0.5) pres.push(p);
    }
  }
  const s = 1 / size;
  return (x, y, z) => {
    let d = f(x, y, z);
    if (d > amount * 4 + 0.02) return d;
    d += amount * (vnoise(x * s, y * s, z * s, seed) * 0.75 + vnoise(x * s * 2.3, y * s * 2.3, z * s * 2.3, seed + 9) * 0.25);
    for (const p of pres) {
      const q = Math.hypot(x - p[0], y - p[1], z - p[2]) / dentSize;
      if (q < 1) d += amount * 1.6 * (1 - q * q) * (1 - q * q);
    }
    return d;
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 3. sculpt(): a shape -> a mesh. Surface nets over a grid; normals from the field, so pieces melt smoothly.
//    bounds = [x0, y0, z0, x1, y1, z1] must hold the whole shape with a little air. detail = cells per world unit:
//    a part needs at least 4 cells across its thinnest limb, so raise detail for small or thin pieces.

export function sculpt(f, bounds, { detail = 48, maxSamples = 3e6, ao = 1, aoReach = 0.25, floor = null } = {}) {
  const [x0, y0, z0, x1, y1, z1] = bounds;
  const vol = (x1 - x0) * (y1 - y0) * (z1 - z0);
  const cell = Math.max(1 / detail, Math.cbrt(vol / maxSamples));
  const nx = Math.ceil((x1 - x0) / cell) + 1, ny = Math.ceil((y1 - y0) / cell) + 1, nz = Math.ceil((z1 - z0) / cell) + 1;
  const field = new Float32Array(nx * ny * nz);
  const at = (i, j, k) => i + nx * (j + ny * k);
  // Coarse pass every S cells; fine samples are only taken near the surface (distance fields can't jump).
  const S = 4, cx = Math.ceil((nx - 1) / S) + 1, cy = Math.ceil((ny - 1) / S) + 1, cz = Math.ceil((nz - 1) / S) + 1;
  const coarse = new Float32Array(cx * cy * cz);
  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++)
    coarse[i + cx * (j + cy * k)] = f(x0 + i * S * cell, y0 + j * S * cell, z0 + k * S * cell);
  const far = cell * S * 1.2;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = coarse[Math.round(i / S) + cx * (Math.round(j / S) + cy * Math.round(k / S))];
    field[at(i, j, k)] = Math.abs(c) > far ? c : f(x0 + i * cell, y0 + j * cell, z0 + k * cell);
  }

  const vid = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cid = (i, j, k) => i + (nx - 1) * (j + (ny - 1) * k);
  const pos = [], nrm = [], idx = [];
  const corners = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const v = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) { v[c] = field[at(i + corners[c][0], j + corners[c][1], k + corners[c][2])]; if (v[c] < 0) mask |= 1 << c; }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of edges) {
      if ((v[a] < 0) === (v[b] < 0)) continue;
      const t = v[a] / (v[a] - v[b]);
      sx += corners[a][0] + (corners[b][0] - corners[a][0]) * t;
      sy += corners[a][1] + (corners[b][1] - corners[a][1]) * t;
      sz += corners[a][2] + (corners[b][2] - corners[a][2]) * t;
      n++;
    }
    let px = x0 + (i + sx / n) * cell, py = y0 + (j + sy / n) * cell, pz = z0 + (k + sz / n) * cell;
    // One Newton step onto the true surface: rounder silhouettes at the same grid size.
    const e = cell * 0.25;
    let gx = f(px + e, py, pz) - f(px - e, py, pz), gy = f(px, py + e, pz) - f(px, py - e, pz), gz = f(px, py, pz + e) - f(px, py, pz - e);
    let gl = Math.hypot(gx, gy, gz) || 1; gx /= gl; gy /= gl; gz /= gl;
    const d = f(px, py, pz);
    if (Math.abs(d) < cell) { px -= gx * d; py -= gy * d; pz -= gz * d; }
    vid[cid(i, j, k)] = pos.length / 3;
    pos.push(px, py, pz); nrm.push(gx, gy, gz);
  }
  // Quads across every grid edge that crosses the surface.
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const inside = field[at(i, j, k)] < 0;
    const quads = [
      [field[at(i + 1, j, k)] < 0, [cid(i, j - 1, k - 1), cid(i, j, k - 1), cid(i, j, k), cid(i, j - 1, k)]],
      [field[at(i, j + 1, k)] < 0, [cid(i - 1, j, k - 1), cid(i - 1, j, k), cid(i, j, k), cid(i, j, k - 1)]],
      [field[at(i, j, k + 1)] < 0, [cid(i - 1, j - 1, k), cid(i, j - 1, k), cid(i, j, k), cid(i - 1, j, k)]],
    ];
    for (const [other, q] of quads) {
      if (inside === other) continue;
      const a = vid[q[0]], b = vid[q[1]], c = vid[q[2]], d = vid[q[3]];
      if (a < 0 || b < 0 || c < 0 || d < 0) continue;
      if (inside) idx.push(a, b, c, a, c, d); else idx.push(a, c, b, a, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  if (ao > 0) g.setAttribute('color', new THREE.Float32BufferAttribute(occlusion(f, pos, nrm, { strength: ao, reach: aoReach, floor }), 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// Ambient occlusion from the distance field: creases where pieces meet, under arms, where a piece sits on the
// floor. floor is the local y of the ground plane (null if the piece does not sit on anything).
function occlusion(f, pos, nrm, { strength = 1, reach = 0.25, floor = null }) {
  const out = new Float32Array(pos.length);
  const field = floor == null ? f : (x, y, z) => Math.min(f(x, y, z), y - floor);
  for (let v = 0; v < pos.length; v += 3) {
    let occ = 0, w = 1;
    for (let i = 1; i <= 5; i++) {
      const h = reach * i / 5;
      occ += w * Math.max(0, h - field(pos[v] + nrm[v] * h, pos[v + 1] + nrm[v + 1] * h, pos[v + 2] + nrm[v + 2] * h)) / reach;
      w *= 0.62;
    }
    const a = Math.max(0.25, 1 - strength * occ * 1.35);
    out[v] = a; out[v + 1] = a * 0.985 + 0.01 * (1 - a); out[v + 2] = a * 0.97;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// 4. The clay material. MeshPhysicalMaterial (matte, a soft waxy sheen at the rim) plus three things in the shader:
//    the surface detail (finger smudges, a few fingerprints, tiny pits), a slight uneven tint, and the boil.

const GLSL_NOISE = /* glsl */`
float clayHash(vec3 p){ p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float clayNoise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(clayHash(i + vec3(0,0,0)), clayHash(i + vec3(1,0,0)), f.x), mix(clayHash(i + vec3(0,1,0)), clayHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(clayHash(i + vec3(0,0,1)), clayHash(i + vec3(1,0,1)), f.x), mix(clayHash(i + vec3(0,1,1)), clayHash(i + vec3(1,1,1)), f.x), f.y), f.z) * 2.0 - 1.0;
}
float clayFbm(vec3 p){ return clayNoise(p) * 0.55 + clayNoise(p * 2.03 + 7.1) * 0.28 + clayNoise(p * 4.11 + 3.7) * 0.17; }
`;

const GLSL_DETAIL = /* glsl */`
// Fingerprints: a few loops of fine ridges, stretched and warped like a real print, fading out at their edge.
float clayPrints(vec3 p){
  // Ridges finer than about two pixels would shimmer into moire, so they fade out with distance instead. Where
  // they have faded out completely, or a piece has no prints, skip the search below: it is the costliest part.
  float perPixel = length(fwidth(p)) * 1.8 * 120.0 / 6.2831;
  if (uClayPrints <= 0.0 || perPixel >= 0.16) return 0.0;
  vec3 c = floor(p); vec3 f = fract(p); float best = 9.0; vec3 bestCell = vec3(0.0); vec3 bestD = vec3(0.0);
  for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec3 g = vec3(float(i), float(j), float(k));
    vec3 o = vec3(clayHash(c + g), clayHash(c + g + 31.7), clayHash(c + g + 57.3));
    vec3 d = g + o - f; float l = length(d);
    if (l < best) { best = l; bestCell = c + g; bestD = d; }
  }
  float present = step(0.5, clayHash(bestCell + 11.3));
  float a = clayHash(bestCell + 5.1) * 6.2831;
  vec3 ax = vec3(cos(a), sin(a) * 0.6, sin(a));
  vec3 q = bestD + ax * dot(bestD, ax) * 0.8;                 // stretch one way: loops, not targets
  float whorl = length(q) + 0.05 * clayNoise(p * 5.0) + 0.02 * clayNoise(p * 13.0);
  float ridge = (0.5 + 0.5 * sin(whorl * 120.0)) * (1.0 - smoothstep(0.07, 0.16, perPixel));
  float breakup = smoothstep(-0.25, 0.45, clayNoise(p * 7.0 + 2.0));
  return ridge * breakup * present * (1.0 - smoothstep(0.22, 0.48, best));
}
float clayHeight(vec3 p){
  float smudge = clayFbm(p * uClayScale * vec3(1.0, 2.6, 1.0)) * 1.0;      // strokes run roughly along y, like fingers do
  // Thumb presses: broad shallow cups with a soft rim, the flat spots a finger leaves when it smooths clay.
  float press = smoothstep(0.15, 0.75, clayNoise(p * uClayScale * 0.9 + 17.0)) * -0.55;
  // Nicks: small irregular dents (a ragged mask, so they never read as round droplets).
  float pits = smoothstep(0.5, 0.9, clayNoise(p * uClayScale * 6.0) + 0.35 * clayNoise(p * uClayScale * 19.0)) * -0.16;
  float prints = clayPrints(p * uClayScale * 0.9) * uClayPrints * 0.9;
  return (smudge + press + pits + prints) * uClayDetail;
}
vec3 clayBump(vec3 surfPos, vec3 surfNorm, float h){
  vec3 sx = dFdx(surfPos), sy = dFdy(surfPos);
  vec3 r1 = cross(sy, surfNorm), r2 = cross(surfNorm, sx);
  float det = dot(sx, r1);
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * surfNorm - grad);
}
`;

const allClay = new Set();

// color: any three color. Options:
//   detail   depth of the finger marks (0 for a perfectly smooth piece, 1 is normal, 2 is rough hand-rolled)
//   prints   how many fingerprints show (0..1)
//   scale    marks per world unit; raise it for big pieces seen from far away
//   boil     how far the surface crawls between stop-motion frames (world units), 0 to switch it off
//   shine    0 is chalky new clay, 1 is clay handled warm and smooth
//   tint     how uneven the colour is (0..1)
export function clay(color, { detail = 1, prints = 0.6, scale = 4, boil = 0.004, shine = 0.35, tint = 0.5, wax = 1, side = THREE.FrontSide, vertexColors = false } = {}) {
  const base = new THREE.Color(color);
  const sheen = base.clone().lerp(new THREE.Color(0xffffff), 0.55);
  const m = new THREE.MeshPhysicalMaterial({
    color: base, roughness: 0.78 - shine * 0.3, metalness: 0,
    sheen: 0.35 + shine * 0.4, sheenRoughness: 0.55, sheenColor: sheen,
    clearcoat: shine * 0.12, clearcoatRoughness: 0.6, side, vertexColors,
  });
  m.extensions = { ...(m.extensions || {}), derivatives: true };
  const u = {
    uClayDetail: { value: 0.007 * detail }, uClayPrints: { value: prints }, uClayScale: { value: scale },
    uClayBoil: { value: boil }, uClaySeed: { value: 0 }, uClayTint: { value: tint }, uClayWax: { value: wax },
  };
  m.userData.clay = u;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uClayBoil; uniform float uClaySeed; varying vec3 vClayPos;
${GLSL_NOISE}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vClayPos = position;
transformed += normal * uClayBoil * clayNoise(position * 9.0 + vec3(uClaySeed * 3.17, uClaySeed * 1.91, uClaySeed * 2.53));`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uClayDetail; uniform float uClayPrints; uniform float uClayScale; uniform float uClayTint; uniform float uClayWax; varying vec3 vClayPos;
${GLSL_NOISE}
${GLSL_DETAIL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
diffuseColor.rgb *= 1.0 + uClayTint * (0.10 * clayFbm(vClayPos * uClayScale * 0.6 + 4.0) - 0.03 * smoothstep(0.3, 0.9, clayNoise(vClayPos * uClayScale * 3.0)));`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + 0.14 * clayFbm(vClayPos * uClayScale * 0.7 + 1.3), 0.08, 1.0);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = clayBump(-vViewPosition, normal, clayHeight(vClayPos));`)
      .replace('#include <opaque_fragment>', `
{ // Wax: light soaks a little way into clay, so its shade is a deeper, richer colour rather than grey,
  // and its edges glow faintly with that colour.
  float lum = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
  float shade = 1.0 - smoothstep(0.02, 0.55, lum);
  outgoingLight = max(mix(vec3(lum), outgoingLight, 1.0 + 0.3 * uClayWax * shade), 0.0);
  float nv = saturate(dot(normal, normalize(vViewPosition)));
  outgoingLight += uClayWax * 0.10 * diffuseColor.rgb * diffuseColor.rgb * pow(1.0 - nv, 2.0) * (0.4 + lum);
}
#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'clay2' + (vertexColors ? 'v' : '');
  allClay.add(m);
  m.addEventListener('dispose', () => allClay.delete(m));
  return m;
}

// The boil: every clay surface shifts very slightly on each new stop-motion frame, as if re-touched by hand.
export function boil(frame) { for (const m of allClay) m.userData.clay.uClaySeed.value = frame % 997; }

// Glossy beads: eyes, buttons, berries, gems. The shine is what makes a clay face come alive.
export function bead(color = 0x141210, { gloss = 1 } = {}) {
  return new THREE.MeshPhysicalMaterial({ color, roughness: 0.18 - 0.12 * gloss, clearcoat: 1, clearcoatRoughness: 0.08, metalness: 0 });
}

// An eye: a white ball with a dark pupil bead pressed into its front, looking along +z of the returned group.
export function eye(radius = 0.08, { white = 0xf7f2e8, pupil = 0x15110e, pupilSize = 0.55 } = {}) {
  const g = new THREE.Group();
  const w = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 24), clay(white, { detail: 0.4, prints: 0, boil: 0.001, shine: 0.8 }));
  const p = new THREE.Mesh(new THREE.SphereGeometry(radius * pupilSize, 24, 16), bead(pupil));
  p.position.z = radius * (1 - pupilSize * 0.55);
  w.castShadow = p.castShadow = true;
  g.add(w, p);
  g.userData.pupil = p;
  return g;
}

// A shape -> a ready mesh in one call: sculpt with hand-made lumps, clay material, shadows on.
export function piece(f, bounds, color, { seed = 1, lumps = 1, dents = 2, detail = 48, material = {}, floor = 0, ao = 1 } = {}) {
  const span = Math.min(bounds[3] - bounds[0], bounds[4] - bounds[1], bounds[5] - bounds[2]);
  const shaped = lumps > 0 ? handmade(f, { seed, size: Math.max(0.12, span * 0.35), amount: 0.006 * lumps + span * 0.008 * lumps, dents, dentSize: span * 0.22, bounds }) : f;
  const reach = Math.max(0.08, span * 0.28);
  // Baked occlusion needs a material with vertexColors: true (piece() makes one when given a colour; a shared
  // material from clay(c, { vertexColors: true }) works too). Without it the piece simply has no occlusion.
  const mat = color.isMaterial ? color : clay(color, { ...material, vertexColors: true });
  const mesh = new THREE.Mesh(sculpt(shaped, bounds, { detail, ao: mat.vertexColors ? ao : 0, aoReach: reach, floor }), mat);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// A long run of clay (a river bank, a road, a garden wall, a kerb) without sculpting a huge volume: a cross
// section swept along z. Lumps, shading and the clay's surface marks all follow world position, so strips
// laid end to end (start = 0, 2, 4 ...) join with no seam: lay a long bank out in pieces as a camera travels.
//   profile  [[x, y], ...] the cross section, drawn from one bottom edge over the top to the other
//   start    where the strip begins along z; it runs to start + length (the geometry sits at that z)
// Returns a BufferGeometry with vertex colours (darker low down) for a clay(c, { vertexColors: true }).
// Mirror it for the other side of a path with mesh.scale.x = -1.
export function strip(profile, length, { start = 0, lumps = 0.025, size = 0.3, seed = 1, shade = 0.3, spacing = 0.04 } = {}) {
  const pts = [];
  for (let i = 0; i < profile.length - 1; i++) {
    const [ax, ay] = profile[i], [bx, by] = profile[i + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / spacing));
    for (let k = 0; k < n; k++) pts.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]);
  }
  pts.push(profile[profile.length - 1]);
  const nrm2 = pts.map((p, i) => { const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, pts.length - 1)]; const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l]; });
  let y0 = Infinity, y1 = -Infinity; for (const [, y] of pts) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const rows = Math.max(1, Math.ceil(length / spacing)), cols = pts.length, dz = length / rows;
  // One extra ring past each end, used only to give the end rings the same normals their neighbours will have.
  const ring = (r) => {
    const z = start + r * dz, out = [];
    for (let c = 0; c < cols; c++) {
      const [x, y] = pts[c], [nx, ny] = nrm2[c];
      const d = lumps * (vnoise(x / size, y / size, z / size, seed) * 0.7 + vnoise(x / size * 2.3, y / size * 2.3, z / size * 2.3, seed + 9) * 0.3);
      out.push(x + nx * d, y + ny * d, z);
    }
    return out;
  };
  const all = []; for (let r = -1; r <= rows + 1; r++) all.push(...ring(r));
  const idx = (n) => { const out = []; for (let r = 0; r < n; r++) for (let c = 0; c < cols - 1; c++) { const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1; out.push(a, d, b, b, d, e); } return out; };
  const tmp = new THREE.BufferGeometry();
  tmp.setAttribute('position', new THREE.Float32BufferAttribute(all, 3)); tmp.setIndex(idx(rows + 2)); tmp.computeVertexNormals();
  const keep = (arr) => arr.slice(cols * 3, (rows + 2) * cols * 3);
  const pos = keep(tmp.attributes.position.array), nrm = keep(tmp.attributes.normal.array), col = new Float32Array(pos.length);
  for (let v = 0; v < pos.length; v += 3) {
    const h = (pos[v + 1] - y0) / (y1 - y0 || 1), a = 1 - shade * Math.pow(1 - Math.min(Math.max(h, 0), 1), 2);
    col[v] = a; col[v + 1] = a * 0.985 + 0.01 * (1 - a); col[v + 2] = a * 0.97;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx(rows));
  tmp.dispose();
  return g;
}

// A rounded profile for strip(): a slab of the given width and height whose edges are rolled over like a
// snake of clay pressed down. Runs from x = 0 to x = width, sitting on y = 0.
export function roundedProfile(width, height, roll = Math.min(height, width / 4), steps = 8) {
  const out = [[0, -0.02]];
  for (let i = 0; i <= steps; i++) { const a = Math.PI - (i / steps) * Math.PI / 2; out.push([roll + Math.cos(a) * roll, height - roll + Math.sin(a) * roll]); }
  for (let i = 0; i <= steps; i++) { const a = Math.PI / 2 - (i / steps) * Math.PI / 2; out.push([width - roll + Math.cos(a) * roll, height - roll + Math.sin(a) * roll]); }
  out.push([width, -0.02]);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// 5. The set: a sweep backdrop and a light rig scaled for a tabletop miniature.

export const LIGHTS = {
  // name: [key colour, key intensity, key direction, fill sky, fill ground, fill intensity, rim colour, rim intensity, exposure]
  studio: [0xfff1e2, 2.6, [-2.2, 4.2, 3.0], 0xfff6ec, 0xd9b89c, 1.25, 0xdfeaff, 1.1, 1.0],
  morning: [0xffe2bc, 2.8, [-4.0, 2.6, 2.4], 0xe9f0ff, 0xd8b894, 1.1, 0xfff0d4, 0.9, 1.0],
  golden: [0xffb46e, 3.0, [4.2, 1.8, 1.6], 0xb9c8ff, 0xc98c60, 0.9, 0xffd29a, 1.4, 1.0],
  overcast: [0xf2f2f0, 1.4, [-1.0, 5.0, 1.5], 0xf4f4f2, 0xc9c2b8, 1.8, 0xffffff, 0.4, 1.05],
  night: [0xa8c4ff, 1.1, [3.0, 4.0, -1.5], 0x3a4a78, 0x2a2230, 0.7, 0x9fb8ff, 1.6, 1.1],
};

// Builds the backdrop and lights into scene. size is the width of the usable floor (world units).
// Returns { key, fill, rim, backdrop, setLight(name) }.
export function claySet(scene, setOpts = {}) {
  const { backdrop = 0xead2bd, floor = null, size = 6, light = 'studio', sweep = true, back = null, shadowSize = null } = setOpts;
  const root = new THREE.Group(); root.name = 'claySet'; scene.add(root);
  const W = size * 2.4, D = size * 1.4, R = size * 0.5, Hh = size * 1.6;
  const geom = sweep ? sweepGeometry(W, D, R, Hh, 48, back ?? size * 0.45) : new THREE.PlaneGeometry(W, D * 2, 1, 1).rotateX(-Math.PI / 2);
  // A pool of light on the backdrop behind the subject, falling off to the edges, as a studio lamp throws on
  // a paper sweep. It keeps the eye on the set and stops the background reading as flat colour.
  const pool = Math.max(0, Math.min(1, light === 'night' ? 0.6 : 1)) * (setOpts.pool ?? 1);
  const pos = geom.attributes.position, col = new Float32Array(pos.count * 3), b0 = back ?? size * 0.45;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const d = Math.hypot(x / (size * 1.05), (y - size * 0.22) / (size * 0.85), (z + b0 * 0.6) / (size * 1.25));
    const a = 1.06 - 0.36 * pool * Math.min(1, Math.max(0, (d - 0.3) / 1.0)) ** 1.4;
    col[i * 3] = a; col[i * 3 + 1] = a; col[i * 3 + 2] = a * (1 + 0.03 * pool * (1 - a));
  }
  geom.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = clay(backdrop, { detail: 0.5, prints: 0.15, scale: 1.2, boil: 0.0015, shine: 0.1, tint: 0.35, wax: 0.3, vertexColors: true });
  const wall = new THREE.Mesh(geom, mat); wall.receiveShadow = true; root.add(wall);
  if (floor != null) {
    // The mat lies a hair above the sweep. It must not boil (the jitter would push it under the sweep) and it
    // is drawn with a polygon offset, because a 16-bit depth buffer cannot separate two surfaces this close.
    const fmat = clay(floor, { detail: 0.8, scale: 2.2, shine: 0.15, boil: 0 });
    Object.assign(fmat, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    const fm = new THREE.Mesh(new THREE.CircleGeometry(size * 0.62, 96).rotateX(-Math.PI / 2), fmat);
    fm.position.y = 0.004; fm.receiveShadow = true; root.add(fm);
  }
  const key = new THREE.DirectionalLight(0xffffff, 1);
  key.castShadow = true;
  const ss = shadowSize ?? size * 0.7;
  Object.assign(key.shadow.camera, { left: -ss, right: ss, top: ss, bottom: -ss, near: 0.1, far: size * 6 });
  key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; key.shadow.radius = 4;
  const fill = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  const rim = new THREE.DirectionalLight(0xffffff, 1);
  root.add(key, key.target, fill, rim);
  const out = { root, key, fill, rim, backdrop: wall, exposure: 1 };
  out.setLight = (name) => {
    const [kc, ki, kd, fs, fg, fi, rc, ri, ex] = LIGHTS[name] || name;
    key.color.set(kc); key.intensity = ki; key.position.set(kd[0], kd[1], kd[2]).multiplyScalar(size / 4);
    fill.color.set(fs); fill.groundColor.set(fg); fill.intensity = fi;
    rim.color.set(rc); rim.intensity = ri; rim.position.set(-kd[0] * 0.6, kd[1] * 0.8, -Math.abs(kd[2]) - 2).multiplyScalar(size / 4);
    out.exposure = ex;
  };
  out.setLight(light);
  return out;
}

// A cyclorama: a flat floor that runs back past the subject (to z = -back) and curves up into a wall, like a
// paper sweep in a photo studio.
function sweepGeometry(width, depth, radius, height, segs, back) {
  const prof = [];
  prof.push([depth, 0]);
  prof.push([-back, 0]);
  for (let i = 1; i <= segs; i++) { const a = (i / segs) * Math.PI / 2; prof.push([-back - Math.sin(a) * radius, radius - Math.cos(a) * radius]); }
  prof.push([-back - radius, height]);
  const cols = 32, pos = [], nrm = [], idx = [];
  for (let r = 0; r < prof.length; r++) for (let c = 0; c <= cols; c++) {
    const [z, y] = prof[r];
    pos.push(-width / 2 + (c / cols) * width, y, z);
    nrm.push(0, 1, 0);
  }
  for (let r = 0; r < prof.length - 1; r++) for (let c = 0; c < cols; c++) {
    const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
    idx.push(a, b, d, b, e, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// 6. Stop-motion time and moves.

// A clock that only advances in whole frames: fps 12 is "on twos" (the classic look), 24 is "on ones" (smooth),
// 8 is rough and handmade. Read clock.t for the animation time and clock.frame for the boil.
export class Clock {
  constructor({ fps = 12 } = {}) { this.fps = fps; this.t = 0; this.frame = 0; this.real = 0; }
  // Advance by real seconds dt; returns true when a new stop-motion frame was shot.
  tick(dt) {
    this.real += dt;
    const f = Math.floor(this.real * this.fps);
    if (f === this.frame) return false;
    this.frame = f; this.t = f / this.fps;
    boil(f);
    return true;
  }
  set(seconds) { this.real = seconds; this.frame = -1; return this.tick(0); }
}

// Squash and stretch that keeps the volume: s < 1 squashes (wider), s > 1 stretches (thinner). Scale about the
// object's base, so put the object's origin at its feet.
export function squash(obj, s) { const w = 1 / Math.sqrt(s); obj.scale.set(w, s, w); }

// Easing for poses. Stop-motion animators favour strong ease-in and ease-out with a small overshoot.
export const ease = {
  inOut: (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2,
  out: (t) => 1 - (1 - t) * (1 - t),
  back: (t) => { const c = 1.6; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
};

// A hop: height and squash at time t within a hop of length dur. Anticipation squash, stretch in the air,
// squash on landing, settle. Returns { y, s }.
export function hop(t, dur = 0.8, height = 0.5) {
  const p = ((t % dur) + dur) % dur / dur;
  if (p < 0.18) return { y: 0, s: 1 - 0.22 * Math.sin((p / 0.18) * Math.PI / 2) };
  if (p < 0.72) { const q = (p - 0.18) / 0.54; return { y: height * 4 * q * (1 - q), s: 1 + 0.16 * Math.sin(q * Math.PI) * (q < 0.5 ? 1 : 0.6) }; }
  const q = (p - 0.72) / 0.28;
  return { y: 0, s: 1 - 0.25 * Math.sin(q * Math.PI) * (1 - q * 0.5) };
}

// Frame the camera for any screen shape. Looks at target from direction dir (need not be unit length) and backs
// off until a width x height window around the target fits the view, wide or tall. Call it again on resize.
// For tall screens (phones, reels) give tallDir, usually more top-down, so a wide set fills the height.
//   kit.frame(camera, aspect, { target: [0, 0.3, 0], dir: [0, 0.45, 1], width: 6, height: 3.2 })
export function frame(camera, aspect, { target = [0, 0, 0], dir = [0, 0.5, 1], tallDir = null, width = 4, height = 3, fov = 30, tallFov = 40 } = {}) {
  const tall = aspect < 1;
  if (tall && tallDir) dir = tallDir;
  camera.fov = tall ? tallFov : fov;
  camera.aspect = aspect;
  const v = Math.tan((camera.fov * Math.PI) / 360);
  const dist = Math.max(height / 2 / v, width / 2 / (v * aspect));
  const d = new THREE.Vector3(...dir).normalize();
  camera.position.set(target[0] + d.x * dist, target[1] + d.y * dist, target[2] + d.z * dist);
  camera.lookAt(target[0], target[1], target[2]);
  camera.updateProjectionMatrix();
  return dist;
}

// ---------------------------------------------------------------------------------------------------------------
// 7. Render setup: a renderer tuned for clay (soft shadows, filmic tone, warm exposure).

export function setupRenderer(renderer, set) {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping ?? THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = set ? set.exposure : 1;
}
