// "Race through a hand-pressed orchard, over the mill ridge and home under a flock of bluebirds."
import * as THREE from 'three';
import { clay, Clock } from '../vendor/claymation/claykit.js';
import { createRandom } from '../world/noise.js';
import { villageModels } from './clay/village.js';
import { natureModels } from './clay/nature.js';
import { roadsideModels, markRoad } from './clay/roadside.js';
import { mould, buildingClay, contactShadows, instanceCells } from './clay/batch.js';
import { claySky, paintSky, makeFlock } from './clay/sky.js';
import { softenHeadlights } from './clay/light.js';

const TAU = Math.PI * 2;
const FIELD = new Set(['flowers', 'poppies', 'sunflowers', 'tuft', 'bush', 'fence']);
const ROAD = new Set(['dash', 'kerb', 'redKerb']);
const TREES = new Set(['apple', 'fir', 'poplar']);

function transform(x, y, z, yaw, scale) {
  const m = new THREE.Matrix4().makeRotationY(yaw);
  m.scale(new THREE.Vector3(scale, scale, scale));
  return m.setPosition(x, y, z);
}

export class ClayScene {
  constructor({ world, quality }) {
    this.group = new THREE.Group();
    this.group.name = 'Doughnut Meadows';
    this.world = world;
    this.road = world.roads[0];
    this.random = createRandom(world.clay.seed);
    this.clock = new Clock();
    this.poses = [];
    this.glow = { value: 0 };
    this.sky = claySky();
    this.group.add(this.sky);
    this.setTimeOfDay('day');

    const models = { ...natureModels(), ...villageModels(), ...roadsideModels() };
    this.geometry = Object.fromEntries(Object.entries(models).map(([key, model]) => [key, mould(model)]));
    const stock = { vertexColors: true, scale: 0.74, detail: 5.4, tint: 2.3, boil: 0.009, shine: 0.18 };
    this.material = softenHeadlights(clay(0xffffff, stock));
    this.houses = softenHeadlights(buildingClay(stock, this.glow));
    this.backdrop = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 });
    // Keep the distant banks distinct from the haze at the edge of the set.
    this.backdrop.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>\n#ifdef USE_FOG\n vFogDepth *= 0.52;\n#endif');
    };
    this.markings = softenHeadlights(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.83 }));
    this.parts = {};
    this.obstacles = [];
    this.contacts = [];
    this.clearings = [];
    this.rotor = models.mill.userData.pivot;

    markRoad(this.road, world.clay.sectors, (name, matrix) => this.add(name, matrix));
    this.village();
    this.fields();
    this.horizon();
    this.flight();
    world.setObstacles(this.obstacles);
    for (const [name, matrices] of Object.entries(this.parts)) {
      const geometry = this.geometry[name];
      const material = geometry.attributes.pane ? this.houses : ROAD.has(name) ? this.markings
        : name === 'hill' || name === 'cloud' ? this.backdrop : this.material;
      const far = name === 'hill' || name === 'cloud';
      const range = FIELD.has(name) ? 108 : TREES.has(name) ? 420 : ROAD.has(name) ? 245 : far ? Infinity : 550;
      const cell = FIELD.has(name) ? 75 : TREES.has(name) ? 114 : 200;
      instanceCells(this.group, name, geometry, material, matrices, far ? 0 : cell, range);
    }
    this.parts = null;
    const hills = this.group.getObjectByName('hill');
    const paints = [0x639487, 0x448698, 0x816e9b].map(hex => new THREE.Color(hex));
    for (let i = 0; i < hills.count; i++) hills.setColorAt(i, paints[i % paints.length]);
    this.contact = contactShadows(world.grid, this.contacts);
    this.group.add(this.contact);
    this.setQuality(quality);
    this.clock.set(0);
    this.poses.forEach(pose => pose(0));
  }

  add(name, matrix) {
    (this.parts[name] ??= []).push(matrix);
  }

  // Local +Z looks inwards from either side of the road.
  site(s, lateral) {
    const f = this.road.frameAt(s, {});
    const x = f.x + f.rx * lateral, z = f.z + f.rz * lateral;
    const yaw = Math.atan2(f.rx, f.rz) + (lateral > 0 ? Math.PI : 0);
    return { x, z, y: this.world.grid.heightAt(x, z), yaw };
  }

  clear({ x, z }, radius) {
    const at = {};
    if (this.road.locate(x, z, at) && at.distance < at.halfWidth + 2.7 + radius) return false;
    return !this.clearings.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < (p.radius + radius) ** 2);
  }

  house(name, s, lateral, scale = 1, angle = 0.15) {
    const p = this.site(s, lateral);
    const mill = name === 'mill';
    const radius = (mill ? 7 : 5.9) * scale;
    if (!this.clear(p, radius)) return;
    const yaw = p.yaw + Math.sign(lateral) * angle;
    const base = transform(p.x, p.y, p.z, yaw, scale);
    this.add(name, base);
    this.obstacles.push(p.x, p.z, (mill ? 5.2 : 4.15) * scale);
    this.contacts.push({ ...p, radius: radius * 1.42 });
    this.clearings.push({ ...p, radius });
    if (mill) {
      const sails = new THREE.Mesh(this.geometry.sails, this.material);
      sails.name = 'Daisy sails';
      const pivot = new THREE.Matrix4().makeTranslation(...this.rotor);
      base.clone().multiply(pivot).decompose(sails.position, sails.quaternion, sails.scale);
      const rest = sails.quaternion.clone(), turn = new THREE.Quaternion(), axis = new THREE.Vector3(0, 0, 1);
      this.poses.push(t => sails.quaternion.copy(rest).multiply(turn.setFromAxisAngle(axis, 0.54 - t * 0.44)));
      this.group.add(sails);
    }
  }

  village() {
    // Stagger the front doors to reveal the bakery and a distant mill
    // between the apple trees on the starting grid.
    const { marks, village } = this.world.clay;
    for (const [name, s, side, scale, turn] of [
      ['farmhouse', 10, -18, 1.1], ['cottage', 19, 17, 1.1],
      ['bakery', 62, -16.5, 1.16, 0.46], ['cottage', 56, 15.8, 1.08, 0.39],
      ['farmhouse', 95, 16, 1.05], ['cottage', 106, -17, 1.14],
      ['bakery', 131, 19, 1.05], ['cottage', 151, -20, 0.94],
      ['farmhouse', 188, -19, 1.2], ['mill', 202, 27, 1.12, 0.96],
      ['cottage', 253, -29, 1.08], ['farmhouse', 358, 28, 1.1],
      ['cottage', marks.approach - 35, -24, 1.22],
      ['mill', marks.crest - 10, -24, 1.4, 0.79],
      ['farmhouse', marks.crest + 34, -25, 1.2], ['cottage', marks.descent, 25, 1.15],
      ['farmhouse', marks.vale - 22, -32, 1.12], ['mill', marks['sunflower left'], 39, 1.12, 0.87],
      ['cottage', marks.hollow, -18, 1.07], ['farmhouse', marks['home bend'] + 68, 29, 1.17],
      ['cottage', this.road.length - 72, -19, 1.17], ['bakery', this.road.length - 45, 17, 1],
    ]) this.house(name, s, side, scale, turn);

    for (const s of [78, 117, 174, this.road.length - 32]) {
      const f = this.road.frameAt(s, {});
      this.add('bunting', transform(f.x, f.y, f.z, Math.atan2(-f.tx, -f.tz), 1));
      for (const side of [-1, 1]) {
        const p = this.site(s, side * 9);
        this.obstacles.push(p.x, p.z, 0.19);
      }
    }
    for (const side of [-1, 1]) {
      for (const [start, end] of [[-84, village.to], [283, 385], [marks.crest - 70, marks.crest + 63],
        [marks.vale - 50, marks.vale + 97], [marks.hollow - 59, marks.hollow + 48]]) {
        for (let s = start; s < end; s += 5) {
          if (this.random() < 0.17 || Math.abs(s - 40) < 6) continue;
          const p = this.site(s, side * 9.8);
          if (this.clear(p, 0.55)) this.add('fence', transform(p.x, p.y, p.z, p.yaw, 1));
        }
      }
    }
  }

  tree(name, p, scale) {
    if (!this.clear(p, 2.4 * scale)) return;
    this.add(name, transform(p.x, p.y - 0.1, p.z, this.random() * TAU, scale));
    this.obstacles.push(p.x, p.z, (name === 'apple' ? 0.47 : 0.36) * scale);
    this.contacts.push({ ...p, radius: 3.6 * scale });
  }

  fields() {
    const { sectors, marks } = this.world.clay;
    const rand = this.random;
    const [orchard, , ridge, , vale] = sectors;
    // Tall trees sit back on the inside of bends. Shorter flowers and grass
    // can come right up to the verge without hiding the next apex.
    for (const side of [-1, 1]) {
      for (const s of [34, 46, 84, 120, 166, 205]) this.tree('apple', this.site(s, side * 12), 1.02);
      for (let s = 0; s < this.road.length; s += 7 + 6 * rand()) {
        const f = this.road.frameAt(s, {});
        const tough = Math.abs(f.curvature) > 1 / 60;
        const fruit = s < orchard.to || s > this.road.length - 240;
        const open = (s >= ridge.from && s < ridge.to) || s >= vale.from;
        const forest = !fruit && !open;
        const inside = f.curvature * side > 0.005;
        const view = Math.abs(s - marks.crest) < 110 || s < 220;
        if (!view && rand() < (open ? 0.35 : 0.84)) {
          const gap = inside || tough ? 20 : 11.6;
          this.tree(fruit ? 'apple' : forest ? 'fir' : 'poplar', this.site(s, side * (gap + rand() * 7)), 0.84 + rand() * 0.46);
        }
        if (rand() < (open ? 0.35 : 0.85)) {
          const type = fruit && rand() < 0.55 ? 'apple' : forest ? 'fir' : 'poplar';
          const distance = 32 + rand() * 90;
          for (let i = 0; i < 3; i++) {
            const p = this.site(s + i * 7.5, side * (distance + rand() * 8));
            this.tree(type, p, 0.75 + rand() * 0.94);
          }
        }
      }
      for (let s = 0; s < this.road.length; s += 2.3 + rand() * 3.1) {
        const f = this.road.frameAt(s, {});
        const field = s > vale.from && s < marks['home bend'];
        const flowers = Math.sin(s * 0.21 + side) > 0.28 ? 'poppies' : 'flowers';
        const name = field ? 'sunflowers' : rand() < 0.25 ? 'bush' : rand() < 0.57 ? flowers : 'tuft';
        const offset = f.halfWidth + (name === 'bush' ? 4.7 : 3.2) + rand() * 1.4;
        const p = this.site(s, side * offset);
        if (!this.clear(p, 0.18)) continue;
        const size = 0.82 + rand() * 0.53;
        this.add(name, transform(p.x, p.y, p.z, p.yaw + side * (rand() - 0.12), size));
        if (name === 'bush') this.contacts.push({ ...p, radius: size * 2.3 });
        if (field || s < 220 || rand() < 0.18) {
          for (const i of field ? [1, 3] : [1, 2]) {
            const q = this.site(s + rand() * 3, side * (offset + i * 2.05));
            const yaw = q.yaw + side * rand();
            if (this.clear(q, 0.6)) this.add(field ? name : flowers, transform(q.x, q.y, q.z, yaw, size));
          }
        }
      }
    }
  }

  horizon() {
    const rand = createRandom(this.world.clay.seed + 1);
    // Overlapping thumb-shaped hills close the rear of the set. Leave room
    // for the authored, driveable hills in front.
    for (let i = 0; i < 35; i++) {
      const a = i * TAU / 35;
      const x = Math.cos(a) * 955, z = Math.sin(a) * 955;
      const m = transform(x, -28, z, -a, 1);
      m.scale(new THREE.Vector3(192 + 60 * rand(), 137 + rand() * 175, 152 + rand() * 112));
      this.add('hill', m);
    }
    for (let i = 0; i < 61; i++) {
      const x = (rand() - 0.5) * 1520, z = (rand() - 0.5) * 1520;
      const h = 124 + rand() * 91;
      const cloud = transform(x, h, z, rand() * Math.PI, 1.5 + rand() * 2.2);
      if (z < -80 && Math.abs(x + 355 - 0.24 * (-z - 40)) < 105) continue;
      this.add('cloud', cloud);
    }
    for (const [s, d, altitude, scale] of [[186, -34, 27, 1.37], [320, 17, 49, 1.4],
      [595, 63, 54, 1.28], [987, -44, 35, 1.13], [1277, 27, 45, 1.6],
      [1800, -76, 57, 1.65], [2175, 58, 48, 1.38], [2500, -57, 39, 1.77], [2860, 75, 43, 1.4]]) {
      const p = this.site(s, d);
      const balloon = new THREE.Mesh(this.geometry.balloon, this.material);
      balloon.name = 'Striped balloon';
      balloon.scale.setScalar(scale);
      this.poses.push(t => {
        balloon.position.set(p.x + 9 * Math.sin(t * 0.13 + s), p.y + altitude + 2 * Math.sin(t * 0.57 + d), p.z);
        balloon.rotation.set(0, 0.088 * t, 0.048 * Math.cos(t * 0.46 + d));
      });
      this.group.add(balloon);
    }
  }

  flight() {
    [96, 178, 329, 571, 795, 1144, 1392, 1656, 1915, 2167, 2376, 2600, 2854].forEach((s, i) => {
      const p = this.site(s, i % 2 ? 7 : -3);
      p.y += 12 + i % 4;
      const { flock, pose } = makeFlock(this.geometry, this.material, p, i);
      this.group.add(flock);
      this.poses.push(pose);
    });
  }

  setTimeOfDay(name) {
    const look = name === 'dawn' ? 'sunset' : name;
    this.glow.value = look === 'night' ? 0.72 : look === 'sunset' ? 0.43 : 0;
    paintSky(this.sky, look);
  }

  setQuality(quality) {
    const shadows = !quality || quality.shadowMapSize > 0;
    this.density = Math.min(1, quality?.trees ?? 1);
    for (const mesh of this.group.children) {
      if (mesh === this.sky || mesh === this.contact || !mesh.isMesh) continue;
      const raised = mesh.material !== this.backdrop && !ROAD.has(mesh.name);
      mesh.receiveShadow = shadows && mesh.material !== this.backdrop;
      mesh.castShadow = shadows && raised && mesh.name !== 'Striped balloon';
    }
  }

  update(position, dt) {
    this.sky.position.copy(position);
    if (this.clock.tick(dt)) for (const pose of this.poses) pose(this.clock.t);
    for (const item of this.group.children) {
      if (item.isInstancedMesh) {
        const sphere = item.boundingSphere;
        const range = item.userData.range * (FIELD.has(item.name) ? 0.45 + this.density * 0.55 : 1);
        const distance = sphere.center.distanceTo(position) - sphere.radius;
        item.visible = distance <= range;
        if (item.visible && TREES.has(item.name)) {
          const close = distance < 58 + 62 * this.density;
          item.geometry = this.geometry[close ? item.name : item.name + 'Far'];
          item.material = close ? this.material : this.markings;
        }
      } else if (item.isGroup) {
        item.visible = item.position.distanceToSquared(position) < 190 ** 2;
      }
    }
  }

  dispose() {
    this.group.removeFromParent();
    for (const mesh of this.group.children) if (mesh.isInstancedMesh) mesh.dispose();
    for (const geometry of Object.values(this.geometry)) geometry.dispose();
    for (const material of [this.material, this.houses, this.markings, this.backdrop]) material.dispose();
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.contact.geometry.dispose();
    this.contact.material.dispose();
    this.group.clear();
  }
}
