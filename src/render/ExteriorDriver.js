import * as T from 'three';
import { DriverMotion, buildArms, poseArms } from './Driver.js';
import { batch, loft, tint } from './DriverGeometry.js';

const V = (x=0,y=0,z=0) => new T.Vector3(x,y,z);

// Chassis space, prior to suspension motion. These are the seats and steering
// columns in the exterior meshes, independent of the first-person camera.
const FIT = {
  //         wheel x, y, z, tilt, radius, helmet y, z, suit scale
  hatch:  [-.37,  .86, -.26, -.32, .17,  1.075, .235, 1],
  gt:     [-.335, .77, -.13, -.14, .15,  1.004, .209, .95],
  thar:   [ .414,1.20, -.125,-.31, .18,  1.505, .35, 1.085],
  tokyo:  [-.36,  .87, -.195,-.40, .162, 1.08, .224, 1],
  supra:  [-.367, .743, -.183, -.22, .169, 1.043, .253, .98],
  raijin: [-.38,  .90, -.27,  .36, .18,  1.106, .36, 1],
  strada: [-.36,  .74, -.33,  .34, .165, .959, .274, .96],
  vortice: [-.439, .685, -.45, .25, .152, .842, -.018, .92],
};

const ivory = 0xf2efe5, black = 0x12161d, red = 0xe43127;
function box(w,h,d,x,y,z) {
  return new T.BoxGeometry(w,h,d).translate(x,y,z);
}

function torso() {
  const suit = 0x30343c;
  const parts = [
    tint(loft([
      [-.45,.12,.08,0,.05],[-.39,.17,.115,0,.048],[-.3,.155,.106,0,.026],
      [-.14,.197,.125],[-.054,.215,.107],[0,.195,.091],[.036,.119,.071],[.042,.065,.059],
    ]).rotateX(-Math.PI/2),suit),
    tint(new T.CylinderGeometry(.069,.085,.132,16).translate(0,.052,0),black),
    tint(new T.TorusGeometry(.081,.009,6,20).rotateX(Math.PI/2).translate(0,.044,0),ivory),
  ];
  for (const side of [-1,1]) {
    // The webbing follows the suit over the shoulder, down to the lap buckle.
    const belt = [[-.015,.095],[.021,.053],[.033,.004],[.026,-.041],[.005,-.083],[-.10,-.122],[-.17,-.119],[-.39,-.067]];
    for (let i=1;i<belt.length;i++) {
      const [y,z] = belt[i-1], [ny,nz] = belt[i];
      const strap = box(.05,Math.hypot(ny-y,nz-z)+.005,.009,0,0,0);
      parts.push(tint(strap.rotateX(Math.atan2(nz-z,ny-y)).translate(side*.106,(y+ny)/2,(z+nz)/2),red));
    }
    for (const y of [-.115,-.088]) parts.push(tint(box(.059,.008,.014,side*.106,y,-.128),ivory));
    parts.push(tint(box(.04,.05,.01,side*.106,-.17,-.128),black));
    parts.push(tint(new T.SphereGeometry(1,10,8).scale(.09,.082,.247)
      .rotateX(.23).translate(side*.096,-.358,-.18),suit));
  }
  return batch(parts);
}

// A wraparound visor with a higher bottom edge at each hinge.
function visor(gasket = false) {
  const g = new T.PlaneGeometry(1,1,24,5);
  const p = g.attributes.position;
  for (let i=0;i<p.count;i++) {
    const angle = p.getX(i)*2.93, v = p.getY(i)+.5;
    const c = Math.cos(angle), bulge = gasket ? 0 : .0015+.005*Math.sin(v*Math.PI);
    p.setXYZ(i, (.124+bulge)*Math.sin(angle), .012 - .047*c + (.033+.045*c)*v + (gasket ? (v-.5)*.012 : 0),
      -(.15+bulge)*c-.007);
  }
  // The plane wraps towards -Z, so reverse its horizontal axis.
  g.scale(-1,1,1);
  g.computeVertexNormals();
  return g;
}

function helmet() {
  const shell = loft([
    [-.128,.055,.118,0,.047],[-.121,.091,.14,0,.035],[-.089,.108,.15,0,.019],
    [-.049,.119,.15,0,.01],[.016,.121,.145],[.056,.116,.14,0,-.003],
    [.093,.1,.119,0,-.009],[.117,.072,.09,0,-.014],[.133,.042,.059,0,-.015],[.14,0,0,0,-.015],
  ],28).rotateX(-Math.PI/2);
  const parts = [
    tint(shell,ivory),
    tint(visor(true),black),
    tint(loft([[-.134,.061,.12,0,.046],[-.126,.087,.14,0,.037],
      [-.119,.094,.144,0,.035]],28).rotateX(-Math.PI/2),black),
    tint(loft([[-.066,.116,.153,0,.014],[-.058,.119,.153,0,.012]],28).rotateX(-Math.PI/2),red),
    tint(loft([[-.072,.114,.153,0,.015],[-.069,.115,.153,0,.014]],28).rotateX(-Math.PI/2),black),
    tint(loft([[.067,.115,.139,0,-.004],[.07,.114,.137,0,-.005]],28).rotateX(-Math.PI/2),black),
    tint(loft([[.071,.113,.136,0,-.005],[.076,.11,.133,0,-.006]],28).rotateX(-Math.PI/2),red),
    tint(box(.054,.016,.008,0,-.096,-.169),black),
    tint(box(.048,.002,.008,0,-.096,-.17),0x60646b),
  ];
  for (const s of [-1,1]) {
    for (const [r,x,col] of [[.019,.119,black],[.012,.124,0xb9bdc4],[.006,.127,black]]) {
      parts.push(tint(new T.CylinderGeometry(r,r,.008,12).rotateZ(Math.PI/2).translate(s*x,.024,-.031),col));
    }
    parts.push(tint(box(.026,.007,.014,0,0,0).rotateY(s*.46).translate(s*.054,-.089,-.154),black));
    parts.push(tint(new T.SphereGeometry(1,8,6).scale(.012,.006,.025)
      .rotateX(-.5).translate(s*.038,.115,-.055),black));
  }
  return batch(parts);
}

function steeringWheel(gt, radius) {
  const parts = [];
  if (gt) {
    const outline = [[-1,.4],[-.67,.59],[.67,.59],[1,.4],[1,-.38],[.69,-.57],[-.69,-.57],[-1,-.38]];
    const rim = new T.CatmullRomCurve3(outline.map(([x,y])=>V(x*radius,y*radius,0)),true,'catmullrom',.17);
    parts.push(tint(new T.TubeGeometry(rim,32,.017,6,true),black),
      tint(box(.234,.108,.03,0,0,0),0x353940));
  } else {
    parts.push(tint(new T.TorusGeometry(radius,.018,6,28),black),
      tint(box(2*radius,.024,.025,0,0,0),0x4e5055),
      tint(box(.032,radius,.018,0,-radius*.5,0),0x4e5055),
      tint(new T.CylinderGeometry(.052,.054,.047,14).rotateX(Math.PI/2),black),
      tint(box(.018,.039,.039,0,radius,0),red));
  }
  return batch(parts);
}

// GLB cabins have a fixed wheel baked into the seat/dash batches. Exclude
// complete wheel triangles once on load, retaining the column and dashboard.
export function removeStaticWheel(cabin,id) {
  if (!FIT[id]) return;
  const [x,y,z,tilt,r] = FIT[id];
  const centre = V(x,y,z), point = V(), axis = V(1,0,0);
  cabin.updateWorldMatrix(true,true);
  cabin.traverse(node => {
    const g = node.geometry;
    if (!g?.index) return;
    const {position} = g.attributes;
    const inside = new Uint8Array(position.count);
    for (let i=0;i<position.count;i++) {
      point.fromBufferAttribute(position,i).applyMatrix4(node.matrixWorld)
        .sub(centre).applyAxisAngle(axis,-tilt);
      inside[i] = Math.abs(point.z)<.041 && Math.abs(point.x)<r+.024 && Math.abs(point.y)<r+.024;
    }
    const keep = [], idx = g.index.array;
    for (let i=0;i<idx.length;i+=3) {
      if (!(inside[idx[i]] && inside[idx[i+1]] && inside[idx[i+2]])) keep.push(idx[i],idx[i+1],idx[i+2]);
    }
    if (keep.length !== idx.length) g.setIndex(keep);
  });
}

export class ExteriorDriver extends T.Group {
  constructor(model) {
    super();
    this.name = 'ExteriorDriver';
    const id = model.carDef?.id ?? 'hatch';
    const [x,y,z,tilt,r,hy,hz,size] = FIT[id] ?? FIT.hatch;
    this.motion = new DriverMotion(id==='gt' || id==='strada' || id==='vortice');
    this.radius = r;
    this.sequential = id==='hatch' || id==='tokyo' || id==='supra';
    const fabric = new T.MeshStandardMaterial({vertexColors:true,roughness:.82});
    const shell = new T.MeshStandardMaterial({vertexColors:true,roughness:.28});
    const smoke = new T.MeshStandardMaterial({color:0x172331,roughness:.17,metalness:.53});
    model.materials.push(fabric,shell,smoke);
    model.ownMaterials?.push(fabric,shell,smoke);

    const shoulder = V(x,hy-.20*size,hz+.03);
    const suit = new T.Mesh(torso(),fabric);
    suit.position.copy(shoulder);
    suit.scale.setScalar(size);
    this.head = new T.Mesh(helmet(),shell);
    this.head.add(new T.Mesh(visor(),smoke));
    this.head.scale.setScalar(size);
    this.head.position.set(x,hy,hz);
    this.add(suit,this.head);

    this.mount = new T.Group();
    this.mount.position.set(x,y,z);
    this.mount.rotation.x = tilt;
    if (id==='hatch') {
      this.wheel = model.steeringWheel;
    } else {
      this.wheel = new T.Mesh(steeringWheel(id==='gt',r),fabric);
      this.mount.add(this.wheel);
      this.add(this.mount);
    }
    this.arms = buildArms(this,shoulder,fabric);
    this.knob = V(-.02,y-.015,z+.07);
    this.lever = V(.10,y+.02,z+.08);
    this.traverse(node => {
      if (node.isMesh) {
        node.receiveShadow = true;
        if (model.ownGeometries && !model.ownGeometries.includes(node.geometry)) model.ownGeometries.push(node.geometry);
      }
    });
    model.chassis.add(this);
    this.update(0,0);
  }

  update(steerAngle,dt,state) {
    const m = this.motion;
    if (state) m.update(state,dt,this.sequential);
    else m.setSteering(steerAngle,dt);
    this.wheel.rotation.z = -m.turn;
    this.head.rotation.y = T.MathUtils.damp(this.head.rotation.y,
      T.MathUtils.clamp(-.14*m.turn - .4*(state?.slipAngle || 0),-.46,.46),8,dt);
    this.head.rotation.z = -.028*m.turn;
    this.head.rotation.x = -.035 - .055*(state?.brake || 0);
    if (this.sequential) {
      this.lever.z = this.mount.position.z+.08+.13*m.pull;
      this.knob.z = this.mount.position.z+.07+.265*Math.sin(m.stickAngle || 0);
    }
    poseArms(this.arms,m,this.mount,this.radius,false,this.knob,this.lever);
  }
}
