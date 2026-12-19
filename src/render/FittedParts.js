import * as T from 'three';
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

function rotor(ceramic) {
  const { add, finish } = batch();
  const radius = ceramic ? .815 : .78;
  add(disk(radius,.063,-.389,48),ceramic ? 0x757981 : 0xbfc2c4);
  add(disk(.37,.085,-.347,24),0x353840);
  ring(10,a => add(disk(.022,.016,-.30,6).translate(0,.307,0).rotateX(a),0xbfc2c4));
  if (ceramic) {
    ring(21, a => {
      for (let j = 0; j < 3; j++)
        add(disk(.022,.009,-.355,6).translate(0,.486 + .113*j,0).rotateX(a+j*.061),0x202025);
    });
  } else {
    ring(14,a => add(new T.BoxGeometry(.007,.265,.012).rotateX(.52).translate(-.356,.59,0).rotateX(a),0x55585c));
  }
  return finish();
}

function caliper() {
  const { add, finish } = batch();
  add(new RoundedBoxGeometry(.138,.755,.253,1,.062).translate(-.274,0,.628),0xc32519);
  for (const y of [-.214,0,.214]) {
    add(disk(.102,.043,-.20,12).translate(0,y,.632),0xf2341c);
    add(disk(.06,.022,-.181,12).translate(0,y,.632),0xa21e13);
  }
  add(new T.BoxGeometry(.016,.52,.035).translate(-.195,0,.534),0xffe8c4);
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

const STOCK_DISCS = /Disc|GT3R_(?:Rotor|Satin|Machined)|A80_Steel/;
const STOCK_TYRES = /Tire|Tyre|Slick|A80_Trim/;

/** Per-visual inventory. No shared GLB material, geometry, vehicle or collision data is modified. */
export class FittedParts {
  constructor(model, id) {
    this.model = model;
    this.fit = FIT[id];
    this.id = id;
    this.faces = [];
    this.stockBrakes = [];
    this.rimMaterial = new T.MeshStandardMaterial({ vertexColors: true });
    this.brakeMaterial = new T.MeshStandardMaterial({ vertexColors: true, metalness: .46, roughness: .4 });
    this.cageMaterial = new T.MeshStandardMaterial({ vertexColors: true, metalness: .21, roughness: .43 });
    for (const [key,wheel] of model.wheels) {
      const pivot = model.wheelPivots.get(key);
      const brakeStart = this.stockBrakes.length;
      // Each imported face can be several independent primitives (hub, ring, bolts).
      wheel.traverse(node => {
        if (!node.isMesh) return;
        if (id === 'hatch') {
          if (node.material === model.rimMaterial) node.visible = false;
          return;
        }
        if (STOCK_TYRES.test(node.material.name)) return;
        if (STOCK_DISCS.test(node.material.name)) this.stockBrakes.push(node);
        else if (node.material.name === 'Thar_Brake_Caliper') {
          // The source model baked this caliper into the rotating wheel.
          this.fixedCalipers ??= [];
          this.fixedCalipers.push({ node,pivot });
          this.stockBrakes.push(node);
        } else node.visible = false;
      });
      for (const child of pivot.children) if (child !== wheel) this.stockBrakes.push(child);
      if (key === 'frontRight') this.frontBrakes = this.stockBrakes.slice(brakeStart);
      const side = pivot.position.x < 0 ? -1 : 1;
      const offset = side * this.fit.face[key.startsWith('front') ? 0 : 1];
      const mount = (parent,name) => {
        const root = new T.Group();
        root.name = name;
        root.position.set(offset,0,0);
        if (parent === pivot) root.position.add(wheel.position);
        root.scale.setScalar(this.fit.rim);
        if (side < 0) root.rotation.y = Math.PI;
        parent.add(root);
        return root;
      };
      this.faces.push({key, hub: mount(wheel,'FittedHub'), upright: mount(pivot,'BrakeUpright')});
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

  setStage(stage) {
    if (this.stage === stage) return;
    this.stage = stage;
    const bigBrake = stage >= 2;
    const ceramic = stage >= 3;
    // Stage 3 adds the safety cell and replaces the discs, retaining Stage 2 hood and six-pots.
    const panels = this.model.paintMaterials || [this.model.bodyMaterial];
    // Tokyo already uses a black carbon material for its roof and bonnet. Refinish the nose only.
    for (const mat of this.model.carbonMaterial ? panels.concat(this.model.carbonMaterial) : panels) {
      const u = mat.userData.carPaintUniforms;
      if (!u) continue;
      if (this.fit.hood) u.uBonnetFit.value.fromArray(this.fit.hood);
      u.uCarbonHood.value = !bigBrake ? 0 : this.fit.hood ? 1 : mat.userData.bonnet ? 2 : 0;
    }
    for (const node of this.stockBrakes) node.visible = !bigBrake;
    if (bigBrake) {
      this.caliper ??= caliper();
      this.rotor?.dispose();
      this.rotor = rotor(ceramic);
      for (const f of this.faces) {
        if (!f.disc) {
          f.disc = new T.Mesh(this.rotor,this.brakeMaterial);
          f.disc.name = 'BrakeDisc';
          f.hub.add(f.disc);
          f.caliper = new T.Mesh(this.caliper,this.brakeMaterial);
          f.caliper.name = 'SixPot';
          f.upright.add(f.caliper);
        }
        f.disc.geometry = this.rotor;
      }
    }
    for (const f of this.faces) if (f.disc) f.disc.visible = f.caliper.visible = bigBrake;
    if (ceramic && !this.cage) {
      this.cage = new T.Mesh(safetyCell(this.fit.cage),this.cageMaterial);
      this.cage.name = 'Stage3Cage';
      this.model.chassis.add(this.cage);
    }
    if (this.cage) this.cage.visible = ceramic;
    if (this.inspecting) this.inspectBrakes(true);
  }

  // Expose the front brake assembly for inspection, leaving the tyre in place.
  inspectBrakes(show) {
    const front = this.faces.find(f => f.key === 'frontRight');
    if (!front?.face) return;
    this.inspecting = show;
    // Stage 2+ already has an exposed rotor and six-pot caliper. For stock wheels
    // the rotor is missing or baked into the alloy, so use the steel assembly.
    const stock = !(this.stage >= 2);
    for (const node of this.frontBrakes) node.visible = stock && !show;
    if (show && stock && !this.brakePreview) {
      const group = new T.Group();
      group.add(new T.Mesh(rotor(false), this.brakeMaterial), new T.Mesh(caliper(), this.brakeMaterial));
      group.position.x = .31;
      front.upright.add(group);
      this.brakePreview = group;
    }
    front.face.visible = !show;
    if (this.brakePreview) this.brakePreview.visible = show && stock;
  }

  dispose() {
    this.brakePreview?.children.forEach(mesh => mesh.geometry.dispose());
    for (const f of this.faces) { f.hub.removeFromParent(); f.upright.removeFromParent(); }
    this.cage?.removeFromParent();
    for (const item of [this.cage?.geometry,this.shape,this.caliper,this.rotor,
      this.rimMaterial,this.cageMaterial,this.brakeMaterial]) item?.dispose();
  }
}
