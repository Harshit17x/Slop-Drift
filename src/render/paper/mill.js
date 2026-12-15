import * as THREE from 'three';

// Road-distance coordinates keep the two approaches legible regardless of spline sampling.
export function referenceMarks(marks) {
  const tabs = [];
  for (const [start, end, spacing] of [[marks['mill bend.from'] - 180, marks['mill bend.from'], 10],
    [marks['descent.from'], marks.descent, 8]]) {
    for (let s = start; s < end - 1; s += spacing) {
      const n = Math.round(s - start);
      const board = Math.round(marks['mill bend.from'] - s);
      tabs.push({ s, tall: n % 40 === 0, board: board === 100 || board === 50 ? board : 0 });
    }
  }
  return tabs;
}

function paperMesh() {
  const vertices = [], colors = [];
  const triangle = (a, b, c, hex) => {
    vertices.push(...a, ...b, ...c);
    const shade = new THREE.Color(hex);
    for (let i = 0; i < 3; i++) colors.push(shade.r, shade.g, shade.b);
  };
  const quad = (a, b, c, d, hex) => { triangle(a, b, c, hex); triangle(c, d, a, hex); };
  const rect = (x, y, w, h, hex, z = 0) => quad([x,y,z], [x+w,y,z], [x+w,y+h,z], [x,y+h,z], hex);
  const geometry = () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return g;
  };
  return { triangle, quad, rect, geometry };
}

const cream = 0xffecc0, red = 0xd9523b, navy = 0x293953;
function boardGeometry(number) {
  const b = paperMesh();
  b.rect(-0.91, 1.12, 1.82, 1.12, red);
  b.rect(-0.83, 1.20, 1.66, 0.96, cream, 0.008);
  const segments = [[0,.7,.38,.08],[.3,.35,.08,.38],[.3,0,.08,.38],[0,0,.38,.08],
    [0,0,.08,.38],[0,.35,.08,.38],[0,.35,.38,.08]];
  const digits = String(number);
  for (let i = 0; i < digits.length; i++) {
    const ink = { 1: '12', 5: '05623', 0: '012345' }[digits[i]];
    for (const index of ink) {
      const [x,y,w,h] = segments[index];
      b.rect((i - digits.length / 2) * .5 + x + .06, 1.29 + y, w, h, navy, .016);
    }
  }
  return b.geometry();
}

export function buildMill(road, marks) {
  const group = new THREE.Group();
  group.name = 'Mill Bend · folded cards';
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, vertexColors: true, toneMapped: false });
  const place = (object, f, offset = 0) => {
    object.position.set(f.x + f.rx * offset, f.y + f.ry * offset, f.z + f.rz * offset);
    object.rotation.y = Math.atan2(-f.rz, f.rx);
    object.updateMatrix();
  };
  const card = paperMesh();
  for (const side of [-1, 1]) {
    const edge = side * 0.19;
    card.quad([0,-.18,.12],[edge,-.18,0],[edge,.74,0],[0,.74,.12], side < 0 ? cream : 0xedd398);
    card.quad([0,.74,.12],[edge,.74,0],[edge,.88,0],[0,1,.12],side < 0 ? red : 0x90302d);
  }
  const tabs = referenceMarks(marks);
  const markers = new THREE.InstancedMesh(card.geometry(), material, tabs.length * 2);
  const obj = new THREE.Object3D();
  let i = 0;
  for (const tab of tabs) {
    const f = road.frameAt(tab.s, {});
    for (const side of [-1,1]) {
      const board = side === -1 && tab.board;
      obj.scale.set(1, board ? 1.18 : tab.tall ? 1.8 : .9, 1);
      const offset = side * (f.halfWidth + (board ? 1.35 : .78));
      place(obj, f, offset);
      markers.setMatrixAt(i++, obj.matrix);
      if (board) {
        const sign = new THREE.Mesh(boardGeometry(board), material);
        place(sign, f, offset);
        group.add(sign);
      }
    }
  }
  group.add(markers);
  // The exit judge waits beyond the bend. Leave time to see the paper unfold ahead of the car.
  const f = road.frameAt(marks['mill bend'] + 74, {});
  const arch = paperMesh(), span = f.halfWidth + 1.2;
  for (const side of [-1,1]) {
    const x = side * span;
    arch.quad([x,0,.4],[x+.42,0,0],[x+.42,5.9,0],[x,5.9,.4], red);
    arch.quad([x,0,.4],[x-.42,0,0],[x-.42,5.9,0],[x,5.9,.4], cream);
    arch.triangle([x+side*.85,5.45,0],[0,5.45,0],[0,7.65,.55], side < 0 ? red : 0xad4034);
    arch.triangle([x+side*.85,5.45,0],[x+side*.17,6.45,-.3],[0,7.65,.55], cream);
  }
  const gateway = new THREE.Mesh(arch.geometry(), material);
  place(gateway, f);
  group.add(gateway);
  const folds = paperMesh();
  for (let n = 0; n < 12; n++) {
    const x = (n - 6) * span / 6, w = span / 6;
    const tip = [x + w * .5, n % 2 ? -1.35 : -.95, .32];
    folds.triangle([x,0,0],[x+w*.5,0,.24],tip,n % 2 ? cream : 0x45eed5);
    folds.triangle([x+w,0,0],[x+w*.5,0,.24],tip,n % 2 ? 0xffb948 : 0x198e97);
  }
  const fan = new THREE.Mesh(folds.geometry(), material);
  fan.position.set(0, 5.7, .58);
  gateway.add(fan);
  let elapsed = -1, reduced = false;
  const reset = () => { elapsed = -1; fan.visible = false; };
  reset();
  return {
    group, tabs, fan, reset,
    unfold(lowMotion) {
      elapsed = 0;
      reduced = Boolean(lowMotion);
      fan.scale.y = reduced ? 1 : .05;
      fan.visible = true;
    },
    update(dt) {
      if (elapsed < 0) return;
      elapsed += dt;
      if (elapsed > 4) reset();
      else if (!reduced) fan.scale.y = 1 - .95 * (1 - Math.min(1, elapsed / .28)) ** 3;
    },
    dispose() {
      group.traverse(obj => obj.geometry?.dispose());
      markers.dispose();
      material.dispose();
      group.removeFromParent();
    },
  };
}

// The line mask is evaluated independently per fragment of soft foliage. The depth
// pass and solid meshes stay untouched. A stable screen-door pattern keeps depth writes.
// Keep four short-lived segments per scene. The current ray opens instantly, while
// released foliage regains its coverage over 160 ms even during a fast slide.
export class FoliageSightline {
  constructor() {
    this.car = { value: new THREE.Vector3(1e6, 1e6, 1e6) };
    this.eyes = { value: Array.from({length: 4}, () => new THREE.Vector4(0, 0, 0, 0)) };
    this.ends = { value: Array.from({length: 4}, () => new THREE.Vector3()) };
    this.eye = new THREE.Vector3();
    this.reset();
  }
  reset() {
    this.car.value.set(1e6, 1e6, 1e6);
    for (const p of this.eyes.value) p.w = 0;
    this.elapsed = this.slot = 0;
  }
  update(camera, car, dt) {
    if (!car || !camera || camera.distanceToSquared(car) <= 4 || camera.distanceToSquared(car) >= 4225) {
      this.reset();
      return;
    }
    if (this.eye.distanceToSquared(camera) > 64 || this.car.value.distanceToSquared(car) > 64) this.reset();
    const step = Math.max(0, dt || 0);
    for (const p of this.eyes.value) p.w = Math.max(0, p.w - step / .16);
    this.elapsed += step;
    if (this.elapsed >= .04 && this.car.value.x !== 1e6 && step < .16) {
      this.eyes.value[this.slot].set(this.eye.x, this.eye.y, this.eye.z, 1 - step / .16);
      this.ends.value[this.slot].copy(this.car.value);
      this.slot = (this.slot + 1) % 4;
      this.elapsed %= .04;
    }
    this.eye.copy(camera);
    this.car.value.copy(car);
  }
}

export function sightlineFade(material, car, trail = new FoliageSightline()) {
  const base = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '-sightline';
  material.onBeforeCompile = (shader, renderer) => {
    base.call(material, shader, renderer);
    shader.uniforms.uPaperCar = car;
    shader.uniforms.uPaperEyes = trail.eyes;
    shader.uniforms.uPaperEnds = trail.ends;
    shader.vertexShader = 'varying vec3 vPaperPoint;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      vPaperPoint = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
    `);
    shader.fragmentShader = `
      uniform vec3 uPaperCar, uPaperEnds[4];
      uniform vec4 uPaperEyes[4];
      varying vec3 vPaperPoint;
      float paperCover(vec3 eye, vec3 car) {
        vec3 ray = car - eye, offset = vPaperPoint - eye;
        float len = length(ray);
        float t = dot(offset, ray) / max(.01, len * len);
        float d = length(offset - ray * t);
        return smoothstep(0.0,.06,t) * (1.0-smoothstep(.95,1.08,t))
          * (1.0-smoothstep(.9,2.1,d)) * (1.0-smoothstep(14.0,18.0,distance(vPaperPoint,car)));
      }
    ` + shader.fragmentShader.replace('#include <clipping_planes_fragment>', `
      #include <clipping_planes_fragment>
      float viewLength = distance(uPaperCar, cameraPosition);
      if (viewLength > 2.0 && viewLength < 65.0 && distance(vPaperPoint, uPaperCar) < 22.0) {
        float mask = paperCover(cameraPosition, uPaperCar);
        for (int i=0; i<4; ++i) {
          vec4 eye = uPaperEyes[i];
          if (eye.w > 0.) mask = max(mask, eye.w * paperCover(eye.xyz, uPaperEnds[i]));
        }
        float pattern = fract(dot(floor(gl_FragCoord.xy), vec2(.75487767, .56984029)));
        if (pattern < .96 * mask) discard;
      }
    `);
  };
}
