import * as THREE from 'three';
import { lunarSky } from './lunar/sky.js';
import { guideLights, basalt } from './lunar/course.js';
import { outpost, solarArray, surveyShip } from './lunar/models.js';

// All three grids face north. Cross ahead of the car during the countdown,
// then bank out over the high ground on a different approach to each grid.
function flightPath(road, startS) {
  const start = road.frameAt(startS, {});
  const altitude = start.y + (road.name === 'farside' ? 50 : 32);
  const waypoints = [
    [start.x + 114, altitude, start.z - 78],
    [start.x, altitude - 6, start.z - 128],
  ];
  if (road.name === 'farside') {
    waypoints.push([411, 144, 284], [175, 152, 124], [-310, 160, -280], [420, 182, -510],
      [745, 159, 45], [730, 179, 520]);
  } else {
    waypoints.push([-725, 151, -305], [-427, 152, -595], [370, 162, -370],
      [600, 137, 110], [174, 131, 528], [-110, 147, 280]);
    if (road.name === 'loop') waypoints.push([-247, 117, 81]);
  }
  return new THREE.CatmullRomCurve3(waypoints.map(p => new THREE.Vector3(...p)), true);
}

export class LunarScene {
  constructor({ world, quality }) {
    this.group = new THREE.Group();
    this.group.name = 'Earthrise';
    this.sky = lunarSky();
    this.ship = surveyShip();
    this.group.add(this.sky, this.ship);
    this.courses = world.roads.map(road => {
      const lights = new THREE.Group();
      guideLights(lights, road);
      this.group.add(lights);
      return { lights, path: flightPath(road, world.routes[road.name].startS) };
    });

    const obstacles = [];
    const station = outpost(), array = solarArray();
    const place = (road, model, s, offset, radius) => {
      const f = road.frameAt(s, {});
      const x = f.x + f.rx * offset, z = f.z + f.rz * offset;
      const copy = model.clone();
      copy.position.set(x, world.grid.heightAt(x, z), z);
      copy.rotation.y = Math.atan2(-f.tx, -f.tz);
      this.group.add(copy);
      for (const along of model === station ? [-16, -8, 0, 8, 16] : [0]) {
        obstacles.push(x + f.tx * along, z + f.tz * along, radius);
      }
    };
    const { loop, farside, tycho } = world.lunar;
    const sites = {
      loop: [142, loop.marks.array - 130, loop.marks.approach - 180, loop.marks.south - 103],
      farside: [118, farside.marks.radio - 215],
      tycho: [tycho.marks.ridge - 220, tycho.marks.ravine - 165],
    };
    for (const road of world.roads) for (const s of sites[road.name]) {
      place(road, station, s, 29, 6.8);
      for (let k = 0; k < 5; k++) place(road, array, s + 34 + k * 12, 24, 2.4);
    }
    this.rocks = basalt(world, obstacles);
    this.rockCount = this.rocks.count;
    this.group.add(this.rocks);
    world.setObstacles(obstacles);

    this.ahead = new THREE.Vector3();
    this.setQuality(quality);
    this.runStart();
  }

  runStart(roadId = 0, roam = false) {
    for (const [id, course] of this.courses.entries()) course.lights.visible = roam || id === roadId;
    this.path = this.courses[roadId].path;
    this.pathLength = this.path.getLength();
    this.time = 0;
    this.fly();
  }

  fly() {
    const u = this.time * 34 / this.pathLength % 1;
    this.path.getPointAt(u, this.ship.position);
    this.path.getPointAt((u + 0.001) % 1, this.ahead);
    this.ship.lookAt(this.ahead);
    this.ship.rotateY(Math.PI);
    this.ship.rotateZ(-0.2 + 0.22 * Math.sin(this.time * 0.53));
  }

  update(eye, dt, night, player, camera) {
    this.sky.position.copy(eye);
    this.sky.scale.setScalar(camera?.far || 3800);
    if (dt > 0) {
      this.time += dt;
      this.fly();
    }
  }

  setQuality(quality) {
    const shadows = quality?.shadowMapSize > 0;
    this.rocks.count = Math.min(this.rockCount, Math.round(900 + (this.rockCount - 900) * (quality?.trees ?? 1)));
    this.group.traverse(obj => {
      if (obj.userData.shadow) obj.castShadow = obj.receiveShadow = shadows;
    });
  }

  dispose() {
    const resources = new Set();
    this.group.traverse(obj => {
      if (!obj.isMesh) return;
      if (obj.isInstancedMesh) resources.add(obj);
      resources.add(obj.geometry);
      resources.add(obj.material);
      if (obj.material.map) resources.add(obj.material.map);
    });
    for (const resource of resources) resource.dispose();
    this.group.clear();
  }
}
