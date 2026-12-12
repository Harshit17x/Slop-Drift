import * as THREE from 'three';
import { clay } from '../../vendor/claymation/claykit.js';
import { MeshBuffer } from '../road/MeshBuffer.js';

// Flatten a model once, keeping the sculpt's baked occlusion and the soft
// creases under each piece. A street of many-coloured houses needs one
// draw per design, including the panes that light up after sunset.
export function mould(model) {
  const out = new MeshBuffer({ colors: true, normals: true });
  const panes = [];
  const v = new THREE.Vector3(), n = new THREE.Vector3(), normal = new THREE.Matrix3();
  model.updateMatrixWorld(true);
  model.traverse(part => {
    if (!part.isMesh) return;
    const { geometry, material, matrixWorld } = part;
    const { position, normal: normals, color } = geometry.attributes;
    const base = out.vertexCount;
    normal.getNormalMatrix(matrixWorld);
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(matrixWorld);
      n.fromBufferAttribute(normals, i).applyNormalMatrix(normal);
      const shade = (color ? color.getX(i) : 1) * (1 + 0.23 * Math.min(0, n.y));
      const c = material.color;
      out.vertex(v.x, v.y, v.z, 0, 0, c.r * shade, c.g * shade, c.b * shade, n.x, n.y, n.z);
      panes.push(part.name === 'window' ? 1 : 0);
    }
    const idx = geometry.index;
    const reverse = matrixWorld.determinant() < 0;
    for (let i = 0; i < (idx ? idx.count : position.count); i += 3) {
      const a = base + (idx ? idx.getX(i) : i);
      const b = base + (idx ? idx.getX(i + 1) : i + 1);
      const c = base + (idx ? idx.getX(i + 2) : i + 2);
      out.triangle(a, reverse ? c : b, reverse ? b : c);
    }
    geometry.dispose();
    material.dispose();
  });
  const geometry = out.build();
  if (panes.includes(1)) geometry.setAttribute('pane', new THREE.Float32BufferAttribute(panes, 1));
  return geometry;
}

export function buildingClay(stock, glow) {
  const material = clay(0xffffff, stock);
  const base = material.onBeforeCompile;
  material.onBeforeCompile = shader => {
    base(shader);
    shader.uniforms.uGlow = glow;
    shader.vertexShader = 'attribute float pane; varying float vPane;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPane = pane;');
    shader.fragmentShader = 'varying float vPane; uniform float uGlow;\n' + shader.fragmentShader
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(2.5, 1.05, 0.22) * vPane * uGlow;');
  };
  material.customProgramCacheKey = () => 'clay-windows';
  return material;
}

// The close, detailed pieces are grouped in small world cells for frustum
// culling. The sky and other few-of-a-kind pieces can stay in a single batch.
export function instanceCells(group, name, geometry, material, matrices, cellSize, range) {
  const cells = new Map();
  for (const m of matrices) {
    const key = cellSize ? Math.floor(m.elements[12] / cellSize) * 1024 + Math.floor(m.elements[14] / cellSize) : 0;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(m);
  }
  for (const entries of cells.values()) {
    const mesh = new THREE.InstancedMesh(geometry, material, entries.length);
    mesh.name = name;
    entries.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    mesh.computeBoundingSphere();
    mesh.userData.range = range;
    group.add(mesh);
  }
}

// A soft spot pressed into the ground at the foot of each larger object.
// Follow the grid to stay in contact on slopes, including with shadows off.
export function contactShadows(grid, sites) {
  const out = new MeshBuffer({ uvs: true });
  const slices = 12;
  for (const { x, z, radius } of sites) {
    const base = out.vertexCount;
    out.vertex(x, grid.heightAt(x, z) + 0.055, z, 0, 0);
    for (let j = 0; j < slices; j++) {
      const a = j * Math.PI * 2 / slices;
      const u = Math.cos(a), v = Math.sin(a);
      const px = x + radius * u, pz = z + radius * v;
      out.vertex(px, grid.heightAt(px, pz) + 0.055, pz, u, v);
      out.triangle(base, base + 1 + (j + 1) % slices, base + 1 + j);
    }
  }
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    vertexShader: `
      varying vec2 local;
      varying float fade;
      void main() {
        local = uv;
        fade = 1.0 - smoothstep(65.0, 150.0, distance(position, cameraPosition));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec2 local;
      varying float fade;
      void main() {
        float t = max(0.0, 1.0 - dot(local, local));
        gl_FragColor = vec4(0.105, 0.052, 0.067, t * t * fade * 0.41);
      }`,
  });
  const mesh = new THREE.Mesh(out.build(), material);
  mesh.name = 'Soft contact shadows';
  return mesh;
}
