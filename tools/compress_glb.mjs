#!/usr/bin/env node
// Compress the game's GLBs in place with gltfpack (EXT_meshopt_compression). The Blender exporters write
// plain GLBs, so run this after re-exporting a car or map prop: `npm run compress:glb [file.glb ...]`.
// With no arguments it does every GLB listed below.
//
// The flags keep what the game reads from these files exactly as exported:
//   -kn / -km / -ke  node, mesh and material names (wheel_FL, body, GT_Body, ...) and extras survive;
//   -vpf / -vtf      positions and UVs stay float: CarDamage dents positions in place, the paint shader
//                    and computeCarPaintBounds read them raw. Only normals and tangents are quantized.
// Textures are copied untouched (tools/shrink_glb_textures.py handles those). Every GLTFLoader in the game
// must have the meshopt decoder: create loaders with createGLTFLoader() from src/render/gltf.js.
//
// A file that already uses EXT_meshopt_compression is skipped, so running it twice is harmless.

import { execFileSync } from 'node:child_process';
import { readFileSync, renameSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT = [
  'src/assets/cars/gt3r.glb',
  'src/assets/cars/thar.glb',
  'src/assets/cars/raijin.glb',
  'src/assets/cars/tokyo.glb',
  'src/assets/cars/strada.glb',
  'src/assets/cars/supra.glb',
  'src/assets/cars/vortice.glb',
  'src/assets/cars/rally-kit.glb',
  'src/assets/maps/apex-pylon.glb',
  'src/assets/maps/apex-grid-gt.glb',
  'src/assets/maps/apex-grid-distant.glb',
  'src/assets/maps/hollow-coupe.glb',
  'src/assets/maps/tokyo-tower.glb',
  'src/assets/maps/mussoorie/props.glb',
];
const FLAGS = ['-cc', '-kn', '-km', '-ke', '-vpf', '-vtf'];
// Large gloss panels show the steps between adjacent 8-bit normals.
const NORMAL_BITS = new Map([['vortice.glb', 12]]);

function extensionsUsed(file) {
  const raw = readFileSync(file);
  const length = raw.readUInt32LE(12);
  return JSON.parse(raw.subarray(20, 20 + length).toString('utf8')).extensionsUsed || [];
}

const requested = process.argv.slice(2);
const files = requested.length ? requested.map((name) => {
  const asset = DEFAULT.find((file) => path.basename(file, '.glb') === name);
  return asset ? path.join(root, asset) : name;
}) : DEFAULT.map((f) => path.join(root, f));
const gltfpackCli = path.join(root, 'node_modules', 'gltfpack', 'cli.js');
for (const file of files) {
  if (extensionsUsed(file).includes('EXT_meshopt_compression')) {
    console.log(`skip  ${path.relative(root, file)} (already compressed)`);
    continue;
  }
  const before = statSync(file).size;
  const tmp = `${file}.tmp.glb`;
  const bits = NORMAL_BITS.get(path.basename(file));
  const precision = bits ? ['-vn', String(bits)] : [];
  execFileSync(process.execPath, [gltfpackCli, '-i', file, '-o', tmp, ...FLAGS, ...precision], { stdio: ['ignore', 'ignore', 'inherit'] });
  renameSync(tmp, file);
  const after = statSync(file).size;
  console.log(`done  ${path.relative(root, file)}  ${(before / 1024).toFixed(0)} KB -> ${(after / 1024).toFixed(0)} KB`);
}
