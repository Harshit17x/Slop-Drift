import * as T from 'three';
import { tyreCoat } from './RallyKit.js';
import { compoundGeometry, compoundMaterial } from './TunedTyres.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Measured in model space, metres. Wheel face offsets are from the corrected spin axis.
// Cage dimensions describe the roof rail, B hoop, front header and bottom of the A pillar.
const FIT = {
  hatch:  { rim: .224, face: [.116,.116], hood: [-2.09,-.88,.57,.68], cage: [.566,1.262,.60,-.235,-.79,.80] },
  gt:     { rim: .235, face: [.145,.145], hood: [-2.05,-.77,.47,.58], cage: [.508,1.151,.53,-.125,-.67,.76,.125] },
  thar:   { rim: .292, face: [.136,.136], hood: [-1.91,-.88,.63,.72], cage: [.645,1.736,1.36,-.455,-.80,1.08] },
  tokyo:  { rim: .234, face: [.117,.117], hood: [-2.06,-.87,.54,.69], cage: [.543,1.257,.56,-.160,-.77,.82] },
  raijin: { rim: .274, face: [.114,.114], hood: [-2.18,-.84,.53,.68], cage: [.541,1.234,.54,-.180,-.79,.80] },
  strada: { rim: .258, face: [.110,.128], hood: [-2.10,-.97,.42,.58], cage: [.502,1.087,.51,-.165,-.85,.68] },
  vortice: { rim: .258, rearRim: .274, nativeRim: 'silver', face: [.141,.144], hood: [-2.08,-1.12,.41,.63], cage: [.52,1.038,.42,-.27,-1.0,.65] },
  supra:  { rim: .224, face: [.125,.135], hood: null, cage: [.535,1.191,.55,-.160,-.70,.75] },
};

function ring(n, add) {
  for (let i = 0; i < n; i++) add(Math.PI * 2 * i / n);
}

// All accents share the face draw call. Recolour only the alloy vertices on finish swaps.
function batch() {
  const pieces = [];
  const alloy = [];
  let count = 0;
  function add(shape, tint = null) {
    const g = shape.index ? shape.toNonIndexed() : shape;
    if (shape !== g) shape.dispose();
    const size = g.attributes.position.count;
    const colors = new T.BufferAttribute(new Float32Array(size * 3), 3);
    if (tint === null) alloy.push([count, count + size]);
    const c = new T.Color(tint ?? 0xffffff);
    for (let j = 0; j < size; j++) colors.setXYZ(j, c.r, c.g, c.b);
    g.setAttribute('color', colors);
    count += size;
    pieces.push(g);
  }
  function finish() {
    const geometry = mergeGeometries(pieces);
    geometry.userData.alloy = alloy;
    pieces.forEach(g => g.dispose());
    return geometry;
  }
  return { add, finish };
}
const disk = (r, depth, x, sides = 40) => new T.CylinderGeometry(r, r, depth, sides)
  .rotateZ(Math.PI / 2).translate(x, 0, 0);
const lip = (radius, width, x) => new T.TorusGeometry(radius, width, 6, 48)
  .rotateY(Math.PI / 2).translate(x, 0, 0);

export function wheelFace(style, centerLock) {
  const { add, finish } = batch();
  // +X faces out. Barrel is open so brakes remain visible through the spokes.
  add(new T.CylinderGeometry(.985,.985,.75,48,1,true).rotateZ(Math.PI/2).translate(-.39,0,0),0x323438);
  add(lip(.949,.053,-.024));
  add(lip(.892,.016,-.034),0x72787d);
  function spoke(angle, y, z, y2, z2, width, tint) {
    const len = Math.hypot(y2 - y, z2 - z);
    add(new T.BoxGeometry(.078,len + .04,width).rotateX(Math.atan2(z2-z, y2-y))
      .translate(-.057,(y+y2)/2,(z+z2)/2).rotateX(angle),tint);
  }
  switch (style) {
    case 'mesh':
      ring(8, a => { for (const s of [-1,1]) spoke(a,.19,0,.875,s*.281,.091); });
      break;
    case 'y-spoke':
      ring(5, a => { for (const s of [-1,1]) {
        spoke(a,.19,s*.071,.50,s*.071,.09);
        spoke(a,.50,s*.071,.889,s*.297,.09);
      } });
      break;
    case 'twin-six':
      ring(6, a => { for (const s of [-1,1]) spoke(a,.18,s*.077,.913,s*.138,.078); });
      break;
    case 'turbine':
      ring(10, a => {
        spoke(a,.19,0,.48,-.042,.10);
        spoke(a,.48,-.042,.691,.012,.11);
        spoke(a,.691,.012,.904,.166,.14);
      });
      break;
    case 'beadlock':
      add(disk(.919,.065,-.056),0x353940);
      ring(8, a => {
        add(disk(.134,.017,-.021,16).translate(0,.578,0).rotateX(a));
        add(disk(.101,.018,-.015,16).translate(0,.578,0).rotateX(a),0x101216);
      });
      ring(14,a => add(disk(.045,.045,.026,6).translate(0,.942,0).rotateX(a),0xb5babe));
      break;
    case 'turbofan':
      add(disk(.87,.074,-.067));
      add(lip(.62,.016,-.03),0x696d72);
      ring(12, a => spoke(a,.76,0,.898,.15,.068,0xb5251c));
      break;
    case 'split-ten': ring(10, a => spoke(a,.19,0,.92,0,.095)); break;
    case 'six-spoke': ring(6, a => spoke(a,.19,0,.92,0,.201)); break;
    default: ring(5, a => spoke(a,.19,0,.92,0,.278));
  }
  add(disk(.246,.128,-.056,24));
  if (centerLock) {
    add(disk(.202,.078,.035,6),0xffaf29);
    add(disk(.088,.044,.056,12),0x15181a);
  } else {
    add(disk(.208,.026,.015,24),0x292d32);
    ring(5, a => add(disk(.04,.041,.039,6).translate(0,.15,0).rotateX(a),0xd2d9e4));
  }
  return finish();
}

function rotor(stage) {
  const { add, finish } = batch();
  const radius = [.66,.69,.78,.815][stage];
  const ceramic = stage === 3;
  add(disk(radius,.063,-.389,64),[0x939da8,0xc3cad1,0xd9dfe3,0x545c68][stage]);
  for (const r of [.398,radius-.024]) add(lip(r,.006,-.356),ceramic ? 0x9199a2 : 0x757f8a);
  add(disk(.37,.085,-.347,36),stage ? 0x343c49 : 0x606670);
  add(disk(.193,.108,-.323,24),0x858d98);
  add(disk(.117,.116,-.31,24),0x1a2028);
  ring(5,a => add(disk(.029,.062,-.25,6).translate(0,.163,0).rotateX(a),0xd3dbe4));
  ring(10,a => add(disk(.022,.016,-.30,6).translate(0,.307,0).rotateX(a),stage ? 0xd6dbe2 : 0x454d57));
  if (ceramic) {
    ring(24, a => {
      for (let j = 0; j < 3; j++)
        add(disk(.023,.009,-.355,8).translate(0,.486 + .113*j,0).rotateX(a+j*.061),0x10141b);
    });
  } else if (stage) {
    ring(stage===1 ? 8 : 16,a => add(new T.BoxGeometry(.007,stage===1 ? .205 : .3,.017)
      .rotateX(.52).translate(-.356,stage===1 ? .552 : .59,0).rotateX(a),0x55585c));
  }
  return finish();
}

function caliper(stage) {
  const { add, finish } = batch();
  const height = [.42,.54,.755,.78][stage];
  const offset = [.548,.567,.628,.653][stage];
  const color = [0x535c66,0xe5771e,0xe62a17,0xffbf18][stage];
  const edge = [0x363b42,0x973b12,0x941806,0xbb6808][stage];
  // Pad edges extend beyond the bridge. The opposite pistons sit behind the disc.
  add(new RoundedBoxGeometry(.06,height+.083,.19,1,.019).translate(-.322,0,offset-.035),
    stage===1 ? 0xf9c469 : 0x161921);
  add(new RoundedBoxGeometry(.14,height,.244,1,.048).translate(-.265,0,offset),color);
  const pistons = stage===0 ? [0] : stage===1 ? [-.118,.118] : [-.214,0,.214];
  for (const y of pistons) {
    for (const x of [-.20,-.465]) add(disk(.099,.052,x,20).translate(0,y,offset),edge);
    add(disk(.071,.023,-.172,20).translate(0,y,offset),color);
    add(disk(.022,.014,-.155,6).translate(0,y,offset),0x282e38);
  }
  add(new T.BoxGeometry(.017,height*.77,.029).translate(-.187,0,offset-.092),stage===3 ? 0x242833 : 0xffefd5);
  return finish();
}

function safetyCell([w, roof, rear, header, front, belt, crossbar = header]) {
  const { add, finish } = batch();
  const up = new T.Vector3(0,1,0);
  function tube(from,to,r = .022, tint = 0xf6ad36) {
    const a = new T.Vector3(...from), b = new T.Vector3(...to);
    const d = b.clone().sub(a);
    const q = new T.Quaternion().setFromUnitVectors(up,d.clone().normalize());
    const mid = a.lerp(b,.5);
    add(new T.CylinderGeometry(r,r,d.length()+.021,8).applyQuaternion(q).translate(mid.x,mid.y,mid.z), tint);
  }
  // The GT3 crossbar joins the roof rails behind the mirror sightline.
  for (const z of [rear, crossbar]) tube([-w,roof,z],[w,roof,z]);
  for (const sign of [-1,1]) {
    const x = sign*w;
    const side = x * 1.26;
    tube([x,roof,rear],[side,.32,rear]);
    tube([x,roof,rear],[x,roof,header]);
    tube([x,roof,header],[side,belt,front]);
    tube([side,belt,front],[side,.31,front]);
    tube([x,roof,rear],[side,.47,rear+.58]);
    tube([x,roof-.04,rear],[-side,.39,rear+.05],.018);
    tube([x,roof,rear-.20],[x,roof,header+.095],.031,0x232428);
  }
  return finish();
}

const STOCK_DISCS = /Disc|GT3R_(?:Rotor|Satin|Machined)|A80_Steel|VRT_Backing/;
const STOCK_TYRES = /Tire|Tyre|Slick|A80_Trim/;

/** Per-visual inventory. No shared GLB material, geometry, vehicle or collision data is modified. */
export class FittedParts {
  constructor(model, id) {
    this.model = model;
    this.fit = FIT[id];
    this.id = id;
    this.faces = [];
    this.stockBrakes = [];
    this.brakes = new Map();
    this.compounds = new Map();
    this.hiddenRubber = new T.MeshBasicMaterial({visible:false});
    this.rimMaterial = new T.MeshStandardMaterial({ vertexColors: true });
    this.brakeMaterial = new T.MeshStandardMaterial({ vertexColors: true, metalness: .46, roughness: .4, emissive: 0xffb42e, emissiveIntensity: 0 });
    this.cageMaterial = new T.MeshStandardMaterial({ vertexColors: true, metalness: .21, roughness: .43 });
    for (const [key,wheel] of model.wheels) {
      const pivot = model.wheelPivots.get(key);
      const rubber = [];
      const original = [];
      const brakeStart = this.stockBrakes.length;
      // Each imported face can be several independent primitives (hub, ring, bolts).
      wheel.traverse(node => {
        if (!node.isMesh) return;
        if (id === 'hatch' ? node.material !== model.rimMaterial : STOCK_TYRES.test(node.material.name)) {
          rubber.push({node,material:node.material});
          return;
        }
        if (STOCK_DISCS.test(node.material.name)) this.stockBrakes.push(node);
        else if (node.material.name === 'Thar_Brake_Caliper') {
          // The source model baked this caliper into the rotating wheel.
          this.fixedCalipers ??= [];
          this.fixedCalipers.push({ node,pivot });
          this.stockBrakes.push(node);
        } else {
          if (this.fit.nativeRim) original.push(node);
          node.visible = false;
        }
      });
      for (const child of pivot.children) if (child !== wheel) this.stockBrakes.push(child);
      if (key === 'frontRight') this.frontBrakes = this.stockBrakes.slice(brakeStart);
      const side = pivot.position.x < 0 ? -1 : 1;
      const rear = key.startsWith('rear');
      const offset = side * this.fit.face[rear ? 1 : 0];
      const mount = (parent,name) => {
        const root = new T.Group();
        root.name = name;
        root.position.set(offset,0,0);
        if (parent === pivot) root.position.add(wheel.position);
        root.scale.setScalar(rear ? this.fit.rearRim ?? this.fit.rim : this.fit.rim);
        if (side < 0) root.rotation.y = Math.PI;
        parent.add(root);
        return root;
      };
      this.faces.push({key, rubber, original, hub: mount(wheel,'FittedHub'), upright: mount(pivot,'BrakeUpright')});
    }
    for (const { node,pivot } of this.fixedCalipers || []) pivot.attach(node);
  }

  setRim(rim) {
    const key = rim.spokeStyle + '/' + Boolean(rim.centerLock);
    if (key !== this.key) {
      const geometry = wheelFace(rim.spokeStyle, rim.centerLock);
      for (const f of this.faces) {
        if (f.face) f.face.geometry = geometry;
        else {
          f.face = new T.Mesh(geometry,this.rimMaterial);
          f.face.name = 'FittedRim';
          f.hub.add(f.face);
        }
      }
      this.shape?.dispose();
      this.shape = geometry;
      this.key = key;
    }
    if (this.currentRim === rim) return;
    this.currentRim = rim;
    // Keep the forged centre locks for the factory option, including locked previews.
    if (this.fit.nativeRim) {
      this.rimMaterial.visible = Boolean(rim.id && rim.id !== this.fit.nativeRim);
      for (const f of this.faces) {
        for (const node of f.original) node.visible = !this.rimMaterial.visible && f.face.visible;
      }
    }
    const color = new T.Color(rim.color);
    const colors = this.shape.attributes.color;
    for (const [start,end] of this.shape.userData.alloy) {
      for (let i = start; i < end; i++) colors.setXYZ(i,color.r,color.g,color.b);
    }
    colors.needsUpdate = true;
    this.rimMaterial.roughness = rim.roughness ?? .23;
    this.rimMaterial.metalness = rim.metalness ?? .87;
    this.tint = color;
  }

  setNight(night) {
    if (this.tint) this.rimMaterial.emissive.copy(this.tint).multiplyScalar(night ? .105 : .068);
  }

  setTyreStage(stage) {
    if (this.tyreStage === stage) return;
    this.tyreStage = stage;
    if (stage && !this.compounds.has(stage)) {
      const material = compoundMaterial(stage);
      const geometries = this.fit.face.map((width, axle) => {
        const pivot = this.model.wheelPivots.get(axle ? 'rearRight' : 'frontRight');
        const radius = axle ? this.fit.rearRim ?? this.fit.rim : this.fit.rim;
        return compoundGeometry(stage, radius, pivot.userData.restY, width, this.model.carDef?.tyreFit?.[axle]);
      });
      // Reuse the rally car's per-wheel mud values, including when returning from a preview.
      const materials = new Map();
      for (const {key} of this.faces) {
        const coat = this.model.tyreCoats?.get(key);
        const rubber = coat && key !== 'frontRight' ? material.clone() : material;
        if (coat) tyreCoat(rubber,coat);
        materials.set(key,rubber);
      }
      this.compounds.set(stage,{materials,geometries});
    }
    const compound = this.compounds.get(stage);
    for (const f of this.faces) {
      // Some GLBs parent the hub and stock disc to the rubber mesh. Keep its children visible.
      for (const {node,material} of f.rubber) node.material = compound ? this.hiddenRubber : material;
      if (compound) {
        const material = compound.materials.get(f.key);
        const geometry = compound.geometries[f.key.startsWith('front') ? 0 : 1];
        if (!f.tyre) {
          f.tyre = new T.Mesh(geometry,material);
          f.tyre.name = 'FittedTyre';
          f.tyre.rotation.y = f.hub.rotation.y;
          f.hub.parent.add(f.tyre);
        }
        f.tyre.geometry = geometry;
        f.tyre.material = material;
      }
      if (f.tyre) f.tyre.visible = Boolean(compound);
    }
  }

  brakeKit(stage) {
    if (!this.brakes.has(stage)) this.brakes.set(stage,{disc:rotor(stage), caliper:caliper(stage)});
    return this.brakes.get(stage);
  }

  setStage(stage) {
    if (this.stage === stage) return;
    this.stage = stage;
    const panels = this.model.paintMaterials || [this.model.bodyMaterial];
    for (const mat of this.model.carbonMaterial ? panels.concat(this.model.carbonMaterial) : panels) {
      const u = mat.userData.carPaintUniforms;
      if (!u) continue;
      if (this.fit.hood) u.uBonnetFit.value.fromArray(this.fit.hood);
      u.uCarbonHood.value = stage < 2 ? 0 : this.fit.hood ? 1 : mat.userData.bonnet ? 2 : 0;
    }
    for (const node of this.stockBrakes) node.visible = !stage;
    if (stage) {
      const kit = this.brakeKit(stage);
      for (const f of this.faces) {
        if (!f.disc) {
          f.disc = new T.Mesh(kit.disc,this.brakeMaterial);
          f.disc.name = 'BrakeDisc';
          f.hub.add(f.disc);
          f.caliper = new T.Mesh(kit.caliper,this.brakeMaterial);
          f.upright.add(f.caliper);
        }
        f.disc.geometry = kit.disc;
        f.caliper.geometry = kit.caliper;
        f.caliper.name = stage===1 ? 'SportPads' : 'SixPot';
      }
    }
    for (const f of this.faces) if (f.disc) f.disc.visible = f.caliper.visible = stage > 0;
    if (stage===3 && !this.cage) {
      this.cage = new T.Mesh(safetyCell(this.fit.cage),this.cageMaterial);
      this.cage.name = 'Stage3Cage';
      this.model.chassis.add(this.cage);
    }
    if (this.cage) this.cage.visible = stage===3;
    if (this.model.wing) this.model.wing.visible = stage === 3;
    if (this.inspecting) this.inspectBrakes(true);
  }

  inspectBrakes(show) {
    const front = this.faces.find(f => f.key === 'frontRight');
    if (!front?.face) return;
    this.inspecting = show;
    const stock = !this.stage;
    for (const node of this.frontBrakes) node.visible = stock && !show;
    if (show && stock && !this.brakePreview) {
      const kit = this.brakeKit(0);
      const group = new T.Group();
      group.add(new T.Mesh(kit.disc,this.brakeMaterial),new T.Mesh(kit.caliper,this.brakeMaterial));
      group.position.x = .26;
      front.upright.add(group);
      this.brakePreview = group;
    }
    front.face.visible = !show;
    for (const node of front.original) node.visible = !show && !this.rimMaterial.visible;
    if (front.disc) front.disc.position.x = front.caliper.position.x = show ? .26 : 0;
    if (this.brakePreview) this.brakePreview.visible = show && stock;
  }

  dispose() {
    for (const f of this.faces) {
      for (const {node,material} of f.rubber) node.material = material;
      f.tyre?.removeFromParent();
      f.hub.removeFromParent();
      f.upright.removeFromParent();
    }
    for (const {materials,geometries} of this.compounds.values()) {
      materials.get('frontRight').map.dispose();
      for (const material of new Set(materials.values())) material.dispose();
      for (const geometry of geometries) geometry.dispose();
    }
    for (const kit of this.brakes.values()) {
      kit.disc.dispose();
      kit.caliper.dispose();
    }
    this.cage?.removeFromParent();
    for (const item of [this.cage?.geometry,this.shape,this.hiddenRubber,
      this.rimMaterial,this.cageMaterial,this.brakeMaterial]) item?.dispose();
  }
}
