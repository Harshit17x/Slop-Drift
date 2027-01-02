import * as THREE from 'three';
import { getQualityPreset } from '../config.js';
import { setCarReflection, supportsPaintDetails } from './carPaintShader.js';

const PROBE_HEIGHT = 0.87;
const NEAR = 0.25;
const FAR = 48;
// Tokyo batches street props by their centre into 180 m cells. Include
// overhangs from buildings whose origins sit just outside the probe.
const CITY_REACH = 90 + FAR + 24;
const GARAGE_SCALE = 2;
const TELEPORT_DISTANCE = 12;
const MAX_MIX = 0.84;
const MIN_MIX = 0.09;
// At 60 km/h and 60 Hz the probe moves 28 cm between face updates.
// Halve the local contribution there, before a tree jumps on a tight fold.
const HALF_MIX_DISTANCE = 0.28;
const MIX_RESPONSE = 8;
const MIX_EPSILON = 0.001;
const REFERENCE_INTERVAL = 1 / 60;
const FACE_COUNT = 6;
const INITIAL_BATCH_SIZE = 64;
const STILL_SPEED = 0.1;
const STILL_DISTANCE = 0.1;
// On a slow launch the scenery moves less than a texel for several frames.
// Spend that time on the main view and keep the full cadence above city speed.
const CRAWL_SPEED = 9;
const CRAWL_DISTANCE = .18;
const SLOW_FRAME = 1 / 40;
const FAST_FRAME = 1 / 55;
const SAMPLE_SECONDS = 0.5;
const RECOVERY_SECONDS = 2;
const MAX_STRIDE = 4;
const CACHE_STEP = 12;
const CACHE_REACH = FAR + CACHE_STEP;
const BLOCK_INDICES = 128 * 3;
const TERRAIN_LEVEL = 1;

// Roads and landmarks are merged by material across the entire map. Clipping
// at the camera alone still sends every triangle to the GPU for every face.
// Index consecutive blocks once and reuse their original GPU buffers and maps.
function indexSurface(mesh) {
  const { geometry, material } = mesh;
  const { position } = geometry.attributes;
  const indices = geometry.index?.array;
  const count = indices?.length ?? position.count;
  const groups = Array.isArray(material) ? geometry.groups : [{ start: 0, count, materialIndex: 0 }];
  const point = new THREE.Vector3();
  const blocks = [];
  for (const group of groups) {
    const limit = Math.min(count, group.start + group.count);
    for (let start = group.start; start < limit; start += BLOCK_INDICES) {
      const end = Math.min(limit, start + BLOCK_INDICES);
      const box = new THREE.Box3();
      for (let i = start; i < end; i++) {
        box.expandByPoint(point.fromBufferAttribute(position, indices ? indices[i] : i));
      }
      blocks.push({ box: box.applyMatrix4(mesh.matrixWorld), start, end, materialIndex: group.materialIndex });
    }
  }
  return { mesh, blocks, nearby: [], ranges: [], materials: Array.isArray(material) ? material : [material] };
}

function selectNearby(surface, bounds) {
  let last;
  let count = 0;
  const { blocks, nearby } = surface;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (!bounds.intersectsBox(block.box)) continue;
    if (!last || last.materialIndex !== block.materialIndex || last.end !== block.start) {
      last = nearby[count++] ??= {};
      last.first = i;
      last.materialIndex = block.materialIndex;
    }
    last.last = i;
    last.end = block.end;
  }
  nearby.length = count;
}

// The same road can cross several cube faces. Trim only the invisible ends
// of each run so a winding road never takes extra draw calls.
function trimToFace({ nearby, blocks, ranges }, frustum) {
  let count = 0;
  for (const run of nearby) {
    let { first, last } = run;
    while (first <= last && !frustum.intersectsBox(blocks[first].box)) first++;
    if (first > last) continue;
    while (last > first && !frustum.intersectsBox(blocks[last].box)) last--;
    run.start = blocks[first].start;
    run.count = blocks[last].end - run.start;
    ranges[count++] = run;
  }
  ranges.length = count;
}

// Three orders cube faces +X, -X, +Y, -Y, +Z, -Z. Keep the cameras fixed
// in world space. Steering changes the refresh priority, never the orientation.
function priority(face, forward) {
  if (face === 2) return 1;
  if (face === 3) return 0.2;
  const axis = face < 2 ? forward.x : forward.z;
  const dot = face % 2 ? -axis : axis;
  return 1 + dot * (dot < 0 ? 0.55 : 0.2);
}

/** One short-range reflection probe, owned by the player's view. */
export class CarReflections {
  constructor() {
    this.target = null;
    this.cube = null;
    this.model = null;
    this.ready = false;
    this.age = new Uint8Array(FACE_COUNT);
    this.flipped = [];
    this.clearColor = new THREE.Color();
    this.viewProjection = new THREE.Matrix4();
    this.frustum = new THREE.Frustum();
    this.lastPosition = new THREE.Vector3();
    this.forest = new THREE.Group();
    this.batches = new Map();
    this.instanceTransform = new THREE.Matrix4();
    this.instanceBounds = new THREE.Sphere();
    this.instancePool = [];
    this.cachePosition = new THREE.Vector3(Infinity, Infinity, Infinity);
    this.bounds = new THREE.Box3();
    this.surfaces = [];
    this.roadPosts = [];
    this.trees = [];
    this.ground = null;
    this._resetCadence();
  }

  invalidate() {
    if (this.model) setCarReflection(this.model, null, 0);
    this.ready = false;
    this._resetCadence();
  }

  _resetCadence() {
    this.stride = 1;
    this.stillFace = FACE_COUNT;
    this.mix = MAX_MIX;
    this.interval = REFERENCE_INTERVAL;
    this.waitFrames = this.frames = this.elapsed = this.recovery = 0;
  }

  // The extra scene draw competes with driving on integrated GPUs. Back off
  // quickly but require sustained headroom before adding work again.
  _captureDue(dt) {
    this.frames++;
    this.elapsed += dt;
    if (this.elapsed >= SAMPLE_SECONDS) {
      const mean = this.elapsed / this.frames;
      this.recovery = mean < FAST_FRAME ? this.recovery + this.elapsed : 0;
      if (mean > SLOW_FRAME) this.stride = Math.min(MAX_STRIDE, this.stride * 2);
      if (this.recovery >= RECOVERY_SECONDS) {
        this.stride = Math.max(1, this.stride / 2);
        this.recovery = 0;
      }
      this.frames = this.elapsed = 0;
    }
    if (this.waitFrames > 0) {
      this.waitFrames--;
      return false;
    }
    this.waitFrames = this.stride - 1;
    return true;
  }

  dispose() {
    this.invalidate();
    this.target?.dispose();
    for (const batch of this.batches.values()) batch.dispose();
    this.batches.clear();
    this.forest.clear();
    this.ground?.geometry.dispose();
    this.ground = this.roads = null;
    this.surfaces.length = this.roadPosts.length = this.trees.length = this.instancePool.length = 0;
    this.cachePosition.set(Infinity, Infinity, Infinity);
    this.target = this.cube = this.model = this.environment = null;
  }

  _allocate(renderer, size) {
    this.target?.dispose();
    const hdr = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    this.target = new THREE.WebGLCubeRenderTarget(size, {
      type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
    });
    this.target.texture.name = 'Car clearcoat';
    this.cube = new THREE.CubeCamera(NEAR, FAR, this.target);
    this.cube.coordinateSystem = renderer.coordinateSystem;
    this.cube.updateCoordinateSystem();
  }

  update(game, state, camera, garage, dt) {
    const { renderer, scene, car, atmosphere, settings, map } = game;
    const quality = getQualityPreset(settings.quality, game.autoQuality);
    const size = quality.liveReflectionSize * (garage ? GARAGE_SCALE : 1);
    const paint = car?.model?.paintMaterials?.[0] || car?.model?.bodyMaterial;
    const finish = paint?.userData?.carPaintUniforms;
    if (!size || !supportsPaintDetails(map.id) || !finish?.uLive || !paint.clearcoat ||
        finish.uSkinFinish.value > 0.5 || finish.uPaintRoughness.value >= 0.30) {
      if (this.model) this.dispose();
      return;
    }
    if (this.model !== car.model || this.mapId !== map.id || this.target?.width !== size ||
        this.environment !== scene.environment || this.hour !== atmosphere.timeOfDay ||
        this.garage !== garage || this.lastPosition.distanceToSquared(state.position) > TELEPORT_DISTANCE ** 2) {
      this.invalidate();
      this.model = car.model;
      this.mapId = map.id;
      this.environment = scene.environment;
      this.hour = atmosphere.timeOfDay;
      this.garage = garage;
    }

    // The first regular render allocates the directional depth texture.
    // A comparison sampler cannot use the fallback colour texture.
    const sun = atmosphere.sun;
    if (renderer.shadowMap.enabled && sun?.castShadow && !sun.shadow.map) return;
    if (this.ready && (garage || game.state === 'menu' || game.state === 'paused' || !dt)) return;
    if (this.target?.width !== size) this._allocate(renderer, size);

    // The probe only sees static geometry. Turning the camera at a standstill
    // changes the sampling direction, not the contents of the cube.
    const speed = garage ? 0 : Math.abs(state.speed);
    const stopped = speed < STILL_SPEED &&
      this.lastPosition.distanceToSquared(state.position) < STILL_DISTANCE ** 2;
    const parked = this.ready && stopped && this.stillFace === FACE_COUNT;
    if (parked && this.mix === MAX_MIX) return;
    const crawling = this.ready && speed >= STILL_SPEED && speed < CRAWL_SPEED &&
      this.lastPosition.distanceToSquared(state.position) < CRAWL_DISTANCE ** 2;
    if (!parked && !crawling) {
      if (!stopped || !this.ready) this.lastPosition.copy(state.position);
      // Finish every face at the stopping point before parking the probe.
      if (this.ready) this.stillFace = stopped ? Math.max(0, this.stillFace) : -1;
      if (!this.ready || this._captureDue(dt)) this._capture(game, state.forward, camera);
    }

    // The oldest face moves farther out of date as the refresh rate falls.
    // Smooth even the deferred frames so a stride change never flashes the paint.
    const interval = Math.max(REFERENCE_INTERVAL, dt || REFERENCE_INTERVAL);
    this.interval = this.ready ? THREE.MathUtils.damp(this.interval, interval, MIX_RESPONSE, dt) : interval;
    const shift = stopped ? 0 : speed * this.interval * this.stride / HALF_MIX_DISTANCE;
    const target = Math.max(MIN_MIX / this.stride, MAX_MIX / (1 + shift * shift));
    this.mix = this.ready ? THREE.MathUtils.damp(this.mix, target, MIX_RESPONSE, dt) : target;
    if (stopped && MAX_MIX - this.mix < MIX_EPSILON) this.mix = MAX_MIX;
    setCarReflection(this.model, this.target.texture, this.mix);
    this.ready = true;
  }

  _nextFace(forward) {
    let best = 0;
    let highest = -1;
    for (let face = 0; face < FACE_COUNT; face++) {
      const score = ++this.age[face] * priority(face, forward);
      if (score > highest) {
        highest = score;
        best = face;
      }
    }
    this.age[best] = 0;
    return best;
  }

  _visibility(object, visible = false) {
    if (!object || object.visible === visible) return;
    this.flipped.push(object);
    object.visible = visible;
  }

  _restore(length) {
    while (this.flipped.length > length) {
      const object = this.flipped.pop();
      object.visible = !object.visible;
    }
  }

  _cullCity(tiles) {
    const { x, z } = this.lastPosition;
    for (const tile of tiles) {
      const { cx, cz } = tile.userData;
      if (Math.abs(cx - x) > CITY_REACH || Math.abs(cz - z) > CITY_REACH) this._visibility(tile);
    }
  }

  _prepareNearby(game) {
    const { roads, terrain, landmarks, scenery } = game;
    if (roads && this.roads !== roads) {
      this.roads = roads;
      for (const mesh of roads.group.children) {
        if (mesh.isInstancedMesh) this.roadPosts.push(mesh);
      }
      for (const mesh of [roads.asphaltMesh, roads.softMesh, roads.markingMesh, roads.railMesh]) {
        if (mesh) this.surfaces.push(indexSurface(mesh));
      }
      if (landmarks) {
        for (const mesh of landmarks.meshes) {
          if (!mesh.isInstancedMesh) this.surfaces.push(indexSurface(mesh));
        }
      }
    }
    // The reflection needs only the terrain directly around the vehicle.
    // Slide a single coarse patch over the same height texture. Its own
    // instance offsets leave the main view's LOD and chunk selection intact.
    const level = terrain?.levels?.[TERRAIN_LEVEL];
    if (level) {
      const { grid, chunksPerSide } = terrain;
      const cells = (grid.size - 1) / chunksPerSide;
      const span = cells * grid.cell;
      if (!this.ground && span >= 2 * FAR + level.step * grid.cell) {
        const geometry = level.geometry.clone();
        geometry.instanceCount = 1;
        geometry.setAttribute('aChunk', new THREE.InstancedBufferAttribute(new Float32Array(2), 2));
        this.ground = new THREE.Mesh(geometry, level.material);
        this.ground.frustumCulled = false;
      }
      if (this.ground) {
        const chunk = this.ground.geometry.attributes.aChunk;
        const x = this._patchStart(this.lastPosition.x, grid, cells, level.step);
        const z = this._patchStart(this.lastPosition.z, grid, cells, level.step);
        if (chunk.getX(0) !== x || chunk.getY(0) !== z) {
          chunk.setXY(0, x, z);
          chunk.needsUpdate = true;
        }
      }
    }
    if (this.cachePosition.distanceToSquared(this.lastPosition) <= CACHE_STEP ** 2 && this.ready) return;
    this.cachePosition.copy(this.lastPosition);
    this.bounds.min.copy(this.cachePosition).addScalar(-CACHE_REACH);
    this.bounds.max.copy(this.cachePosition).addScalar(CACHE_REACH + PROBE_HEIGHT);
    for (const surface of this.surfaces) selectNearby(surface, this.bounds);
    this.trees.length = 0;
    if (!scenery.tiles || !scenery.group) return;
    let used = 0;
    for (const tile of scenery.tiles) {
      if (tile.layer >= 2 || !this.bounds.intersectsSphere(tile.sphere)) continue;
      for (const mesh of tile.meshes) {
        if (!mesh.isInstancedMesh) continue;
        if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
        const nearby = [];
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, this.instanceTransform);
          this.instanceBounds.copy(mesh.geometry.boundingSphere).applyMatrix4(this.instanceTransform);
          // Static transforms are shared by all six faces until the probe
          // leaves the cache. Only the frustum test changes between faces.
          if (!this.bounds.intersectsSphere(this.instanceBounds)) continue;
          const entry = this.instancePool[used++] ??= { sphere: new THREE.Sphere() };
          entry.i = i;
          entry.sphere.copy(this.instanceBounds);
          nearby.push(entry);
        }
        if (nearby.length) this.trees.push({ mesh, nearby });
      }
    }
  }

  _patchStart(position, grid, cells, step) {
    const start = (position + grid.half) / grid.cell - cells / 2;
    return THREE.MathUtils.clamp(Math.round(start / step) * step, 0, grid.size - 1 - cells);
  }

  // A single forest tile spans 384–640 m. Drawing the whole tile for a
  // 48 m probe can submit more trees than the player's main camera.
  _collectInstances(mesh, nearby = null) {
    const { geometry, material, instanceColor, instanceMatrix } = mesh;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    let batch = this.batches.get(geometry);
    const count = nearby ? nearby.length : mesh.count;
    for (let n = 0; n < count; n++) {
      const i = nearby ? nearby[n].i : n;
      if (!nearby) {
        mesh.getMatrixAt(i, this.instanceTransform);
        this.instanceBounds.copy(geometry.boundingSphere).applyMatrix4(this.instanceTransform);
      }
      if (!this.frustum.intersectsSphere(nearby ? nearby[n].sphere : this.instanceBounds)) continue;
      if (!batch || batch.count === batch.instanceMatrix.count) {
        const capacity = batch ? batch.count * 2 : INITIAL_BATCH_SIZE;
        const next = new THREE.InstancedMesh(geometry, material, capacity);
        next.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        if (instanceColor) {
          next.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
          next.instanceColor.setUsage(THREE.DynamicDrawUsage);
        }
        next.frustumCulled = false;
        next.receiveShadow = mesh.receiveShadow;
        next.count = batch?.count ?? 0;
        if (batch) {
          next.instanceMatrix.array.set(batch.instanceMatrix.array);
          next.instanceColor?.array.set(batch.instanceColor.array);
          batch.removeFromParent();
          batch.dispose();
        }
        batch = next;
        this.batches.set(geometry, batch);
        this.forest.add(batch);
      }
      batch.instanceMatrix.copyAt(batch.count, instanceMatrix, i);
      batch.instanceColor?.copyAt(batch.count, instanceColor, i);
      batch.count++;
    }
  }

  _face(game, index) {
    const { renderer, terrain, scenery, scene } = game;
    const camera = this.cube.children[index];
    const length = this.flipped.length;
    // TerrainView uses camera.position for LOD, not the parent's world
    // transform. Keep the cube at identity and move each face directly.
    camera.position.copy(this.lastPosition);
    camera.position.y += PROBE_HEIGHT;
    camera.updateMatrixWorld();

    // The forest and terrain cull manually against the chase camera. Use
    // their distant tree meshes here so off-screen trees can reflect too.
    if (scenery.tiles || (!this.garage && this.surfaces.length)) {
      this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.viewProjection, renderer.coordinateSystem);
      if (!this.garage) {
        for (const surface of this.surfaces) trimToFace(surface, this.frustum);
      }
    }
    if (scenery.tiles) {
      for (const batch of this.batches.values()) batch.count = 0;
      if (!this.garage && scenery.group) {
        for (const entry of this.trees) this._collectInstances(entry.mesh, entry.nearby);
      } else {
        for (const tile of scenery.tiles) {
          const visible = tile.layer < 2 && this.frustum.intersectsSphere(tile.sphere);
          for (const mesh of tile.meshes) {
            if (mesh.isInstancedMesh && visible) this._collectInstances(mesh);
            this._visibility(mesh, !mesh.isInstancedMesh && visible && mesh.count > 0);
          }
          for (const mesh of tile.heroMeshes) this._visibility(mesh);
        }
      }
      for (const batch of this.batches.values()) {
        batch.visible = batch.count > 0;
        if (!batch.visible) continue;
        batch.instanceMatrix.needsUpdate = true;
        if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
      }
    }
    if (this.garage || !this.ground) terrain?.update(camera);
    // Rebuild the pyramid only once after all six sides of a fresh capture.
    this.target.texture.generateMipmaps = this.ready || index === FACE_COUNT - 1;
    renderer.setRenderTarget(this.target, index);
    renderer.render(scene, camera);
    this._restore(length);
  }

  _capture(game, forward, camera) {
    const { renderer, scene, atmosphere, scenery } = game;
    const { autoUpdate, needsUpdate } = renderer.shadowMap;
    const target = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace();
    const mip = renderer.getActiveMipmapLevel();
    const xr = renderer.xr.enabled;
    const alpha = renderer.getClearAlpha();
    const background = scene.background;
    const updateWorld = scene.matrixWorldAutoUpdate;
    let clipped = 0;
    renderer.getClearColor(this.clearColor);
    try {
      // Only static scenery is reflected. Share the previous main pass's
      // transforms and initialise once when the player or scene changes.
      if (updateWorld && !this.ready) scene.updateMatrixWorld();
      scene.matrixWorldAutoUpdate = false;
      renderer.shadowMap.autoUpdate = renderer.shadowMap.needsUpdate = false;
      renderer.xr.enabled = false;
      renderer.setClearColor(0, 0);
      scene.background = null;
      this._visibility(atmosphere.sky);
      this._visibility(atmosphere.stars);
      this._visibility(atmosphere.moon);
      this._visibility(scenery.sky);
      this._visibility(scenery.skyDome);
      this._visibility(scenery.skyGlow);
      this._visibility(scenery.horizon);
      this._visibility(scenery.life?.group);
      this._visibility(scenery.weather?.group);
      this._visibility(scenery.petalMesh);
      this._visibility(scenery.birds);
      this._visibility(scenery.bats?.group);
      this._visibility(scenery.forestEyeMesh);
      if (Array.isArray(scenery.lights)) {
        for (const light of scenery.lights) if (light.isLight) this._visibility(light);
      }
      if (this.mapId === 'tokyo') {
        if (scenery.kit?.tiles) this._cullCity(scenery.kit.tiles);
        if (scenery.parkKit?.tiles) this._cullCity(scenery.parkKit.tiles);
      }
      this._visibility(this.model);
      this._visibility(game.effects?.group);
      this._visibility(game.damage?.debris?.group);
      this._visibility(game.remotePlayers?.group);
      this._visibility(game.meta?.ghostCar?.group);
      this._visibility(game.adventure?.rival?.group);
      this._visibility(game.traffic?.group);
      this._visibility(game.apexMeeting?.spray?.mesh);
      this._visibility(game.apexMeeting?.rain);
      if (game.apexMeeting?.grid) {
        for (const bot of game.apexMeeting.grid.field) this._visibility(bot.car);
      }
      if (scenery.tiles) scene.add(this.forest);
      if (!this.garage) {
        this._prepareNearby(game);
        if (scenery.tiles) this._visibility(scenery.group);
        if (this.ground) {
          this._visibility(game.terrain.group);
          scene.add(this.ground);
        }
        for (const mesh of this.roadPosts) this._visibility(mesh);
        // Give Three just the nearby draw ranges for this pass. The main
        // camera gets the original groups back even when capture fails.
        for (const surface of this.surfaces) {
          const { mesh } = surface;
          surface.originalGroups = mesh.geometry.groups;
          surface.originalMaterial = mesh.material;
          mesh.geometry.groups = surface.ranges;
          mesh.material = surface.materials;
          clipped++;
        }
      }
      if (this.ready) {
        const index = this.stillFace < 0 ? this._nextFace(forward) : this.stillFace++;
        this._face(game, index);
      } else {
        this.age.fill(0);
        for (let i = 0; i < FACE_COUNT; i++) this._face(game, i);
      }
    } catch (error) {
      // Normally Game updates terrain immediately after capture.
      game.terrain?.update(camera);
      throw error;
    } finally {
      while (clipped > 0) {
        const surface = this.surfaces[--clipped];
        surface.mesh.geometry.groups = surface.originalGroups;
        surface.mesh.material = surface.originalMaterial;
      }
      this.ground?.removeFromParent();
      this.forest.removeFromParent();
      this._restore(0);
      scene.background = background;
      scene.matrixWorldAutoUpdate = updateWorld;
      renderer.setClearColor(this.clearColor, alpha);
      renderer.setRenderTarget(target, face, mip);
      renderer.xr.enabled = xr;
      renderer.shadowMap.autoUpdate = autoUpdate;
      renderer.shadowMap.needsUpdate = needsUpdate;
    }
  }
}
