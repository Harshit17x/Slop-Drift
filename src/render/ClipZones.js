// Clipping zones for the procedural mountain roads: glowing posts on the outside of the tightest
// corners. A drift that passes the apex pays a bonus, the same rule as Fujimi's authored zones.

import * as THREE from 'three';

const IDLE = new THREE.Color(0x35e6ff);
const HIT = new THREE.Color(0xf2b01e);
export const CLIP_BONUS = 250;
const POSTS = 3;

/**
 * The `count` tightest corners of a road (radius under 55 m), at least `gap` metres apart.
 * Each zone sits on the centreline at the apex; `side` is +1 when the outside edge is the road's right.
 */
export function findApexes(road, count = 8, gap = 90) {
  const order = [...road.curvature.keys()].filter((i) => Math.abs(road.curvature[i]) > 1 / 55)
    .sort((a, b) => Math.abs(road.curvature[b]) - Math.abs(road.curvature[a]));
  const picked = [];
  const along = (a, b) => {
    const d = Math.abs(a - b) * road.spacing;
    return road.closed ? Math.min(d, road.length - d) : d;
  };
  for (const i of order) {
    if (picked.length >= count) break;
    if (picked.every((j) => along(i, j) >= gap)) picked.push(i);
  }
  // Positive curvature turns right, so the outside is the left (-right vector).
  return picked.sort((a, b) => a - b).map((i, n) => ({
    name: `Clip ${n + 1}`, index: i, x: road.px[i], z: road.pz[i], side: road.curvature[i] > 0 ? -1 : 1,
  }));
}

// Four broad arcs on the first Hollow Creek circuit. Surveyed clear of cross streets,
// speed traps and objective markers. The shared 55 m apex threshold stays unchanged.
export function courseZones(road, mapId) {
  if (!road?.curvature) return [];
  if (mapId !== 'hollow' || road.id !== 0) return findApexes(road);
  return [1479, 1964, 2918, 4061].map((s, n) => {
    const index = Math.round(s / road.spacing);
    return { index, name: `Creek ${n + 1}`, x: road.px[index], z: road.pz[index], side: road.curvature[index] > 0 ? -1 : 1 };
  });
}

function gate(road, i) {
  return { x: road.px[i], y: road.py[i], z: road.pz[i], rx: road.rx[i], rz: road.rz[i], halfWidth: road.halfWidth[i] };
}

// One sweep per physical road. The authored Fujimi markers supply their own side.
export class ClipPasses {
  constructor(road, zones) {
    this.road = road;
    this.zones = zones;
    for (const zone of zones) {
      const i = zone.index ?? Math.round(zone.s / road.spacing) % road.count;
      const frame = gate(road, i);
      zone.side ??= Math.sign((zone.x - frame.x) * frame.rx + (zone.z - frame.z) * frame.rz);
      zone.s ??= i * road.spacing;
      zone.gate = frame;
      zone.rearm = road.closed ? gate(road, (i + Math.floor(road.count / 2)) % road.count) : null;
    }
    this.reset();
  }

  reset(respawn = false) {
    this.valid = false;
    if (!respawn) for (const zone of this.zones) {
      zone.armed = true;
      zone.glow = zone.glow > 0 ? Number.EPSILON : 0;
    }
  }

  check(state, drift, session, box, dt = 0.1) {
    const { x, y, z } = state.position;
    const dx = x - this.x, dz = z - this.z;
    const valid = this.valid && dx * dx + dz * dz <= (2 + 1.5 * (state.speed ?? 80) * dt) ** 2;
    this.x = x;
    this.z = z;
    this.valid = true;
    if (!valid || state.airborne || state.upsideDown || state.gear === 'R') return null;
    const dir = session?.roadId === this.road.id && session?.dir === -1 ? -1 : 1;
    for (const zone of this.zones) {
      // A new crossing requires the opposite half of a circuit. Open routes reset on restart.
      const g = zone.armed ? zone.gate : zone.rearm;
      if (!g || Math.abs(x - g.x) > 30 || Math.abs(z - g.z) > 30 || Math.abs(y - g.y) > 3) continue;
      const travel = dir * (dx * g.rz - dz * g.rx);
      const dist = dir * ((x - g.x) * g.rz - (z - g.z) * g.rx);
      if (dist < 0 || dist >= travel || travel <= 0) continue;
      const back = dist / travel;
      const lateral = (x - g.x - dx * back) * g.rx + (z - g.z - dz * back) * g.rz;
      if (Math.abs(lateral) > g.halfWidth) continue;
      if (!zone.armed) {
        zone.armed = true;
        continue;
      }
      zone.armed = false;
      if (!drift?.active || state.impact >= 6) continue;
      // Project the oriented body onto the gate normal. A yawed rear corner
      // can reach an outside post while the vehicle centre stays on asphalt.
      const fx = state.forward?.x ?? g.rz, fz = state.forward?.z ?? -g.rx;
      const extent = 0.5 * ((box?.length ?? 4.3) * Math.abs(fx * g.rx + fz * g.rz)
        + (box?.width ?? 1.8) * Math.abs(fx * g.rz - fz * g.rx));
      const outside = lateral * zone.side;
      const gap = g.halfWidth + 0.7 - outside - extent;
      const precise = outside > 0.25 * g.halfWidth && gap >= -0.2 && gap <= 1.65
        && !(state.scrape > 0.1 || state.impact > 0.1);
      if (precise) zone.glow = 1;
      return { name: zone.name, bonus: precise ? CLIP_BONUS : 50, precise, s: zone.s, roadId: this.road.id };
    }
    return null;
  }
}

export class ClipZones extends ClipPasses {
  constructor(road, mapId) {
    super(road, courseZones(road, mapId));
    this.mesh = null;
    this.color = new THREE.Color();
    if (!this.zones.length) return;
    const geometry = new THREE.CylinderGeometry(0.11, 0.11, 1.3, 6).translate(0, 0.65, 0);
    this.mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial({ toneMapped: false }), this.zones.length * POSTS);
    this.mesh.frustumCulled = false;
    const m = new THREE.Matrix4();
    const step = Math.max(1, Math.round(6 / road.spacing));
    let k = 0;
    for (const zone of this.zones) {
      for (let p = -1; p <= 1; p += 1) {
        const i = road.closed ? (zone.index + p * step + road.count) % road.count : Math.min(road.count - 1, Math.max(0, zone.index + p * step));
        const off = zone.side * (road.halfWidth[i] + 0.7);
        m.makeTranslation(road.px[i] + road.rx[i] * off, road.py[i] + road.bank[i] * off, road.pz[i] + road.rz[i] * off);
        this.mesh.setMatrixAt(k, m);
        this.mesh.setColorAt(k, IDLE);
        k += 1;
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt) {
    if (!this.mesh) return;
    let dirty = false;
    this.zones.forEach((zone, n) => {
      if (zone.glow <= 0) return;
      zone.glow = Math.max(0, zone.glow - dt * 0.6);
      this.color.copy(IDLE).lerp(HIT, Math.min(1, zone.glow * 1.5));
      for (let p = 0; p < POSTS; p += 1) this.mesh.setColorAt(n * POSTS + p, this.color);
      dirty = true;
    });
    if (dirty && this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.mesh?.dispose();
    this.mesh?.geometry?.dispose();
    this.mesh?.material?.dispose();
  }
}
