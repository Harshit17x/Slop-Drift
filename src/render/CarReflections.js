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
const FADE_START = 5;
const FADE_END = 48;
const FACE_COUNT = 6;
const INITIAL_BATCH_SIZE = 64;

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
  }

  invalidate() {
    if (this.model) setCarReflection(this.model, null, 0);
    this.ready = false;
  }

  dispose() {
    this.invalidate();
    this.target?.dispose();
    for (const batch of this.batches.values()) batch.dispose();
    this.batches.clear();
    this.forest.clear();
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

    this.lastPosition.copy(state.position);
    this._capture(game, state.forward, camera);
    this.ready = true;

    // At speed, the oldest face has moved several metres from the newest.
    // Ease back to the continuous sky before that difference becomes conspicuous.
    const fade = THREE.MathUtils.smoothstep(Math.abs(state.speed), FADE_START, FADE_END);
    setCarReflection(this.model, this.target.texture, THREE.MathUtils.lerp(MAX_MIX, MIN_MIX, fade));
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

  // A single forest tile spans 384–640 m. Drawing the whole tile for a
  // 48 m probe can submit more trees than the player's main camera.
  _collectInstances(mesh) {
    const { geometry, material, instanceColor, instanceMatrix } = mesh;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    let batch = this.batches.get(geometry);
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, this.instanceTransform);
      this.instanceBounds.copy(geometry.boundingSphere).applyMatrix4(this.instanceTransform);
      if (!this.frustum.intersectsSphere(this.instanceBounds)) continue;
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
    if (scenery.tiles) {
      this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.viewProjection, renderer.coordinateSystem);
      for (const batch of this.batches.values()) batch.count = 0;
      for (const tile of scenery.tiles) {
        const visible = tile.layer < 2 && this.frustum.intersectsSphere(tile.sphere);
        for (const mesh of tile.meshes) {
          if (mesh.isInstancedMesh && visible) this._collectInstances(mesh);
          this._visibility(mesh, !mesh.isInstancedMesh && visible && mesh.count > 0);
        }
        for (const mesh of tile.heroMeshes) this._visibility(mesh);
      }
      for (const batch of this.batches.values()) {
        batch.visible = batch.count > 0;
        if (!batch.visible) continue;
        batch.instanceMatrix.needsUpdate = true;
        if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
      }
    }
    terrain?.update(camera);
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
      if (game.apexMeeting?.grid) {
        for (const bot of game.apexMeeting.grid.field) this._visibility(bot.car);
      }
      if (scenery.tiles) scene.add(this.forest);
      if (this.ready) {
        this._face(game, this._nextFace(forward));
      } else {
        this.age.fill(0);
        for (let i = 0; i < FACE_COUNT; i++) this._face(game, i);
      }
    } catch (error) {
      // Normally Game updates terrain immediately after capture.
      game.terrain?.update(camera);
      throw error;
    } finally {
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
