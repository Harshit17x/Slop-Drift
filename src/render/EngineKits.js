import * as T from 'three';
import { assembly } from './GarageParts.js';

// Mounts are relative to the centre of the block in each engineBay, in metres.
// The filter points outwards, towards the grille or the rear deck.
const mounts = {
  hatch: {
    y: .71, z: -1.47,
    filter: [-.50,.091,-.212], inlet: [-.31,-.01,.055],
    turbo: [.394,.082,-.158], outlet: [.239,.045,.116],
    head: [0,.056,-.02,.305,.612,4], transverse: true,
  },
  thar: {
    y: 1.08, z: -1.37,
    filter: [.414,.072,-.147], inlet: [.137,.02,.293],
    turbo: [-.299,.081,-.156], outlet: [-.148,.046,.21],
    head: [-.018,.104,0,.262,.637,4],
  },
  tokyo: {
    y: .695, z: -1.423,
    filter: [.447,.058,-.115], inlet: [.30,.072,.252],
    turbo: [-.405,.102,.139], outlet: [-.135,.044,-.197],
    head: [.312,.047,-.087,.135,.381,2], banks: true,
  },
  raijin: {
    y: .746, z: -1.53,
    filter: [.391,.049,-.285], inlet: [.10,.05,-.256],
    turbo: [.397,.065,.037], outlet: [.068,.066,.269],
    head: [.233,.049,.027,.166,.605,3], banks: true, twin: true,
  },
  gt: {
    y: .799, z: 1.315, rear: true, individualThrottles: true,
    turbo: [.38,.087,.19], outlet: [.159,.135,-.156],
    head: [.31,.061,-.048,.155,.402,3], banks: true, twin: true,
  },
  strada: {
    y: .74, z: 1.2625, rear: true,
    filter: [.34,.055,-.192], inlet: [.101,.051,-.177],
    turbo: [.371,.094,.103], outlet: [.092,.04,.242],
    head: [.226,.049,-.067,.14,.409,4], banks: true, twin: true,
  },
  vortice: {
    y: .752, z: 1.29, rear: true,
    filter: [.369,.091,-.115], inlet: [.115,.073,-.202],
    turbo: [.39,.085,.131], outlet: [.108,.068,.247],
    head: [.225,.066,0,.139,.515,5], banks: true, twin: true,
  },
  supra: {
    y: .65, z: -1.35,
    filter: [.394,.049,-.428], inlet: [.298,-.012,-.172],
    turbo: [.325,.073,-.012], outlet: [-.20,.064,-.32],
    head: [0,.095,-.03,.264,.567,6],
  },
};

const alloy = 0xdbe6ee, steel = 0x687889, black = 0x11151d, scarlet = 0xff2418;
const blue = 0x1060ef, bronze = 0xf39b39;
const both = [-1,1];
const halfPi = Math.PI/2;

// A tapered cotton element with real pleats. The ribs stay readable while orbiting.
function filter(parts,x,y,z,r,length,dir) {
  const {add,cylinder} = parts;
  const pleats = new T.CylinderGeometry(r*.76,r,length,48,1,true).toNonIndexed();
  const p = pleats.attributes.position;
  for (let i=0;i<p.count;i++) {
    const angle = Math.atan2(p.getX(i),p.getZ(i));
    if (Math.round(angle*24/Math.PI)%2) {
      p.setX(i,p.getX(i)*.85);
      p.setZ(i,p.getZ(i)*.85);
    }
  }
  pleats.computeVertexNormals();
  const tilt = dir*halfPi;
  add(pleats,scarlet,x,y,z,tilt);
  const tip = z+dir*length*.5, base = z-dir*length*.5;
  cylinder(black,r*1.04,.024,x,y,base,tilt);
  cylinder(alloy,r,.01,x,y,base+dir*.015,tilt);
  cylinder(black,r*.81,.023,x,y,tip,tilt);
  cylinder(alloy,r*.68,.01,x,y,tip+dir*.013,tilt);
  cylinder(black,r*.42,.014,x,y,tip+dir*.016,tilt);
}

function intake(parts, spec, side) {
  const {hose,cylinder} = parts;
  if (spec.individualThrottles) {
    // The naturally aspirated flat-six has six individual throttle bodies.
    for (const z of [-.176,0,.176]) {
      const x = side*.149;
      cylinder(black,.077,.027,x,.143,z);
      cylinder(scarlet,.071,.052,x,.177,z);
      for (let i=0;i<5;i++) cylinder(i===4?alloy:0x9d1510,.073,.006,x,.156+i*.012,z);
      cylinder(black,.052,.009,x,.209,z);
      cylinder(bronze,.021,.012,x,.213,z);
    }
    return;
  }
  const dir = spec.rear ? 1 : -1;
  const [fx,y,z] = spec.filter, x = fx*side;
  const [ix,iy,iz] = spec.inlet;
  const r = spec.twin ? .087 : .11;
  const base = z-dir*r;
  filter(parts,x,y,z,r,r*2,dir);
  cylinder(steel,.066,.055,x,y,base-dir*.029,halfPi);
  cylinder(alloy,.069,.012,x,y,base-dir*.04,halfPi);
  hose(alloy,.046,[[x,y,base],[x,y,base-dir*.097],[x*.86,y+.016,iz-dir*.055],[side*ix,iy,iz]]);
}

// Cast compressor housing, inlet bell, impeller and a separate charge pipe with silicone couplers.
function turbo(parts, spec, side) {
  const {add,cylinder,hose,box} = parts;
  const [tx,y,z] = spec.turbo, x = side*tx;
  const [ox,oy,oz] = spec.outlet;
  const sign = Math.sign(x);
  const r = spec.twin ? .073 : .092;
  cylinder(steel,r*1.24,.104,x,y-.05,z);
  add(new T.TorusGeometry(r,r*.45,12,32),alloy,x,y,z,halfPi);
  cylinder(blue,r*.86,.052,x,y+.028,z);
  cylinder(alloy,r*.78,.018,x,y+.061,z);
  cylinder(black,r*.67,.012,x,y+.072,z);
  for (let i=0;i<9;i++) {
    const a = Math.PI*2*i/9;
    box(steel,r*.52,.009,.011,x+Math.cos(a)*r*.36,y+.08,z+Math.sin(a)*r*.36,0,-a+.38);
  }
  cylinder(bronze,r*.16,.024,x,y+.084,z);
  const dir = Math.sign(oz-z);
  // Keep the two flat-six banks visible between the filters and the outboard pipes.
  const bend = spec.individualThrottles ? x+sign*r : x-sign*r;
  hose(alloy,.04,[[bend,y,z],[bend,y+.042,z+dir*.089],
    [bend,y+.055,oz],[side*ox,oy+.078,oz],[side*ox,oy,oz]]);
  cylinder(blue,.048,.076,bend,y+.049,z+dir*.127,halfPi);
  for (const s of both) cylinder(alloy,.05,.01,bend,y+.049,z+dir*.127+s*.031,halfPi);
}

// The forged internals are enclosed. The visible top end gets machined cam covers,
// coil packs and head fasteners, laid out for the cylinder count and bank spacing.
function forged({box,cylinder},spec,side) {
  const [hx,y,z,w,d,count] = spec.head, x = side*hx;
  box(black,w+.016,.036,d+.016,x,y-.008,z);
  box(bronze,w,.054,d,x,y+.023,z);
  box(black,w*.47,.017,d*.91,x,y+.051,z);
  for (const s of both) {
    box(alloy,.009,.009,d*.91,x+s*w*.31,y+.053,z);
    for (let i=0;i<=count;i++) {
      cylinder(steel,.012,.014,x+s*w*.41,y+.051,z+d*.87*(i/count-.5));
    }
  }
  for (let i=0;i<count;i++) {
    const centre = z+d*.83*((i+.5)/count-.5);
    box(steel,w*.41,.019,d*.55/count,x,y+.063,centre);
    cylinder(alloy,.012,.013,x,y+.076,centre);
  }
  if (!spec.banks) cylinder(black,.034,.024,x-w*.30,y+.063,z-d*.34);
}

export function buildEngineKit(id, stage) {
  const spec = mounts[id];
  const parts = assembly();
  const build = [null,intake,turbo,forged][stage];
  const mirrored = stage === 3 ? spec.banks : spec.twin;
  for (const side of mirrored ? both : [1]) build(parts,spec,side);
  const mesh = parts.finish(['','High-flow intake','Twin-scroll turbo','Forged build'][stage]);
  mesh.material.emissive.setHex(0xffb42e);
  mesh.material.emissiveIntensity = 0;
  if (stage === 3 && spec.transverse) mesh.rotation.y = halfPi;
  mesh.position.set(0,spec.y,spec.z);
  return mesh;
}
