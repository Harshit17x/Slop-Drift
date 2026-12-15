// Paper Vale scenery: a pop-up storybook countryside round the lap (docs/paper-vale.md). Every piece kind is printed
// ONCE with the vendored papercraft kit (src/vendor/papercraft, recipes in paperPrints.js), flattened into a few rigid
// parts (a crossed tree: its front plane + its slotted halves; a cottage: front, gables, roof slopes, back, chimney),
// its prints packed into one atlas per kind, and drawn as one InstancedMesh per part (one draw call each).
//
// Pop-up: every standing piece starts folded flat on the page (rotated back about its base fold line, away from the
// road) and springs up on a FlapSpring (8-15 % overshoot, a quiver, still by ~1 s; 0.05-0.1 s stagger inside a group)
// the first time the car or the camera comes within POPUP_RADIUS. Only instances that are moving get matrix writes,
// so the steady state costs nothing. Linked folds (crossed halves, box walls, roofs) follow the same p through pose
// tables sampled from the kit's own follow(p). Backdrop hills and clouds are always up; windmill sails turn; clouds
// drift. resetPopups() folds everything again (all but the start area).
import * as THREE from 'three';
import { nextTask } from '../core/yield.js';
import { paperTextures, paperMaterial, PAPER_LIGHT, FlapSpring } from '../vendor/papercraft/paperkit-3d.js';
import { printCard } from '../vendor/papercraft/paperkit-2d.js';
import { createRandom, Noise2D } from '../world/noise.js';
import * as PR from './paperPrints.js';
import * as PP from './paper/props.js';
import { GlowDecals, Fireflies, Birds } from './paper/nightFx.js';
import { buildRibbons } from './paper/ribbons.js';
import { LOOKS, lookFor } from './paper/looks.js';
import * as SET from './paper/setPieces.js';
import { buildMill, sightlineFade, FoliageSightline } from './paper/mill.js';
import { WIND_KINDS, WIND_LOOKS, WakeTrail, windUniforms, windify, windDir } from './paper/wind.js';
import { Petals } from './paper/petals.js';

const POPUP_RADIUS = 230;
const LOOKAHEAD_SECONDS = 2.5; // also unfold around where the car will be, so the road ahead is standing when it is seen
const TRIGGER_CELL = 64;
const POSE_SAMPLES = 48;
const ROAD_STEP = 4;
const ROAD_CELL = 20;
const OCC_CELL = 10;
const ROAD_GAP = 1.2 + 2.5; // shoulder + 2.5 m: nothing stands closer to the asphalt edge
const ATLAS_PAD = 4;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Every piece kind: its recipe, size (m), plan radius for spacing, solid trunk / body radius, behaviour. */
// Small ground decor (sheep, mushrooms, flowers, tufts) does not cast shadows: hundreds of instances for a few
// pixels of shadow made the shadow pass several hundred thousand triangles heavier.
const SPECS = {
  treeSage: { make: (p) => PR.folkTree(p, { colour: 'sage', w: 7, h: 9.5, seed: 11 }), w: 7, h: 9.5, r: 2.9, solid: 0.55, cross: true },
  treeMoss: { make: (p) => PR.folkTree(p, { colour: 'moss', w: 7.6, h: 10.5, lobes: 8, seed: 13 }), w: 7.6, h: 10.5, r: 3.1, solid: 0.6, cross: true },
  treeOchre: { make: (p) => PR.folkTree(p, { colour: 'ochre', w: 6.4, h: 8.6, lobes: 6, seed: 17 }), w: 6.4, h: 8.6, r: 2.7, solid: 0.5, cross: true },
  treePoplar: { make: (p) => PR.folkTree(p, { colour: 'poplar', w: 4.6, h: 11, canopy: 0.78, lobes: 9, seed: 19 }), w: 4.6, h: 11, r: 2.1, solid: 0.45, cross: true },
  orchardTree: { make: (p) => PR.folkTree(p, { colour: 'orchard', w: 5.6, h: 6.4, canopy: 0.66, lobes: 7, seed: 23, fruit: { color: PR.PAL.brick, count: 10, size: 0.05 } }), w: 5.6, h: 6.4, r: 2.4, solid: 0.4, cross: true },
  orchardPear: { make: (p) => PR.folkTree(p, { colour: 'pear', w: 5.0, h: 7.0, canopy: 0.7, lobes: 6, seed: 29, fruit: { color: PR.PAL.ochre, count: 9, size: 0.055, fleck: PR.PAL.cream } }), w: 5.0, h: 7.0, r: 2.2, solid: 0.4, cross: true },
  pineOlive: { make: (p) => PR.tieredPine(p, { leaf: PR.PAL.olive, w: 5.6, h: 11.5, tiers: 4, seed: 21 }), w: 5.6, h: 11.5, r: 2.3, solid: 0.5, cross: true },
  pineMoss: { make: (p) => PR.tieredPine(p, { leaf: PR.PAL.moss, w: 4.8, h: 9.2, tiers: 3, seed: 27 }), w: 4.8, h: 9.2, r: 2.0, solid: 0.45, cross: true },
  bushSage: { make: (p) => PR.hedgeBush(p, { leaf: PR.PAL.sage, accents: [PR.PAL.rust, PR.PAL.cream], bands: 1, flowers: true, w: 4.6, h: 2.3, seed: 31 }), w: 4.6, h: 2.3, r: 2.0 },
  bushMoss: { make: (p) => PR.hedgeBush(p, { leaf: PR.PAL.moss, inner: '#e2c07a', accents: [PR.PAL.cream, PR.PAL.brick], bands: 2, flowers: false, w: 4.0, h: 2.1, seed: 33 }), w: 4.0, h: 2.1, r: 1.8 },
  bushRust: { make: (p) => PR.hedgeBush(p, { leaf: PR.PAL.rust, inner: '#e8b45c', accents: [PR.PAL.olive, PR.PAL.cream], bands: 1, flowers: false, w: 3.6, h: 1.9, seed: 37 }), w: 3.6, h: 1.9, r: 1.6 },
  rockA: { make: (p) => PR.facetRock(p, { w: 3.4, h: 2.3, seed: 41 }), w: 3.4, h: 2.3, r: 1.5, solid: 1.25 },
  rockB: { make: (p) => PR.facetRock(p, { w: 2.4, h: 1.7, seed: 47, moss: false }), w: 2.4, h: 1.7, r: 1.1, solid: 0.9 },
  haystack: { make: (p) => PR.haystack(p, {}), w: 3.6, h: 3.1, r: 1.7, solid: 1.4, cross: true },
  sheep: { make: (p) => PR.sheep(p, {}), w: 1.9, h: 1.55, r: 0.9, noCast: true },
  mushrooms: { make: (p) => PR.mushrooms(p, {}), w: 2.3, h: 1.6, r: 0.9, noCast: true },
  flowers: { make: (p) => PR.flowerClump(p, {}), w: 2.2, h: 1.3, r: 1.0, noCast: true },
  tuft: { make: (p) => PR.grassTuft(p, {}), w: 1.6, h: 1.1, r: 0.7, noCast: true },
  reeds: { make: (p) => PR.reeds(p, {}), w: 2.6, h: 2.7, r: 1.1 },
  fence: { make: (p) => PR.picketFence(p, {}), w: 6, h: 1.35, r: 0.6, noOcc: true },
  cottageBrick: { make: (p) => PR.cottage(p, { variant: 'brick', seed: 101 }), w: 8, h: 7.5, r: 5.1, depth: 6.5, foldLen: 16, glow: true },
  cottageSlate: { make: (p) => PR.cottage(p, { variant: 'slate', seed: 111 }), w: 8, h: 7.5, r: 5.1, depth: 6.5, foldLen: 16, glow: true },
  windmill: { make: (p) => PR.windmill(p, {}), w: 5.6, h: 16, r: 6.5, depth: 5.6, foldLen: 24, glow: true, spin: true },
  hill0: { make: (p) => PR.hillSail(p, { step: 0, w: 620, h: 120, seed: 151 }), w: 620, h: 120, r: 0, always: true, noCast: true },
  hill1: { make: (p) => PR.hillSail(p, { step: 1, w: 660, h: 165, seed: 153 }), w: 660, h: 165, r: 0, always: true, noCast: true },
  hill2: { make: (p) => PR.hillSail(p, { step: 2, w: 700, h: 215, seed: 157 }), w: 700, h: 215, r: 0, always: true, noCast: true },
  hill3: { make: (p) => PR.hillSail(p, { step: 3, w: 760, h: 275, seed: 159 }), w: 760, h: 275, r: 0, always: true, noCast: true },
  cloud: { make: (p) => PR.cloud(p, {}), w: 130, h: 42, r: 0, always: true, noCast: true, selfLit: true, drift: true },
  // v2 set pieces: rigid composites (one part, one draw call per kind); 'rise' pieces grow up out of the page
  church: { make: (p) => PP.church(p), w: 18, h: 18, r: 10, depth: 7, pop: 'rise', glow: 'window' },
  well: { make: (p) => PP.well(p), w: 3, h: 3.2, r: 1.7, solid: 1.15, pop: 'rise' },
  stall: { make: (p) => PP.stall(p), w: 3.8, h: 3.4, r: 2.0, solid: 1.2, pop: 'rise' },
  bunting: { make: (p) => PP.bunting(p), w: 17, h: 7, r: 0, noOcc: true, pop: 'rise', glow: 'lantern', noCast: true },
  lamp: { make: (p) => PP.lampPost(p), w: 1.6, h: 4.9, r: 0.5, solid: 0.22, glow: 'lantern' },
  postBox: { make: (p) => PP.postBox(p), w: 0.8, h: 1.5, r: 0.5, solid: 0.35, pop: 'rise', noCast: true },
  signpost: { make: (p) => PP.signpost(p), w: 2, h: 2.8, r: 0.6, solid: 0.15, noCast: true },
  bench: { make: (p) => PP.bench(p), w: 2.1, h: 1, r: 1.0, solid: 0.7 },
  washing: { make: (p) => PP.washingLine(p), w: 7.4, h: 2.4, r: 1.2, noOcc: true },
  barn: { make: (p) => PP.barn(p), w: 11, h: 9.4, r: 7, depth: 8, pop: 'rise', glow: 'window' },
  silo: { make: (p) => PP.silo(p), w: 4.4, h: 12, r: 2.6, depth: 4.4, solid: 2.2, pop: 'rise' },
  tractor: { make: (p) => PP.tractor(p), w: 4, h: 2.8, r: 2.1, solid: 1.3 },
  bale: { make: (p) => PP.roundBale(p), w: 1.7, h: 1.65, r: 1.0, solid: 0.85, pop: 'rise' },
  scarecrow: { make: (p) => PP.scarecrow(p), w: 2.2, h: 2.8, r: 0.9, solid: 0.2 },
  duck: { make: (p) => PP.duck(p), w: 1.0, h: 0.7, r: 0.6, noCast: true },
  jetty: { make: (p) => PP.jetty(p), w: 2, h: 1.2, r: 1.2, depth: 9, pop: 'rise', noOcc: true },
  rowboat: { make: (p) => PP.rowboat(p), w: 3.8, h: 0.9, r: 1.8, pop: 'rise', noOcc: true },
  ladder: { make: (p) => PP.ladder(p), w: 1, h: 4, r: 0.4, noOcc: true, noCast: true },
  crates: { make: (p) => PP.crates(p), w: 1.9, h: 1.3, r: 1.0, solid: 0.8, pop: 'rise', noCast: true },
  hedgerow: { make: (p) => PP.hedgerow(p), w: 7.2, h: 1.7, r: 1.2, noOcc: true },
  wall: { make: (p) => PP.drystoneWall(p), w: 6.2, h: 1.1, r: 1.0, noOcc: true, pop: 'rise' },
  cabbages: { make: (p) => PP.cabbageRow(p), w: 4.2, h: 0.75, r: 0.5, noOcc: true, noCast: true },
  lavender: { make: (p) => PP.lavenderRow(p), w: 4.2, h: 0.95, r: 0.5, noOcc: true, noCast: true },
  flowersRed: { make: (p) => PR.flowerClump(p, { seed: 93, petals: [PR.PAL.brick, '#d8503a', PR.PAL.cream] }), w: 2.2, h: 1.3, r: 1.0, noCast: true },
  footbridge: { make: (p) => PP.footbridge(p), w: 8, h: 2.1, r: 3, pop: 'rise', noOcc: true },
  castle: { make: (p) => PP.castle(p), w: 150, h: 92, r: 0, always: true, noCast: true, glow: 'window', far: true },
  balloon: { make: (p) => PP.balloon(p), w: 13, h: 19.8, r: 0, always: true, noCast: true, glow: 'burner', drift: true },
};

const LEADS = ['treeSage', 'treeMoss', 'treeOchre', 'treePoplar', 'pineOlive', 'pineMoss', 'treeSage', 'treeMoss'];
const FILLERS = ['bushSage', 'bushMoss', 'bushRust', 'rockA', 'rockB', 'flowers', 'tuft', 'mushrooms', 'flowers', 'tuft', 'bushSage'];
// Small non-solid pieces with no collision obstacle: the only ones lower quality may leave out.
const THINNABLE = new Set(['bushSage', 'bushMoss', 'bushRust', 'sheep', 'mushrooms', 'flowers', 'tuft', 'reeds',
  'duck', 'hedgerow', 'cabbages', 'lavender', 'flowersRed', 'ladder']);
const TALL = new Set(['treeSage', 'treeMoss', 'treeOchre', 'treePoplar', 'orchardTree', 'orchardPear', 'pineOlive', 'pineMoss']);
// Pieces that would hide the road ahead from the inside of a bend: never stood there near the road.
const BLOCKS_VIEW = new Set([...TALL, 'church', 'barn', 'silo', 'cottageBrick', 'cottageSlate', 'windmill', 'haystack', 'hedgerow']);
const GLOW_COLOR = { window: '#ffc45a', lantern: '#ffae55', burner: '#ff9a40' };
// Every grounded kind keeps all its instances in master buffers and draws a compacted copy of the ones in range,
// re-picked every LOCAL_STEP metres the camera moves (relocal). The ones within shadowNear come first and only they
// cast (the shadow camera covers ~70 m round the car), so far pieces cost no shadow draws or shadow triangles. Small
// decor also has a draw distance (metres at full quality, scaled down on lower quality, never under ~150 m at High so
// the view from the road is unchanged): past it a piece is a few pixels and the patchwork ground already reads as
// fields. Kinds not listed (trees, buildings, props) draw at any distance.
const LOCAL_DIST = {
  tuft: 170, flowers: 170, flowersRed: 180, mushrooms: 170, duck: 180, crates: 180, ladder: 180, postBox: 180, bench: 180,
  signpost: 190, tractor: 300, bushSage: 250, bushMoss: 250, bushRust: 250, rockA: 240, rockB: 240, reeds: 240, sheep: 250,
  cabbages: 230, lavender: 230, fence: 250, bale: 280, washing: 240, hedgerow: 330, wall: 330, haystack: 380, scarecrow: 300,
};
const LOCAL_STEP = 16;
// Per quality tier (Low, Medium, High+; from the preset's trees share): small-decor draw distance scale (LOCAL_DIST
// is the High value) and FOLD_NEAR: a piece still folded flat (not yet popped up) further than this is a hairline on
// the ground, not drawn. Shadows: only pieces within shadowNear cast (90 m High+, 60 m Medium, none on Low).
const DRAW_SCALE = [0.55, 0.75, 1];
const FOLD_NEAR = [120, 160, 200];
const SHADOW_NEAR = [0, 60, 90];
function qualityTier(quality) { const t = quality?.trees ?? 1; return t >= 0.9 ? 2 : t >= 0.5 ? 1 : 0; }
// petals and fireflies per tier: no petals on Low, a light accent above
const PETALS = [0, 50, 90];
const FIREFLIES = [80, 200, 400];
// shadow pass draws only the near (front) part of a local kind's compacted instances
function shadowNearOnly() { this.countAll = this.count; this.count = this.countNear; }
function shadowRestore() { this.count = this.countAll; }
// Member angles round a group's lead, from the side facing the road (0) outwards.
const RING = [0.1, -1.05, 1.15, -0.45, 0.6, -1.75, 1.85, 2.6, -2.5];

const scratchA = new THREE.Matrix4();
const scratchD = new THREE.Matrix4();
const scratchM = new THREE.Matrix4();
const scratchS = new THREE.Matrix4();
const scratchV = new THREE.Vector3();
const scratchN = new THREE.Matrix3();

/** Shelf-pack canvases into one atlas (rows of the tallest first). Returns { W, H, cells: Map(canvas -> rect) }. */
function packAtlas(canvases) {
  const list = [...canvases].sort((a, b) => b.height - a.height);
  const W = Math.min(4096, Math.max(256, 2 ** Math.ceil(Math.log2(Math.max(...list.map((c) => c.width + ATLAS_PAD * 2), 256)))));
  const area = list.reduce((s, c) => s + (c.width + ATLAS_PAD * 2) * (c.height + ATLAS_PAD * 2), 0);
  const width = Math.max(W, Math.min(2048, 2 ** Math.ceil(Math.log2(Math.sqrt(area) * 1.15))));
  const cells = new Map();
  let x = 0, y = 0, row = 0;
  for (const c of list) {
    const w = c.width + ATLAS_PAD * 2, h = c.height + ATLAS_PAD * 2;
    if (x + w > width) { x = 0; y += row; row = 0; }
    cells.set(c, { x: x + ATLAS_PAD, y: y + ATLAS_PAD, w: c.width, h: c.height });
    x += w; row = Math.max(row, h);
  }
  return { W: width, H: Math.max(4, y + row), cells };
}

/**
 * Flatten one built piece (a kit group) into rigid parts: meshes whose motion over the fold is the same (same delta
 * rotation, translation within a few card thicknesses) share a part. Each part: one geometry (position, normal, uv in
 * metres for the paper's normal map, uv1 into the kind's atlas, a colour per vertex for the print tint and the card
 * sides) and a pose table D(p) relative to the upright piece.
 */
function flattenPiece(root, paper) {
  const meshes = [];
  root.traverse((o) => { if (o.isMesh) meshes.push(o); });
  const follow = root.userData.follow;
  const sails = root.userData.sails?.group || null;
  const isSail = (m) => { for (let o = m; o; o = o.parent) if (o === sails) return true; return false; };
  const at = (p) => { if (follow) follow(p); root.updateMatrixWorld(true); return meshes.map((m) => m.matrixWorld.clone()); };
  const M1 = at(1);
  const inv1 = M1.map((m) => m.clone().invert());
  const probes = [0, 0.2, 0.4, 0.6, 0.8].map((p) => at(p).map((m, i) => m.clone().multiply(inv1[i])));
  const same = (a, b) => {
    const ea = a.elements, eb = b.elements;
    for (const k of [0, 1, 2, 4, 5, 6, 8, 9, 10]) if (Math.abs(ea[k] - eb[k]) > 2e-3) return false;
    for (const k of [12, 13, 14]) if (Math.abs(ea[k] - eb[k]) > 0.35) return false;
    return true;
  };
  const clusters = [];
  meshes.forEach((m, i) => {
    const tag = isSail(m) ? 'sails' : 'body';
    for (const c of clusters) if (c.tag === tag && probes.every((pr) => same(pr[i], pr[c.rep]))) { c.members.push(i); return; }
    clusters.push({ rep: i, members: [i], tag });
  });
  const poses = clusters.map(() => new Float32Array(POSE_SAMPLES * 16));
  const statics = clusters.map(() => true);
  for (let k = 0; k < POSE_SAMPLES; k++) {
    const Ms = at(k / (POSE_SAMPLES - 1));
    clusters.forEach((c, j) => {
      scratchM.multiplyMatrices(Ms[c.rep], inv1[c.rep]);
      scratchM.toArray(poses[j], k * 16);
      if (statics[j] && !scratchM.equals(new THREE.Matrix4())) {
        const e = scratchM.elements;
        for (let q = 0; q < 16; q++) if (Math.abs(e[q] - (q % 5 === 0 ? 1 : 0)) > 1e-5) { statics[j] = false; break; }
      }
    });
  }
  at(1);

  // the kind's atlas: every distinct print canvas (fronts, mirrored backs, kraft backs) + one plain cell for sides
  const plain = document.createElement('canvas');
  plain.width = plain.height = 8;
  const pg = plain.getContext('2d');
  pg.fillStyle = '#ffffff'; pg.fillRect(0, 0, 8, 8);
  const canvases = new Set([plain]);
  const glowOf = new Map();
  const isSide = (mat) => !mat.map || mat.map === paper.map;
  for (const m of meshes) for (const mat of [].concat(m.material)) {
    if (isSide(mat)) continue;
    canvases.add(mat.map.image);
    if (mat.emissiveMap) glowOf.set(mat.map.image, mat.emissiveMap.image);
  }
  const atlas = packAtlas(canvases);
  const canvas = document.createElement('canvas');
  canvas.width = atlas.W; canvas.height = atlas.H;
  const g = canvas.getContext('2d');
  for (const [c, r] of atlas.cells) {
    g.drawImage(c, r.x - ATLAS_PAD, r.y - ATLAS_PAD, r.w + ATLAS_PAD * 2, r.h + ATLAS_PAD * 2); // bleed for mipmaps
    g.drawImage(c, r.x, r.y);
  }
  let glowCanvas = null;
  if (glowOf.size) {
    glowCanvas = document.createElement('canvas');
    glowCanvas.width = atlas.W; glowCanvas.height = atlas.H;
    const gg = glowCanvas.getContext('2d');
    gg.fillStyle = '#000'; gg.fillRect(0, 0, atlas.W, atlas.H);
    for (const [c, gc] of glowOf) { const r = atlas.cells.get(c); gg.drawImage(gc, r.x, r.y, r.w, r.h); }
  }
  const plainCell = atlas.cells.get(plain);
  const plainU = (plainCell.x + plainCell.w / 2) / atlas.W, plainV = 1 - (plainCell.y + plainCell.h / 2) / atlas.H;

  const parts = clusters.map((c, j) => {
    let total = 0;
    const sources = c.members.map((i) => {
      let geo = meshes[i].geometry;
      if (geo.index) geo = geo.toNonIndexed();
      total += geo.attributes.position.count;
      return { geo, mesh: meshes[i], M: M1[i] };
    });
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2), uv1 = new Float32Array(total * 2), col = new Float32Array(total * 3);
    let o = 0;
    for (const { geo, mesh, M } of sources) {
      const mats = [].concat(mesh.material);
      scratchN.getNormalMatrix(M);
      const P = geo.attributes.position, N = geo.attributes.normal, U = geo.attributes.uv;
      const groups = geo.groups.length ? geo.groups : [{ start: 0, count: P.count, materialIndex: 0 }];
      for (const grp of groups) {
        const mat = mats[grp.materialIndex] || mats[0];
        const side = isSide(mat);
        const cell = side ? null : atlas.cells.get(mat.map.image);
        const rep = side ? null : mat.map.repeat, off = side ? null : mat.map.offset;
        const col3 = mat.color;
        for (let v = grp.start; v < grp.start + grp.count; v++, o++) {
          scratchV.fromBufferAttribute(P, v).applyMatrix4(M);
          pos[o * 3] = scratchV.x; pos[o * 3 + 1] = scratchV.y; pos[o * 3 + 2] = scratchV.z;
          scratchV.fromBufferAttribute(N, v).applyMatrix3(scratchN).normalize();
          nor[o * 3] = scratchV.x; nor[o * 3 + 1] = scratchV.y; nor[o * 3 + 2] = scratchV.z;
          const u0 = U ? U.getX(v) : 0, v0 = U ? U.getY(v) : 0;
          uv[o * 2] = u0; uv[o * 2 + 1] = v0;
          if (side) { uv1[o * 2] = plainU; uv1[o * 2 + 1] = plainV; }
          else {
            const uu = clamp(u0 * rep.x + off.x, 0, 1), vv = clamp(v0 * rep.y + off.y, 0, 1);
            uv1[o * 2] = (cell.x + uu * cell.w) / atlas.W;
            uv1[o * 2 + 1] = 1 - (cell.y + (1 - vv) * cell.h) / atlas.H;
          }
          col[o * 3] = col3.r; col[o * 3 + 1] = col3.g; col[o * 3 + 2] = col3.b;
        }
      }
      if (geo !== mesh.geometry) geo.dispose();
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
    geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geometry.computeBoundingSphere();
    return { geometry, poses: poses[j], static: statics[j], sails: c.tag === 'sails' };
  });

  // the template is spent: its geometries, materials and per-card textures (never uploaded) go
  for (const m of meshes) {
    m.geometry.dispose();
    for (const mat of [].concat(m.material)) {
      if (mat.map && mat.map !== paper.map) mat.map.dispose();
      if (mat.emissiveMap) mat.emissiveMap.dispose();
      mat.dispose();
    }
  }
  const center = root.userData.sails?.center?.clone() || null;
  return { parts, canvas, glowCanvas, spinCenter: center };
}

/** One geometry from all of a kind's parts in one pose: the standing pose (poseIndex null: every part's pose is the
 *  identity) or a sampled one (0 = folded flat). Lets a piece at rest draw in one call instead of one per part. */
function mergeParts(parts, poseIndex = null) {
  let total = 0;
  for (const part of parts) total += part.geometry.attributes.position.count;
  const names = ['position', 'normal', 'uv', 'uv1', 'color'];
  const out = {};
  for (const name of names) out[name] = new Float32Array(total * parts[0].geometry.attributes[name].itemSize);
  let o = 0;
  for (const part of parts) {
    const g = part.geometry, count = g.attributes.position.count;
    const M = poseIndex === null || part.static ? null : scratchD.fromArray(part.poses, poseIndex * 16);
    if (M) scratchN.getNormalMatrix(M);
    for (const name of names) {
      const a = g.attributes[name], size = a.itemSize;
      if (M && (name === 'position' || name === 'normal')) {
        for (let v = 0; v < count; v++) {
          scratchV.fromBufferAttribute(a, v);
          if (name === 'position') scratchV.applyMatrix4(M); else scratchV.applyMatrix3(scratchN).normalize();
          out[name][(o + v) * 3] = scratchV.x; out[name][(o + v) * 3 + 1] = scratchV.y; out[name][(o + v) * 3 + 2] = scratchV.z;
        }
      } else out[name].set(a.array, o * size);
    }
    o += count;
  }
  const geometry = new THREE.BufferGeometry();
  for (const name of names) geometry.setAttribute(name, new THREE.BufferAttribute(out[name], parts[0].geometry.attributes[name].itemSize));
  geometry.computeBoundingSphere();
  return geometry;
}

const G_REST = 0, G_FOLD = 1, G_MOVE = 2;

export class PaperScene {
  /** build: false lays the vale out (placements, obstacles, clusters) without printing anything: Node tests. */
  constructor({ world, quality, renderer, build = true } = {}) {
    this.world = world;
    this.renderer = renderer;
    this.group = new THREE.Group();
    this.group.name = 'Paper Vale';
    // Layout runs at one fixed density so solid pieces (and their collision obstacles) are identical at every quality;
    // lower quality only hides some small decorative pieces afterwards (thinDecor).
    this.density = 1;
    this.decorKeep = clamp(quality?.trees ?? 1, 0.2, 1);
    this.shadows = !quality || (quality.shadowMapSize ?? 0) > 0;
    this.setDistances(quality);
    this.anisotropy = Math.max(1, Math.min(8, quality?.anisotropy ?? 4));
    // wind and wake (vertex shader) and the petals: Medium and Low do less (sway only: no card flutter, no car wake;
    // fewer petals, none on Low)
    this.effects = clamp(quality?.effects ?? 1, 0.3, 1);
    this.windLow = this.effects < 0.9;
    this.trail = new WakeTrail(this.windLow ? 3 : 8);
    this.wind = windUniforms(this.trail);
    this.sightline = new FoliageSightline();
    this.windAt = { x: 1, z: 0 };
    this.carSpeed = 0;
    this.road = world.roads[0];
    this.vale = world.paper;
    this.random = createRandom((this.vale?.seed ?? 41) + 3);
    this.noise = new Noise2D((this.vale?.seed ?? 41) + 9);
    this.kinds = new Map();
    this.kindList = [];
    this.obstacles = [];
    this.clusters = [];
    this.active = [];
    this.clearings = [];
    this.disposables = [];
    this.time = 0;
    this.night = false;
    this.look = 'day';
    this.lookWanted = null;   // set by setTimeOfDay (applied when the build finishes)
    this.built = false;
    this.stats = {};
    this.glowSpots = [];      // [{ halo, x, y, z, r, tint }]: light pools and lantern halos for the night
    this.fireflySpots = [];   // flat [x, y, z, ...]
    this.ribbonList = [];     // brook and footpaths: [{ pts, width, kind }]
    this.drifting = [];       // kinds that move every frame (clouds, balloons)
    this.localKinds = [];     // small decor drawn only round the camera (relocal)
    this.localAt = { x: 0, z: 0, set: false };
    this.lastCar = { x: 0, z: 0, set: false };
    this.startFrame = this.road.frameAt(0, {});
    this.ready = build ? this.build().catch((error) => console.error('Paper Vale: scenery build failed', error)) : Promise.resolve();
    if (!build) {
      // Headless callers need the complete layout before the constructor returns.
      for (const _ of this.planSteps()) { /* run synchronously */ }
    }
  }

  /** Index the road and lay out every piece (no printing). Same result at every quality but for thinned decor. */
  *planSteps() {
    this.indexRoad();
    for (const id of Object.keys(SPECS)) this.kinds.set(id, { id, spec: SPECS[id], placements: [] });
    yield* this.layout();
    this.thinDecor();
  }

  track(resource) {
    this.disposables.push(resource);
    return resource;
  }

  // ------------------------------------------------------------------------------------------------ build

  async build() {
    const t0 = performance.now();
    PAPER_LIGHT.leak.value.set(PR.PAL.leak);
    PAPER_LIGHT.transTint.value.set('#ffc890');
    const renderer = this.renderer || { capabilities: { getMaxAnisotropy: () => 4 } };
    this.paper = paperTextures(renderer, {
      color: '#f4ecd8', seed: 7, unitsPerTile: 2.4, normalStrength: 2.2,
      size: this.tier === 0 ? 256 : 512,
    });
    this.track(this.paper.map);
    this.track(this.paper.normalMap);

    // Let the loading screen paint between expensive groups without waiting for
    // a whole animation frame or a throttled timer when the tab is hidden.
    let batchStart = t0;
    for (const _ of this.planSteps()) {
      if (performance.now() - batchStart >= 16) {
        await nextTask();
        batchStart = performance.now();
      }
    }
    const tLayout = performance.now();
    await nextTask();

    let batch = 0;
    this.kindMs = {};
    for (const kind of this.kinds.values()) {
      if (!kind.placements.length) continue;
      const tk = performance.now();
      this.realise(kind);
      const dk = performance.now() - tk;
      this.kindMs[kind.id] = Math.round(dk);
      batch += dk;
      if (batch >= 16) { batch = 0; await nextTask(); }
    }
    this.buildPond();
    this.buildExtras();
    this.mill = this.track(buildMill(this.road, this.vale.marks));
    this.group.add(this.mill.group);
    this.computeCullBounds();
    this.resetPopups();
    this.relocal(this.startFrame.x, this.startFrame.z);
    this.world.setObstacles?.(this.obstacles);
    this.built = true;
    this.applyLook(this.lookWanted || (this.night ? 'night' : 'day'), true);
    let instances = 0, calls = 0;
    // camera draws with every piece standing and in range: a merged kind draws its standing pieces in one call
    for (const k of this.kindList) { instances += k.count; calls += k.merged ? 1 : k.parts.length; }
    const extras = (this.pond ? 2 : 0) + (this.ribbons ? 1 : 0) + (this.petals ? 1 : 0);
    const nightCalls = (this.decals?.count ? 1 : 0) + (this.fireflies?.count ? 1 : 0);
    this.stats = {
      buildMs: Math.round(performance.now() - t0), layoutMs: Math.round(tLayout - t0), instances,
      drawCalls: calls + extras + (this.birds ? 1 : 0) + nightCalls, dayCalls: calls + extras + (this.birds ? 1 : 0),
      sunsetCalls: calls + extras + (this.birds ? 1 : 0) + (this.decals?.count ? 1 : 0), nightCalls: calls + extras + nightCalls,
      kinds: this.kindList.length, clusters: this.clusters.length, obstacles: this.obstacles.length / 3,
      glowSpots: this.decals?.count ?? 0, fireflies: this.fireflies?.count ?? 0,
    };
    if (typeof window !== 'undefined') window.__paperScene = this;
    console.info('Paper Vale scenery', this.stats);
  }

  /** Print one kind, flatten it, and make its instanced parts. */
  realise(kind) {
    const spec = kind.spec;
    const root = spec.make(this.paper);
    const flat = flattenPiece(root, this.paper);
    const map = this.track(new THREE.CanvasTexture(flat.canvas));
    map.colorSpace = THREE.SRGBColorSpace;
    map.channel = 1;
    map.anisotropy = this.anisotropy;
    const material = this.track(paperMaterial({ map, normalMap: this.paper.normalMap, normalScale: 0.6, vertexColors: true }));
    if (flat.glowCanvas) {
      const glow = this.track(new THREE.CanvasTexture(flat.glowCanvas));
      glow.colorSpace = THREE.SRGBColorSpace;
      glow.channel = 1;
      material.emissiveMap = glow;
      kind.glowGroup = typeof spec.glow === 'string' ? spec.glow : 'window';
      material.emissive.set(GLOW_COLOR[kind.glowGroup]);
      material.emissiveIntensity = LOOKS[this.look].glow[kind.glowGroup];
      kind.glow = material;
    }
    kind.material = material;
    kind.rise = spec.pop === 'rise';
    if (spec.selfLit || (spec.always && !spec.drift && !spec.far)) {
      // the backdrop is lit by the haze as much as by the sun: its own print glows a little, so a hill or a cloud with
      // the sun behind it stays a paper card instead of a brown silhouette
      material.emissiveMap = map;
      material.emissive.set('#ffffff');
      material.emissiveIntensity = kind.id === 'cloud' ? 0.62 : 0.3;
      material.color.setScalar(kind.id === 'cloud' ? 0.6 : 0.78);
    }
    // instances in chainage order, so a moving group touches a short run of the instance buffer
    const list = kind.placements.sort((a, b) => a.s - b.s);
    const n = list.length;
    kind.count = n;
    kind.x = new Float32Array(n); kind.y = new Float32Array(n); kind.z = new Float32Array(n);
    kind.yaw = new Float32Array(n); kind.scale = new Float32Array(n); kind.lean = new Float32Array(n);
    kind.flat = new Float32Array(n); kind.lift = new Float32Array(n); kind.p = new Float32Array(n);
    kind.size = clamp(spec.h / 14, 0.15, 0.7);
    list.forEach((pl, i) => {
      kind.x[i] = pl.x; kind.y[i] = pl.y; kind.z[i] = pl.z; kind.yaw[i] = pl.yaw; kind.scale[i] = pl.scale;
      kind.lean[i] = pl.lean; kind.flat[i] = pl.flat; kind.lift[i] = pl.lift; kind.p[i] = 1;
      pl.index = i;
    });
    // every grounded kind is compacted round the camera (shadows from the near ones only); small decor also has a draw
    // distance, the rest (trees, buildings, props) draw everywhere
    kind.local = !spec.always && !spec.drift && n > 0;
    if (kind.local) {
      kind.drawDist = (LOCAL_DIST[kind.id] ?? Infinity) * this.drawScale;
      kind.slot = new Int32Array(n).fill(-1);
      kind.grp = new Int8Array(n).fill(-1);
      kind.maxScale = list.reduce((m, pl) => Math.max(m, pl.scale), 0);
    }
    kind.parts = flat.parts.map((part) => {
      this.track(part.geometry);
      const mesh = new THREE.InstancedMesh(part.geometry, material, n);
      mesh.name = `paper:${kind.id}`;
      mesh.frustumCulled = !spec.drift; // clouds and balloons drift on their orbits; everything else gets bounds in computeCullBounds
      mesh.castShadow = this.shadows && !spec.noCast;
      mesh.receiveShadow = this.shadows && !spec.always;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(mesh);
      // `master` holds every instance's matrix; a local kind draws a compacted copy (relocal), others draw it directly
      const master = kind.local ? new Float32Array(n * 16) : mesh.instanceMatrix.array;
      return { mesh, master, geometry: part.geometry, poses: part.poses, static: part.static, sails: part.sails };
    });
    if (kind.local) {
      // the drawn sets: every piece of a one-part kind is in MOVE; a many-part kind (no sails) draws its standing pieces
      // from one merged geometry (REST), its folded ones from another (FOLD), only the ones moving part by part (MOVE)
      const sphere = kind.sphere = new THREE.Sphere();
      const makeSet = (meshes, srcs, cast) => {
        for (const mesh of meshes) {
          mesh.count = 0; mesh.visible = false; mesh.countNear = 0; mesh.countAll = 0;
          mesh.boundingSphere = sphere;
          mesh.onBeforeShadow = shadowNearOnly; mesh.onAfterShadow = shadowRestore;
        }
        return { meshes, srcs, cast, owner: new Int32Array(n), count: 0, countNear: 0, dirtyMin: Infinity, dirtyMax: -1 };
      };
      const one = (geometry) => {
        const mesh = new THREE.InstancedMesh(this.track(geometry), material, n);
        mesh.name = `paper:${kind.id}`;
        mesh.receiveShadow = this.shadows;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.group.add(mesh);
        return mesh;
      };
      kind.merged = kind.parts.length > 1 && !kind.parts.some((part) => part.sails);
      kind.base = kind.merged ? new Float32Array(n * 16) : null;
      kind.sets = [
        kind.merged ? makeSet([one(mergeParts(kind.parts))], [kind.base], !spec.noCast) : null,
        kind.merged ? makeSet([one(mergeParts(kind.parts, 0))], [kind.base], false) : null,
        makeSet(kind.parts.map((part) => part.mesh), kind.parts.map((part) => part.master), !spec.noCast),
      ];
    }
    // the breeze and the car's wake bend the soft pieces (trees, bushes, flowers, bunting...) in the vertex shader;
    // their shadows follow (a depth material with the same displacement)
    const wind = WIND_KINDS[kind.id];
    if (wind) {
      const { depth } = windify(material, this.wind, wind, spec.h, { trail: this.trail.n, low: this.windLow });
      this.track(depth);
      for (const part of kind.parts) part.mesh.customDepthMaterial = depth;
      for (const set of kind.sets || []) if (set) for (const mesh of set.meshes) mesh.customDepthMaterial = depth;
    }
    if (kind.id.startsWith('bush') || kind.id === 'hedgerow') sightlineFade(material, this.sightline.car, this.sightline);
    kind.spinCenter = flat.spinCenter;
    kind.spin = 0;
    kind.dirtyMin = Infinity; kind.dirtyMax = -1;
    this.kindList.push(kind);
    if (spec.drift) this.drifting.push(kind);
    if (kind.local) this.localKinds.push(kind);
  }

  /** Which drawn set instance i belongs in now: standing (REST), folded (FOLD) or part by part (MOVE). */
  wantSet(kind, i) {
    if (!kind.merged) return G_MOVE;
    const p = kind.p[i];
    return p >= 1 ? G_REST : p <= 0 ? G_FOLD : G_MOVE;
  }

  /** Re-pick which instances of the grounded kinds are drawn: those within their draw distance of (cx, cz), the ones
   *  within shadowNear first in each set (only they cast shadows). Copies matrices from the master buffers. */
  relocal(cx, cz) {
    this.localAt.x = cx; this.localAt.z = cz; this.localAt.set = true;
    const N2 = this.shadowNear * this.shadowNear, F2 = this.foldNear * this.foldNear;
    for (const kind of this.localKinds) {
      const R2 = kind.drawDist * kind.drawDist, slot = kind.slot, grp = kind.grp, X = kind.x, Z = kind.z, Y = kind.y;
      for (const set of kind.sets) if (set) { set.count = 0; set.countNear = 0; }
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      grp.fill(-1);
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < kind.count; i++) {
          if (grp[i] >= 0) continue;
          const d2 = (X[i] - cx) ** 2 + (Z[i] - cz) ** 2;
          if (pass === 0 ? d2 >= N2 : d2 >= R2) continue;
          const g = this.wantSet(kind, i), set = kind.sets[g];
          if (g === G_FOLD && d2 >= F2) continue;
          grp[i] = g; slot[i] = set.count; set.owner[set.count++] = i;
          if (X[i] < x0) x0 = X[i]; if (X[i] > x1) x1 = X[i];
          if (Y[i] < y0) y0 = Y[i]; if (Y[i] > y1) y1 = Y[i];
          if (Z[i] < z0) z0 = Z[i]; if (Z[i] > z1) z1 = Z[i];
        }
        if (pass === 0) for (const set of kind.sets) if (set) set.countNear = set.count;
      }
      if (x1 >= x0) {
        kind.sphere.center.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
        kind.sphere.radius = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + kind.spec.h * kind.maxScale + 2;
      }
      for (const set of kind.sets) {
        if (!set) continue;
        set.meshes.forEach((mesh, m) => {
          const out = mesh.instanceMatrix.array, src = set.srcs[m];
          for (let j = 0; j < set.count; j++) {
            const a = set.owner[j] * 16, b = j * 16;
            for (let q = 0; q < 16; q++) out[b + q] = src[a + q];
          }
          mesh.instanceMatrix.clearUpdateRanges();
          if (set.count) { mesh.instanceMatrix.addUpdateRange(0, set.count * 16); mesh.instanceMatrix.needsUpdate = true; }
        });
        set.dirtyMin = Infinity; set.dirtyMax = -1;
        this.setCounts(kind, set);
      }
    }
  }

  setCounts(kind, set) {
    const cast = this.shadows && set.cast && set.countNear > 0;
    for (const mesh of set.meshes) {
      mesh.count = set.count; mesh.countAll = set.count; mesh.countNear = set.countNear;
      mesh.visible = set.count > 0;
      mesh.castShadow = cast;
    }
  }

  /** Copy instance i's matrices (from the set's sources) into drawn slot j of the set. */
  copySlot(set, i, j) {
    const a = i * 16, b = j * 16;
    for (let m = 0; m < set.meshes.length; m++) {
      const out = set.meshes[m].instanceMatrix.array, src = set.srcs[m];
      for (let q = 0; q < 16; q++) out[b + q] = src[a + q];
    }
    if (j < set.dirtyMin) set.dirtyMin = j;
    if (j > set.dirtyMax) set.dirtyMax = j;
  }

  /** Move whatever is drawn in slot `from` to slot `to` of a set. */
  moveSlot(kind, set, from, to) {
    const inst = set.owner[from];
    set.owner[to] = inst; kind.slot[inst] = to;
    this.copySlot(set, inst, to);
  }

  /** Take instance i out of its set (keeping the near ones first). */
  dropFromSet(kind, set, i) {
    let j = kind.slot[i];
    if (j < set.countNear) {
      const k = set.countNear - 1;
      if (j !== k) this.moveSlot(kind, set, k, j);
      j = k; set.countNear--;
    }
    const last = set.count - 1;
    if (j !== last) this.moveSlot(kind, set, last, j);
    set.count--;
  }

  /** Put instance i into a set: among the near ones if it is within shadowNear of where the sets were picked. */
  addToSet(kind, set, i) {
    let j = set.count++;
    const at = this.localAt;
    if ((kind.x[i] - at.x) ** 2 + (kind.z[i] - at.z) ** 2 < this.shadowNear * this.shadowNear) {
      if (j !== set.countNear) this.moveSlot(kind, set, set.countNear, j);
      j = set.countNear++;
    }
    set.owner[j] = i; kind.slot[i] = j;
    this.copySlot(set, i, j);
  }

  // ------------------------------------------------------------------------------------------------ road index

  indexRoad() {
    const road = this.road, L = road.length;
    const n = Math.ceil(L / ROAD_STEP);
    this.roadN = n;
    this.rsx = new Float32Array(n); this.rsz = new Float32Array(n); this.rsw = new Float32Array(n);
    // Index by row. A field-border query spans 17 x 17 cells, most of them empty.
    this.roadRows = new Map();
    this.roadColumns = new Int32Array(n);
    const f = {};
    for (let i = 0; i < n; i++) {
      road.frameAt(i * ROAD_STEP, f);
      this.rsx[i] = f.x; this.rsz[i] = f.z; this.rsw[i] = f.halfWidth;
      const row = Math.floor(f.z / ROAD_CELL);
      this.roadColumns[i] = Math.floor(f.x / ROAD_CELL);
      let bucket = this.roadRows.get(row);
      if (!bucket) this.roadRows.set(row, bucket = []);
      bucket.push(i);
    }
  }

  /** Distance from (x, z) to the nearest asphalt edge, looking `reach` metres round (Infinity if none in reach). */
  asphaltGap(x, z, reach = 40) {
    const k = Math.ceil(reach / ROAD_CELL), cx = Math.floor(x / ROAD_CELL), cz = Math.floor(z / ROAD_CELL);
    let best = Infinity;
    for (let row = cz - k; row <= cz + k; row++) {
      const bucket = this.roadRows.get(row);
      if (!bucket) continue;
      for (const i of bucket) {
        if (Math.abs(this.roadColumns[i] - cx) > k) continue;
        const dx = this.rsx[i] - x, dz = this.rsz[i] - z;
        const d = Math.sqrt(dx * dx + dz * dz) - this.rsw[i];
        if (d < best) best = d;
      }
    }
    return best;
  }

  /** Nearest road sample (brute force over the ~640 samples): { i, s, d }. */
  nearestRoad(x, z) {
    let best = Infinity, bi = 0;
    for (let i = 0; i < this.roadN; i++) {
      const d = (this.rsx[i] - x) ** 2 + (this.rsz[i] - z) ** 2;
      if (d < best) { best = d; bi = i; }
    }
    return { i: bi, s: bi * ROAD_STEP, d: Math.sqrt(best) };
  }

  // ------------------------------------------------------------------------------------------------ placement

  occKey(cx, cz) { return (cx + 4096) * 8192 + (cz + 4096); }

  occFree(x, z, r, tall) {
    const k = Math.ceil((r + 7) / OCC_CELL), cx = Math.floor(x / OCC_CELL), cz = Math.floor(z / OCC_CELL);
    for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++) {
      const bucket = this.occ.get(this.occKey(cx + dx, cz + dz));
      if (!bucket) continue;
      for (const o of bucket) {
        const f = tall && o.tall ? 0.82 : 0.58;
        if ((o.x - x) ** 2 + (o.z - z) ** 2 < ((o.r + r) * f) ** 2) return false;
      }
    }
    return true;
  }

  occAdd(x, z, r, tall) {
    const key = this.occKey(Math.floor(x / OCC_CELL), Math.floor(z / OCC_CELL));
    let bucket = this.occ.get(key);
    if (!bucket) this.occ.set(key, bucket = []);
    bucket.push({ x, z, r, tall });
  }

  inClearing(x, z, r) {
    for (const c of this.clearings) if ((c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + r) ** 2) return true;
    return false;
  }

  /** Yaw that turns a card's face (+Z) toward the road and a little toward the traffic coming up behind. */
  faceYaw(x, z, frame, tilt = 0.62) {
    let nx = frame.x - x, nz = frame.z - z;
    const l = Math.hypot(nx, nz) || 1;
    nx = (nx / l) * 0.78 - frame.tx * tilt; nz = (nz / l) * 0.78 - frame.tz * tilt;
    return Math.atan2(nx, nz);
  }

  /**
   * Place one piece if the spot is clear: off the asphalt (with ROAD_GAP), its folded length clear of every road leg,
   * out of clearings and not cutting into another piece. Footing on the lowest ground under its base; when folded it
   * lies along the ground's slope. Returns the placement or null.
   */
  tryPlace(id, x, z, { frame, yaw = null, scale = null, ignoreClearing = false, s = null, tilt = 0.62, jitter = 0.35 } = {}) {
    const kind = this.kinds.get(id), spec = kind.spec, rand = this.random;
    const sc = scale ?? (TALL.has(id) ? 1.02 + rand() * 0.34 : 0.9 + rand() * 0.3);
    let a = yaw ?? this.faceYaw(x, z, frame, tilt) + (rand() - 0.5) * 2 * jitter + (spec.cross ? (rand() - 0.5) * 0.8 : 0);
    const nx = Math.sin(a), nz = Math.cos(a);              // the face direction
    const depth = (spec.depth || 0) * sc;
    const cx = x - nx * depth / 2, cz = z - nz * depth / 2; // plan centre (box folds stand behind their front wall)
    const r = spec.r * sc;
    if (this.asphaltGap(cx, cz, r + 30) < r + ROAD_GAP) return null;
    if (!ignoreClearing && this.inClearing(cx, cz, r)) return null;
    if (!spec.noOcc && !this.occFree(cx, cz, r, TALL.has(id))) return null;
    if (BLOCKS_VIEW.has(id) && this.insideBend(cx, cz, r)) return null;
    const fold = (spec.foldLen || spec.h) * sc;
    for (const t of [0.35, 0.7, 1]) if (this.asphaltGap(x - nx * fold * t, z - nz * fold * t, 30) < 0.6) return null;
    // footing: the lowest ground under the base line (and the crossed plane)
    const ax = Math.cos(a), az = -Math.sin(a), half = spec.w * sc * 0.42;
    const H = (px, pz) => this.world.grid.heightAt(px, pz);
    let y = H(x, z);
    y = Math.min(y, H(x + ax * half, z + az * half), H(x - ax * half, z - az * half));
    if (spec.cross) y = Math.min(y, H(x + nx * half, z + nz * half), H(x - nx * half, z - nz * half));
    if (depth) y = Math.min(y, H(x - nx * depth, z - nz * depth), H(x - nx * depth + ax * half, z - nz * depth + az * half), H(x - nx * depth - ax * half, z - nz * depth - az * half));
    y -= Math.min(0.25, 0.03 * spec.h * sc) + (depth ? 0.15 : 0);
    const backH = H(x - nx * fold * 0.5, z - nz * fold * 0.5);
    const slope = clamp(Math.atan2(backH - y, fold * 0.5), -0.3, 0.3);
    const pl = {
      x, y, z, yaw: a, scale: sc, lean: (rand() - 0.5) * 0.07, flat: -Math.PI / 2 + 0.014 + slope,
      lift: 0.04 + Math.max(0.02, spec.h * 0.012) * (1 + rand()), s: s ?? this.nearestRoad(x, z).s, kind: id,
    };
    kind.placements.push(pl);
    if (!spec.noOcc) this.occAdd(cx, cz, r, TALL.has(id));
    if (spec.solid) this.obstacles.push(depth ? cx : x, depth ? cz : z, spec.solid * sc);
    return pl;
  }

  /** Place a piece exactly where asked (the caller has checked the spot): set pieces on water, street bunting. */
  placeRaw(id, x, y, z, yaw, { scale = 1, s = null, occ = 0 } = {}) {
    const kind = this.kinds.get(id), spec = kind.spec;
    const pl = {
      x, y, z, yaw, scale, lean: 0, flat: -Math.PI / 2 + 0.014, lift: 0.04 + spec.h * 0.012, s: s ?? this.nearestRoad(x, z).s, kind: id,
    };
    kind.placements.push(pl);
    if (occ) this.occAdd(x, z, occ, false);
    return pl;
  }

  /** On the inside of a bend (radius under ~320 m), within ~40 m of the road: tall pieces there hide the exit. */
  insideBend(x, z, r = 0) {
    const near = this.nearestRoad(x, z);
    if (near.d - r > 42) return false;
    const f = this.road.frameAt(near.s, this.bendA || (this.bendA = {}));
    const ahead = this.road.frameAt(near.s + 14, this.bendB || (this.bendB = {}));
    const behind = this.road.frameAt(near.s - 14, this.bendC || (this.bendC = {}));
    // turning sense: how far the road 14 m on either side bends toward +right
    const turn = ((ahead.x + behind.x) / 2 - f.x) * f.rx + ((ahead.z + behind.z) / 2 - f.z) * f.rz;
    if (Math.abs(turn) < 0.3) return false; // ~ radius over 320 m
    const lateral = (x - f.x) * f.rx + (z - f.z) * f.rz;
    return Math.sign(lateral) === Math.sign(turn);
  }

  /** A group (4-8 different pieces): the tallest at the back, the rest round its front and sides. */
  placeGroup(ids, s, lateral, side, { spread = 1, tilt } = {}) {
    const frame = this.road.frameAt(s, {});
    const ox = frame.rx * side, oz = frame.rz * side;
    const cx = frame.x + frame.rx * lateral, cz = frame.z + frame.rz * lateral;
    const specs = ids.map((id) => ({ id, spec: SPECS[id] })).sort((a, b) => b.spec.h - a.spec.h);
    const placed = [];
    const lead = specs[0];
    const rl = lead.spec.r;
    const first = this.tryPlace(lead.id, cx + ox * rl * 0.35, cz + oz * rl * 0.35, { frame, s, tilt });
    if (first) placed.push(first);
    specs.slice(1).forEach(({ id, spec }, k) => {
      const ang = RING[k % RING.length] + (this.random() - 0.5) * 0.5;
      const dist = (rl * 0.62 + spec.r * 0.9) * spread * (0.85 + this.random() * 0.35);
      // rotate the toward-road direction (-o) by ang
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const dx = -ox * ca - -oz * sa, dz = -ox * sa + -oz * ca;
      let pl = this.tryPlace(id, cx + dx * dist, cz + dz * dist, { frame, s, tilt });
      if (!pl) pl = this.tryPlace(id, cx - dx * dist * 0.9 + ox * 2, cz - dz * dist * 0.9 + oz * 2, { frame, s, tilt });
      if (pl) placed.push(pl);
    });
    if (placed.length) this.addCluster(placed, cx, cz);
    return placed;
  }

  /** Hide a share of the small non-solid pieces on lower quality, from their own random stream so nothing else moves. */
  thinDecor() {
    if (this.decorKeep >= 1) return;
    const rand = createRandom((this.vale?.seed ?? 41) + 17);
    const dropped = new Set();
    for (const kind of this.kinds.values()) {
      if (!THINNABLE.has(kind.id)) continue;
      kind.placements = kind.placements.filter((pl) => (rand() < this.decorKeep ? true : (dropped.add(pl), false)));
    }
    if (!dropped.size) return;
    for (const c of this.clusters) c.members = c.members.filter((m) => !dropped.has(m.pl));
    this.clusters = this.clusters.filter((c) => c.members.length);
  }

  /** A trigger group: its members rise nearest-to-the-road first, 0.05-0.1 s apart. */
  addCluster(placed) {
    let x = 0, z = 0;
    for (const pl of placed) { x += pl.x / placed.length; z += pl.z / placed.length; }
    const order = placed.map((pl) => ({ pl, d: this.asphaltGap(pl.x, pl.z, 120) })).sort((a, b) => a.d - b.d);
    const members = order.map(({ pl }, k) => ({ pl, delay: k * (0.055 + this.random() * 0.04) }));
    this.clusters.push({ x, z, members, up: false });
  }

  pick(list, used) {
    for (let guard = 0; guard < 20; guard++) {
      const id = list[Math.floor(this.random() * list.length)];
      if (!used.has(id)) { used.add(id); return id; }
    }
    return list[Math.floor(this.random() * list.length)];
  }

  /** Group recipes: kinds for a group by zone and distance band. */
  composition(zone, band) {
    const used = new Set(), out = [];
    const r = this.random;
    if (zone === 'pasture') {
      const n = 2 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) out.push('sheep');
      if (r() < 0.45) out.push('haystack');
      out.push(this.pick(['tuft', 'flowers', 'rockB', 'bushSage', 'mushrooms'], used));
      if (r() < 0.6) out.push(this.pick(['tuft', 'flowers', 'rockA', 'bushRust'], used));
      if (band > 0 && r() < 0.5) out.push(this.pick(LEADS, used));
      return out;
    }
    if (zone === 'village') {
      for (let i = 0, n = 2 + Math.floor(r() * 3); i < n; i++) out.push(this.pick(['flowers', 'tuft', 'bushSage', 'bushMoss', 'mushrooms', 'rockB'], used));
      return out;
    }
    if (band === 0) {
      if (r() < 0.78) out.push(this.pick(LEADS, used));
      if (r() < 0.35) out.push(this.pick(LEADS, used));
      for (let i = 0, n = 3 + Math.floor(r() * 3); i < n; i++) out.push(this.pick(FILLERS, used));
    } else if (band === 1) {
      out.push(this.pick(LEADS, used));
      if (r() < 0.6) out.push(this.pick(LEADS, used));
      for (let i = 0, n = 2 + Math.floor(r() * 3); i < n; i++) out.push(this.pick(FILLERS, used));
    } else {
      for (let i = 0, n = 2 + Math.floor(r() * 2); i < n; i++) out.push(this.pick(LEADS, used));
      for (let i = 0, n = 1 + Math.floor(r() * 2); i < n; i++) out.push(this.pick(['bushSage', 'bushMoss', 'bushRust', 'rockA'], used));
    }
    return out;
  }

  zoneAt(s) {
    const v = this.vale;
    if (s >= v.village.from - 10 && s <= v.village.to + 10) return 'village';
    if (s >= v.pasture.from && s <= v.pasture.to) return 'pasture';
    if (s >= v.orchard.from && s <= v.orchard.to) return 'orchard';
    return 'meadow';
  }

  *layout() {
    this.occ = new Map();
    const L = this.road.length;
    const hw = 5 + 1.2;
    this.placeWindmill();
    SET.placeWindmillPath(this);
    this.placePondRim();
    SET.placePondLife(this);
    SET.placeBrook(this);
    SET.placeVillageSquare(this);
    this.placeVillage();
    SET.placeFarmstead(this);
    SET.placeLamps(this);
    this.placeOrchard();
    this.placePasture();
    SET.placePastureWalls(this);
    yield;

    // roadside groups on both sides, thinning out with distance
    const bands = [
      { band: 0, from: 3.4, to: 11, spacing: 10 },
      { band: 1, from: 15, to: 30, spacing: 15 },
      { band: 2, from: 33, to: 50, spacing: 21 },
      { band: 2, from: 52, to: 70, spacing: 26 },
    ];
    for (const side of [-1, 1]) {
      for (const b of bands) {
        let s = this.random() * b.spacing;
        while (s < L) {
          const zone = this.zoneAt(s);
          const lateral = side * (hw + b.from + this.random() * (b.to - b.from));
          const skip = zone === 'orchard' && side > 0 && b.band < 2;
          if (!skip) this.placeGroup(this.composition(zone, b.band), s, lateral, side, { spread: 1 + b.band * 0.25 });
          s += (b.spacing / this.density) * (0.75 + this.random() * 0.5);
        }
        yield;
      }
    }
    SET.placeFieldBorders(this);
    yield;
    SET.placeFieldFill(this);
    yield;
    this.placeGroves();
    this.placeBackdrop();
    SET.placeSky(this);
  }

  placeWindmill() {
    const w = this.vale.windmill;
    const near = this.nearestRoad(w.x, w.z);
    const frame = this.road.frameAt(near.s, {});
    const yaw = this.faceYaw(w.x, w.z, frame, 0.3);
    const pl = this.tryPlace('windmill', w.x, w.z, { frame, yaw, scale: 1, ignoreClearing: true, s: near.s });
    if (!pl) return;
    const nx = Math.sin(yaw), nz = Math.cos(yaw);
    const cx = w.x - nx * 2.8, cz = w.z - nz * 2.8;
    this.obstacles.push(cx, cz, 4.2);
    this.clearings.push({ x: cx, z: cz, r: 8 });
    const placed = [pl];
    const ring = ['haystack', 'bushSage', 'rockA', 'flowers', 'sheep', 'sheep', 'tuft', 'bushRust', 'sheep', 'mushrooms', 'rockB', 'flowers'];
    ring.forEach((id, k) => {
      const a = yaw + Math.PI * (0.35 + (k / ring.length) * 1.3) * (k % 2 ? 1 : -1) + (this.random() - 0.5) * 0.3;
      const d = 9 + this.random() * 9 + (SPECS[id].r || 1);
      const q = this.tryPlace(id, cx + Math.sin(a) * d, cz + Math.cos(a) * d, { frame, s: near.s, ignoreClearing: true });
      if (q) placed.push(q);
    });
    this.addCluster(placed, w.x, w.z);
  }

  placePondRim() {
    const p = this.vale.pond;
    const near = this.nearestRoad(p.x, p.z);
    const frame = this.road.frameAt(near.s, {});
    // the water lies at the foot of the road's bank: it follows the meadow's gentle tilt but never climbs the
    // embankment (above `level` the bank's turf covers the card, which draws the shoreline there)
    const hc = this.world.grid.heightAt(p.x, p.z);
    this.pondSpec = { x: p.x, z: p.z, rx: 22, rz: 15, angle: Math.atan2(frame.tz, frame.tx), level: hc + 1.7 };
    this.clearings.push({ x: p.x, z: p.z, r: 23 });
    const ca = Math.cos(this.pondSpec.angle), sa = Math.sin(this.pondSpec.angle);
    let placed = [];
    const n = Math.round(34 * Math.min(1.2, this.density + 0.3));
    for (let k = 0; k < n; k++) {
      const t = (k / n) * Math.PI * 2 + this.random() * 0.1;
      const lx = Math.cos(t) * (this.pondSpec.rx + 1.2 + this.random() * 3), lz = Math.sin(t) * (this.pondSpec.rz + 1.2 + this.random() * 3);
      const x = p.x + lx * ca - lz * sa, z = p.z + lx * sa + lz * ca;
      const id = k % 5 === 4 ? (k % 2 ? 'rockA' : 'rockB') : k % 7 === 3 ? 'flowers' : 'reeds';
      const q = this.tryPlace(id, x, z, { frame, s: near.s, ignoreClearing: true });
      if (q) placed.push(q);
      if (placed.length >= 6) { this.addCluster(placed, x, z); placed = []; }
    }
    if (placed.length) this.addCluster(placed, p.x, p.z);
    // a couple of trees leaning over the far bank
    for (const [t, id] of [[0.35, 'treeMoss'], [0.6, 'treePoplar'], [0.95, 'treeSage']]) {
      const ang = Math.PI * (1 + t);
      const lx = Math.cos(ang) * (this.pondSpec.rx + 6), lz = Math.sin(ang) * (this.pondSpec.rz + 6);
      const q = this.tryPlace(id, p.x + lx * ca - lz * sa, p.z + lx * sa + lz * ca, { frame, s: near.s, ignoreClearing: true });
      if (q) this.addCluster([q], q.x, q.z);
    }
  }

  placeVillage() {
    const v = this.vale.village;
    const count = 10;
    const variants = ['cottageBrick', 'cottageSlate', 'cottageBrick', 'cottageBrick', 'cottageSlate', 'cottageBrick', 'cottageSlate', 'cottageSlate', 'cottageBrick', 'cottageSlate'];
    for (let k = 0; k < count; k++) {
      const side = k % 2 ? 1 : -1;
      const s = v.from + 12 + (k * (v.to - v.from - 24)) / (count - 1) + (this.random() - 0.5) * 6;
      if (side < 0 && this.square && s > this.square.from - 6 && s < this.square.to + 6) continue; // the village green
      const frame = this.road.frameAt(s, {});
      const lat = frame.halfWidth + 1.2 + 7.2 + this.random() * 1.5;
      const x = frame.x + frame.rx * side * lat, z = frame.z + frame.rz * side * lat;
      const yaw = this.faceYaw(x, z, frame, 0) + (this.random() - 0.5) * 0.12;
      const placed = [];
      const house = this.tryPlace(variants[k], x, z, { frame, yaw, scale: 0.95 + this.random() * 0.12, s });
      if (!house) continue;
      const nx = Math.sin(yaw), nz = Math.cos(yaw);
      this.obstacles.push(x - nx * 3.2 + Math.cos(yaw) * 2, z - nz * 3.2 - Math.sin(yaw) * 2, 3.3, x - nx * 3.2 - Math.cos(yaw) * 2, z - nz * 3.2 + Math.sin(yaw) * 2, 3.3);
      // picket fence along the front garden, a gap at the gate
      const fl = frame.halfWidth + 1.2 + 3.0;
      for (const off of [-6.6, 6.6]) {
        const fs = s + off, ff = this.road.frameAt(fs, {});
        const fx = ff.x + ff.rx * side * fl, fz = ff.z + ff.rz * side * fl;
        const q = this.tryPlace('fence', fx, fz, { frame: ff, yaw: this.faceYaw(fx, fz, ff, 0), scale: 1, s: fs });
        if (q) placed.push(q);
      }
      // front garden and a tree or two beside the house
      for (const off of [-4.2, 4.6]) {
        const gx = frame.x + frame.rx * side * (lat - 2.2) + frame.tx * off, gz = frame.z + frame.rz * side * (lat - 2.2) + frame.tz * off;
        const q = this.tryPlace(this.random() < 0.6 ? 'flowers' : 'tuft', gx, gz, { frame, s });
        if (q) placed.push(q);
      }
      for (const off of [-9, 9.5]) {
        if (this.random() < 0.25) continue;
        const tx = frame.x + frame.rx * side * (lat + 2 + this.random() * 4) + frame.tx * off, tz = frame.z + frame.rz * side * (lat + 2 + this.random() * 4) + frame.tz * off;
        const q = this.tryPlace(this.pick(['treeSage', 'treeOchre', 'treeMoss', 'treePoplar'], new Set()), tx, tz, { frame, s });
        if (q) placed.push(q);
      }
      placed.push(house);
      // lit windows spill onto the front garden and the road after dark
      const fx = x + nx * 2.6, fz = z + nz * 2.6;
      this.glowSpots.push({ halo: false, x: fx, y: this.world.grid.heightAt(fx, fz), z: fz, r: 6.5, tint: 0.4 });
      if (k === 3 || k === 6) {
        const bx = x - nx * 10 + Math.cos(yaw) * 2, bz = z - nz * 10 - Math.sin(yaw) * 2;
        const q = this.tryPlace('washing', bx, bz, { frame, yaw: yaw + (this.random() - 0.5) * 0.3, scale: 1, s });
        if (q) placed.push(q);
      }
      this.addCluster(placed, x, z);
    }
  }

  placeOrchard() {
    const o = this.vale.orchard;
    for (const [side, rows] of [[1, 4], [-1, 2]]) {
      let chunk = [];
      for (let s = o.from + 18; s < o.to - 15; s += 9.5) {
        const frame = this.road.frameAt(s, {});
        for (let r = 0; r < rows; r++) {
          if (this.random() > Math.min(1, 0.55 + this.density * 0.45)) continue;
          const ss = s + (r % 2) * 4.75;
          const f2 = this.road.frameAt(ss, {});
          const lat = f2.halfWidth + 1.2 + 6.5 + r * 9;
          const x = f2.x + f2.rx * side * lat, z = f2.z + f2.rz * side * lat;
          const q = this.tryPlace(r % 2 === (side > 0 ? 1 : 0) ? 'orchardPear' : 'orchardTree', x, z, { frame: f2, s: ss, jitter: 0.25, scale: 0.95 + this.random() * 0.2 });
          if (q) {
            chunk.push(q);
            // picking time: a ladder against the odd tree, crates of apples under another
            const toRoad = -side;
            if (this.random() < 0.15) {
              const lx = q.x + f2.rx * toRoad * 1.25, lz = q.z + f2.rz * toRoad * 1.25;
              const l = this.tryPlace('ladder', lx, lz, { frame: f2, s: ss, scale: 1, yaw: this.faceYaw(lx, lz, f2, 0) + (this.random() - 0.5) * 0.3, ignoreClearing: true });
              if (l) chunk.push(l);
            } else if (this.random() < 0.14) {
              const cx = q.x + f2.rx * toRoad * 3 + f2.tx * 2.2, cz = q.z + f2.rz * toRoad * 3 + f2.tz * 2.2;
              const c = this.tryPlace('crates', cx, cz, { frame: f2, s: ss, scale: 1 });
              if (c) chunk.push(c);
            }
            if (this.random() < 0.3) this.fireflySpots.push(q.x + f2.rx * toRoad * 4.5, q.y, q.z + f2.rz * toRoad * 4.5);
          }
          if (r < rows - 1 && this.random() < 0.35) {
            const x2 = f2.x + f2.rx * side * (lat + 4.5), z2 = f2.z + f2.rz * side * (lat + 4.5);
            const q2 = this.tryPlace(this.random() < 0.5 ? 'tuft' : this.random() < 0.5 ? 'flowers' : 'mushrooms', x2, z2, { frame: f2, s: ss });
            if (q2) chunk.push(q2);
          }
        }
        if (chunk.length >= 7) { this.addCluster(chunk, frame.x, frame.z); chunk = []; }
        void frame;
      }
      if (chunk.length) this.addCluster(chunk, chunk[0].x, chunk[0].z);
    }
  }

  placePasture() {
    const p = this.vale.pasture;
    for (const side of [-1, 1]) {
      let chunk = [];
      let k = 0;
      for (let s = p.from + 10; s < p.to - 6; s += 6.3, k++) {
        if (k % 6 === 5) continue; // a gap now and then
        const f = this.road.frameAt(s, {});
        const lat = f.halfWidth + 1.2 + 3.4;
        const x = f.x + f.rx * side * lat, z = f.z + f.rz * side * lat;
        const q = this.tryPlace('fence', x, z, { frame: f, yaw: this.faceYaw(x, z, f, 0), scale: 1, s });
        if (q) chunk.push(q);
        if (chunk.length >= 5) { this.addCluster(chunk, x, z); chunk = []; }
      }
      if (chunk.length) this.addCluster(chunk, chunk[0].x, chunk[0].z);
      // flocks with a haystack, beyond the fence
      for (let s = p.from + 8 + this.random() * 10; s < p.to; s += (24 / this.density) * (0.8 + this.random() * 0.4)) {
        const f = this.road.frameAt(s, {});
        const lat = side * (f.halfWidth + 1.2 + 9 + this.random() * 30);
        this.placeGroup(this.composition('pasture', Math.abs(lat) > 25 ? 1 : 0), s, lat, side, { spread: 1.3 });
      }
    }
  }

  /** Woods and copses beyond the roadside groups, clumped by noise, out to ~330 m. */
  placeGroves() {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < this.roadN; i++) { minX = Math.min(minX, this.rsx[i]); maxX = Math.max(maxX, this.rsx[i]); minZ = Math.min(minZ, this.rsz[i]); maxZ = Math.max(maxZ, this.rsz[i]); }
    const pad = 330, cell = 30, half = this.world.grid.half - 20;
    for (let gx = minX - pad; gx < maxX + pad; gx += cell) {
      for (let gz = minZ - pad; gz < maxZ + pad; gz += cell) {
        const x = gx + this.random() * cell, z = gz + this.random() * cell;
        if (Math.abs(x) > half || Math.abs(z) > half) continue;
        const near = this.nearestRoad(x, z);
        if (near.d < 76 || near.d > 330) continue;
        const clump = this.noise.fbm(x / 190, z / 190, 3);
        // woods follow the patchwork: copses are dressed by their field; crop fields stay open, grass takes a few
        const crop = this.fields ? this.fields.sample(x, z, this.fieldOut || (this.fieldOut = {})).site.crop : 'meadow';
        const fieldK = crop === 'meadow' || crop === 'pasture' ? 0.75 : crop === 'ploughed' ? 0.4 : crop === 'copse' ? 0 : 0.18;
        const prob = clamp((clump + 0.05) * 1.6, 0, 1) * (1 - (near.d - 76) / 320) * 0.85 * this.density * fieldK;
        if (this.random() > prob) continue;
        const frame = this.road.frameAt(near.s, {});
        const ids = [];
        const used = new Set();
        for (let i = 0, n = 2 + Math.floor(this.random() * 3); i < n; i++) ids.push(this.pick(LEADS, used));
        if (this.random() < 0.6) ids.push(this.pick(['bushSage', 'bushMoss', 'bushRust', 'rockA', 'haystack'], used));
        const placed = [];
        ids.forEach((id, k) => {
          const a = this.random() * Math.PI * 2, d = k ? 5 + this.random() * 6 : 0;
          const q = this.tryPlace(id, x + Math.cos(a) * d, z + Math.sin(a) * d, { frame, s: near.s, scale: 1 + this.random() * 0.3, tilt: 0.3 });
          if (q) placed.push(q);
        });
        if (placed.length) this.addCluster(placed, x, z);
      }
    }
  }

  /** Four rings of hill sails stepping in value, 900-1400 m out, and drifting card clouds above them. */
  placeBackdrop() {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < this.roadN; i++) { minX = Math.min(minX, this.rsx[i]); maxX = Math.max(maxX, this.rsx[i]); minZ = Math.min(minZ, this.rsz[i]); maxZ = Math.max(maxZ, this.rsz[i]); }
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    this.backdropCenter = { x: cx, z: cz };
    const base = -25;
    const rings = [[900, 'hill0', 620], [1040, 'hill1', 660], [1190, 'hill2', 700], [1360, 'hill3', 760]];
    for (const [R, id, w] of rings) {
      const kind = this.kinds.get(id);
      const n = Math.ceil((Math.PI * 2 * R) / (w * 0.55));
      const phase = this.random() * Math.PI * 2;
      for (let k = 0; k < n; k++) {
        const a = phase + (k / n) * Math.PI * 2;
        const rr = R + (this.random() - 0.5) * 50;
        const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
        kind.placements.push({ x, y: base - this.random() * 15, z, yaw: Math.atan2(cx - x, cz - z), scale: 0.85 + this.random() * 0.3, lean: 0, flat: 0, lift: 0, s: a, kind: id });
      }
    }
    const clouds = this.kinds.get('cloud');
    this.cloudState = [];
    const nc = 16;
    for (let k = 0; k < nc; k++) {
      const a = (k / nc) * Math.PI * 2 + this.random() * 0.3, R = 620 + this.random() * 520;
      clouds.placements.push({ x: cx + Math.cos(a) * R, y: 170 + this.random() * 170, z: cz + Math.sin(a) * R, yaw: Math.atan2(-Math.cos(a), -Math.sin(a)), scale: 0.7 + this.random() * 0.7, lean: 0, flat: 0, lift: 0, s: k, kind: 'cloud', a, R, speed: (1.2 + this.random() * 1.6) / R });
    }
  }

  // ------------------------------------------------------------------------------------------------ pond

  /** The pond: a printed card draped on the meadow (water is printed into the page), with a thin cut-edge skirt. */
  buildPond() {
    if (!this.pondSpec) return;
    const { x: px, z: pz, rx, rz, angle } = this.pondSpec;
    const { pts, paint } = PR.pondPrint({ rx, rz, seed: 171 });
    const print = printCard(pts, { pxPerUnit: 9, sheet: this.paper.sheet, seed: 171, paint, bleed: PR.PAL.water });
    const tex = this.track(new THREE.CanvasTexture(print.canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.anisotropy;
    const box = print.box;
    const rings = 10, n = pts.length;
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const level = this.pondSpec.level;
    const H = (x, z) => Math.min(level, this.world.grid.heightAt(x, z));
    const positions = [], uvs = [], index = [];
    const toWorld = (lx, ly) => [px + lx * ca - ly * sa, pz + lx * sa + ly * ca];
    positions.push(px, H(px, pz) + 0.14, pz); uvs.push((0 - box.x0) / box.w, (0 - box.y0) / box.h);
    for (let k = 1; k <= rings; k++) {
      const f = k / rings;
      for (let i = 0; i < n; i++) {
        const lx = pts[i][0] * f, ly = pts[i][1] * f;
        const [wx, wz] = toWorld(lx, ly);
        positions.push(wx, H(wx, wz) + 0.14, wz);
        uvs.push((lx - box.x0) / box.w, (ly - box.y0) / box.h);
      }
    }
    for (let i = 0; i < n; i++) index.push(0, 1 + ((i + 1) % n), 1 + i);
    for (let k = 1; k < rings; k++) {
      const a0 = 1 + (k - 1) * n, b0 = 1 + k * n;
      for (let i = 0; i < n; i++) {
        const i1 = (i + 1) % n;
        index.push(a0 + i, a0 + i1, b0 + i, a0 + i1, b0 + i1, b0 + i);
      }
    }
    const geo = this.track(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    // the print's y runs along local +ly, which maps to world -z-ish: winding chosen so the face points up
    const up = geo.attributes.normal.getY(0);
    if (up < 0) { for (let i = 0; i < index.length; i += 3) { const t = index[i + 1]; index[i + 1] = index[i + 2]; index[i + 2] = t; } geo.setIndex(index); geo.computeVertexNormals(); }
    const mat = this.track(paperMaterial({ map: tex }));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = this.shadows;
    mesh.name = 'paper:pond';
    this.group.add(mesh);
    // the skirt: the card's thickness round the rim
    const sp = [], si = [], outer = 1 + (rings - 1) * n;
    for (let i = 0; i < n; i++) {
      const x = positions[(outer + i) * 3], y = positions[(outer + i) * 3 + 1], z = positions[(outer + i) * 3 + 2];
      sp.push(x, y, z, x, y - 0.3, z);
    }
    for (let i = 0; i < n; i++) { const a = i * 2, b = ((i + 1) % n) * 2; si.push(a, b, a + 1, b, b + 1, a + 1); }
    const sg = this.track(new THREE.BufferGeometry());
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    sg.setIndex(si);
    sg.computeVertexNormals();
    const sm = this.track(paperMaterial({ color: '#4c5a44', side: THREE.DoubleSide }));
    const skirt = new THREE.Mesh(sg, sm);
    skirt.name = 'paper:pond-edge';
    this.group.add(skirt);
    this.pond = mesh;
  }

  /** The brook and footpaths (one mesh), the night's light pools and halos, fireflies and bird flocks. */
  buildExtras() {
    const heightAt = (x, z) => this.world.grid.heightAt(x, z);
    if (this.ribbonList.length) {
      this.ribbons = buildRibbons(this.ribbonList, heightAt, this.paper, this.anisotropy);
      this.ribbons.mesh.receiveShadow = this.shadows;
      this.group.add(this.ribbons.mesh);
    }
    if (this.glowSpots.length) {
      this.decals = new GlowDecals(this.glowSpots.length);
      for (const g of this.glowSpots) {
        if (g.halo) { this.decals.halo(g.x, g.y, g.z, g.r, g.tint); continue; }
        const e = 1.5, hx = heightAt(g.x + e, g.z) - heightAt(g.x - e, g.z), hz = heightAt(g.x, g.z + e) - heightAt(g.x, g.z - e);
        this.decals.pool(g.x, Math.max(g.y, heightAt(g.x, g.z)) + 0.16, g.z, g.r, -hx / (2 * e), 1, -hz / (2 * e), g.tint);
      }
      this.decals.finish();
      this.group.add(this.decals.mesh);
    }
    if (this.fireflySpots.length) {
      this.fireflies = new Fireflies(this.fireflySpots, FIREFLIES[2]);
      this.fireflies.setCount(FIREFLIES[this.tier]);
      this.group.add(this.fireflies.points);
    }
    if (this.flocks?.length) {
      this.birds = new Birds(this.flocks);
      this.group.add(this.birds.mesh);
    }
    // shortcut: a scene built on Low has no petals even if quality rises later (no shaders after load); reload the map to get them
    if (this.petalCount() > 0) {
      this.petals = new Petals(PETALS[2], this.wind);
      this.petals.setCount(this.petalCount());
      this.group.add(this.petals.points);
    }
  }

  petalCount() { return PETALS[this.tier]; }

  /** Quality-dependent draw distances (decor, folded pieces, shadow casters) and the petal tier. */
  setDistances(quality) {
    this.tier = qualityTier(quality);
    this.drawScale = DRAW_SCALE[this.tier];
    this.foldNear = FOLD_NEAR[this.tier];
    this.shadowNear = SHADOW_NEAR[this.tier];
  }

  // ------------------------------------------------------------------------------------------------ motion

  /** Write instance i of a kind at fold progress p into every part's instance buffer. */
  writeInstance(kind, i, p) {
    const pc = p < 0 ? 0 : p > 1 ? 1 : p;
    if (kind.rise) {
      // grows up out of the page: height follows the spring (its overshoot stretches the piece a little)
      const yaw = kind.yaw[i], s = kind.scale[i], py = s * Math.max(0.015, p);
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      scratchA.set(cy * s, 0, sy * s, kind.x[i], 0, py, 0, kind.y[i], -sy * s, 0, cy * s, kind.z[i], 0, 0, 0, 1);
      for (const part of kind.parts) scratchA.toArray(part.master, i * 16);
      if (kind.base) scratchA.toArray(kind.base, i * 16);
      kind.p[i] = p;
      this.mark(kind, i);
      return;
    }
    const th = kind.flat[i] + (kind.lean[i] - kind.flat[i]) * p;
    const yaw = kind.yaw[i], s = kind.scale[i];
    const cy = Math.cos(yaw), sy = Math.sin(yaw), c = Math.cos(th), sn = Math.sin(th);
    scratchA.set(
      cy * s, sy * sn * s, sy * c * s, kind.x[i],
      0, c * s, -sn * s, kind.y[i] + kind.lift[i] * (1 - pc),
      -sy * s, cy * sn * s, cy * c * s, kind.z[i],
      0, 0, 0, 1,
    );
    if (kind.base) scratchA.toArray(kind.base, i * 16);
    const k = Math.round(pc * (POSE_SAMPLES - 1)) * 16;
    for (const part of kind.parts) {
      let M = scratchA;
      if (!part.static && k !== (POSE_SAMPLES - 1) * 16) { scratchD.fromArray(part.poses, k); M = scratchM.multiplyMatrices(scratchA, scratchD); }
      if (part.sails && kind.spinCenter) {
        const cc = kind.spinCenter;
        scratchS.makeRotationZ(kind.spin * Math.min(1, pc));
        scratchS.setPosition(cc.x - (scratchS.elements[0] * cc.x + scratchS.elements[4] * cc.y), cc.y - (scratchS.elements[1] * cc.x + scratchS.elements[5] * cc.y), 0);
        M = scratchM.multiplyMatrices(M === scratchM ? scratchD.copy(scratchM) : M, scratchS);
      }
      M.toArray(part.master, i * 16);
    }
    kind.p[i] = p;
    this.mark(kind, i);
  }

  /** Instance i changed: a grounded kind copies it into its drawn slot (moving it between REST, FOLD and MOVE when its
   *  pose class changed); others mark their dirty range. */
  mark(kind, i) {
    if (!kind.local) {
      if (i < kind.dirtyMin) kind.dirtyMin = i;
      if (i > kind.dirtyMax) kind.dirtyMax = i;
      return;
    }
    const g = kind.grp[i];
    if (this.bulk) return; // a bulk rewrite: relocal follows
    const want = this.wantSet(kind, i);
    if (g < 0) {
      // not drawn: a hidden folded piece that starts to rise within draw distance joins in at once
      const at = this.localAt;
      if (want === G_FOLD || (kind.x[i] - at.x) ** 2 + (kind.z[i] - at.z) ** 2 >= kind.drawDist * kind.drawDist) return;
      kind.grp[i] = want;
      this.addToSet(kind, kind.sets[want], i);
      this.setCounts(kind, kind.sets[want]);
      return;
    }
    if (want === g) { this.copySlot(kind.sets[g], i, kind.slot[i]); return; }
    const from = kind.sets[g], to = kind.sets[want];
    this.dropFromSet(kind, from, i);
    kind.grp[i] = want;
    this.addToSet(kind, to, i);
    this.setCounts(kind, from);
    this.setCounts(kind, to);
  }


  flush() {
    for (const kind of this.kindList) {
      if (kind.local) {
        for (const set of kind.sets) {
          if (!set || set.dirtyMax < 0) continue;
          const lo = set.dirtyMin, hi = Math.min(set.dirtyMax, set.count - 1);
          if (hi >= lo) for (const mesh of set.meshes) {
            const attr = mesh.instanceMatrix;
            attr.clearUpdateRanges();
            attr.addUpdateRange(lo * 16, (hi - lo + 1) * 16);
            attr.needsUpdate = true;
          }
          set.dirtyMin = Infinity; set.dirtyMax = -1;
        }
        continue;
      }
      if (kind.dirtyMax < 0) continue;
      for (const part of kind.parts) {
        const attr = part.mesh.instanceMatrix;
        attr.clearUpdateRanges();
        attr.addUpdateRange(kind.dirtyMin * 16, (kind.dirtyMax - kind.dirtyMin + 1) * 16);
        attr.needsUpdate = true;
      }
      kind.dirtyMin = Infinity; kind.dirtyMax = -1;
    }
  }

  /** Fold every standing piece flat again, except the groups within POPUP_RADIUS of the start line (up at once). */
  resetPopups() {
    this.active.length = 0;
    this.triggerHash = new Map();
    const sx = this.startFrame.x, sz = this.startFrame.z;
    for (const kind of this.kindList) for (let i = 0; i < kind.count; i++) kind.p[i] = kind.spec.always ? 1 : 0;
    this.clusters.forEach((c, ci) => {
      c.up = Math.hypot(c.x - sx, c.z - sz) < POPUP_RADIUS;
      for (const m of c.members) { const kind = this.kinds.get(m.pl.kind); if (kind.p) kind.p[m.pl.index] = c.up ? 1 : 0; }
      if (c.up) return;
      const key = this.occKey(Math.floor(c.x / TRIGGER_CELL), Math.floor(c.z / TRIGGER_CELL));
      let bucket = this.triggerHash.get(key);
      if (!bucket) this.triggerHash.set(key, bucket = []);
      bucket.push(ci);
    });
    this.bulk = true;
    for (const kind of this.kindList) {
      for (let i = 0; i < kind.count; i++) this.writeInstance(kind, i, kind.p[i]);
      for (const part of kind.parts) { part.mesh.instanceMatrix.clearUpdateRanges(); part.mesh.instanceMatrix.needsUpdate = true; }
      kind.dirtyMin = Infinity; kind.dirtyMax = -1;
    }
    this.bulk = false;
    if (this.localAt.set) this.relocal(this.localAt.x, this.localAt.z);
  }

  /** Culling bounds from every piece standing (its tallest pose), padded by its height to cover the folded pose. */
  computeCullBounds() {
    this.raiseAll();
    for (const kind of this.kindList) {
      if (kind.spec.drift || kind.local) continue; // local kinds get their bounds in relocal
      let maxScale = 0;
      for (let i = 0; i < kind.count; i++) maxScale = Math.max(maxScale, kind.scale[i]);
      for (const part of kind.parts) {
        part.mesh.computeBoundingSphere();
        part.mesh.boundingSphere.radius += kind.spec.h * maxScale;
      }
    }
  }

  /** Stand every piece up at once (stills, the Diorama Cam, tests). */
  raiseAll() {
    this.active.length = 0;
    this.triggerHash = new Map();
    for (const c of this.clusters) c.up = true;
    this.bulk = true;
    for (const kind of this.kindList) {
      for (let i = 0; i < kind.count; i++) this.writeInstance(kind, i, 1);
      for (const part of kind.parts) { part.mesh.instanceMatrix.clearUpdateRanges(); part.mesh.instanceMatrix.needsUpdate = true; }
      kind.dirtyMin = Infinity; kind.dirtyMax = -1;
    }
    this.bulk = false;
    if (this.localAt.set) this.relocal(this.localAt.x, this.localAt.z);
  }

  /** Start the groups whose centre is within POPUP_RADIUS of (x, z). */
  triggerNear(x, z) {
    const k = Math.ceil(POPUP_RADIUS / TRIGGER_CELL), cx = Math.floor(x / TRIGGER_CELL), cz = Math.floor(z / TRIGGER_CELL);
    const r2 = POPUP_RADIUS * POPUP_RADIUS;
    for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++) {
      const bucket = this.triggerHash.get(this.occKey(cx + dx, cz + dz));
      if (!bucket) continue;
      for (let b = bucket.length - 1; b >= 0; b--) {
        const c = this.clusters[bucket[b]];
        if ((c.x - x) ** 2 + (c.z - z) ** 2 > r2) continue;
        bucket[b] = bucket[bucket.length - 1]; bucket.pop();
        c.up = true;
        for (const m of c.members) {
          const kind = this.kinds.get(m.pl.kind);
          if (!kind.parts) continue;
          this.active.push({ kind, i: m.pl.index, wait: m.delay, spring: new FlapSpring({ p: 0, size: kind.size, jitter: (this.random() - 0.5) * 2 }), started: false });
        }
      }
    }
  }

  /** The v1 switch (still called from update() with the atmosphere's night flag): picks the Day or Night look, unless
   *  setTimeOfDay has chosen a look, which then wins. */
  setNight(night) {
    if (night === this.night) return;
    this.night = night;
    if (this.lookWanted) return;
    if (this.built) this.applyLook(night ? 'night' : 'day');
  }

  /** Time-of-day contract: 'day' | 'sunset' | 'night' | 'dawn' (dawn renders the Dusk look). Cheap (uniforms and
   *  material colours only); before the build finishes it is stored and applied at the end of the build. */
  setTimeOfDay(name) {
    this.lookWanted = lookFor(name);
    if (this.built) this.applyLook(this.lookWanted);
  }

  applyLook(name, force = false) {
    const look = LOOKS[name] ? name : 'day';
    if (look === this.look && !force) return;
    this.look = look;
    const L = LOOKS[look];
    PAPER_LIGHT.leak.value.set(L.leak);
    PAPER_LIGHT.transTint.value.set(L.trans);
    for (const kind of this.kindList) {
      if (kind.glow) kind.glow.emissiveIntensity = L.glow[kind.glowGroup];
      const m = kind.material;
      if (!m) continue;
      if (kind.id === 'cloud') {
        m.color.set(L.cloud.color).multiplyScalar(L.cloud.k); m.emissive.set(L.cloud.emissive); m.emissiveIntensity = L.cloud.glow;
      } else if (kind.id.startsWith('hill')) {
        m.color.set(L.hill.color).multiplyScalar(L.hill.k); m.emissive.set(L.hill.emissive); m.emissiveIntensity = L.hill.glow;
      } else if (kind.spec.drift || kind.spec.far) {
        m.color.set(L.tint);
      }
    }
    this.decals?.setLevel(L.decals, L.halo);
    this.fireflies?.setLevel(L.fireflies);
    this.birds?.setVisible(L.birds);
    const W = WIND_LOOKS[look];
    this.wind.uWind.value.z = W.strength;
    this.wind.uWind.value.w = W.gust;
    this.petals?.setLook(look);
  }

  resetMill() { this.mill?.reset(); }

  celebrateMill(lowMotion) { this.mill?.unfold(lowMotion); }

  update(cameraPosition, dt = 0, night = false, carPosition = null, camera = null) {
    if (!this.built) return;
    if (camera?.isPerspectiveCamera && this.fireflies?.points.visible) {
      this.fireflies.uniforms.uScale.value = (this.renderer?.domElement?.height || 720) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    }
    this.setNight(Boolean(night));
    const step = clamp(Number(dt) || 0, 0, 0.05);
    this.time += step;
    this.mill?.update(step);
    this.sightline.update(cameraPosition, carPosition, dt);
    if (carPosition) {
      this.triggerNear(carPosition.x, carPosition.z);
      const last = this.lastCar;
      const frameDt = Number(dt) || 0;
      if (last.set && frameDt > 0) {
        const dx = carPosition.x - last.x, dz = carPosition.z - last.z;
        // ignore teleports (respawn, map reset): a real car does not cover 25 m in one frame
        if (Math.hypot(dx, dz) < 25) {
          const k = Math.min(LOOKAHEAD_SECONDS / frameDt, 600);
          this.triggerNear(carPosition.x + dx * k, carPosition.z + dz * k);
          this.carSpeed += (Math.hypot(dx, dz) / frameDt - this.carSpeed) * Math.min(1, frameDt * 8);
        } else {
          this.trail.clear();
          this.carSpeed = 0;
        }
      }
      last.x = carPosition.x; last.z = carPosition.z; last.set = true;
      this.trail.update(step, carPosition.x, carPosition.z, this.carSpeed);
    }
    // the breeze: one clock and a slowly veering direction for every wind material
    const W = this.wind, dir = windDir(this.time, this.windAt);
    W.uWTime.value = this.time;
    W.uWind.value.x = dir.x; W.uWind.value.y = dir.z;
    if (this.petals?.points.visible && cameraPosition) {
      const scale = camera?.isPerspectiveCamera ? (this.renderer?.domElement?.height || 720) / (2 * Math.tan((camera.fov * Math.PI) / 360)) : 0;
      this.petals.update(cameraPosition, carPosition, this.carSpeed, scale);
    }
    if (cameraPosition) {
      this.triggerNear(cameraPosition.x, cameraPosition.z);
      const at = this.localAt;
      if (!at.set || (cameraPosition.x - at.x) ** 2 + (cameraPosition.z - at.z) ** 2 > LOCAL_STEP * LOCAL_STEP) this.relocal(cameraPosition.x, cameraPosition.z);
    }
    const active = this.active;
    for (let a = active.length - 1; a >= 0; a--) {
      const e = active[a];
      if (!e.started) {
        e.wait -= step;
        if (e.wait > 0) continue;
        e.started = true;
        e.spring.set(1);
      }
      const p = e.spring.step(step);
      const done = e.spring.atRest && p >= 1;
      this.writeInstance(e.kind, e.i, done ? 1 : p);
      if (done) { active[a] = active[active.length - 1]; active.pop(); }
    }
    // windmill sails turn slowly once it stands
    const mill = this.kinds.get('windmill');
    if (mill?.parts && mill.count) {
      mill.spin = (mill.spin + step * 0.42) % (Math.PI * 2);
      if (mill.p[0] >= 0.999) this.writeInstance(mill, 0, 1);
    }
    // clouds and balloons drift round the vale
    if (step > 0) {
      const c0 = this.backdropCenter;
      for (const kind of this.drifting) {
        const list = kind.placements;
        for (let i = 0; i < list.length; i++) {
          const pl = list[i];
          pl.a += pl.speed * step;
          kind.x[i] = c0.x + Math.cos(pl.a) * pl.R; kind.z[i] = c0.z + Math.sin(pl.a) * pl.R;
          kind.yaw[i] = pl.spinYaw ? pl.a * 3 : Math.atan2(-Math.cos(pl.a), -Math.sin(pl.a));
          if (pl.bob) kind.y[i] = pl.alt + Math.sin(this.time * 0.21 + pl.bob) * 6;
          this.writeInstance(kind, i, 1);
        }
      }
    }
    if (this.decals?.mesh.visible) this.decals.uniforms.uTime.value = this.time;
    if (this.fireflies?.points.visible) this.fireflies.uniforms.uTime.value = this.time;
    if (this.birds?.mesh.visible) this.birds.uniforms.uTime.value = this.time;
    this.flush();
  }

  setQuality(quality) {
    const effects = clamp(quality?.effects ?? 1, 0.3, 1);
    if (effects !== this.effects) {
      // the shader variant (flutter, wake, trail length) stays as built: no new programs at runtime; feed fewer trail points
      this.effects = effects;
      this.trail.setActive(effects < 0.9 ? 3 : this.trail.n);
    }
    this.setDistances(quality);
    this.petals?.setCount(this.petalCount());
    this.fireflies?.setCount(FIREFLIES[this.tier]);
    for (const kind of this.localKinds) kind.drawDist = (LOCAL_DIST[kind.id] ?? Infinity) * this.drawScale;
    this.localAt.set = false; // re-pick the drawn pieces with the new distances on the next update
    const shadows = !quality || (quality.shadowMapSize ?? 0) > 0;
    if (shadows === this.shadows) return;
    this.shadows = shadows;
    for (const kind of this.kindList) {
      if (kind.local) {
        for (const set of kind.sets) if (set) { this.setCounts(kind, set); for (const mesh of set.meshes) mesh.receiveShadow = shadows; }
        continue;
      }
      for (const part of kind.parts) {
        part.mesh.castShadow = shadows && !kind.spec.noCast;
        part.mesh.receiveShadow = shadows && !kind.spec.always;
      }
    }
    if (this.pond) this.pond.receiveShadow = shadows;
    if (this.ribbons) this.ribbons.mesh.receiveShadow = shadows;
  }

  dispose() {
    this.built = false;
    this.active.length = 0;
    for (const kind of this.kindList) {
      for (const part of kind.parts || []) part.mesh.dispose();
      for (const set of kind.sets || []) if (set) for (const mesh of set.meshes) mesh.dispose();
    }
    this.sightline.reset();
    for (const item of this.disposables) item.dispose?.();
    this.disposables.length = 0;
    this.decals?.dispose(); this.fireflies?.dispose(); this.birds?.dispose(); this.ribbons?.dispose(); this.petals?.dispose();
    this.kindList.length = 0;
    this.group.removeFromParent();
    if (typeof window !== 'undefined' && window.__paperScene === this) window.__paperScene = null;
  }
}
