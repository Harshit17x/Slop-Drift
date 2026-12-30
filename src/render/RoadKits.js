import * as T from 'three';
import { assembly, bottleColours } from './GarageParts.js';

// [shelf height, rear bottle centre Z, bottle radius, stock tailpipe radius].
// Body coordinates at rest. On rear-engine cars the bottles sit ahead of the deck.
const fit = {
  hatch:  [1.005, 1.63, .104, .059],
  gt:     [ .877,  .76, .076, .068],
  thar:   [1.257, 1.79, .112, .062],
  tokyo:  [ .946, 1.17, .091, .079],
  raijin: [ .951, 1.04, .083, .058],
  strada: [ .811,  .68, .068, .079],
  vortice:[ .770,  .60, .064, .087],
  supra:  [ .893, 1.17, .085, .077],
};
const steel = 0xd7e6f3, black = 0x11151c, gold = 0xffb22b;
const halfPi = Math.PI / 2;

function bottles({add, cylinder, box}, id, stage) {
  const [base, rear, r] = fit[id];
  const twin = stage >= 2, cryo = stage === 3;
  const [paint, valve] = bottleColours[stage];
  const tank = (color, radius, length, x, y, z) => cylinder(color, radius, length, x, y, z, 0, 0, halfPi);
  // Horizontal straps hold each cylinder to a common rail behind the seats.
  for (const x of [-.22,.15]) box(black,.06,.075,twin ? r*4.5 : r*2, x,base-.023,rear-(twin ? r*1.1 : 0));
  for (let i=0; i<(twin ? 2 : 1); i++) {
    const z = rear-i*r*2.2, y = base+r;
    tank(paint,r,.54,-.04,y,z);
    add(new T.SphereGeometry(r,16,8),paint,.23,y,z);
    tank(black,r*.45,.055,.23+r,y,z);
    tank(gold,.027,.086,.28+r,y,z);
    cylinder(valve,.036,.025,.29+r,y+.034,z);
    tank(black,r+.005,.026,-.31,y,z);
    for (const x of [-.22,.15]) tank(steel,r+.006,.031,x,y,z);
    tank(cryo ? 0x1049b8 : 0xfaf4db,r+.002,.145,-.04,y,z);
    tank(valve,r+.003,.023,-.108,y,z);
    if (cryo) {
      for (const x of [.06,.095]) tank(0x06dafa,r+.004,.017,x,y,z);
    }
  }
  if (twin) cylinder(cryo ? valve : steel,.018,r*2.2,.315+r,base+r,rear-r*1.1,halfPi);
}

// Low-detail versions of the intake, turbine housings and cam covers under the rear glass.
// The high-detail assemblies and moving struts are only needed with the lid up.
function rearDeck({box, cylinder, add}, id, stage) {
  const gt = id === 'gt', v10 = id === 'vortice';
  const z = v10 ? 1.29 : gt ? 1.28 : 1.21;
  const y = v10 ? .843 : gt ? .90 : .824;
  for (const side of [-1,1]) {
    const x = side*.22;
    if (gt) {
      for (let i=-1; i<=1; i++) {
        cylinder(steel,.052,.074,side*.112,y,z+i*.127);
        cylinder(black,.044,.014,side*.112,y+.035,z+i*.127);
      }
    } else {
      cylinder(0xf53724,.06,.19,side*.335,y,z-.11,halfPi);
      cylinder(steel,.064,.022,side*.335,y,z-.205,halfPi);
    }
    if (stage >= 2) {
      add(new T.TorusGeometry(.067,.03,8,16),steel,side*.34,y,z+.124,halfPi);
      cylinder(0x1685ff,.039,.15,side*.259,y+.014,z+.11,0,0,halfPi);
    }
    if (stage === 3) {
      box(gold,.128,.055,.37,x,y+.015,z-.05);
      box(black,.047,.012,.33,x,y+.045,z-.05);
      for (let i=0; i<(v10 ? 5 : gt ? 3 : 4); i++) cylinder(steel,.018,.013,x,y+.055,z-.17+i*.085);
    }
  }
}

export function roadKit(car, engine, nitro) {
  const parts = assembly();
  if (nitro) bottles(parts,car.id,nitro);
  if (engine) {
    if (car.modelNodes?.lid === 'rear') rearDeck(parts,car.id,engine);
    // A polished sleeve, blued titanium, then a carbon jacket with a gold rim.
    const radius = fit[car.id][3] + engine*.003;
    const finish = [null,steel,0x298bff,gold][engine];
    for (const [x,y,z] of car.exhaustTips) {
      // The SUV's stock pipe ends under the floor, behind the bumper.
      const length = car.id === 'thar' ? .76 : .19;
      const end = z + outletExtension(engine);
      parts.cylinder(engine===3 ? black : 0x71849a,radius,length,x,y,end-length/2,halfPi);
      parts.cylinder(finish,radius+.002,.032,x,y,end-.015,halfPi);
      parts.cylinder(0x080a10,radius-.01,.006,x,y,end,halfPi);
      if (engine===3) parts.cylinder(steel,radius+.001,.01,x,y,end-.065,halfPi);
    }
  }
  const mesh = parts.finish('RoadKit');
  mesh.userData.engine = engine;
  mesh.userData.nitro = nitro;
  return mesh;
}

export const outletExtension = stage => stage ? .03 + .024*stage : 0;
