import * as THREE from 'three';
import { createGLTFLoader } from './gltf.js';
import { hasRallyKit, loadRallyKit } from './RallyKit.js';
import { ExteriorDriver, removeStaticWheel } from './ExteriorDriver.js';
import { ProceduralCar, numberTexture } from './ProceduralCar.js';
import { computeCarPaintBounds, PAINT_MODES, patchCarPaint, setCarPaintUniforms } from './carPaintShader.js';
import { patchUnderglow } from './underglowLight.js';
import { attachEngineCover } from './EngineBay.js';
import { prepareGT3R } from './GT3R.js';
import { CARS, getCar } from '../vehicle/cars.js';

// Cars built in Blender (tools/blender/cars/): a GLB with nodes body, wheel_FL, wheel_FR, wheel_RL,
// wheel_RR in the game's frame (metres, front toward -Z, wheels on y = 0). ModelCar keeps the
// ProceduralCar interface (steering, wheel spin, suspension, paint, underglow), so CarVisual,
// RemotePlayers and the network code treat every car the same.

// Door centre Z, height and width in metres. Keep clear of handles, glazing and wheel arches.
const DOOR_FIT = {
  gt: [-0.03, 0.555, 0.56], thar: [-0.19, 0.83, 0.60], tokyo: [-0.30, 0.59, 0.56],
  raijin: [-0.04, 0.58, 0.57], strada: [-0.17, 0.485, 0.45], supra: [-0.07, 0.55, 0.56],
  vortice: [-.398, .495, .41],
};

const WHEEL_NODES = { frontLeft: 'wheel_FL', frontRight: 'wheel_FR', rearLeft: 'wheel_RL', rearRight: 'wheel_RR' };
const RIG_WHEEL_NODES = {
  frontLeft: { steer: 'Steer_FL', wheel: 'Wheel_FL' },
  frontRight: { steer: 'Steer_FR', wheel: 'Wheel_FR' },
  rearLeft: { wheel: 'Wheel_RL' },
  rearRight: { wheel: 'Wheel_RR' },
};
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const templates = new Map();
function cabinMesh(template, car) {
  const name = car.modelNodes?.cabin ?? getCar(car.id).modelNodes?.cabin;
  return name && template.getObjectByName(name);
}

const loading = new Map();
let rallyKitLoading = null;

// Bound both the transfer and the decode. Each car owns a loading manager
// so a stalled preview can't cancel an unrelated map or car download.
async function loadTimedModel(load) {
  const loader = createGLTFLoader();
  loader.manager = new THREE.LoadingManager();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Car model timed out'));
      loader.manager.abort();
    }, 12000);
  });
  try {
    return await Promise.race([load(loader), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Load car models once (all of them, or just `ids`); concurrent calls share the download.
 * Failures fall back to the procedural car.
 * @param {string[]} [ids]
 */
export function loadCarModels(ids) {
  const wanted = CARS.filter((car) => car.model && (!ids || ids.includes(car.id)));
  const tasks = wanted.map((car) => {
    if (!loading.has(car.id)) {
      loading.set(car.id, loadTimedModel(loader => loader.loadAsync(car.model))
        .then(({ scene }) => {
          const cabin = cabinMesh(scene, car);
          if (cabin && car.modelNodes?.staticWheel) removeStaticWheel(cabin, car.id);
          templates.set(car.id, scene);
        })
        .catch((error) => {
          loading.delete(car.id);
          console.warn(`[cars] ${car.id} model failed to load`, error);
        }));
    }
    return loading.get(car.id);
  });
  if (!ids || ids.includes('hatch')) {
    rallyKitLoading ??= loadTimedModel(loadRallyKit)
      .catch((error) => {
        rallyKitLoading = null;
        console.warn('[cars] rally kit failed to load', error);
      });
    tasks.push(rallyKitLoading);
  }
  return Promise.all(tasks);
}

/**
 * Release cached GLB templates not in `keepIds` to reclaim GPU/CPU memory on low-memory devices.
 * @param {Iterable<string>} [keepIds]
 */
export function trimCarModels(keepIds = []) {
  const keep = new Set(keepIds);
  for (const [id, scene] of templates) {
    if (keep.has(id)) continue;
    templates.delete(id);
    loading.delete(id);
    const disposed = new Set();
    scene.traverse((node) => {
      if (node.geometry && !disposed.has(node.geometry)) {
        disposed.add(node.geometry);
        node.geometry.dispose?.();
      }
      const mats = Array.isArray(node.material) ? node.material : (node.material ? [node.material] : []);
      for (const mat of mats) {
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
          const tex = mat?.[key];
          if (tex && !disposed.has(tex)) {
            disposed.add(tex);
            tex.dispose?.();
          }
        }
        if (mat && !disposed.has(mat)) {
          disposed.add(mat);
          mat.dispose?.();
        }
      }
    });
  }
}

/** True once this car's model is loaded and createCarModel will build its final visual. */
export function hasCarModel(carId) {
  const car = getCar(carId);
  return car.model ? templates.has(car.id) : hasRallyKit();
}

/**
 * The visual for a car id: a ModelCar when its model has loaded, else the procedural rally hatch.
 * @param {string} carId
 * @param {object} options  ProceduralCar options (color, name, wheelLayout).
 */
export function createCarModel(carId, options = {}) {
  const car = getCar(carId);
  const template = templates.get(car.id);
  const model = !car.model || !template
    ? new ProceduralCar(options)
    : new ModelCar({
      ...options,
      car,
      template,
      width: car.tuning?.inertiaBox?.width,
      chassisOffsetY: 0,
      underglowY: car.underglowY ?? (car.cockpit === 'suv' ? 0.36 : 0.12),
      underglow: options.underglow ?? car.underglow,
    });
  model.driver = new ExteriorDriver(model);
  model.userData.visualCarId = car.id;
  model.userData.visualReady = hasCarModel(car.id);
  return model;
}

/**
 * This instance's copy of a model material, with the car's finish applied (cars.js `finish`, by
 * material name, or `scan` for a baked-texture car): clear-coated paint, gloss trim, satin rubber,
 * alloy, lamps and glass. Materials without an entry are cleaned up for the export quirks below.
 */
function finishMode(spec) {
  if (spec === 'maskedBody') return PAINT_MODES.MASKED_BODY;
  if (spec === 'maskedRim') return PAINT_MODES.MASKED_RIM;
  if (spec === 'solid') return PAINT_MODES.SOLID_PAINT;
  return PAINT_MODES.TRIM_ONLY;
}

// The barrel sits in the shadow of the spokes. A single alloy primitive
// keeps its inner surface and the spoke faces on the same draw call.
const BARREL = /* glsl */ `
  float barrel = smoothstep(0.205, 0.236, length(vCarLocalPos.yz));
  float spoke = smoothstep(0.035, 0.123, abs(vCarLocalPos.x));
  outgoingLight *= mix(1.0, 0.23, barrel * (1.0 - spoke));
`;

const SIDEWALL = /* glsl */ `
  float shoulder = smoothstep(0.116, 0.14, abs(vCarLocalPos.x));
  float radius = length(vCarLocalPos.yz);
  float band = sin(radius * 1670.0) * (1.0 - smoothstep(.0007, .0024, fwidth(radius)));
  outgoingLight *= mix(.74, 1.0 + .11 * band, shoulder);
`;

function detailFinish(material, finish) {
  const prior = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  const shape = finish.barrel ? BARREL : finish.sidewall ? SIDEWALL : '';
  const bounce = finish.skyBounce ? /* glsl */ `
    // Grazing edges and upward-facing surfaces pick up more of the night sky.
    float up = clamp(dot(normal, viewMatrix[1].xyz) * .5 + .5, 0.0, 1.0);
    float edge = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
    outgoingLight += uNightFill * ${finish.skyBounce.toFixed(4)} * vec3(.67,.79,1.0)
      * (.10 + up * up + .45 * edge * edge);
  ` : '';
  material.onBeforeCompile = function onBeforeCompile(shader, renderer) {
    prior.call(this, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
      shape + bounce + '\n#include <opaque_fragment>');
  };
  material.customProgramCacheKey = function customProgramCacheKey() {
    return key.call(this) + '|detail-' + this.name + '-' + (finish.skyBounce || 0);
  };
}

// The emitting core is narrower than its lens. Both use the same surface so
// the highlight follows the housing through a dent without another draw call.
function lampCore(material, finish) {
  const [a, b, c] = (finish.projector || finish.lightGuide).map(n => n.toFixed(5));
  const core = finish.projector ? /* glsl */ `
    float r = length(vLampXY - vec2(${a}, ${b}));
    totalEmissiveRadiance *= 1.0 + 3.5 * (1.0 - smoothstep(.002, ${c}, r));
  ` : /* glsl */ `
    float centre = ${a} + vLampXY.x * (${b} + ${c} * vLampXY.x);
    float width = max(.002, fwidth(vLampXY.y));
    // Broaden the emitter where the guide turns into the rear shoulder.
    float tip = smoothstep(.65, .92, vLampXY.x);
    float core = 1.0 - smoothstep(.0004, .002 + .004 * tip + width, abs(vLampXY.y - centre));
    totalEmissiveRadiance *= (1.0 + .65 * tip) * (vec3(1.0) + vec3(1.5, 5.0, 3.0) * core);
  `;
  const prior = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  material.onBeforeCompile = function onBeforeCompile(shader, renderer) {
    prior.call(this, shader, renderer);
    const varying = 'varying vec2 vLampXY;\n';
    shader.vertexShader = varying + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvLampXY = vec2(abs(position.x), position.y);');
    shader.fragmentShader = varying + shader.fragmentShader.replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n' + core);
  };
  material.customProgramCacheKey = function customProgramCacheKey() {
    return key.call(this) + '|lamp-' + finish.role + '-' + [a, b, c].join('-');
  };
}

function makeFinish(material, car, hasVertexColors) {
  const name = material.name.replace(/\.\d+$/, '');
  const finish = car.bakedTexture ? car.finish?.scan : car.finish?.[name];
  let copy;
  if (finish) {
    const mode = finishMode(finish.paintMode);
    const useAo = Boolean(hasVertexColors && finish.vertexAoStrength > 0);
    const clearcoat = finish.clearcoat ?? 0;
    const MaterialCtor = clearcoat > 0 ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const params = {
      name: material.name,
      map: car.bakedTexture ? material.emissiveMap || material.map : material.map,
      aoMap: finish.aoMapIntensity ? material.aoMap || material.roughnessMap : null,
      aoMapIntensity: finish.aoMapIntensity ?? 1,
      roughnessMap: material.roughnessMap,
      metalnessMap: material.metalnessMap,
      emissiveMap: material.emissiveMap,
      color: finish.color ?? material.color,
      metalness: finish.metalness ?? 0,
      roughness: finish.roughness ?? 0.6,
      emissive: finish.emissive ?? 0x000000,
      emissiveIntensity: finish.emissiveIntensity ?? 1,
      envMapIntensity: finish.envMapIntensity ?? 1,
      transparent: Boolean(finish.transparent),
      opacity: finish.opacity ?? 1,
      depthWrite: !finish.transparent,
      vertexColors: useAo,
    };
    if (finish.panelMask) {
      params.map = params.emissiveMap = params.metalnessMap = params.roughnessMap = null;
    }
    if (params.map) params.map.colorSpace = THREE.SRGBColorSpace;
    if (finish.normalDetail && material.normalMap) {
      params.normalMap = material.normalMap;
      params.normalScale = material.normalScale.clone();
    }
    if (clearcoat > 0) {
      params.clearcoat = clearcoat;
      params.clearcoatRoughness = finish.clearcoatRoughness ?? 0.1;
    }
    copy = new MaterialCtor(params);
    copy.userData.role = finish.role || null;
    copy.userData.lens = Boolean(finish.lens || finish.role === 'lens');
    copy.userData.paintMode = mode;
    copy.userData.paintDefaults = finish;
    copy.userData.idleEmissive = finish.emissiveIntensity ?? 0.15;

    if (finish.paintMode || useAo || finish.grainStrength || name === 'Tokyo_Carbon') {
      patchCarPaint(copy, {
        mode, panelMask: finish.panelMask,
        paintMetalness: finish.defaultMetalness ?? finish.metalness ?? 0.35,
        paintRoughness: finish.defaultRoughness ?? finish.roughness ?? 0.18,
        paintClearcoat: finish.clearcoat ?? 0.9,
        rimMetalness: finish.rimMetalness ?? 0.88,
        rimRoughness: finish.rimRoughness ?? 0.2,
        flake: finish.flake ?? 0.18,
        blend: finish.blend ?? 0.65,
        vertexAoStrength: finish.vertexAoStrength ?? 0,
        grainStrength: finish.grainStrength ?? 0,
      });
    } else if (finish.saturation && finish.saturation !== 1) {
      // Legacy fallback for un-rebuilt baked scans.
      const amount = finish.saturation.toFixed(3);
      copy.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
          diffuseColor.rgb = max(mix(vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))), diffuseColor.rgb, ${amount}), 0.0);`);
      };
      copy.customProgramCacheKey = () => `scan-saturation-${amount}`;
    }
    if (copy.userData.carPaintUniforms && (finish.barrel || finish.sidewall || finish.skyBounce)) {
      detailFinish(copy, finish);
    }
    if (finish.projector || finish.lightGuide) lampCore(copy, finish);
    return copy;
  }
  copy = material.clone();
  // SketchUp exports write colours as sRGB values where glTF expects linear ones: everything comes out pale.
  if (car.srgbFactors && !copy.map) copy.color.convertSRGBToLinear();
  if (copy.metalness === 1 && !copy.metalnessMap) {
    // Exports that never set metalness get glTF's default of fully metal: plastics mirror the sky.
    copy.metalness = 0.05;
    copy.roughness = Math.min(copy.roughness, 0.6);
  }
  if (!hasVertexColors) copy.vertexColors = false;
  return copy;
}

export class ModelCar extends ProceduralCar {
  setNightFinish(night) {
    super.setNightFinish(night);
    for (const material of this.skyLitTrim || []) material.userData.carPaintUniforms.uNightFill.value = night ? 1 : 0;
  }

  // RemotePlayers uses the compact lamp API without a CarLights rig.
  setBraking(on) {
    if (!this.gtLamps) return super.setBraking(on);
    this.gtLamps.Stop.emissiveIntensity = on ? 2.4 : 0;
  }

  setHeadlamps(on) {
    super.setHeadlamps(on);
    if (this.gtLamps) this.gtLamps.Tail.emissiveIntensity = on ? 0.95 : 0;
  }

  build() {
    const { car, template } = this.options;
    this.carDef = car;
    if (car.id === 'gt') prepareGT3R(template);
    this.chassis = new THREE.Group();
    this.chassis.name = 'CarChassis';
    this.chassis.position.y = this.chassisOffsetY;
    this.add(this.chassis);
    // Present for the ProceduralCar setters; these materials are optional on imported cars.
    this.cockpit = new THREE.Group();
    this.steeringWheel = new THREE.Group();
    this.stripeMaterial = new THREE.MeshStandardMaterial();
    this.tailMaterial = new THREE.MeshStandardMaterial();
    this.reverseLampMaterial = new THREE.MeshStandardMaterial();
    this.rimMaterial = new THREE.MeshStandardMaterial();
    this.paintMaterials = [];
    this.rimMaterials = [];
    this.lensMaterials = [];
    this.ownMaterials = [this.stripeMaterial, this.tailMaterial, this.reverseLampMaterial, this.rimMaterial];
    this.ownGeometries = [];

    // Every instance gets its own material copies (paint colour, remote-car fading); geometry is shared.
    const copies = new Map();
    const own = (material, hasVertexColors, bonnet = false) => {
      const key = `${material.uuid}:${hasVertexColors ? 1 : 0}:${bonnet}`;
      if (!copies.has(key)) {
        const copy = makeFinish(material, car, hasVertexColors);
        if (copy.userData.paintDefaults?.skyBounce && copy.userData.carPaintUniforms) {
          (this.skyLitTrim ??= []).push(copy);
        }
        if (copy.userData.gtLamp) (this.gtLamps ??= {})[copy.userData.gtLamp] = copy;
        if (copy.name === 'Tokyo_Carbon') this.carbonMaterial = copy;
        if (copy.name === 'GT3R_Number') copy.visible = false; // superseded by the fitted door artwork
        if (copy.userData.role === 'paint') {
          copy.userData.bonnet = bonnet;
          this.paintSlot = this.paintSlot || copy;
          this.paintMaterials.push(copy);
        }
        if (['main', 'left', 'right'].includes(copy.userData.role)) {
          (this.auxLamps ??= {})[copy.userData.role] = copy;
        }
        if (copy.userData.role === 'tail') this.tailMaterial = copy;
        if (copy.userData.role === 'reverse') this.reverseLampMaterial = copy;
        if (copy.userData.role === 'rim') {
          this.rimMaterial = copy;
          this.rimMaterials.push(copy);
        }
        if (copy.userData.lens) {
          this.lensMaterial = copy;
          this.lensMaterials.push(copy);
        }
        patchUnderglow(copy);
        copies.set(key, copy);
        this.materials.push(copy);
        this.ownMaterials.push(copy);
      }
      return copies.get(key);
    };
    const instance = (node) => {
      const object = node.clone(true);
      // A multi-material panel can have unnamed primitives below its hinge.
      const lid = car.bonnet && object.getObjectByName(car.bonnet);
      object.traverse((child) => {
        if (!child.isMesh) return;
        const hasColors = Boolean(child.geometry?.attributes?.color);
        const onLid = Boolean(lid?.getObjectById(child.id));
        child.material = Array.isArray(child.material)
          ? child.material.map((m) => own(m, hasColors, onLid))
          : own(child.material, hasColors, onLid);
        child.castShadow = true;
        child.receiveShadow = true;
      });
      return object;
    };

    const scale = car.modelScale ?? 1;
    const yaw = car.modelYaw ?? 0;
    const flatBody = template.getObjectByName('body');
    let body;
    if (flatBody) {
      body = instance(flatBody);
      body.position.set(0, 0, 0);
      this.chassis.add(body);
      this.bodyMesh = body;
      if (car.bonnet) {
        this.bonnet = body.getObjectByName(car.bonnet);
        const nodes = car.modelNodes;
        this.engineBay = body.getObjectByName(nodes.engine);
        if (nodes.fan) this.coolingFan = this.engineBay?.getObjectByName(nodes.fan);
        if (nodes.wing) {
          this.wing = body.getObjectByName(nodes.wing);
          if (this.wing) this.wing.visible = false;
        }
        const angle = nodes.lidAngleDeg ? THREE.MathUtils.degToRad(nodes.lidAngleDeg) : 1.14;
        this.lidAngle = nodes.lid === 'rear' ? -angle : angle;
        this.setBonnet(0);
      }
      // Exterior cabin sits behind the glass. CarVisual swaps it for the animated driver layout.
      const exteriorCabin = cabinMesh(template, car);
      if (exteriorCabin) this.chassis.add(instance(exteriorCabin));
    } else {
      body = new THREE.Group();
      body.name = 'body';
      body.rotation.y = yaw;
      body.scale.setScalar(scale);
      const bodyPart = template.getObjectByName('Body');
      if (bodyPart) body.add(instance(bodyPart));
      this.chassis.add(body);
      this.bodyMesh = body;
    }
    this.paintable = false;
    this.bodyMaterial = new THREE.MeshStandardMaterial();
    this.ownMaterials.push(this.bodyMaterial);
    if (this.paintSlot) {
      this.bodyMaterial = this.paintSlot;
      this.paintable = true;
    }
    this.paintBounds = computeCarPaintBounds(body, (node) => {
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      return mats.some((m) => m?.userData?.paintMode !== undefined && m.userData.paintMode < PAINT_MODES.MASKED_RIM);
    });
    const paintTargets = this.paintMaterials?.length ? this.paintMaterials : [this.bodyMaterial];
    for (const mat of paintTargets) {
      setCarPaintUniforms(mat, {
        carBoundsMin: this.paintBounds.min,
        carBoundsSize: this.paintBounds.size,
      });
    }
    // Lamps the model does not have as separate parts (the scanned car's tail-light bar).
    for (const [x, y, z, w, h] of car.lamps?.tail || []) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.02), this.tailMaterial);
      lamp.position.set(x, y, z);
      this.chassis.add(lamp);
      this.ownGeometries.push(lamp.geometry);
    }

    if (flatBody) {
      for (const [key, nodeName] of Object.entries(WHEEL_NODES)) {
        const node = template.getObjectByName(nodeName);
        const pivot = new THREE.Group();
        pivot.name = `${key}_pivot`;
        pivot.position.copy(node.position);
        pivot.userData.restY = pivot.position.y;
        const wheel = new THREE.Group();
        wheel.name = `${key}_wheel`;
        const mesh = instance(node);
        mesh.position.set(0, 0, 0);
        // Spin about the tyre's own centre: thar.glb's wheel geometry sits 1.6 cm off its node origin,
        // which made every wheel wobble. Shift the spin axis there without moving the wheel on the car.
        mesh.updateMatrixWorld(true);
        const centre = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3());
        if (Math.abs(centre.y) > 0.005 || Math.abs(centre.z) > 0.005) {
          mesh.position.set(0, -centre.y, -centre.z);
          wheel.position.set(0, centre.y, centre.z);
        }
        wheel.add(mesh);
        pivot.add(wheel);
        const caliperNode = template.getObjectByName(`caliper_${nodeName.slice('wheel_'.length)}`);
        if (caliperNode) {
          const caliper = instance(caliperNode);
          caliper.position.copy(caliperNode.position).sub(node.position);
          pivot.add(caliper);
        }
        this.add(pivot);
        this.wheels.set(key, wheel);
        this.wheelPivots.set(key, pivot);
        this.wheelSpin.set(key, 0);
      }
    } else {
      for (const [key, spec] of Object.entries(RIG_WHEEL_NODES)) {
        const steerNode = spec.steer ? template.getObjectByName(spec.steer) : null;
        const wheelNode = template.getObjectByName(spec.wheel);
        const pivot = new THREE.Group();
        pivot.name = steerNode ? steerNode.name : `${key}_pivot`;
        const pivotPos = (steerNode ? steerNode.position.clone().add(wheelNode.position) : wheelNode.position.clone())
          .applyAxisAngle(Y_AXIS, yaw)
          .multiplyScalar(scale);
        pivot.position.copy(pivotPos);
        pivot.userData.restY = pivot.position.y;
        const wheel = new THREE.Group();
        wheel.name = wheelNode.name;
        const mesh = instance(wheelNode);
        mesh.position.set(0, 0, 0);
        mesh.rotation.y = yaw;
        mesh.scale.setScalar(scale);
        mesh.updateMatrixWorld(true);
        const centre = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3());
        const dx = Math.abs(centre.x) > 0.005 ? centre.x : 0;
        const dy = Math.abs(centre.y) > 0.005 ? centre.y : 0;
        const dz = Math.abs(centre.z) > 0.005 ? centre.z : 0;
        if (dx || dy || dz) {
          pivot.position.x += dx;
          mesh.position.set(-dx, -dy, -dz);
          wheel.position.set(0, dy, dz);
        }
        wheel.add(mesh);
        pivot.add(wheel);
        this.add(pivot);
        this.wheels.set(key, wheel);
        this.wheelPivots.set(key, pivot);
        this.wheelSpin.set(key, 0);
      }
    }
    if (!car.bonnet) this.moveCover = attachEngineCover(this, car);
    this.wheelCentreY = this.wheelPivots.get('frontLeft').position.y;
    if (car.factoryPaint) this.setPaint(car.factoryPaint);
    return this;
  }

  spinFan(dt, rpm) {
    if (!this.coolingFan) return;
    // Limit fan speed through the viscous coupling.
    const speed = Math.min(910, .63 * rpm);
    this.coolingFan.rotation.z -= speed * dt * Math.PI / 30;
  }

  setBonnet(fraction) {
    if (!this.bonnet || !this.engineBay) return;
    fraction = THREE.MathUtils.clamp(fraction, 0, 1);
    if (this.moveCover) this.moveCover(fraction);
    else {
      this.bonnet.rotation.x = this.lidAngle * fraction;
      this.engineBay.visible = fraction > 0;
    }
    this.syncEngineKits();
  }

  setPaint(paint) {
    if (!this.paintable) return this;
    this.setColor(paint.color);
    const targets = this.paintMaterials?.length ? this.paintMaterials : [this.bodyMaterial];
    for (const mat of targets) {
      const defs = mat.userData.paintDefaults || {};
      const metalness = paint.metalness ?? defs.defaultMetalness ?? defs.metalness ?? 0.35;
      const roughness = paint.roughness ?? defs.defaultRoughness ?? defs.roughness ?? 0.18;
      const clearcoat = paint.clearcoat ?? defs.clearcoat ?? 0.9;
      const clearcoatRoughness = paint.clearcoatRoughness ?? defs.clearcoatRoughness ?? (roughness > 0.28 ? 0.28 : 0.05);
      if (mat.userData.paintMode === PAINT_MODES.MASKED_BODY) {
        // Masked trim keeps its own finish while the paint uniforms change.
        setCarPaintUniforms(mat, {
          paint,
          paintMetalness: metalness,
          paintRoughness: roughness,
          paintClearcoat: clearcoat,
          clearcoatRoughness,
          carBoundsMin: this.paintBounds?.min,
          carBoundsSize: this.paintBounds?.size,
        });
      } else {
        mat.metalness = metalness;
        mat.roughness = roughness;
        if ('clearcoat' in mat) mat.clearcoat = clearcoat;
        if ('clearcoatRoughness' in mat) mat.clearcoatRoughness = clearcoatRoughness;
        setCarPaintUniforms(mat, {
          paint,
          clearcoatRoughness,
          carBoundsMin: this.paintBounds?.min,
          carBoundsSize: this.paintBounds?.size,
        });
      }
    }
    return this;
  }

  setColor(color) {
    this.color.set(color);
    if (!this.paintable) return this;
    const targets = this.paintMaterials?.length ? this.paintMaterials : [this.bodyMaterial];
    for (const mat of targets) {
      setCarPaintUniforms(mat, { color: this.color });
      if (mat.userData.paintMode !== PAINT_MODES.MASKED_BODY) {
        mat.color.copy(this.color);
      }
    }
    return this;
  }

  setRimColor(colorOrRim) {
    const isObj = colorOrRim && typeof colorOrRim === 'object' && !colorOrRim.isColor;
    const color = isObj ? colorOrRim.color : colorOrRim;
    const metalness = isObj && Number.isFinite(colorOrRim.metalness) ? colorOrRim.metalness : undefined;
    const roughness = isObj && Number.isFinite(colorOrRim.roughness) ? colorOrRim.roughness : undefined;
    if (!this.rimMaterials.length) {
      if (color !== undefined) this.rimMaterial.color.set(color);
      if (metalness !== undefined) this.rimMaterial.metalness = metalness;
      if (roughness !== undefined) this.rimMaterial.roughness = roughness;
      return this;
    }
    for (const mat of this.rimMaterials) {
      const defs = mat.userData.paintDefaults || {};
      if (defs.factorySilver && colorOrRim?.id === 'silver') {
        mat.color.set(defs.factorySilver);
        mat.roughness = defs.roughness;
        mat.metalness = defs.metalness;
      } else if (mat.userData.paintMode === PAINT_MODES.MASKED_RIM) {
        setCarPaintUniforms(mat, {
          rimColor: color,
          rimMetalness: metalness ?? defs.rimMetalness ?? 0.88,
          rimRoughness: roughness ?? defs.rimRoughness ?? 0.2,
        });
      } else {
        if (color !== undefined) mat.color.set(color);
        if (metalness !== undefined) mat.metalness = metalness;
        if (roughness !== undefined) mat.roughness = roughness;
      }
    }
    return this;
  }

  setNumber(number) {
    const text = String(number);
    if (!/^[0-9]{1,2}$/.test(text) || (this.doorBoard && this.number === text)) return this;
    this.number = text;
    if (!this.paintMaterials?.length) return this;
    this.doorBoard?.dispose();
    this.doorBoard = numberTexture(text);
    for (const material of this.paintMaterials) {
      const uniforms = material.userData.carPaintUniforms;
      if (!uniforms || material.userData.bonnet) continue;
      uniforms.uDoorFit.value.fromArray(DOOR_FIT[this.carDef.id]);
      uniforms.uDoorBoard.value = this.doorBoard;
    }
    return this;
  }

  /** Wheel pivots rest at the model's own axle height. */
  setSuspension(key, compression = 0) {
    const pivot = this.wheelPivots.get(key);
    if (!pivot) return;
    pivot.position.y = pivot.userData.restY + Math.max(-0.2, Math.min(0.2, compression));
  }

  dispose() {
    // The template's geometry and textures are shared by every instance: only drop this car's copies.
    this.doorBoard?.dispose();
    new Set(this.ownMaterials).forEach((material) => material.dispose());
    this.ownGeometries.forEach((geometry) => geometry.dispose());
    this.materials.length = 0;
  }
}
