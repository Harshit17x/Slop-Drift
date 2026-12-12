// Bloodmoon Crimson's scenery: a pixel-art fantasy realm around the lap (docs/picsell.md). Chunky low-poly pieces with flat
// facets and three-step toon light, so once PixelPass snaps the frame to the palette each face reads as one tone, as
// pixelcore asks. Set pieces: a gate arch over the start, a timber village with a market, a fenced pasture with sheep
// and a windmill, a wheat field, a castle with a gatehouse and a stepped path up its knoll, a waterfall into a pond
// with a brook and a humpback footbridge, a camp in the wood, grazing deer, a stone circle, a glade of glowing
// mushrooms with a fairy ring, and three rings of far hills stepping into the haze.
// Life (pixelcore: never a statue, motion held in steps): one shared wind (PaperRazzi's, render/paper/wind.js) sways
// every tree, tuft, flower, flag and banner and bends the verge away from the car; sheep and deer graze, the sails
// turn, flames flicker (the flame pixels only: the light pools never do), mushrooms pulse, water falls and ripples,
// and leaves, spray, motes, petals and fire smoke drift. Statics share one instanced mesh per shape, coloured per
// instance, so the whole realm draws in under thirty calls. Looks change instantly.
import * as THREE from 'three';
import { gateSign, gateStone, leadedGlass, plaster as plasterTile, shingles } from './pixel/Paints.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRandom } from '../world/noise.js';
import { WIND_LOOKS, WakeTrail, windUniforms, windify, windDir } from './paper/wind.js';
import { Birds, Fireflies, GlowDecals } from './paper/nightFx.js';
import { emissive } from './pixel/PixelPass.js';
import { EMISSIVE_ALPHA } from './pixel/palettes.js';
import { makeHills, paintHills } from './pixel/PixelHills.js';
import { resolveAtmospherePreset } from './Atmosphere.js';
import { crownGeometry, foliageMap, shadeCrown, trunkGeometry } from './pixel/PixelTrees.js';

// Albedo is the unlit mid-tone of each material (pixelcore: never paint light into it), taken from the ramps in
// pixel/palettes.js; the palette snap does the rest.
const COLOR = Object.freeze({
  leaves: [0x3f7a3a, 0x5e9a3e, 0x2e5a34], lime: 0x8cbc4a, autumn: [0xd8644a, 0xc87c18, 0xb03c38, 0xc49a64],
  blossom: [0xffa0f0, 0xe056c0], pine: [0x2e5a34, 0x1e3a2c], wheat: [0xe6c896, 0xc49a64], reed: [0x2e5a34, 0x3f7a3a],
  bark: 0x5e3a2a, darkBark: 0x3a2420, timber: 0x8a5a36, plank: 0xb8844a, plaster: 0xdcb478, cream: 0xe6c896,
  stone: 0x9a98a4, darkStone: 0x6e6e80, paleStone: 0xc8c4c4, ink: 0x1a1426, hay: 0xc49a64,
  roofs: [0xb03c38, 0x2e64a4, 0x7a2a30, 0xd8644a], darkRoof: 0x4a1e2a, banners: [0xb03c38, 0x2e64a4, 0xe0b440],
  stem: 0xeceae0, caps: [0xe056c0, 0x2ab0c0, 0xc87c18], toadstool: 0xb03c38, water: 0x2e64a4, foam: 0xbce8f4,
  wool: [0xeceae0, 0xc8c4c4, 0x4a4a5e], deer: [0x9a7048, 0x8a5a36, 0xc49a64],
  flowers: [0xffa0f0, 0xeceae0, 0xffd860, 0xd8644a, 0x8af0f0, 0xe056c0], goods: [0xb03c38, 0x8cbc4a, 0xff7a48, 0xe0b440, 0x9a7048],
});

// Drifting bits pick their colour here by index: leaves (lime, green, gold, rust), spray, white, petal pink, spirit
// cyan, smoke.
const MOTE_COLORS = [0x8cbc4a, 0x5e9a3e, 0xe0b440, 0xd8644a, 0xbce8f4, 0xeceae0, 0xffa0f0, 0x8af0f0, 0xc8c4c4];
const LEAF = 0, SPRAY = 1, MOTE = 2, PETAL = 3, SMOKE = 4;

// Per look: window and lantern glass, the night's light pools, mushroom glow, fireflies, birds, water light, shafts,
// rain and lamp cones, and per drifting kind (leaf, spray, mote, petal, smoke) the share shown and its light.
const LOOKS = Object.freeze({
  day: { window: 0x526387, glow: 0, mushroom: 0.15, fireflies: 0, birds: true, water: 1, beams: 0.18, beam: 0xfff0c8, rain: 0, cones: 0,
    motes: [1, 1, 0.35, 1, 1], light: [1, 1, 1, 1, 1] },
  sunset: { window: 0xe0901e, glow: 0.6, mushroom: 0.7, fireflies: 0.5, birds: true, water: 0.8, beams: 0.42, beam: 0xffa860, rain: 0, cones: 0.18,
    motes: [0.8, 1, 0.7, 0.7, 1], light: [0.8, 0.85, 1, 0.8, 0.75] },
  night: { window: 0xffd04a, glow: 1, mushroom: 1.8, fireflies: 1, birds: false, water: 0.45, beams: 0.1, beam: 0x9eaadc, rain: 1, cones: 0.5,
    motes: [0.4, 0.8, 1, 0, 0.6], light: [0.35, 0.45, 1.3, 0.35, 0.4] },
});

const WIND = Object.freeze({
  canopy: { sway: 0.35, wake: 0.1 }, pine: { sway: 0.22, wake: 0.06 }, bush: { sway: 0.1, wake: 0.4 },
  tuft: { sway: 0.14, wake: 0.45 }, flowers: { sway: 0.09, wake: 0.4 }, mushroom: { sway: 0.02, wake: 0.25 },
  flag: { sway: 0.1, flutter: 0.35 }, banner: { sway: 0, flutter: 0.16 },
});

/** Pixel art holds its motion in steps: animation frames per second for the wind, birds and fireflies. */
const STEP_FPS = 8;
/** Pennants stream along the breeze's mean heading (windDir veers round about 0.6 rad). */
const DOWNWIND = -0.6;

const scratchMatrix = new THREE.Matrix4();
const scratchPosition = new THREE.Vector3();
const scratchQuaternion = new THREE.Quaternion();
const scratchEuler = new THREE.Euler();
const scratchScale = new THREE.Vector3();
const scratchColor = new THREE.Color();
const scratchAt = {};

/** Flat facets: every triangle its own normal, so a face lights as one tone. */
function faceted(geometry) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  if (flat !== geometry) geometry.dispose();
  flat.computeVertexNormals();
  return flat;
}

/** A gable roof: a triangular prism along x, `w` long, `d` deep at the eaves, `h` high, eaves at y = 0. */
function gable(w, d, h) {
  const shape = new THREE.Shape([new THREE.Vector2(-d / 2, 0), new THREE.Vector2(d / 2, 0), new THREE.Vector2(0, h)]);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
  geometry.rotateY(Math.PI / 2);
  geometry.translate(-w / 2, 0, 0);
  // Shingle rows follow each slope from eaves to ridge.
  const { position, normal, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const u = Math.abs(normal.getX(i)) > 0.9 ? position.getZ(i) / d : position.getX(i) / w;
    uv.setXY(i, u + 0.5, position.getY(i) / h);
  }
  return geometry;
}

/** One colour on every vertex (vertex-coloured merged pieces); with `pivot` (or null) also the animals' head weight. */
function painted(geometry, hex, pivot) {
  const n = geometry.attributes.position.count;
  const color = new Float32Array(n * 3);
  scratchColor.setHex(hex);
  for (let i = 0; i < n; i++) scratchColor.toArray(color, i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  if (pivot !== undefined) {
    // xyz: the neck the head turns about; w: how far it dips to graze (0 for the body)
    const head = new Float32Array(n * 4);
    if (pivot) for (let i = 0; i < n; i++) head.set(pivot, i * 4);
    geometry.setAttribute('aHead', new THREE.BufferAttribute(head, 4));
  }
  return geometry;
}

/** A sheep facing +z: fleece body, dark legs and face; the head dips to graze about its neck. */
function sheepGeometry() {
  const neck = [0, 0.98, 0.6, 1.15];
  const box = (w, h, d, x, y, z, hex, head) => painted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex, head ? neck : null);
  return mergeGeometries([
    box(0.9, 0.72, 1.3, 0, 0.86, 0, 0xffffff),
    box(0.7, 0.22, 1.0, 0, 1.3, -0.05, 0xffffff),
    ...[[-0.27, 0.42], [0.27, 0.42], [-0.27, -0.42], [0.27, -0.42]].map(([x, z]) => box(0.2, 0.52, 0.2, x, 0.26, z, 0x6e6e80)),
    box(0.4, 0.42, 0.5, 0, 1.02, 0.84, 0x6e6e80, true),
    box(0.66, 0.1, 0.14, 0, 1.18, 0.74, 0x6e6e80, true),
    box(0.2, 0.2, 0.18, 0, 1.0, -0.72, 0xffffff),
  ]);
}

/** A stag facing +z: long legs, a neck that swings down from the shoulder to graze, antlers. */
function deerGeometry() {
  const shoulder = [0, 1.35, 0.55, 1.7];
  const box = (w, h, d, x, y, z, hex, head) => painted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex, head ? shoulder : null);
  return mergeGeometries([
    box(0.55, 0.62, 1.5, 0, 1.3, 0, 0xffffff),
    ...[[-0.18, 0.55], [0.18, 0.55], [-0.18, -0.55], [0.18, -0.55]].map(([x, z]) => box(0.15, 1.0, 0.15, x, 0.5, z, 0xb0b0b0)),
    box(0.26, 0.75, 0.3, 0, 1.85, 0.75, 0xffffff, true),
    box(0.3, 0.32, 0.62, 0, 2.2, 0.95, 0xffffff, true),
    box(0.5, 0.08, 0.1, 0, 2.38, 0.78, 0xffffff, true),
    box(0.08, 0.5, 0.08, -0.14, 2.6, 0.76, 0xdcb478, true),
    box(0.08, 0.5, 0.08, 0.14, 2.6, 0.76, 0xdcb478, true),
    box(0.62, 0.08, 0.08, 0, 2.74, 0.76, 0xdcb478, true),
    box(0.16, 0.22, 0.1, 0, 1.45, -0.78, 0xffffff),
  ]);
}

/** Four windmill sails round a hub, in the local xy plane (they turn about z). */
function sailsGeometry() {
  const parts = [];
  for (let k = 0; k < 4; k++) {
    for (const g of [
      painted(new THREE.BoxGeometry(0.3, 5.6, 0.24).translate(0, 3.0, 0), COLOR.timber),
      painted(new THREE.BoxGeometry(1.4, 4.2, 0.1).translate(0.85, 3.4, -0.06), COLOR.cream),
    ]) parts.push(g.rotateZ((k * Math.PI) / 2));
  }
  parts.push(painted(new THREE.BoxGeometry(0.9, 0.9, 0.6), COLOR.darkBark));
  return mergeGeometries(parts);
}

/** A tuft of bent blades, with darker feet and light tips. Shared by the verge, wheat and reeds. */
function tuftGeometry() {
  const position = [], color = [], index = [];
  for (let i = 0; i < 6; i++) {
    const a = i * 2.4, dx = Math.cos(a), dz = Math.sin(a);
    const h = 1 - i * 0.093, spread = 0.1 + i * 0.1;
    const point = (r, y, w, light) => {
      position.push(dx * r - dz * w, y * h, dz * r + dx * w);
      color.push(light, light, light * 0.8);
    };
    point(spread * 0.28, -0.08, -0.06, 0.45);
    point(spread * 0.28, -0.08, 0.06, 0.45);
    point(spread * 0.55, 0.58, -0.05, 0.82);
    point(spread * 0.55, 0.58, 0.05, 0.82);
    point(spread, 1, 0, 1.45);
    const k = i * 5;
    index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3, k + 2, k + 3, k + 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** A clump of five flower heads on invisible stems (the tufts round them hide the gap). */
function flowersGeometry() {
  const heads = [[0, 0.5, 0], [0.32, 0.38, 0.1], [-0.25, 0.42, 0.22], [0.08, 0.34, -0.3], [-0.22, 0.3, -0.18]];
  return faceted(mergeGeometries(heads.map(([x, y, z], i) => new THREE.OctahedronGeometry(0.13 + (i % 2) * 0.03, 0).translate(x, y, z))));
}

/** A strip of water along points [{ x, y, z, w }]; uv.y falls downstream so the bands scroll with the flow. */
function ribbon(points) {
  const n = points.length;
  const position = new Float32Array(n * 6);
  const uv = new Float32Array(n * 4);
  const index = [];
  const along = [0];
  for (let i = 1; i < n; i++) along.push(along[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  const length = along[n - 1];
  points.forEach((p, i) => {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(n - 1, i + 1)];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const nx = (-(b.z - a.z) / l) * (p.w / 2);
    const nz = ((b.x - a.x) / l) * (p.w / 2);
    position.set([p.x - nx, p.y, p.z - nz, p.x + nx, p.y, p.z + nz], i * 6);
    const v = (length - along[i]) / 8;
    uv.set([0, v, 1, v], i * 4);
    if (i < n - 1) index.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

/** A stable 0..1 value per square `cell` m wide: variation by patches, never per piece. */
function patchHash(x, z, cell) {
  const v = Math.sin(Math.floor(x / cell) * 127.1 + Math.floor(z / cell) * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

const HASH_GLSL = 'float pixelHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }';

// Headlights can be several times brighter than the sun on a vertical face. Soften each beam before it
// multiplies the toon albedo, so the arch's dark plinths stay distinct from its pillars. The Lambert road
// keeps the full beam at grazing angles.
const TOON_LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace(
  /getSpotLightInfo\([^;]+;/,
  '$&\n\t\tdirectLight.color /= 1.0 + max3( directLight.color ) / 1.5;',
);

export class PixelScene {
  constructor({ world, quality, renderer = null }) {
    this.world = world;
    this.renderer = renderer;
    this.group = new THREE.Group();
    this.group.name = 'Bloodmoon Crimson';
    this.disposables = [];
    this.road = world.roads[0];
    this.pixel = world.pixel;
    this.random = createRandom(this.pixel.seed);
    // Thins only what never collides (grass, flowers, drifting bits, fireflies), after it is all laid out, so the
    // obstacles (and every random draw) are the same at every quality.
    this.density = Math.min(1, quality?.trees ?? 1);
    this.shadows = !quality || (quality.shadowMapSize ?? 0) > 0;
    this.time = 0;
    this.obstacles = [];
    this.clearings = [];
    this.lastCar = null;
    this.artScale = 468; // art pixels per metre at 1 m; update() keeps it current

    const low = (quality?.shadowMapSize ?? 2048) <= 1024;
    this.trail = new WakeTrail(low ? 3 : 8);
    this.wind = windUniforms(this.trail);
    this.windLow = low;
    this.windAt = { x: 0, z: 0 };
    // One clock for the flames, ripples, drifting bits, grazing and the mushroom pulse; each shader holds it in steps.
    this.life = { uTime: { value: 0 } };

    this.gradient = this.track(new THREE.DataTexture(new Uint8Array([70, 70, 170, 255]), 4, 1, THREE.RedFormat));
    this.gradient.minFilter = this.gradient.magFilter = THREE.NearestFilter;
    this.gradient.needsUpdate = true;
    this.windowMaterial = this.track(emissive(new THREE.MeshBasicMaterial({ color: LOOKS.day.window, map: this.track(leadedGlass()) })));
    this.waterUniforms = { uTime: { value: 0 }, uShade: { value: 1 } };
    this.mushrooms = [];

    // Collected while building, then drawn as one instanced mesh per shape (buildStatics).
    this.parts = { box: [], cyl: [], cone: [], gable: [], rock: [], pane: [], flame: [], house: [], pillar: [], sign: [] };
    this.decor = { tufts: [], flowers: [], caps: [], sheep: [], deer: [], ripples: [], pennants: [], banners: [] };
    this.glows = [];
    this.motes = [];
    this.fireflySpots = [];
    this.flocks = [];
    this.sails = null;

    this.buildVillage();
    this.buildArch();
    this.buildCastle();
    this.buildFalls();
    this.buildGlade();
    this.buildWilds();
    this.buildForest();
    this.buildMeadows();
    this.buildStatics();
    this.buildHills();
    this.buildLife();
    this.buildBeams();
    this.buildRain();
    this.buildCones();
    this.world.setObstacles?.(this.obstacles);
    this.setTimeOfDay('day');
  }

  track(resource) {
    this.disposables.push(resource);
    return resource;
  }

  toon(color, extra = {}, customize) {
    const material = this.track(new THREE.MeshToonMaterial({ color, gradientMap: this.gradient, ...extra }));
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', TOON_LIGHTS);
      customize?.(shader);
    };
    return material;
  }

  heightAt(x, z) {
    return this.world.grid.heightAt(x, z);
  }

  /** Point `lateral` metres right of the centreline at chainage `s`, with the road's yaw there (local x runs along
   *  the road in the driving direction, local z to its right). */
  site(s, lateral) {
    const f = this.road.frameAt(s, {});
    return { x: f.x + f.rx * lateral, z: f.z + f.rz * lateral, yaw: Math.atan2(f.rx, f.rz), halfWidth: f.halfWidth };
  }

  /** The first side of the road at chainage `s` where a piece `lateral` m past the verge is free by `margin`. */
  spot(s, lateral, margin) {
    for (const side of [1, -1]) {
      const p = this.site(s, side * (this.road.frameAt(s, {}).halfWidth + lateral));
      if (this.free(p.x, p.z, margin)) return { ...p, side };
    }
    return null;
  }

  /** (x, z) moved `u` m along a yaw's local x and `v` m along its local z. */
  local(x, z, yaw, u, v) {
    return { x: x + Math.cos(yaw) * u + Math.sin(yaw) * v, z: z - Math.sin(yaw) * u + Math.cos(yaw) * v };
  }

  /** Metres from (x, z) to the asphalt edge (Infinity when far from the lap). */
  gap(x, z) {
    return this.road.locate(x, z, scratchAt) ? scratchAt.distance - scratchAt.halfWidth : Infinity;
  }

  /** True if (x, z) is clear of the road by `margin` metres and outside every clearing. */
  free(x, z, margin) {
    for (const c of this.clearings) if (Math.hypot(x - c.x, z - c.z) < c.radius) return false;
    return this.gap(x, z) >= margin;
  }

  /** A collision circle; pieces are placed to keep 0.5 m clear of the asphalt, and one that would not is dropped. */
  solid(x, z, r) {
    if (this.gap(x, z) >= r + 0.5) this.obstacles.push(x, z, r);
  }

  put(kind, placement) {
    this.parts[kind].push(placement);
    return placement;
  }

  /** A warm light pool on the ground at night (it never flickers: only flame pixels do). */
  pool(x, z, r) {
    this.glows.push({ x, y: this.heightAt(x, z), z, r, halo: false });
  }

  halo(x, y, z, r) {
    this.glows.push({ x, y, z, r, halo: true });
  }

  mote(x, y, z, kind, color, size) {
    this.motes.push({ x, y, z, kind, color, size });
  }

  flame(x, y, z, size = 1) {
    this.put('flame', { x, y, z, sx: 0.5 * size, sy: 0.55 * size, sz: 0.5 * size });
  }

  /** A torch: a short stick with a flickering flame and a halo. */
  torch(x, y, z) {
    this.put('box', { x, y, z, sx: 0.16, sy: 0.8, sz: 0.16, color: COLOR.darkBark });
    this.flame(x, y + 0.75, z);
    this.halo(x, y + 1.15, z, 1.1);
  }

  /** A lantern post: glass that glows by look, a little roof, a pool of light beneath. */
  lantern(x, z) {
    const y = this.heightAt(x, z);
    this.put('box', { x, y, z, sx: 0.3, sy: 3.6, sz: 0.3, color: COLOR.darkBark });
    this.put('pane', { x, y: y + 3.6, z, sx: 0.7, sy: 0.8, sz: 0.7 });
    this.put('cone', { x, y: y + 4.4, z, sx: 1.1, sy: 0.6, sz: 1.1, color: COLOR.darkRoof });
    this.pool(x, z, 5);
    this.halo(x, y + 4, z, 1.2);
    this.solid(x, z, 0.3);
  }

  tuft(x, z, scale, color, spin, tall = 1) {
    this.decor.tufts.push({ x, y: this.heightAt(x, z) - 0.05, z, yaw: spin * 6.28, sx: scale, sy: scale * tall * (0.8 + spin * 0.5), sz: scale, color });
  }

  /** A patch of one flower colour (variation by patches), with a petal or two on the breeze. */
  flowerPatch(cx, cz, n, color, spread = 2.5) {
    const random = this.random;
    for (let k = 0; k < n; k++) {
      const x = cx + (random() - 0.5) * spread * 2;
      const z = cz + (random() - 0.5) * spread * 2;
      const scale = 0.8 + random() * 0.5;
      if (this.free(x, z, 1.5)) this.decor.flowers.push({ x, y: this.heightAt(x, z), z, yaw: random() * 6.28, scale, color });
    }
    const petal = color === 0xffa0f0 || color === 0xe056c0 ? 6 : color === 0xffd860 ? 2 : 5;
    this.mote(cx, this.heightAt(cx, cz), cz, PETAL, petal, 0.14);
  }

  /** A mushroom: a pale stem and a cap that glows by night. */
  toadstool(x, z, scale, color, spin) {
    const y = this.heightAt(x, z);
    this.put('cyl', { x, y, z, sx: 0.52 * scale, sy: 1.2 * scale, sz: 0.52 * scale, color: COLOR.stem });
    this.decor.caps.push({ x, y: y + 1.1 * scale, z, yaw: spin * 6.28, scale, color });
  }

  puff(x, y, z, n) {
    for (let k = 0; k < n; k++) this.mote(x, y, z, SMOKE, k % 3 ? 8 : 5, 0.32);
  }

  fireflyPatch(x, z, n, spread) {
    for (let k = 0; k < n; k++) {
      const a = this.random() * Math.PI * 2;
      const d = Math.sqrt(this.random()) * spread;
      const px = x + Math.cos(a) * d;
      const pz = z + Math.sin(a) * d;
      if (this.gap(px, pz) > 1) this.fireflySpots.push(px, this.heightAt(px, pz), pz);
    }
  }

  /** One instanced mesh from [{ x, y, z, yaw, rx, rz, scale, sx, sy, sz, color }] (rotation order yaw, then rx, then
   *  rz about the piece's own axes); `wind` makes it sway (WIND entry + height). */
  instance(geometry, material, placements, { cast = true, receive = true, name = 'pixel', wind = null } = {}) {
    if (!placements.length) {
      geometry.dispose();
      return null;
    }
    const mesh = new THREE.InstancedMesh(geometry, material, placements.length);
    mesh.name = `pixel:${name}`;
    placements.forEach((p, i) => {
      scratchQuaternion.setFromEuler(scratchEuler.set(p.rx || 0, p.yaw || 0, p.rz || 0, 'YXZ'));
      const scale = p.scale ?? 1;
      scratchScale.set(p.sx ?? scale, p.sy ?? scale, p.sz ?? scale);
      mesh.setMatrixAt(i, scratchMatrix.compose(scratchPosition.set(p.x, p.y, p.z), scratchQuaternion, scratchScale));
      if (p.color !== undefined) mesh.setColorAt(i, scratchColor.setHex(p.color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = cast && this.shadows;
    mesh.receiveShadow = receive && this.shadows;
    if (wind) {
      const { depth } = windify(material, this.wind, wind.kind, wind.h, { trail: this.trail.n, low: this.windLow });
      mesh.customDepthMaterial = this.track(depth);
    }
    this.track(geometry);
    this.group.add(mesh);
    return mesh;
  }

  /** The first share of a decorative list for this quality (golden-ratio picks stay spread out). */
  thin(list) {
    return this.density >= 1 ? list : list.filter((_, i) => (i * 0.618034) % 1 < this.density);
  }

  // ------------------------------------------------------------------ village

  buildVillage() {
    const { from, to } = this.pixel.village;
    const random = this.random;
    const hw = this.road.frameAt(from, {}).halfWidth;
    // The market fills the west side of the street midway; no houses there.
    this.market = { from: from + 120, to: from + 175 };
    let lamp = 0;
    for (let s = from; s < to; s += 34 + random() * 10) {
      for (const side of [-1, 1]) {
        if (random() < 0.2 || (side < 0 && s > this.market.from - 12 && s < this.market.to + 4)) continue;
        const w = 9 + random() * 4;
        const d = 7 + random() * 2;
        const h = 4.5 + random() * 2.5;
        const p = this.site(s, side * (13 + d / 2 + random() * 4));
        this.house(p.x, p.z, p.yaw, side, w, d, h);
      }
      // Lanterns on alternate sides of the street.
      const side = (lamp++ % 2) * 2 - 1;
      const q = this.site(s + 17, side * (this.road.frameAt(s + 17, {}).halfWidth + 2.6));
      this.lantern(q.x, q.z);
    }
    this.buildMarket(hw);

    // A well on the green at the far end of the street.
    const well = this.site(to - 10, -(this.road.frameAt(to - 10, {}).halfWidth + 9));
    const wy = this.heightAt(well.x, well.z);
    this.put('cyl', { x: well.x, y: wy, z: well.z, sx: 3, sy: 1.1, sz: 3, color: COLOR.stone });
    this.put('gable', { x: well.x, y: wy + 2.6, z: well.z, yaw: well.yaw, sx: 3.2, sy: 1.2, sz: 3, color: COLOR.roofs[0] });
    for (const k of [-1.3, 1.3]) {
      const q = this.local(well.x, well.z, well.yaw, k, 0);
      this.put('box', { x: q.x, y: wy, z: q.z, yaw: well.yaw, sx: 0.2, sy: 2.6, sz: 0.2, color: COLOR.bark });
    }
    const bucket = this.local(well.x, well.z, well.yaw, 0.5, 1);
    this.put('cyl', { x: bucket.x, y: wy + 1.1, z: bucket.z, sx: 0.5, sy: 0.45, sz: 0.5, color: COLOR.timber });
    this.solid(well.x, well.z, 1.6);
    this.clearings.push({ x: well.x, z: well.z, radius: 5 });

    this.buildPasture();
    this.buildField();
  }

  /** A house `w` along the road, `d` deep, `h` to the eaves, on side `side` (its front faces the street). */
  house(x, z, yaw, side, w, d, h) {
    const random = this.random;
    const y = this.heightAt(x, z) - 0.3;
    const plaster = random() < 0.6;
    const roofH = 2.6 + random();
    this.put('house', { x, y, z, yaw, sx: w, sy: h, sz: d, color: plaster ? 0xffdca4 : 0xccc5bf });
    this.put('gable', { x, y: y + h, z, yaw, sx: w + 1.2, sy: roofH, sz: d + 1.4, color: COLOR.roofs[Math.floor(random() * COLOR.roofs.length)] });
    // A timber eave beam all round, and a stone plinth under plaster walls.
    this.put('box', { x, y: y + h - 0.4, z, yaw, sx: w + 0.16, sy: 0.4, sz: d + 0.16, color: COLOR.timber });
    if (plaster) this.put('box', { x, y, z, yaw, sx: w + 0.2, sy: 0.9, sz: d + 0.2, color: COLOR.darkStone });
    const front = (u, v) => this.local(x, z, yaw, u, -side * v);
    // Drivers see the gable ends first. Inset paired panes above a projecting sill on each end.
    for (const end of [-1, 1]) {
      const sill = front(end * (w / 2 + 0.1), 0);
      this.put('box', { ...sill, y: y + h * 0.48 - 0.95, yaw, sx: 0.5, sy: 0.18, sz: d * 0.73, color: COLOR.bark });
      for (const v of [-0.24, 0.24]) {
        const q = front(end * (w / 2 + 0.05), v * d);
        this.put('pane', { ...q, y: y + h * 0.48 - 0.8, yaw, sx: 0.2, sy: 1.6, sz: 1.32 });
      }
    }
    for (const k of [-0.28, 0.28]) {
      const q = front(k * w, d / 2 + 0.05);
      this.put('pane', { x: q.x, y: y + h * 0.55 - 0.7, z: q.z, yaw, sx: 1.4, sy: 1.4, sz: 0.2 });
      const g = front(k * w, d / 2 + 2.2);
      this.pool(g.x, g.z, 2.6);
    }
    const door = front(0, d / 2 + 0.06);
    this.put('box', { x: door.x, y, z: door.z, yaw, sx: 1.3, sy: 2.5, sz: 0.24, color: COLOR.darkBark });
    this.put('box', { ...door, y: y + 2.5, yaw, sx: 1.9, sy: 0.22, sz: 0.66, color: COLOR.bark });
    // A chimney at one gable end, on the ridge (no smoke: a puff over every roof read as noise).
    const chimney = this.local(x, z, yaw, (random() < 0.5 ? -1 : 1) * (w / 2 - 1.3), 0);
    const top = y + h + roofH + 0.7;
    this.put('box', { x: chimney.x, y: y + h, z: chimney.z, yaw, sx: 0.9, sy: top - y - h, sz: 0.9, color: COLOR.darkStone });
    // Now and then a barrel and a crate by the gable end.
    if (random() < 0.45) {
      const q = this.local(x, z, yaw, (random() < 0.5 ? -1 : 1) * (w / 2 + 1.1), -side * (d / 2 - 1.2));
      const qy = this.heightAt(q.x, q.z);
      this.put('cyl', { x: q.x, y: qy, z: q.z, sx: 0.9, sy: 1.1, sz: 0.9, color: COLOR.timber });
      const c = this.local(q.x, q.z, yaw, 0, side * 1.1);
      this.put('box', { x: c.x, y: qy, z: c.z, yaw: yaw + random(), sx: 0.8, sy: 0.75, sz: 0.8, color: COLOR.plank });
      this.solid(q.x, q.z, 0.8);
    }
    this.solid(x, z, Math.max(w, d) * 0.5);
    this.clearings.push({ x, z, radius: Math.max(w, d) * 0.75 });
  }

  /** The market: three awninged stalls facing the street, a cart, barrels and crates round a brazier. */
  buildMarket(hw) {
    const { from, to } = this.market;
    const mid = (from + to) / 2;
    const c = this.site(mid, -(hw + 13));
    this.clearings.push({ x: c.x, z: c.z, radius: 16 });
    [from + 9, mid, to - 9].forEach((s, i) => this.stall(this.site(s, -(hw + 6.5)), COLOR.banners[i]));
    const cart = this.site(from + 18, -(hw + 13.5));
    this.cart(cart.x, cart.z, cart.yaw + 0.5);
    const b = this.site(mid + 8, -(hw + 14));
    this.barrels(b.x, b.z, b.yaw);
    const f = this.site(mid - 5, -(hw + 12));
    const fy = this.heightAt(f.x, f.z);
    this.put('cyl', { x: f.x, y: fy, z: f.z, sx: 1, sy: 0.9, sz: 1, color: COLOR.darkStone });
    this.flame(f.x - 0.15, fy + 0.85, f.z, 1.4);
    this.flame(f.x + 0.2, fy + 0.85, f.z + 0.12, 1.1);
    this.pool(f.x, f.z, 6);
    this.halo(f.x, fy + 1.6, f.z, 1.6);
    this.puff(f.x, fy + 1.8, f.z, 4);
    this.solid(f.x, f.z, 0.6);
  }

  stall(p, awning) {
    const random = this.random;
    const y = this.heightAt(p.x, p.z);
    // The market is left of the driving direction, so the street (and the counter) is toward local +z.
    const at = (u, v) => this.local(p.x, p.z, p.yaw, u, v);
    const counter = at(0, 0.5);
    this.put('box', { x: counter.x, y, z: counter.z, yaw: p.yaw, sx: 3.2, sy: 1, sz: 1, color: COLOR.plank });
    for (const [u, v] of [[-1.5, -0.8], [1.5, -0.8], [-1.5, 0.9], [1.5, 0.9]]) {
      const q = at(u, v);
      this.put('box', { x: q.x, y, z: q.z, yaw: p.yaw, sx: 0.18, sy: 2.7, sz: 0.18, color: COLOR.timber });
    }
    this.put('gable', { x: p.x, y: y + 2.7, z: p.z, yaw: p.yaw, sx: 3.8, sy: 0.9, sz: 2.6, color: awning });
    for (const u of [-1, 0, 1]) {
      const q = at(u + (random() - 0.5) * 0.2, 0.5);
      this.put('box', { x: q.x, y: y + 1, z: q.z, yaw: p.yaw + (random() - 0.5) * 0.4, sx: 0.7, sy: 0.25 + random() * 0.2, sz: 0.6,
        color: COLOR.goods[Math.floor(random() * COLOR.goods.length)] });
    }
    for (const u of [-0.9, 0.9]) {
      const q = at(u, 0);
      this.solid(q.x, q.z, 1);
    }
  }

  cart(x, z, yaw) {
    const random = this.random;
    const y = this.heightAt(x, z);
    const at = (u, v) => this.local(x, z, yaw, u, v);
    this.put('box', { x, y: y + 0.6, z, yaw, sx: 2.4, sy: 0.55, sz: 1.3, color: COLOR.plank });
    // Wheels: drums turned on their side (their axis along the cart's local z).
    for (const v of [-0.86, 0.68]) {
      const q = at(-0.2, v);
      this.put('cyl', { x: q.x, y: y + 0.62, z: q.z, yaw, rx: Math.PI / 2, sx: 1.24, sy: 0.18, sz: 1.24, color: COLOR.darkBark });
    }
    for (const v of [-0.45, 0.45]) {
      const q = at(1.9, v);
      this.put('box', { x: q.x, y: y + 0.75, z: q.z, yaw, rz: -0.28, sx: 1.8, sy: 0.12, sz: 0.12, color: COLOR.timber });
    }
    for (const u of [-0.7, 0.1, 0.8]) {
      const q = at(u, (random() - 0.5) * 0.4);
      this.put('box', { x: q.x, y: y + 1.15, z: q.z, yaw: yaw + random(), sx: 0.6, sy: 0.45, sz: 0.55, color: random() < 0.5 ? COLOR.cream : COLOR.roofs[3] });
    }
    this.solid(x, z, 1.5);
  }

  barrels(x, z, yaw) {
    const random = this.random;
    const y = this.heightAt(x, z);
    const at = (u, v) => this.local(x, z, yaw, u, v);
    for (const [u, v] of [[-0.6, -0.4], [0.4, -0.5], [-0.1, 0.55]]) {
      const q = at(u, v);
      const k = 0.85 + random() * 0.25;
      this.put('cyl', { x: q.x, y, z: q.z, sx: 0.9 * k, sy: 1.1 * k, sz: 0.9 * k, color: random() < 0.5 ? COLOR.timber : COLOR.bark });
    }
    const c = at(1.4, 0.3);
    this.put('box', { x: c.x, y, z: c.z, yaw: yaw + 0.3, sx: 0.85, sy: 0.85, sz: 0.85, color: COLOR.plank });
    this.put('box', { x: c.x, y: y + 0.85, z: c.z, yaw: yaw - 0.2, sx: 0.65, sy: 0.6, sz: 0.65, color: COLOR.plank });
    const m = at(0.4, 0);
    this.solid(m.x, m.z, 1.5);
  }

  /** A post-and-rail fence from a to b, posts about every 3 m, rails following the ground. */
  fence(a, b, { end = false } = {}) {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.round(len / 3));
    const seg = len / n;
    const yaw = Math.atan2(-(b.z - a.z), b.x - a.x);
    let px = a.x, pz = a.z, py = this.heightAt(a.x, a.z);
    for (let i = 0; i <= n; i++) {
      const x = a.x + ((b.x - a.x) * i) / n;
      const z = a.z + ((b.z - a.z) * i) / n;
      const y = this.heightAt(x, z);
      if (i < n || end) {
        this.put('box', { x, y: y - 0.2, z, yaw, sx: 0.24, sy: 1.5, sz: 0.24, color: COLOR.timber });
        this.solid(x, z, 0.2);
      }
      if (i > 0) {
        const pitch = Math.atan2(y - py, seg);
        for (const rail of [0.45, 0.95]) {
          this.put('box', { x: (x + px) / 2, y: (y + py) / 2 + rail, z: (z + pz) / 2, yaw, rz: pitch, sx: seg + 0.1, sy: 0.18, sz: 0.12, color: COLOR.plank });
        }
      }
      px = x; pz = z; py = y;
    }
  }

  /** Behind the east houses: a fenced pasture with sheep grazing in loose groups, and a windmill past its end. */
  buildPasture() {
    const random = this.random;
    const s0 = 178, s1 = 282, l0 = 36, l1 = 78;
    const corners = [this.site(s0, l0), this.site(s1, l0), this.site(s1, l1), this.site(s0, l1)];
    corners.forEach((a, i) => this.fence(a, corners[(i + 1) % 4]));
    for (const s of [196, 230, 264]) {
      const c = this.site(s, (l0 + l1) / 2);
      this.clearings.push({ x: c.x, z: c.z, radius: 27 });
    }
    for (let g = 0; g < 3; g++) {
      const c = this.site(s0 + 18 + random() * (s1 - s0 - 36), l0 + 9 + random() * (l1 - l0 - 18));
      const n = 3 + Math.floor(random() * 3);
      for (let k = 0; k < n; k++) {
        const x = c.x + (random() - 0.5) * 10;
        const z = c.z + (random() - 0.5) * 10;
        const scale = random() < 0.25 ? 0.65 : 0.9 + random() * 0.25; // lambs among them
        const r = random();
        this.decor.sheep.push({ x, y: this.heightAt(x, z), z, yaw: random() * 6.28, scale, color: COLOR.wool[r < 0.08 ? 2 : r < 0.25 ? 1 : 0] });
        this.solid(x, z, 0.75 * scale);
      }
      for (let k = 0; k < 14; k++) this.tuft(c.x + (random() - 0.5) * 18, c.z + (random() - 0.5) * 18, 0.8 + random() * 0.5, COLOR.leaves[1 - (k % 2)], random());
    }
    this.windmill(300, 62);
  }

  windmill(s, lateral) {
    const p = this.site(s, lateral);
    const f = this.road.frameAt(s, {});
    const y = this.heightAt(p.x, p.z) - 0.4;
    const side = Math.sign(lateral);
    const fx = -f.rx * side, fz = -f.rz * side; // the door and sails face the road
    const face = Math.atan2(fx, fz);
    this.put('cyl', { x: p.x, y: y - 0.6, z: p.z, sx: 7.2, sy: 2, sz: 7.2, color: COLOR.darkStone });
    this.put('cyl', { x: p.x, y, z: p.z, sx: 6.2, sy: 10.6, sz: 6.2, color: COLOR.plaster });
    this.put('cyl', { x: p.x, y: y + 6.2, z: p.z, sx: 5.95, sy: 0.4, sz: 5.95, color: COLOR.timber });
    this.put('box', { x: p.x + fx * 3, y, z: p.z + fz * 3, yaw: face, sx: 1.3, sy: 2.4, sz: 0.5, color: COLOR.darkBark });
    this.put('pane', { x: p.x + fx * 2.75, y: y + 7.4, z: p.z + fz * 2.75, yaw: face, sx: 0.9, sy: 1.1, sz: 0.3 });
    this.put('cone', { x: p.x, y: y + 10.4, z: p.z, sx: 6.6, sy: 4, sz: 6.6, color: COLOR.roofs[2] });
    this.sails = { yaw: face, hub: new THREE.Vector3(p.x + fx * 3.4, y + 11.2, p.z + fz * 3.4), step: -1, mesh: null };
    this.solid(p.x, p.z, 3.6);
    this.clearings.push({ x: p.x, z: p.z, radius: 10 });
  }

  /** West of the street, past the houses: a wheat field behind a fence, haystacks and a scarecrow. */
  buildField() {
    const random = this.random;
    const s0 = 62, s1 = 138, l0 = 36, l1 = 62;
    this.fence(this.site(s0 - 4, -(l0 - 3)), this.site(s1 + 4, -(l0 - 3)), { end: true });
    for (const s of [80, 120]) {
      const c = this.site(s, -(l0 + l1) / 2);
      this.clearings.push({ x: c.x, z: c.z, radius: 24 });
    }
    for (let lat = l0; lat <= l1; lat += 3.2) {
      for (let s = s0; s <= s1; s += 2.6) {
        const q = this.site(s + (random() - 0.5), -(lat + (random() - 0.5) * 0.8));
        this.decor.tufts.push({ x: q.x, y: this.heightAt(q.x, q.z) - 0.05, z: q.z, yaw: random() * 6.28, sx: 1.5, sy: 1.1 + random() * 0.3, sz: 1.5,
          color: COLOR.wheat[(s < 100) === (lat < 50) ? 0 : 1] });
      }
    }
    for (const [s, lat] of [[146, l0 + 4], [151, l0 + 9], [55, l1 + 4]]) {
      const q = this.site(s, -lat);
      this.put('cone', { x: q.x, y: this.heightAt(q.x, q.z) - 0.2, z: q.z, sx: 2.8, sy: 2.6, sz: 2.8, color: COLOR.hay });
      this.solid(q.x, q.z, 1.4);
    }
    const sc = this.site(100, -49);
    const y = this.heightAt(sc.x, sc.z);
    this.put('box', { x: sc.x, y: y - 0.2, z: sc.z, yaw: sc.yaw, sx: 0.16, sy: 2.4, sz: 0.16, color: COLOR.timber });
    this.put('box', { x: sc.x, y: y + 1.6, z: sc.z, yaw: sc.yaw, sx: 1.8, sy: 0.14, sz: 0.14, color: COLOR.timber });
    this.put('box', { x: sc.x, y: y + 0.9, z: sc.z, yaw: sc.yaw, sx: 0.7, sy: 0.85, sz: 0.35, color: COLOR.roofs[1] });
    this.put('box', { x: sc.x, y: y + 1.8, z: sc.z, yaw: sc.yaw, sx: 0.4, sy: 0.4, sz: 0.4, color: COLOR.cream });
    this.put('cone', { x: sc.x, y: y + 2.2, z: sc.z, sx: 0.9, sy: 0.55, sz: 0.9, color: COLOR.darkBark });
    this.solid(sc.x, sc.z, 0.4);
  }

  // ------------------------------------------------------------------ gate arch over the start

  buildArch() {
    const s = 24;
    const f = this.road.frameAt(s, {});
    const yaw = Math.atan2(f.rx, f.rz);
    const reach = f.halfWidth + 2.4;
    let top = -Infinity;
    for (const side of [-1, 1]) {
      const p = this.site(s, side * reach);
      const y = this.heightAt(p.x, p.z);
      top = Math.max(top, y + 7.2);
      this.put('box', { x: p.x, y: y - 0.4, z: p.z, yaw, sx: 2.2, sy: 1.4, sz: 2.2, color: COLOR.darkStone });
      this.put('pillar', { x: p.x, y: y + 1, z: p.z, yaw, sx: 1.6, sy: 6.2, sz: 1.6, color: COLOR.paleStone });
      for (const [rise, width, tone] of [[0.9, 2.05, COLOR.stone], [1.12, 1.83, COLOR.paleStone], [6.76, 1.87, COLOR.darkStone], [6.98, 2.1, COLOR.stone]]) {
        this.put('box', { x: p.x, y: y + rise, z: p.z, yaw, sx: width, sy: 0.22, sz: width, color: tone });
      }
      const t = this.local(p.x, p.z, yaw, 0, -side * 0.95); // on the road side of the pillar
      this.torch(t.x, y + 3.2, t.z);
      this.pool(t.x, t.z, 4.5);
      this.solid(p.x, p.z, 1.3);
    }
    this.put('box', { x: f.x, y: top, z: f.z, yaw, sx: 1.2, sy: 1.1, sz: reach * 2 + 1.8, color: COLOR.timber });
    this.put('gable', { x: f.x, y: top + 1.1, z: f.z, yaw: yaw + Math.PI / 2, sx: reach * 2 + 2.4, sy: 0.65, sz: 1.9, color: COLOR.roofs[0] });
    for (const side of [-1, 1]) {
      const p = this.site(s, side * reach);
      const brace = this.local(p.x, p.z, yaw, 0, -side * 0.68);
      this.put('box', { ...brace, y: top - 1.55, yaw, rx: -side * Math.PI / 4, sx: 0.52, sy: 2.4, sz: 0.38, color: COLOR.bark });
      this.put('cone', { x: p.x, y: top + 1.1, z: p.z, sx: 1.9, sy: 1.9, sz: 1.9, color: COLOR.roofs[0] });
      this.put('box', { x: p.x, y: top + 2.92, z: p.z, yaw, sx: 0.18, sy: 0.55, sz: 0.18, color: COLOR.hay });
      const b = this.site(s, side * 3.6);
      this.decor.banners.push({ x: b.x, y: top, z: b.z, yaw: yaw + Math.PI / 2, sx: 1.2, sy: 2.2, sz: 1, color: COLOR.banners[side < 0 ? 0 : 1] });
    }
    this.put('sign', { x: f.x, y: top - 1.1, z: f.z, yaw, sx: 0.33, sy: 1.12, sz: 4.48 });
  }

  // ------------------------------------------------------------------ castle

  buildCastle() {
    const c = this.pixel.castle;
    const random = this.random;
    const y = this.heightAt(c.x, c.z) - 0.5;
    const half = 24;
    this.clearings.push({ x: c.x, z: c.z, radius: half * 1.6 });
    // The knoll falls away from its top: every wall and tower reaches down to the lowest ground under it.
    const low = (points) => points.reduce((m, [x, z]) => Math.min(m, this.heightAt(x, z)), Infinity) - 1.5;
    const along = (x0, z0, x1, z1) => Array.from({ length: 13 }, (_, i) => [x0 + ((x1 - x0) * i) / 12, z0 + ((z1 - z0) * i) / 12]);
    const box4 = (x, z, r) => [[x - r, z - r], [x + r, z - r], [x - r, z + r], [x + r, z + r], [x, z]];
    for (const [dx, dz, sx, sz] of [[0, -half, half * 2, 3], [0, half, half * 2, 3], [-half, 0, 3, half * 2], [half, 0, 3, half * 2]]) {
      const x = c.x + dx, z = c.z + dz;
      const base = low(along(x - sx / 2, z - sz / 2, x + sx / 2, z + sz / 2));
      this.put('box', { x, y: base, z, sx, sy: y + 10 - base, sz, color: COLOR.stone });
    }
    const keep = low(box4(c.x, c.z, 8));
    this.put('box', { x: c.x, y: keep, z: c.z, sx: 16, sy: y + 24 - keep, sz: 16, color: COLOR.darkStone });
    for (let k = -half + 1.5; k <= half - 1.5; k += 3) {
      for (const [x, z] of [[c.x + k, c.z - half], [c.x + k, c.z + half], [c.x - half, c.z + k], [c.x + half, c.z + k]]) {
        this.put('box', { x, y: y + 10, z, sx: 1.5, sy: 1.5, sz: 3.2, color: COLOR.stone });
      }
    }
    // Four corner towers with cone roofs and pennants, a turret on the keep.
    for (const [dx, dz] of [[-half, -half], [half, -half], [-half, half], [half, half]]) {
      const x = c.x + dx, z = c.z + dz;
      const base = low([0, 1, 2, 3, 4, 5].map((k) => [x + Math.cos(k * 1.05) * 5.5, z + Math.sin(k * 1.05) * 5.5]));
      this.put('cyl', { x, y: base, z, sx: 11, sy: y + 18 - base, sz: 11, color: COLOR.stone });
      this.put('cone', { x, y: y + 18, z, sx: 12.8, sy: 9, sz: 12.8, color: COLOR.roofs[1] });
      this.put('box', { x, y: y + 26, z, sx: 0.18, sy: 3.4, sz: 0.18, color: COLOR.darkBark });
      this.decor.pennants.push({ x, y: y + 28.6, z, yaw: DOWNWIND, color: COLOR.banners[0] });
    }
    this.put('cyl', { x: c.x + 5, y: y + 24, z: c.z + 5, sx: 6.6, sy: 10.8, sz: 6.6, color: COLOR.stone });
    this.put('cone', { x: c.x + 5, y: y + 34.8, z: c.z + 5, sx: 7.7, sy: 5.4, sz: 7.7, color: COLOR.roofs[0] });
    this.put('box', { x: c.x + 5, y: y + 39.6, z: c.z + 5, sx: 0.18, sy: 3.4, sz: 0.18, color: COLOR.darkBark });
    this.decor.pennants.push({ x: c.x + 5, y: y + 42.2, z: c.z + 5, yaw: DOWNWIND, color: COLOR.banners[2] });
    this.put('cone', { x: c.x, y: y + 24, z: c.z, sx: 25.6, sy: 8.1, sz: 25.6, color: COLOR.roofs[1] });
    for (const level of [9, 15, 20]) {
      for (const [dx, dz, yaw] of [[0, -8.05, 0], [0, 8.05, 0], [-8.05, 0, Math.PI / 2], [8.05, 0, Math.PI / 2]]) {
        this.put('pane', { x: c.x + dx, y: y + level - 1, z: c.z + dz, yaw, sx: 1.4, sy: 2, sz: 0.2 });
      }
    }

    // The gatehouse, on the wall that faces the hairpin: two square towers, a lintel over a dark passage with the
    // portcullis's teeth showing, torches and banners.
    const marks = this.pixel.marks;
    const hp = this.road.frameAt((marks['castle hairpin.from'] + marks['castle hairpin']) / 2, {});
    const vx = hp.x - c.x, vz = hp.z - c.z;
    const [nx, nz] = Math.abs(vx) > Math.abs(vz) ? [Math.sign(vx), 0] : [0, Math.sign(vz)];
    const at = (n, t) => ({ x: c.x + nx * (half + n) - nz * t, z: c.z + nz * (half + n) + nx * t });
    const dims = (n, t) => (nx ? { sx: n, sz: t } : { sx: t, sz: n });
    const face = Math.atan2(nx, nz);
    const gate = at(0, 0);
    const gy = this.heightAt(gate.x, gate.z);
    for (const side of [-1, 1]) {
      const p = at(1.5, side * 5.5);
      const base = low(box4(p.x, p.z, 3.5));
      this.put('box', { x: p.x, y: base, z: p.z, ...dims(7, 5), sy: y + 15 - base, color: COLOR.stone });
      for (const [a, b] of [[-3, -2], [-3, 2], [3, -2], [3, 2]]) {
        const m = at(1.5 + a, side * 5.5 + b);
        this.put('box', { x: m.x, y: y + 15, z: m.z, sx: 1.2, sy: 1.3, sz: 1.2, color: COLOR.stone });
      }
      const t = at(5.2, side * 3.4);
      this.torch(t.x, gy + 4.2, t.z);
      const g = at(8, side * 3);
      this.pool(g.x, g.z, 5);
      const b = at(5.08, side * 5.5);
      this.decor.banners.push({ x: b.x, y: y + 13.5, z: b.z, yaw: face, sx: 1.8, sy: 4, sz: 1, color: COLOR.banners[side < 0 ? 0 : 1] });
    }
    const lintel = at(1.5, 0);
    this.put('box', { x: lintel.x, y: gy + 6.5, z: lintel.z, ...dims(6, 6.2), sy: Math.max(1, y + 12 - gy - 6.5), color: COLOR.paleStone });
    const passage = at(1, 0);
    this.put('box', { x: passage.x, y: gy - 1, z: passage.z, ...dims(5.2, 5.8), sy: 7.5, color: COLOR.ink });
    for (const t of [-2.2, -1.1, 0, 1.1, 2.2]) {
      const q = at(4.3, t);
      this.put('box', { x: q.x, y: gy + 4.6, z: q.z, ...dims(0.2, 0.22), sy: 1.9, color: COLOR.darkBark });
    }
    const bar = at(4.3, 0);
    this.put('box', { x: bar.x, y: gy + 5.8, z: bar.z, ...dims(0.2, 5.6), sy: 0.25, color: COLOR.darkBark });

    // A path of flagstones stepping down the knoll from the gate to the hairpin, torches where it meets the road.
    const start = at(6, 0);
    const L = Math.hypot(hp.x - start.x, hp.z - start.z);
    const px = (hp.x - start.x) / L, pz = (hp.z - start.z) / L;
    let last = null;
    for (let d = 0; d < L; d += 1.5) {
      const x = start.x + px * d, z = start.z + pz * d;
      if (this.gap(x, z) < 3) break;
      for (const k of [-0.6, 0.6]) {
        const j = random();
        const sx = x - pz * (k + (j - 0.5) * 0.3), sz = z + px * (k + (j - 0.5) * 0.3);
        this.put('rock', { x: sx, y: this.heightAt(sx, sz) + 0.02, z: sz, yaw: j * 6.28, sx: 0.55 + j * 0.2, sy: 0.12, sz: 0.45 + j * 0.2,
          color: j < 0.5 ? COLOR.paleStone : COLOR.stone });
      }
      if (d % 6 < 1.5) this.clearings.push({ x, z, radius: 4 });
      last = { x, z };
    }
    if (last) {
      for (const k of [-2.2, 2.2]) {
        const x = last.x - pz * k, z = last.z + px * k;
        const ty = this.heightAt(x, z);
        this.put('box', { x, y: ty, z, sx: 0.24, sy: 2.2, sz: 0.24, color: COLOR.darkBark });
        this.torch(x, ty + 2.2, z);
        this.pool(x, z, 4);
        this.solid(x, z, 0.25);
      }
    }

    const air = y + 46;
    this.flocks.push({ x: c.x, z: c.z, R: 44, alt: air, speed: 0.1, phase: 0, n: 5 },
      { x: c.x + 12, z: c.z - 10, R: 28, alt: air - 12, speed: -0.15, phase: 2.4, n: 3 });
  }

  // ------------------------------------------------------------------ waterfall, pond and brook

  buildFalls() {
    const { falls, pond } = this.pixel;
    const random = this.random;
    const toPond = Math.atan2(pond.x - falls.x, pond.z - falls.z);
    const ux = Math.sin(toPond), uz = Math.cos(toPond);
    const top = this.heightAt(falls.x, falls.z) + 6;
    const pondY = this.heightAt(pond.x, pond.z) + 0.35;
    this.clearings.push({ x: pond.x, z: pond.z, radius: 24 }, { x: falls.x, z: falls.z, radius: 26 });
    // The cliff faces the pond; mossy boulders at its foot.
    this.put('rock', { x: falls.x, y: top - 14, z: falls.z, yaw: toPond, sx: 26, sy: 20, sz: 14, color: COLOR.darkStone });
    this.put('rock', { x: falls.x + 16 * uz, y: top - 18, z: falls.z - 16 * ux, yaw: toPond + 1, sx: 16, sy: 15, sz: 12, color: COLOR.darkStone });
    this.put('rock', { x: falls.x - 16 * uz, y: top - 18, z: falls.z + 16 * ux, yaw: toPond - 1, sx: 16, sy: 16, sz: 12, color: COLOR.darkStone });
    for (const side of [-1, 1]) {
      const x = falls.x + ux * 14 + uz * side * 6.5, z = falls.z + uz * 14 - ux * side * 6.5;
      this.put('rock', { x, y: this.heightAt(x, z), z, yaw: side, sx: 2.6, sy: 1.8, sz: 2.2, color: COLOR.leaves[2] });
    }

    // The water leaves the cliff face, drops in stepped bands and runs a few metres into the pond.
    const lip = { x: falls.x + ux * 12.5, z: falls.z + uz * 12.5 };
    const foot = this.heightAt(lip.x, lip.z) - 0.4;
    const drop = Math.max(4, top - foot);
    this.water = this.track(new THREE.ShaderMaterial({
      uniforms: this.waterUniforms,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
      // Bands step down in whole stops (pixel art holds motion in steps), three tones of the water ramp.
      fragmentShader: `uniform float uTime; uniform float uShade; varying vec2 vUv;
        void main() {
          float t = floor(uTime * 10.0) / 10.0;
          float band = fract(vUv.y * 6.0 + t * 1.6 + floor(vUv.x * 5.0) * 0.37);
          vec3 c = band < 0.5 ? vec3(0.29, 0.56, 0.78) : band < 0.8 ? vec3(0.49, 0.75, 0.88) : vec3(0.74, 0.91, 0.96);
          gl_FragColor = vec4(pow(c, vec3(2.2)) * uShade, 1.0);
        }`,
      side: THREE.DoubleSide,
    }));
    this.instance(new THREE.PlaneGeometry(8, drop, 1, 1).translate(0, drop / 2, 0), this.water, [{ x: lip.x, y: foot, z: lip.z, yaw: toPond }],
      { cast: false, receive: false, name: 'waterfall' });
    const run = [];
    for (let d = 12.5; d <= 19.5; d += 1) {
      const x = falls.x + ux * d, z = falls.z + uz * d;
      run.push({ x, y: Math.max(this.heightAt(x, z) + 0.25, pondY + 0.06), z, w: 6 });
    }
    // The pond: a flat water disc with a foam ring where the falls land.
    this.instance(new THREE.CircleGeometry(20, 14).rotateX(-Math.PI / 2), this.toon(COLOR.water), [{ x: pond.x, y: pondY, z: pond.z }], { cast: false, name: 'pond' });
    this.instance(new THREE.RingGeometry(3, 5, 10).rotateX(-Math.PI / 2), this.toon(COLOR.foam), [{ x: lip.x, y: run[0].y + 0.06, z: lip.z }],
      { cast: false, receive: false, name: 'foam' });
    for (const [k, scale] of [[0, 2.6], [1, 3.6], [2, 4.6]]) this.decor.ripples.push({ x: lip.x + ux * (1 + k), y: run[0].y + 0.1, z: lip.z + uz * (1 + k) - k * 0.3, scale });
    for (let k = 0; k < 60; k++) this.mote(lip.x + (random() - 0.5) * 6, run[0].y, lip.z + (random() - 0.5) * 6, SPRAY, k % 3 ? 4 : 5, 0.26);
    // Rings on open water, lily pads in two rafts, reeds along the shore, rocks on the rim.
    const wet = (x, z) => this.heightAt(x, z) < pondY - 0.25 && Math.hypot(x - pond.x, z - pond.z) < 18.5;
    for (let k = 0; k < 14 && this.decor.ripples.length < 8; k++) {
      const a = random() * 6.28, r = random() * 16;
      const x = pond.x + Math.cos(a) * r, z = pond.z + Math.sin(a) * r;
      if (wet(x, z)) this.decor.ripples.push({ x, y: pondY + 0.05, z, scale: 1.4 + random() * 1.2 });
    }
    for (let k = 0; k < 2; k++) {
      const a = random() * 6.28, r = 5 + random() * 9;
      const cx = pond.x + Math.cos(a) * r, cz = pond.z + Math.sin(a) * r;
      for (let m = 0; m < 5; m++) {
        const x = cx + (random() - 0.5) * 4, z = cz + (random() - 0.5) * 4;
        const size = 1 + random() * 0.6;
        if (!wet(x, z)) continue;
        this.put('cyl', { x, y: pondY + 0.01, z, sx: size, sy: 0.06, sz: size * 0.9, color: COLOR.leaves[m % 2] });
        if (m === 2) this.put('box', { x, y: pondY + 0.06, z, yaw: a, sx: 0.3, sy: 0.22, sz: 0.3, color: COLOR.blossom[0] });
      }
    }
    for (let a = 0; a < Math.PI * 2; a += 0.15) {
      const r = 18.5 + random() * 3;
      const x = pond.x + Math.cos(a) * r, z = pond.z + Math.sin(a) * r;
      if (Math.abs(this.heightAt(x, z) - pondY) > 0.7 || this.gap(x, z) < 3 || random() < 0.35) continue;
      this.tuft(x, z, 0.9 + random() * 0.4, COLOR.reed[Math.floor(random() * 2)], random(), 1.8);
    }
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * 6.28 + random() * 0.5;
      const x = pond.x + Math.cos(a) * 21, z = pond.z + Math.sin(a) * 21;
      if (this.gap(x, z) < 4) continue;
      const size = 1 + random() * 0.8;
      this.put('rock', { x, y: this.heightAt(x, z), z, yaw: a, sx: size * 1.3, sy: size * 0.7, sz: size, color: k % 2 ? COLOR.darkStone : COLOR.stone });
      if (this.gap(x, z) < 55) this.solid(x, z, size);
    }
    this.fireflyPatch(pond.x, pond.z, 14, 24);

    // The brook leaves the pond down the steepest open slope, away from the road and the cliff.
    let best = null;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
      if (this.gap(pond.x + dx * 30, pond.z + dz * 30) < 18 || this.gap(pond.x + dx * 60, pond.z + dz * 60) < 18) continue;
      if (Math.hypot(pond.x + dx * 40 - falls.x, pond.z + dz * 40 - falls.z) < 30) continue;
      const h = this.heightAt(pond.x + dx * 50, pond.z + dz * 50);
      if (!best || h < best.h) best = { a, h };
    }
    const brook = best ? this.brook(pond, pondY, best.a) : [];
    this.instance(brook.length > 1 ? mergeGeometries([ribbon(run), ribbon(brook)]) : ribbon(run), this.water, [{ x: 0, y: 0, z: 0 }],
      { cast: false, name: 'brook' });
    if (brook.length > 9) this.bridge(brook, pond);
  }

  /** The brook's centreline from the pond's edge, meandering downhill in 3 m steps (the water never climbs). */
  brook(pond, pondY, heading) {
    const points = [];
    let x = pond.x + Math.cos(heading) * 17;
    let z = pond.z + Math.sin(heading) * 17;
    let y = pondY + 0.04;
    for (let i = 0; i < 22; i++) {
      if (i > 0) {
        heading += Math.sin(i * 0.9) * 0.22;
        x += Math.cos(heading) * 3;
        z += Math.sin(heading) * 3;
        if (this.gap(x, z) < 12) break;
        y = Math.min(y, this.heightAt(x, z) + 0.3);
      }
      points.push({ x, y, z, w: i < 2 ? 3.6 : 2.6 });
      if (i % 2 === 0) this.clearings.push({ x, z, radius: 5 });
      if (i > 2 && i % 2) {
        for (const side of [-1, 1]) this.tuft(x + Math.sin(heading) * side * 2, z - Math.cos(heading) * side * 2, 1, COLOR.reed[i % 2], this.random(), 1.5);
      }
    }
    return points;
  }

  /** A stone humpback footbridge over the brook, a lantern at one end and flagstones leading off both. */
  bridge(points, pond) {
    const random = this.random;
    const b = points[6];
    const tx = points[7].x - points[5].x, tz = points[7].z - points[5].z;
    const yaw = Math.atan2(-tx, -tz); // local x runs across the water
    const at = (u, v) => this.local(b.x, b.z, yaw, u, v);
    const deck = b.y + 1.1;
    for (const u of [-3.3, 3.3]) {
      const q = at(u, 0);
      const base = this.heightAt(q.x, q.z) - 0.6;
      this.put('box', { x: q.x, y: base, z: q.z, yaw, sx: 1.6, sy: deck - base, sz: 2.6, color: COLOR.stone });
    }
    // A level crown between two ramps, low parapets along both edges.
    this.put('box', { x: b.x, y: deck, z: b.z, yaw, sx: 2.4, sy: 0.45, sz: 2.2, color: COLOR.paleStone });
    for (const side of [-1, 1]) {
      const q = at(side * 2.1, 0);
      this.put('box', { x: q.x, y: deck - 0.28, z: q.z, yaw, rz: -side * 0.26, sx: 2.2, sy: 0.45, sz: 2.2, color: COLOR.paleStone });
    }
    for (const v of [-1, 1]) {
      const q = at(0, v);
      this.put('box', { x: q.x, y: deck + 0.45, z: q.z, yaw, sx: 2.4, sy: 0.5, sz: 0.26, color: COLOR.stone });
      for (const side of [-1, 1]) {
        const r = at(side * 2.1, v);
        this.put('box', { x: r.x, y: deck + 0.17, z: r.z, yaw, rz: -side * 0.26, sx: 2.2, sy: 0.5, sz: 0.26, color: COLOR.stone });
      }
    }
    const l = at(4.6, 1.8);
    this.lantern(l.x, l.z);
    for (const side of [-1, 1]) {
      for (let k = 0; k < 6; k++) {
        const q = at(side * (4.8 + k * 1.5) + (random() - 0.5) * 0.4, (random() - 0.5) * 0.6);
        if (this.gap(q.x, q.z) < 2 || Math.hypot(q.x - pond.x, q.z - pond.z) < 21) continue;
        this.put('rock', { x: q.x, y: this.heightAt(q.x, q.z) + 0.02, z: q.z, yaw: random() * 6.28, sx: 0.6, sy: 0.12, sz: 0.5, color: COLOR.paleStone });
      }
    }
  }

  // ------------------------------------------------------------------ mushroom glade

  buildGlade() {
    const random = this.random;
    const { from, to } = this.pixel.glade;
    for (let s = from; s < to; s += 3.2) {
      for (const side of [-1, 1]) {
        if (random() < 0.35) continue;
        const f = this.road.frameAt(s, {});
        const lateral = side * (f.halfWidth + 3 + random() * 22);
        const x = f.x + f.rx * lateral;
        const z = f.z + f.rz * lateral;
        if (!this.free(x, z, 2.5)) continue;
        const scale = 0.5 + random() * (Math.abs(lateral) > 12 ? 2.2 : 0.9);
        const kind = random() < 0.55 ? 0 : random() < 0.8 ? 1 : 2;
        this.toadstool(x, z, scale, COLOR.caps[kind], random());
        if (scale > 1.4) this.solid(x, z, 0.25 * scale);
        const y = this.heightAt(x, z);
        this.fireflySpots.push(x, y, z);
        if (random() < 0.3) this.mote(x, y + 0.4, z, MOTE, kind === 1 ? 7 : 6, 0.12);
      }
    }
    // Giants deeper in, each in its own clearing, motes rising round them.
    for (let k = 0; k < 6; k++) {
      const s = from + ((k + 0.5) / 6) * (to - from);
      const p = this.site(s, (k % 2 ? 1 : -1) * (this.road.frameAt(s, {}).halfWidth + 15 + random() * 12));
      if (!this.free(p.x, p.z, 10)) continue;
      const scale = 3 + random() * 1.6;
      this.toadstool(p.x, p.z, scale, COLOR.caps[k % 3], random());
      this.solid(p.x, p.z, 0.3 * scale);
      this.clearings.push({ x: p.x, z: p.z, radius: 2.4 * scale });
      const y = this.heightAt(p.x, p.z);
      for (let m = 0; m < 6; m++) this.mote(p.x + (random() - 0.5) * 7, y + 0.5, p.z + (random() - 0.5) * 7, MOTE, k % 3 === 1 ? 7 : 6, 0.13);
    }
    // A fairy ring in a clearing of its own.
    const ring = this.spot((from + to) / 2 + 18, 20, 12);
    if (ring) {
      this.clearings.push({ x: ring.x, z: ring.z, radius: 6 });
      for (let k = 0; k < 11; k++) {
        const a = (k / 11) * Math.PI * 2;
        this.toadstool(ring.x + Math.cos(a) * 3.4, ring.z + Math.sin(a) * 3.4, 0.4 + random() * 0.2, COLOR.caps[1], random());
      }
      const y = this.heightAt(ring.x, ring.z);
      for (let m = 0; m < 6; m++) this.mote(ring.x + (random() - 0.5) * 3, y + 0.3, ring.z + (random() - 0.5) * 3, MOTE, 7, 0.12);
      this.fireflyPatch(ring.x, ring.z, 8, 6);
    }
  }

  // ------------------------------------------------------------------ the wilds: signposts, logs, camp, deer, stones

  buildWilds() {
    const random = this.random;
    for (const [s, side] of [[12, 1], [378, -1], [1236, -1], [1612, 1], [2046, 1], [2472, -1]]) this.signpost(s, side);
    for (const s of [530, 612, 705, 792, 900, 1110, 2110, 2240, 2420]) {
      const f = this.road.frameAt(s, {});
      const p = this.site(s, (random() < 0.5 ? -1 : 1) * (f.halfWidth + 9 + random() * 9));
      const yaw = p.yaw + (random() - 0.5) * 0.9;
      const length = 3.5 + random() * 2.5;
      const thick = 0.7 + random() * 0.35;
      if (this.free(p.x, p.z, 8)) this.log(p.x, p.z, yaw, length, thick);
    }
    for (let k = 0; k < 14; k++) {
      const s = k < 10 ? 480 + random() * 780 : 2050 + random() * 450;
      const f = this.road.frameAt(s, {});
      const p = this.site(s, (random() < 0.5 ? -1 : 1) * (f.halfWidth + 7 + random() * 16));
      const size = 0.9 + random() * 0.4;
      const tall = 0.45 + random() * 0.35;
      if (!this.free(p.x, p.z, 6)) continue;
      this.put('cyl', { x: p.x, y: this.heightAt(p.x, p.z) - 0.05, z: p.z, sx: size, sy: tall, sz: size, color: k % 3 ? COLOR.bark : COLOR.timber });
      this.solid(p.x, p.z, size * 0.55);
    }
    const marks = this.pixel.marks;
    this.camp(marks['esses b.from'] + 37);
    this.deerGlade(marks['castle road.from'] + 90);
    this.stoneCircle(marks['meadow climb.from'] + 58);
  }

  signpost(s, side) {
    const random = this.random;
    const p = this.site(s, side * (this.road.frameAt(s, {}).halfWidth + 3));
    const y = this.heightAt(p.x, p.z);
    this.put('box', { x: p.x, y: y - 0.2, z: p.z, yaw: p.yaw, sx: 0.24, sy: 2.9, sz: 0.24, color: COLOR.timber });
    const boards = 2 + Math.floor(random() * 2);
    for (let i = 0; i < boards; i++) {
      const dir = i % 2 ? 1 : -1;
      const yaw = p.yaw + dir * (0.3 + random() * 0.5);
      const q = this.local(p.x, p.z, yaw, dir * 0.65, 0);
      this.put('box', { x: q.x, y: y + 2.3 - i * 0.48, z: q.z, yaw, sx: 1.4, sy: 0.32, sz: 0.1, color: i ? COLOR.plank : COLOR.cream });
    }
    this.solid(p.x, p.z, 0.3);
  }

  /** A fallen log with a moss strip and a toadstool or two; a row of small circles along it collides. */
  log(x, z, yaw, length, thick) {
    const random = this.random;
    const y = this.heightAt(x, z) + thick * 0.4;
    // A drum rolled onto its side runs from its anchor toward local -x.
    const end = this.local(x, z, yaw, length / 2, 0);
    this.put('cyl', { x: end.x, y, z: end.z, yaw, rz: Math.PI / 2, sx: thick, sy: length, sz: thick, color: COLOR.bark });
    const moss = this.local(x, z, yaw, -length * 0.1, 0);
    this.put('box', { x: moss.x, y: y + thick * 0.3, z: moss.z, yaw, sx: length * 0.45, sy: 0.2, sz: thick * 0.55, color: COLOR.leaves[1] });
    for (let k = 0; k < 2; k++) {
      const q = this.local(x, z, yaw, (random() - 0.5) * length, (random() < 0.5 ? -1 : 1) * (thick * 0.5 + 0.35));
      this.toadstool(q.x, q.z, 0.35 + random() * 0.2, k ? COLOR.toadstool : COLOR.caps[2], random());
    }
    const n = Math.ceil(length / 1.6);
    for (let k = 0; k < n; k++) {
      const q = this.local(x, z, yaw, -length / 2 + (k + 0.5) * (length / n), 0);
      this.solid(q.x, q.z, thick * 0.55);
    }
  }

  /** A camp off the esses: a fire in a ring of stones, a tent on the far side, log seats and a crate. */
  camp(s) {
    const random = this.random;
    const p = this.spot(s, 18, 12);
    if (!p) return;
    this.clearings.push({ x: p.x, z: p.z, radius: 11 });
    const y = this.heightAt(p.x, p.z);
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2;
      this.put('rock', { x: p.x + Math.cos(a) * 0.95, y: y + 0.08, z: p.z + Math.sin(a) * 0.95, yaw: a, sx: 0.36, sy: 0.26, sz: 0.3, color: COLOR.darkStone });
    }
    for (const a of [0.3, 1.9]) {
      const e = this.local(p.x, p.z, a, 0.7, 0);
      this.put('cyl', { x: e.x, y: y + 0.15, z: e.z, yaw: a, rz: Math.PI / 2, sx: 0.28, sy: 1.4, sz: 0.28, color: COLOR.darkBark });
    }
    this.flame(p.x, y + 0.1, p.z, 1.6);
    this.flame(p.x + 0.25, y + 0.1, p.z - 0.15, 1.1);
    this.flame(p.x - 0.2, y + 0.1, p.z + 0.2, 1.2);
    this.pool(p.x, p.z, 7);
    this.halo(p.x, y + 1.2, p.z, 1.8);
    this.puff(p.x, y + 1.3, p.z, 8);
    this.solid(p.x, p.z, 1.1);
    const t = this.local(p.x, p.z, p.yaw, 1.2, p.side * 4.6);
    const ty = this.heightAt(t.x, t.z);
    this.put('cone', { x: t.x, y: ty - 0.1, z: t.z, sx: 3.8, sy: 3, sz: 3.8, color: COLOR.cream });
    const dx = p.x - t.x, dz = p.z - t.z, dl = Math.hypot(dx, dz);
    this.put('box', { x: t.x + (dx / dl) * 1.45, y: ty, z: t.z + (dz / dl) * 1.45, yaw: Math.atan2(dx, dz), sx: 0.8, sy: 1.3, sz: 0.2, color: COLOR.ink });
    this.solid(t.x, t.z, 2);
    for (const [u, v, turn] of [[2.4, 0, 0], [-2.3, -0.8, 0.4]]) {
      const q = this.local(p.x, p.z, p.yaw, u, v);
      const yaw = p.yaw + Math.PI / 2 + turn;
      const e = this.local(q.x, q.z, yaw, 0.9, 0);
      this.put('cyl', { x: e.x, y: this.heightAt(q.x, q.z) + 0.2, z: e.z, yaw, rz: Math.PI / 2, sx: 0.5, sy: 1.8, sz: 0.5, color: COLOR.bark });
      this.solid(q.x, q.z, 0.6);
    }
    const c = this.local(p.x, p.z, p.yaw, -1.6, p.side * 3);
    this.put('box', { x: c.x, y: this.heightAt(c.x, c.z), z: c.z, yaw: p.yaw + random(), sx: 0.8, sy: 0.7, sz: 0.8, color: COLOR.plank });
    this.solid(c.x, c.z, 0.6);
  }

  /** A clearing in the wood where a small herd of deer grazes among flowers. */
  deerGlade(s) {
    const random = this.random;
    const p = this.spot(s, 40, 30);
    if (!p) return;
    this.clearings.push({ x: p.x, z: p.z, radius: 15 });
    for (let k = 0; k < 5; k++) {
      const x = p.x + (random() - 0.5) * 12, z = p.z + (random() - 0.5) * 12;
      const scale = k === 4 ? 0.7 : 0.9 + random() * 0.25;
      this.decor.deer.push({ x, y: this.heightAt(x, z), z, yaw: random() * 6.28, scale, color: COLOR.deer[k % 3] });
      this.solid(x, z, 0.8 * scale);
    }
    for (let k = 0; k < 22; k++) this.tuft(p.x + (random() - 0.5) * 26, p.z + (random() - 0.5) * 26, 0.8 + random() * 0.5, COLOR.lime, random());
    for (let k = 0; k < 3; k++) this.flowerPatch(p.x + (random() - 0.5) * 20, p.z + (random() - 0.5) * 20, 4, COLOR.flowers[(k * 2) % 6]);
  }

  /** A ring of standing stones (one fallen) round an altar with two flames, on the descent. */
  stoneCircle(s) {
    const random = this.random;
    const p = this.spot(s, 32, 22);
    if (!p) return;
    this.clearings.push({ x: p.x, z: p.z, radius: 13 });
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2 + random() * 0.15;
      const x = p.x + Math.cos(a) * 8, z = p.z + Math.sin(a) * 8;
      const y = this.heightAt(x, z);
      if (k === 6) {
        this.put('rock', { x, y: y + 0.3, z, yaw: a, sx: 0.8, sy: 0.55, sz: 2.1, color: COLOR.stone });
        continue;
      }
      const tall = 1.8 + random() * 0.9;
      // Broad face along the ring (local z points at the altar).
      this.put('rock', { x, y: y + tall * 0.75, z, yaw: Math.PI / 2 - a, sx: 0.85 + random() * 0.25, sy: tall, sz: 0.55, color: k % 2 ? COLOR.stone : COLOR.paleStone });
      this.solid(x, z, 0.9);
    }
    const y = this.heightAt(p.x, p.z);
    this.put('box', { x: p.x, y: y - 0.1, z: p.z, yaw: p.yaw, sx: 2.4, sy: 1.1, sz: 1.4, color: COLOR.paleStone });
    for (const u of [-0.8, 0.8]) {
      const q = this.local(p.x, p.z, p.yaw, u, 0);
      this.flame(q.x, y + 1, q.z, 1.1);
    }
    this.pool(p.x, p.z, 6);
    this.halo(p.x, y + 1.7, p.z, 1.6);
    this.solid(p.x, p.z, 1.4);
    for (let k = 0; k < 8; k++) this.mote(p.x + (random() - 0.5) * 10, y + 0.5, p.z + (random() - 0.5) * 10, MOTE, 7, 0.12);
    for (let k = 0; k < 5; k++) {
      const a = random() * 6.28;
      this.flowerPatch(p.x + Math.cos(a) * 11, p.z + Math.sin(a) * 11, 4, COLOR.flowers[k % 2], 1.6);
    }
    this.fireflyPatch(p.x, p.z, 10, 12);
  }

  // ------------------------------------------------------------------ forest

  /** Trees change colour by patches (pixelcore: variation by patches, never per pixel): mostly greens, here an
   *  autumn copse, there a lime one, now and then pink blossom. */
  leafColor(x, z, r) {
    const h = patchHash(x, z, 70);
    if (h < 0.16) return COLOR.autumn[Math.floor(r * COLOR.autumn.length)];
    if (h < 0.3) return r < 0.6 ? COLOR.lime : COLOR.leaves[1];
    if (h > 0.93) return r < 0.7 ? COLOR.blossom[0] : COLOR.leaves[0];
    return COLOR.leaves[Math.floor(r * COLOR.leaves.length)];
  }

  buildForest() {
    const random = this.random;
    const grid = this.world.grid;
    const trunks = [];
    const canopies = [];
    const pines = [];
    const bushes = [];
    const leafMote = { [COLOR.autumn[0]]: 3, [COLOR.autumn[1]]: 2, [COLOR.autumn[2]]: 3, [COLOR.autumn[3]]: 2, [COLOR.blossom[0]]: 6, [COLOR.lime]: 0 };
    let leaves = 0;
    const plant = (x, z, scale) => {
      const y = this.heightAt(x, z) - 0.2;
      const gap = this.gap(x, z);
      trunks.push({ x, y, z, scale, yaw: patchHash(x, z, 2) * 6.28 });
      if (random() < 0.45) {
        pines.push({ x, y: y + 2 * scale, z, yaw: random() * 6.28, scale: scale * (0.9 + random() * 0.4), color: COLOR.pine[Math.floor(random() * 2)] });
      } else {
        const k = scale * (0.9 + random() * 0.3);
        const tall = random() < 0.3 ? 1.35 : 1;
        const color = this.leafColor(x, z, random());
        canopies.push({ x, y: y + 3.6 * scale, z, yaw: random() * 6.28, sx: k, sy: k * tall, sz: k, color });
        // Leaves fall from canopies near the road.
        if (gap < 40 && leaves < 260) {
          leaves++;
          this.mote(x, y + 3.6 * scale + 1.6 * tall, z, LEAF, leafMote[color] ?? 1, 0.16);
        }
      }
      if (gap < 55) this.solid(x, z, 0.35 * scale + 0.15);
    };
    // Along the lap: dense in the forest stretch, thinner elsewhere; clumps of 2-4 so the verge reads in groups.
    const forest = this.pixel.forest;
    for (let s = 20; s < this.road.length - 10; s += 16) {
      const dense = s > forest.from - 60 && s < forest.to + 120 ? 1 : 0.55;
      for (const side of [-1, 1]) {
        if (random() > dense) continue;
        const f = this.road.frameAt(s, {});
        const lateral = side * (f.halfWidth + 10 + random() * 28);
        const cx = f.x + f.rx * lateral;
        const cz = f.z + f.rz * lateral;
        const clump = 2 + Math.floor(random() * 3);
        for (let k = 0; k < clump; k++) {
          const x = cx + (random() - 0.5) * 12;
          const z = cz + (random() - 0.5) * 12;
          if (!this.free(x, z, 7)) continue;
          plant(x, z, 0.8 + random() * 0.7);
        }
        if (random() < 0.6) {
          const x = cx + (random() - 0.5) * 8 - f.rx * side * 4;
          const z = cz + (random() - 0.5) * 8 - f.rz * side * 4;
          const scale = 0.8 + random() * 0.8;
          const color = patchHash(x, z, 70) < 0.16 ? COLOR.autumn[0] : COLOR.leaves[Math.floor(random() * 3)];
          if (this.free(x, z, 3)) bushes.push({ x, y: this.heightAt(x, z), z, yaw: random() * 6.28, scale, color });
        }
        if (random() < 0.15) {
          const x = cx + (random() - 0.5) * 10;
          const z = cz + (random() - 0.5) * 10;
          if (this.free(x, z, 4)) {
            const scale = 1 + random() * 1.8;
            this.put('rock', { x, y: this.heightAt(x, z), z, yaw: random() * 6.28, sx: scale * 1.3, sy: scale * 0.8, sz: scale, color: random() < 0.5 ? COLOR.darkStone : COLOR.stone });
            if (this.gap(x, z) < 55) this.solid(x, z, scale);
          }
        }
      }
    }
    // The wild wood beyond: scattered across the map, thinning on the castle hill. A fixed count at every quality:
    // trees collide, so the layout must not change with the graphics setting.
    const target = 900;
    let placed = 0;
    for (let guard = 0; placed < target && guard < target * 20; guard++) {
      const x = (random() * 2 - 1) * (grid.half - 20);
      const z = (random() * 2 - 1) * (grid.half - 20);
      if (!this.free(x, z, 14)) continue;
      if (Math.hypot(x - this.pixel.castle.x, z - this.pixel.castle.z) < 120 && random() < 0.7) continue;
      plant(x, z, 0.8 + random() * 0.9);
      placed++;
    }
    // The first cottages sit under orchard trees. Keep a view through the arch and leave space for the pasture.
    const grove = createRandom(this.pixel.seed + 112);
    for (const [s, offset, scale, color] of [
      [19, -20, 1.72, COLOR.leaves[1]], [37, -28, 1.93, COLOR.leaves[0]], [43, -29, 1.33, COLOR.lime],
      [18, 19.5, 1.48, COLOR.leaves[0]], [42, 29, 2.05, COLOR.leaves[1]], [61, 15, 1.25, COLOR.autumn[1]],
    ]) {
      const { x, z } = this.site(s, offset);
      const y = this.heightAt(x, z) - 0.2;
      const yaw = grove() * 6.28;
      trunks.push({ x, y, z, yaw, scale });
      canopies.push({ x, y: y + 3.6 * scale, z, yaw, sx: scale * 1.17, sy: scale, sz: scale * 1.17, color });
      this.solid(x, z, 0.35 * scale + 0.15);
    }
    // Low hedges beside the cottages and ferns at the forest edge, in small broken groups.
    for (const [from, to] of [[14, this.pixel.village.to], [forest.from, forest.to]]) {
      for (let s = from; s < to; s += 7 + grove() * 7) {
        for (const side of [-1, 1]) {
          if (s > 35 && grove() > 0.56) continue;
          const at = this.site(s, side * (8.8 + grove() * 3.9));
          const color = COLOR.leaves[Math.floor(grove() * 3)];
          for (let k = 0; k < 3; k++) {
            const { x, z } = this.local(at.x, at.z, at.yaw, 1.2 * k, grove() * 0.8);
            if (this.free(x, z, 3)) bushes.push({ x, y: this.heightAt(x, z), z, yaw: grove() * 6.28, scale: 0.45 + grove() * 0.56, color });
          }
        }
      }
    }
    this.instance(trunkGeometry(), this.toon(COLOR.bark, { vertexColors: true }), trunks, { name: 'trunks' });
    const oak = this.track(foliageMap(false)), fir = this.track(foliageMap(true));
    const foliage = (map) => this.toon(new THREE.Color(1.95, 1.78, 1.72),
      { map, alphaTest: 0.43, side: THREE.DoubleSide }, shadeCrown);
    this.instance(crownGeometry('oak', this.windLow), foliage(oak), canopies, { name: 'canopies', wind: { kind: WIND.canopy, h: 4 } });
    this.instance(crownGeometry('pine', this.windLow), foliage(fir), pines, { name: 'pines', wind: { kind: WIND.pine, h: 7 } });
    this.instance(crownGeometry('bush', this.windLow), foliage(oak), bushes, { name: 'bushes', wind: { kind: WIND.bush, h: 1.6 } });
  }

  // ------------------------------------------------------------------ meadows: tufts and flowers along the lap

  /** Grass colour by patches: dry gold here, lime there, mostly green. */
  grassColor(x, z, r) {
    const h = patchHash(x, z, 45);
    if (h < 0.18) return r < 0.5 ? COLOR.hay : COLOR.lime;
    if (h < 0.45) return r < 0.5 ? COLOR.lime : COLOR.leaves[1];
    return r < 0.5 ? COLOR.leaves[1] : COLOR.leaves[0];
  }

  buildMeadows() {
    const random = this.random;
    // Short raised margins pick out the road edge at speed. Their own seed keeps the existing meadows intact.
    const verge = createRandom(this.pixel.seed + 113);
    for (let s = 4; s < this.road.length; s += 6 + verge() * 18) {
      const side = verge() > 0.5 ? 1 : -1;
      const edge = this.road.frameAt(s, {});
      const color = this.grassColor(edge.x, edge.z, verge());
      for (let k = 0; k < 3; k++) {
        const { x, z } = this.site(s + k * 0.7, side * (edge.halfWidth + 1.4 + verge() * 1.6));
        if (this.free(x, z, 1.3)) this.tuft(x, z, 0.45 + verge() * 0.44, color, verge(), 0.72);
      }
    }
    // Patches of tufts along both verges (calm gaps between), now and then a patch of flowers among them. The car's
    // wake bends them as it passes.
    for (let s = 4; s < this.road.length - 8; s += 12) {
      for (const side of [-1, 1]) {
        if (random() < 0.5) continue;
        const f = this.road.frameAt(s, {});
        const lateral = side * (f.halfWidth + 2.5 + random() * 10);
        const cx = f.x + f.rx * lateral;
        const cz = f.z + f.rz * lateral;
        const color = this.grassColor(cx, cz, random());
        const n = 3 + Math.floor(random() * 6);
        for (let k = 0; k < n; k++) {
          const x = cx + (random() - 0.5) * 6;
          const z = cz + (random() - 0.5) * 6;
          const scale = 0.8 + random() * 0.6;
          if (this.free(x, z, 1.2)) this.tuft(x, z, scale, color, random());
        }
        if (random() < 0.25) this.flowerPatch(cx + (random() - 0.5) * 4, cz + (random() - 0.5) * 4, 3 + Math.floor(random() * 4), COLOR.flowers[Math.floor(random() * COLOR.flowers.length)]);
      }
    }
    // Wildflower meadows on the open slopes of the home bend and the meadow climb.
    const marks = this.pixel.marks;
    for (let s = marks['home bend.from']; s < marks['meadow climb']; s += 22) {
      const p = this.site(s, (random() < 0.5 ? -1 : 1) * (this.road.frameAt(s, {}).halfWidth + 14 + random() * 26));
      if (!this.free(p.x, p.z, 10)) continue;
      const color = COLOR.flowers[Math.floor(random() * COLOR.flowers.length)];
      this.flowerPatch(p.x, p.z, 4 + Math.floor(random() * 4), color, 3.5);
      for (let k = 0; k < 6; k++) {
        const x = p.x + (random() - 0.5) * 9, z = p.z + (random() - 0.5) * 9;
        if (this.free(x, z, 1.2)) this.tuft(x, z, 0.8 + random() * 0.5, COLOR.leaves[k % 2], random());
      }
    }
  }

  // ------------------------------------------------------------------ drawing it all

  /** One instanced mesh per shape for everything collected, one per wind kind for what sways, and the life. */
  buildStatics() {
    const P = this.parts;
    const D = this.decor;
    const unitBox = () => new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    this.instance(unitBox(), this.toon(0xffffff), P.box, { name: 'blocks' });
    this.instance(unitBox(), this.toon(0xffffff, { map: this.track(plasterTile()) }), P.house, { name: 'cottages' });
    this.instance(unitBox(), this.toon(0xffffff, { map: this.track(gateStone()) }), P.pillar, { name: 'stonework' });
    this.instance(unitBox(), this.track(new THREE.MeshBasicMaterial({ map: this.track(gateSign()) })), P.sign, { name: 'crown' });
    this.instance(faceted(new THREE.CylinderGeometry(0.43, 0.5, 1, 8).translate(0, 0.5, 0)), this.toon(0xffffff), P.cyl, { name: 'drums' });
    this.instance(faceted(new THREE.ConeGeometry(0.5, 1, 8).translate(0, 0.5, 0)), this.toon(0xffffff), P.cone, { name: 'cones' });
    this.instance(faceted(gable(1, 1, 1)), this.toon(0xffffff, { map: this.track(shingles()) }), P.gable, { name: 'gables' });
    this.instance(faceted(new THREE.DodecahedronGeometry(1, 0)), this.toon(0xffffff), P.rock, { name: 'rocks' });
    this.instance(unitBox(), this.windowMaterial, P.pane, { cast: false, name: 'panes' });

    // Flames: a new shape and a step along the fire ramp eight times a second, per flame. Only these pixels
    // flicker; the light they cast (the glow pools) stays steady.
    const hot = [0xfff4b0, 0xffd860, 0xff7a48, 0xf03a2a].map((hex) => new THREE.Color(hex).multiplyScalar(1.5));
    const flames = this.track(new THREE.ShaderMaterial({
      uniforms: { uTime: this.life.uTime, uHot: { value: hot } },
      vertexShader: `uniform float uTime; uniform vec3 uHot[4]; varying vec3 vColor;
        ${HASH_GLSL}
        void main() {
          vec3 b = instanceMatrix[3].xyz;
          float h = pixelHash(b.xz + b.y);
          float r = pixelHash(vec2(floor(uTime * 8.0 + h * 5.0), h * 31.0));
          vec3 p = position;
          p.y *= 0.7 + 0.6 * r;
          p.x += (fract(r * 7.0) - 0.5) * 0.5 * p.y;
          int i = int(min(3.0, floor(position.y / 1.6 * 2.99 + step(0.6, r))));
          vColor = uHot[i];
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `varying vec3 vColor; void main() { gl_FragColor = vec4(vColor, ${EMISSIVE_ALPHA.toFixed(1)}); }`, // a light source: it glows
    }));
    this.instance(new THREE.OctahedronGeometry(0.5, 0).scale(0.8, 1.6, 0.8).translate(0, 0.8, 0), flames, P.flame, { cast: false, receive: false, name: 'flames' });

    // What sways: one material per wind kind.
    this.instance(tuftGeometry(), this.toon(0xffffff, { side: THREE.DoubleSide, vertexColors: true }),
      this.thin(D.tufts), { cast: false, name: 'tufts', wind: { kind: WIND.tuft, h: 1 } });
    this.instance(flowersGeometry(), this.toon(0xffffff), this.thin(D.flowers), { cast: false, name: 'flowers', wind: { kind: WIND.flowers, h: 0.6 } });
    this.instance(new THREE.PlaneGeometry(3, 1.6, 6, 1).translate(1.5, 0, 0), this.toon(0xffffff, { side: THREE.DoubleSide }), D.pennants,
      { cast: false, name: 'pennants', wind: { kind: WIND.flag, h: 1.6 } });
    this.instance(new THREE.PlaneGeometry(1, 1, 2, 3).translate(0, -0.5, 0), this.toon(0xffffff, { side: THREE.DoubleSide }), D.banners,
      { cast: false, name: 'banners', wind: { kind: WIND.banner, h: 1 } });

    // Mushroom caps glow in their own colour, pulsing gently in held steps, each on its own beat.
    const caps = emissive(this.toon(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0 }, (shader) => {
      shader.uniforms.uLife = this.life.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uLife;\nvarying float vPulse;\n${HASH_GLSL}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
            float pulseSeed = pixelHash(instanceMatrix[3].xz);
          #else
            float pulseSeed = 0.0;
          #endif
          float pulseStep = floor(fract(uLife * 0.3 + pulseSeed) * 6.0) / 6.0;
          vPulse = 0.7 + 0.5 * (1.0 - abs(2.0 * pulseStep - 1.0));`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vPulse;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vColor.rgb * vPulse;');
    }));
    caps.customProgramCacheKey = () => 'pixel-glow';
    this.mushrooms.push(caps);
    this.instance(faceted(new THREE.SphereGeometry(0.8, 7, 3, 0, Math.PI * 2, 0, Math.PI / 2)), caps, D.caps, { name: 'caps', wind: { kind: WIND.mushroom, h: 1.6 } });

    // Grazers: the head (weighted by aHead) dips to graze, nibbles, lifts and looks about, in held steps.
    const grazer = this.toon(0xffffff, { vertexColors: true }, (shader) => {
      shader.uniforms.uLife = this.life.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec4 aHead;
          uniform float uLife;
          ${HASH_GLSL}
          mat3 grazePose() {
            #ifdef USE_INSTANCING
              float h = pixelHash(instanceMatrix[3].xz);
            #else
              float h = 0.0;
            #endif
            float t = floor(uLife * 4.0) / 4.0;
            float c = fract(t / (7.0 + 4.0 * h) + h);
            float graze = step(c, 0.55);
            float on = step(0.001, aHead.w);
            float pitch = (graze * aHead.w + graze * step(0.5, fract(t * 1.5 + h)) * 0.12) * on;
            float turn = (1.0 - graze) * (step(0.7, c) - 2.0 * step(0.85, c)) * 0.55 * on;
            float cp = cos(pitch), sp = sin(pitch), ct = cos(turn), st = sin(turn);
            return mat3(ct, 0.0, -st, 0.0, 1.0, 0.0, st, 0.0, ct) * mat3(1.0, 0.0, 0.0, 0.0, cp, sp, 0.0, -sp, cp);
          }`)
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nmat3 grazeM = grazePose();\nobjectNormal = grazeM * objectNormal;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = aHead.xyz + grazeM * (transformed - aHead.xyz);');
    });
    grazer.customProgramCacheKey = () => 'pixel-grazer';
    this.instance(sheepGeometry(), grazer, D.sheep, { name: 'sheep' });
    this.instance(deerGeometry(), grazer, D.deer, { name: 'deer' });

    if (this.sails) {
      const s = this.sails;
      s.mesh = this.instance(sailsGeometry(), this.toon(0xffffff, { vertexColors: true }), [{ x: s.hub.x, y: s.hub.y, z: s.hub.z, yaw: s.yaw }], { name: 'sails' });
    }

    // Rings spreading on the water in six held stops.
    this.rippleMaterial = this.track(new THREE.ShaderMaterial({
      uniforms: { uTime: this.life.uTime, uShade: this.waterUniforms.uShade, uFoam: { value: new THREE.Color(COLOR.foam) }, uPale: { value: new THREE.Color(0x7cc0e0) } },
      vertexShader: `uniform float uTime; varying float vAge;
        ${HASH_GLSL}
        void main() {
          vec3 b = instanceMatrix[3].xyz;
          float h = pixelHash(b.xz);
          vAge = floor(fract(uTime * (0.3 + 0.25 * h) + h) * 6.0) / 6.0;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position * (0.25 + vAge), 1.0);
        }`,
      fragmentShader: `uniform vec3 uFoam; uniform vec3 uPale; uniform float uShade; varying float vAge;
        void main() { if (vAge > 0.7) discard; gl_FragColor = vec4((vAge < 0.35 ? uFoam : uPale) * uShade, 1.0); }`,
    }));
    this.instance(new THREE.RingGeometry(0.82, 1, 16).rotateX(-Math.PI / 2), this.rippleMaterial, D.ripples, { cast: false, receive: false, name: 'ripples' });
  }

  // ------------------------------------------------------------------ far hills (pixelcore depth planes)

  /** One draw for the forest skyline and the two mountain ranges beyond it. */
  buildHills() {
    this.hills = makeHills(this.world.grid.half, this.pixel.seed);
    this.track(this.hills.geometry);
    this.track(this.hills.material);
    this.group.add(this.hills);
  }

  // ------------------------------------------------------------------ life: fireflies, drifting bits, light, birds

  buildLife() {
    const spots = this.fireflySpots;
    // Also the village green and the edge of the wood.
    for (let s = 0; s < this.road.length; s += 40) {
      const p = this.site(s, (s % 80 ? 1 : -1) * 16);
      spots.push(p.x, this.heightAt(p.x, p.z), p.z);
    }
    this.fireflies = new Fireflies(spots, 320);
    this.fireflies.setCount(Math.round(320 * this.density));
    this.fireflies.uniforms.uColor.value.set(0xfff4b0);
    this.fireflies.points.name = 'pixel:fireflies';
    this.group.add(this.fireflies.points);

    // Light pools and halos for the night. GlowDecals' clock is never advanced, so its light holds steady.
    const H = (x, z) => this.heightAt(x, z);
    this.decals = new GlowDecals(Math.max(1, this.glows.length));
    for (const g of this.glows) {
      if (g.halo) {
        this.decals.halo(g.x, g.y, g.z, g.r);
        continue;
      }
      const e = 1.5, hx = H(g.x + e, g.z) - H(g.x - e, g.z), hz = H(g.x, g.z + e) - H(g.x, g.z - e);
      this.decals.pool(g.x, g.y + 0.16, g.z, g.r, -hx / (2 * e), 1, -hz / (2 * e));
    }
    this.decals.finish();
    this.decals.mesh.name = 'pixel:glow';
    this.group.add(this.decals.mesh);
    // Pixel art lights in flat steps (shared nightFx shaders, so patched here, not for PaperRazzi): pools and halos
    // in quarter rings; fireflies as whole-pixel squares that blink on and off rather than soft growing sprites.
    const decal = this.decals.material, fly = this.fireflies.material;
    decal.fragmentShader = decal.fragmentShader.replace('vec3 c = mix(', 'a = floor(a * 4.0 + 0.5) / 4.0;\n          vec3 c = mix(');
    fly.vertexShader = fly.vertexShader.replace('clamp(uScale * 0.16 / max(d, 0.5), 1.5, 9.0)', 'floor(clamp(uScale * 0.08 / max(d, 0.5), 1.0, 4.0) + 0.5)');
    fly.fragmentShader = fly.fragmentShader.replace('exp(-r * 3.2) * vA', 'step(0.5, vA)');

    const v = this.site(this.pixel.marks.start + 200, 0);
    this.flocks.push({ x: v.x + 40, z: v.z, R: 70, alt: this.heightAt(v.x, v.z) + 50, speed: 0.07, phase: 1, n: 4 });
    this.birds = new Birds(this.flocks);
    this.birds.uniforms.uColor.value.setHex(0x2b2238);
    this.birds.mesh.name = 'pixel:birds';
    this.group.add(this.birds.mesh);

    this.buildMotes();
  }

  /** Leaves, spray, motes, petals and smoke: one Points draw, every bit a whole-pixel square moving in held steps. */
  buildMotes() {
    const list = this.motes;
    const n = list.length;
    // Shuffled so a lower quality's first share still covers every kind and place.
    const shuffle = createRandom(this.pixel.seed + 7);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(shuffle() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    const position = new Float32Array(n * 3);
    const data = new Float32Array(n * 4);
    list.forEach((m, i) => {
      position.set([m.x, m.y, m.z], i * 3);
      data.set([m.kind, shuffle(), m.color, m.size], i * 4);
    });
    const geometry = this.track(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('aMote', new THREE.BufferAttribute(data, 4));
    geometry.setDrawRange(0, Math.round(n * this.density));
    this.moteUniforms = {
      uTime: this.life.uTime, uWind: this.wind.uWind, uScale: { value: this.artScale },
      uLevel: { value: [1, 1, 1, 1, 1] }, uShade: { value: [1, 1, 1, 1, 1] },
      uColors: { value: MOTE_COLORS.map((hex) => new THREE.Color(hex)) },
    };
    const material = this.track(new THREE.ShaderMaterial({
      uniforms: this.moteUniforms,
      vertexShader: `attribute vec4 aMote; // kind, seed, colour index, size (m)
        uniform float uTime; uniform vec4 uWind; uniform float uScale;
        uniform float uLevel[5]; uniform float uShade[5]; uniform vec3 uColors[${MOTE_COLORS.length}];
        varying vec3 vColor;
        void main() {
          int kind = int(aMote.x + 0.5);
          float seed = aMote.y;
          float t = floor(uTime * 8.0) / 8.0;
          vec2 wind = uWind.xy * uWind.z;
          vec3 p = position;
          float size = aMote.w;
          float a;
          if (kind == ${LEAF}) {          // drops from its canopy, swinging, and starts again
            a = fract(t / (5.0 + 3.0 * seed) + seed * 7.0);
            p.y -= a * 5.5;
            p.xz += wind * a * 3.0 + vec2(sin(a * 11.0 + seed * 20.0), cos(a * 7.0 + seed * 13.0)) * 0.7;
          } else if (kind == ${SPRAY}) {  // billows up and out of the plunge
            a = fract(t / (1.8 + seed) + seed * 5.0);
            p.xz += vec2(cos(seed * 40.0), sin(seed * 40.0)) * a * 3.2 + wind * a * 2.5;
            p.y += a * 3.0;
            size *= 0.6 + a;
          } else if (kind == ${MOTE}) {   // rises slowly, wandering
            a = fract(t / (6.0 + 4.0 * seed) + seed * 3.0);
            p.y += 0.3 + a * 3.5;
            p.xz += vec2(sin(t * 0.8 + seed * 30.0), cos(t * 0.6 + seed * 17.0)) * 0.9;
          } else if (kind == ${PETAL}) {  // carried downwind, slowly sinking
            a = fract(t / (8.0 + 4.0 * seed) + seed * 9.0);
            p.xz += wind * a * 14.0 + vec2(sin(a * 9.0 + seed * 9.0), cos(a * 6.0 + seed * 5.0)) * 0.8;
            p.y += 2.2 - a * 2.0 + sin(a * 12.0 + seed) * 0.3;
          } else {                        // smoke: rises, leans downwind and swells
            a = fract(t / (3.5 + 2.0 * seed) + seed * 11.0);
            p.xz += wind * a * 5.0 + vec2(sin(seed * 30.0), cos(seed * 30.0)) * a * 0.6;
            p.y += a * 6.0;
            size *= 0.6 + a * 1.6;
          }
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float d = -mv.z;
          bool show = fract(seed * 13.7) < uLevel[kind] && a < 0.9 && d > 1.5 && d < 110.0;
          vColor = uColors[int(aMote.z + 0.5)] * uShade[kind];
          gl_PointSize = show ? clamp(floor(size * uScale / d + 0.5), 2.0, 5.0) : 0.0; // pixelcore: marks 2 px or more
          gl_Position = show ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: 'varying vec3 vColor; void main() { gl_FragColor = vec4(vColor, 1.0); }',
    }));
    this.motePoints = new THREE.Points(geometry, material);
    this.motePoints.name = 'pixel:motes';
    this.motePoints.frustumCulled = false;
    this.group.add(this.motePoints);
  }

  // ------------------------------------------------------------------ light beams and rain (the reference moods)

  /**
   * Shafts of light slanting down through the wood and the glade toward the look's sun (or moon): soft additive
   * cards that turn about their own axis to face the camera, so the snap steps them into the bright bands pixel
   * art draws for light falling through a window or a canopy. Their faint outer band is a 50 % checker, as in the
   * reference shafts: uniform, so it never crawls, and the join keeps it (its pixels link on the diagonals).
   */
  buildBeams() {
    const random = createRandom(this.pixel.seed + 23);
    const spots = [];
    const { forest, glade } = this.pixel;
    for (const [from, to, every] of [[forest.from - 60, forest.to + 120, 26], [glade.from, glade.to, 22], [this.pixel.village.from, this.pixel.village.to, 70]]) {
      for (let s = from; s < to; s += every * (0.7 + random() * 0.6)) {
        const p = this.site(s, (random() < 0.5 ? -1 : 1) * (7 + random() * 20));
        spots.push(p.x, this.heightAt(p.x, p.z), p.z, 22 + random() * 14, 1.6 + random() * 2.4);
      }
    }
    const geometry = this.track(new THREE.InstancedBufferGeometry());
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3));
    geometry.setIndex([0, 1, 2, 2, 1, 3]);
    const records = new THREE.InstancedInterleavedBuffer(new Float32Array(spots), 5);
    geometry.setAttribute('aBeam', new THREE.InterleavedBufferAttribute(records, 4, 0)); // foot xyz, length
    geometry.setAttribute('aBeamW', new THREE.InterleavedBufferAttribute(records, 1, 4)); // width
    geometry.instanceCount = spots.length / 5;
    this.beamUniforms = { uSun: { value: new THREE.Vector3(0, 1, 0) }, uColor: { value: new THREE.Color() }, uLevel: { value: 0 } };
    const material = this.track(new THREE.ShaderMaterial({
      uniforms: this.beamUniforms,
      vertexShader: `attribute vec4 aBeam; attribute float aBeamW; uniform vec3 uSun; varying vec2 vUv;
        void main() {
          vec3 foot = aBeam.xyz;
          vec3 side = normalize(cross(uSun, cameraPosition - foot));
          vec3 p = foot + uSun * (position.y * aBeam.w) + side * position.x * aBeamW;
          vUv = position.xy + vec2(0.5, 0.0);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `uniform vec3 uColor; uniform float uLevel; varying vec2 vUv;
        void main() {
          float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
          float along = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
          float b = across * across * along * 3.0;
          ivec2 px = ivec2(gl_FragCoord.xy);
          float checker = float((px.x + px.y) & 1);
          // flat bands: none, the checker, a half band, the core
          float level = b < 0.6 ? 0.0 : b < 1.4 ? 0.5 * checker : b < 2.2 ? 0.5 : 1.0;
          gl_FragColor = vec4(uColor * level * uLevel, 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.beams = new THREE.Mesh(geometry, material);
    this.beams.name = 'pixel:beams';
    this.beams.frustumCulled = false;
    this.beams.renderOrder = 2;
    this.group.add(this.beams);
  }

  /** Night rain: one line draw of thin streaks round the camera (one art pixel wide in PixelPass's frame), slanting on
   *  the wind, short and only a little lighter than what is behind them, as in the reference pieces. */
  buildRain() {
    const random = createRandom(this.pixel.seed + 31);
    const count = Math.round(1800 * Math.max(0.4, this.density));
    const position = new Float32Array(count * 6);
    const drop = new Float32Array(count * 4); // per vertex: the drop's top, its speed
    for (let i = 0; i < count; i++) {
      const x = (random() - 0.5) * 90, y = random() * 40, z = (random() - 0.5) * 90, len = 0.28 + random() * 0.16;
      position.set([x, y, z, x - len * 0.35, y - len, z], i * 6); // along its fall: down and toward -x
      const speed = 16 + random() * 10;
      drop.set([y, speed, y, speed], i * 4);
    }
    const geometry = this.track(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('aDrop', new THREE.BufferAttribute(drop, 2));
    this.rainUniforms = { uTime: this.life.uTime, uLevel: { value: 0 } };
    const material = this.track(new THREE.ShaderMaterial({
      uniforms: this.rainUniforms,
      vertexShader: `attribute vec2 aDrop; uniform float uTime; varying float vFade;
        void main() {
          vec3 p = position;
          // Both ends wrap together (the drop's top sets the cycle), so a streak never stretches across the wrap.
          float fall = mod(aDrop.x - uTime * aDrop.y, 40.0);
          p.y += fall - 8.0 - aDrop.x;
          p.x += fall * 0.35;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vFade = step(11.0, -mv.z) * step(-mv.z, 45.0); // none near the lens: short streaks, not bars; one flat tone
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `uniform float uLevel; varying float vFade;
        void main() { gl_FragColor = vec4(vec3(0.3, 0.36, 0.55) * vFade * uLevel, 1.0); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.rain = new THREE.LineSegments(geometry, material);
    this.rain.name = 'pixel:rain';
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    this.group.add(this.rain);
  }

  /** Lamp light falling as a cone under each lantern after dark (the reference street lamp): a camera-facing trapezoid
   *  from the glass to the ground, stepped from the lamp down, its faint rim a 50 % checker like the shafts'. */
  buildCones() {
    const spots = [];
    // lantern() lights its glass with a 1.2 m halo, 4 m over the ground.
    for (const g of this.glows) if (g.halo && g.r === 1.2) spots.push(g.x, g.y, g.z, 4);
    const geometry = this.track(new THREE.InstancedBufferGeometry());
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3));
    geometry.setIndex([0, 1, 2, 2, 1, 3]);
    geometry.setAttribute('aCone', new THREE.InstancedBufferAttribute(new Float32Array(spots), 4)); // glass xyz, height
    geometry.instanceCount = spots.length / 4;
    this.coneUniforms = { uColor: { value: new THREE.Color(0xffb257) }, uLevel: { value: 0 } };
    const material = this.track(new THREE.ShaderMaterial({
      uniforms: this.coneUniforms,
      vertexShader: `attribute vec4 aCone; varying vec2 vUv;
        void main() {
          vec3 glass = aCone.xyz;
          vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), cameraPosition - glass));
          float t = 1.0 - position.y; // 0 at the glass, 1 on the ground
          vUv = vec2(position.x + 0.5, t);
          gl_Position = projectionMatrix * viewMatrix * vec4(glass - vec3(0.0, t * aCone.w, 0.0) + side * position.x * mix(0.8, 4.6, t), 1.0);
        }`,
      fragmentShader: `uniform vec3 uColor; uniform float uLevel; varying vec2 vUv;
        void main() {
          float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
          float b = (0.45 + 0.55 * across) * (1.0 - 0.7 * vUv.y) * 3.0;
          ivec2 px = ivec2(gl_FragCoord.xy);
          float level = b < 0.9 ? 0.0 : b < 1.4 ? 0.5 * float((px.x + px.y) & 1) : b < 2.1 ? 0.5 : 1.0;
          gl_FragColor = vec4(uColor * level * uLevel, 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.cones = new THREE.Mesh(geometry, material);
    this.cones.name = 'pixel:cones';
    this.cones.frustumCulled = false;
    this.cones.renderOrder = 2;
    this.cones.visible = false;
    this.group.add(this.cones);
  }

  // ------------------------------------------------------------------ looks and life

  /** 'day' | 'sunset' | 'night' (dawn shows as dusk); instant, as pixel art cuts. */
  setTimeOfDay(name) {
    const key = name === 'night' ? 'night' : name === 'sunset' || name === 'dawn' ? 'sunset' : 'day';
    const look = LOOKS[key];
    const preset = resolveAtmospherePreset(key, 'pixel');
    this.windowMaterial.color.setHex(look.window);
    for (const material of this.mushrooms) material.emissiveIntensity = look.mushroom;
    paintHills(this.hills, key, preset);
    this.fireflies.setLevel(look.fireflies);
    this.decals.setLevel(look.glow);
    this.birds.setVisible(look.birds);
    this.waterUniforms.uShade.value = look.water;
    for (let i = 0; i < 5; i++) {
      this.moteUniforms.uLevel.value[i] = look.motes[i];
      this.moteUniforms.uShade.value[i] = look.light[i];
    }
    const a = (preset.azimuth * Math.PI) / 180, e = (preset.lightElevation * Math.PI) / 180;
    this.beamUniforms.uSun.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
    this.beamUniforms.uColor.value.setHex(look.beam);
    this.beamUniforms.uLevel.value = look.beams;
    this.rainUniforms.uLevel.value = look.rain;
    this.coneUniforms.uLevel.value = look.cones;
    this.cones.visible = look.cones > 0 && this.cones.geometry.instanceCount > 0;
    this.rain.visible = look.rain > 0;
    const wind = WIND_LOOKS[key];
    this.wind.uWind.value.z = wind.strength;
    this.wind.uWind.value.w = wind.gust;
  }

  update(cameraPosition, dt = 0, night = false, carPosition = null, camera = null) {
    this.time += dt;
    const step = Math.floor(this.time * STEP_FPS) / STEP_FPS;
    const dir = windDir(step, this.windAt);
    this.wind.uWTime.value = step;
    this.wind.uWind.value.x = dir.x;
    this.wind.uWind.value.y = dir.z;
    if (carPosition && dt > 0) {
      const last = this.lastCar || (this.lastCar = carPosition.clone());
      const speed = Math.min(80, last.distanceTo(carPosition) / dt);
      last.copy(carPosition);
      this.trail.update(dt, carPosition.x, carPosition.z, speed);
    }
    this.waterUniforms.uTime.value = this.time;
    this.life.uTime.value = this.time;
    if (this.rain.visible && cameraPosition) this.rain.position.set(cameraPosition.x, cameraPosition.y, cameraPosition.z);
    this.fireflies.uniforms.uTime.value = step;
    this.birds.uniforms.uTime.value = step;
    // The sails turn a notch at a time.
    const sails = this.sails;
    if (sails?.mesh) {
      const notch = Math.floor(this.time * 6);
      if (notch !== sails.step) {
        sails.step = notch;
        scratchQuaternion.setFromEuler(scratchEuler.set(0, sails.yaw, -notch * 0.12, 'YXZ'));
        sails.mesh.setMatrixAt(0, scratchMatrix.compose(sails.hub, scratchQuaternion, scratchScale.set(1, 1, 1)));
        sails.mesh.instanceMatrix.needsUpdate = true;
      }
    }
    // The art target follows the drawing buffer exactly.
    if (camera && this.renderer) {
      const h = this.renderer.domElement.height;
      this.artScale = h / (2 * Math.tan((camera.fov * Math.PI) / 360));
      this.fireflies.uniforms.uScale.value = this.artScale;
      this.moteUniforms.uScale.value = this.artScale;
    }
  }

  dispose() {
    for (const resource of this.disposables) resource.dispose?.();
    this.fireflies?.dispose();
    this.decals?.dispose();
    this.birds?.dispose();
    this.group.removeFromParent();
  }
}
