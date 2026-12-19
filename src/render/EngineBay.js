import * as T from 'three';
import { assembly } from './GarageParts.js';

// Measured in each GLB's body coordinates. Edges are [z, surface height, half width].
// The GT3 wing stays fixed behind the louvres. The Strada's existing V8 stays in its cabin mesh.
const covers = {
  thar: {
    materials: ['Thar_Paint'], hinge: [-.87,1.25,.67], lip: [-1.87,1.17,.575],
    floor: 1.11, height: 1.08, build: diesel,
  },
  tokyo: {
    materials: ['Tokyo_Carbon','Tokyo_DarkTrim','Tokyo_Paint'], hinge: [-.86,.913,.68], lip: [-1.986,.689,.586],
    floor: .62, height: .695, build: boxer,
  },
  raijin: {
    materials: ['RJ_Paint'], hinge: [-.89,.95,.68], lip: [-2.17,.78,.55],
    floor: .68, height: .746, build: twinTurboSix,
  },
  gt: {
    materials: ['GT3R_Glazing','GT_Body','GT3R_Satin'], hinge: [.91,1.14,.54], lip: [1.72,.92,.49],
    floor: .825, height: .799, build: flatSix,
  },
  strada: {
    materials: ['Strada_Glass','Strada_Paint','Strada_LampHousing'], hinge: [.77,1.068,.54], lip: [1.755,.84,.5],
    floor: .79, height: .74, build: hybridV8,
  },
};

// The paint, vents and glass are batched with the rest of the shell by material in these
// exports. Split triangles at the same five planes so even a single large face can open.
// Keep the original geometry untouched for driving, damage and other instances.
function cutPanel(source, spec) {
  const [z0,,w0] = spec.hinge, [z1,,w1] = spec.lip;
  const width = z => w0 + (w1-w0) * (z-z0) / (z1-z0);
  const planes = [
    p => p.z - Math.min(z0,z1), p => Math.max(z0,z1) - p.z, p => p.y - spec.floor,
    p => width(p.z) - p.x, p => width(p.z) + p.x,
  ];
  const pos = source.attributes.position;
  const vertices = Array.from({length: pos.count}, (_,i) => new T.Vector3().fromBufferAttribute(pos,i));
  const cuts = [], fixed = [], lid = [];
  const index = source.index?.array;
  function fan(polygon, target) {
    for (let j = 2; j < polygon.length; j++) target.push(polygon[0], polygon[j-1], polygon[j]);
  }
  for (let i = 0; i < (index?.length ?? pos.count); i += 3) {
    let poly = index ? [index[i],index[i+1],index[i+2]] : [i,i+1,i+2];
    if (planes.some(distance => poly.every(k => distance(vertices[k]) < 0))) {
      fixed.push(...poly);
      continue;
    }
    for (const distance of planes) {
      if (poly.every(k => distance(vertices[k]) >= 0)) continue;
      const inside = [], outside = [];
      let a = poly[poly.length-1], da = distance(vertices[a]);
      for (const b of poly) {
        const db = distance(vertices[b]);
        if (da * db < 0) {
          const t = da / (da-db);
          const k = vertices.length;
          vertices.push(vertices[a].clone().lerp(vertices[b],t));
          cuts.push([a,b,t]);
          inside.push(k);
          outside.push(k);
        }
        if (db >= 0) inside.push(b);
        if (db <= 0) outside.push(b);
        a = b;
        da = db;
      }
      fan(outside, fixed);
      poly = inside;
      if (poly.length < 3) break;
    }
    fan(poly, lid);
  }
  if (!lid.length) return null;
  const shell = new T.BufferGeometry().setIndex(fixed);
  const panel = new T.BufferGeometry().setIndex(lid);
  // Preserve normalized vertex colours, paint UVs and shading on both sides of each cut.
  for (const [name, attr] of Object.entries(source.attributes)) {
    const n = attr.itemSize;
    const data = new Float32Array(vertices.length*n);
    for (let i = 0; i < attr.count; i++) {
      for (let j = 0; j < n; j++) data[i*n+j] = attr.getComponent(i,j);
    }
    let k = attr.count*n;
    for (const [a,b,t] of cuts) {
      for (let j = 0; j < n; j++) data[k++] = T.MathUtils.lerp(data[a*n+j],data[b*n+j],t);
    }
    const shared = new T.BufferAttribute(data,n);
    shell.setAttribute(name,shared);
    panel.setAttribute(name,shared);
  }
  return {shell, panel};
}

export function attachEngineCover(model, car) {
  const spec = covers[car.id];
  if (!spec) return;
  const [z,y] = spec.hinge;
  const bay = model.engineBay = new T.Group();
  const hinge = model.bonnet = new T.Group();
  hinge.position.set(0,y,z);
  bay.name = car.engineLabel;
  bay.visible = false;
  bay.add(hinge);
  model.bodyMesh.add(bay);
  let preview;
  return fraction => {
    const open = fraction > 0;
    if (open && !preview) preview = fitEngine(model, spec);
    hinge.rotation.x = (z < 0 ? 1.35 : -1.54) * fraction;
    if (open) preview.updateStruts();
    if (open === bay.visible) return;
    for (const mesh of preview.originals) mesh.visible = !open;
    bay.visible = open;
  };
}

function fitEngine(model, spec) {
  const {engineBay, bonnet} = model;
  const originals = [];
  const liner = new T.MeshStandardMaterial({color:0x303641, roughness:.76, side:T.BackSide});
  model.ownMaterials.push(liner);
  // The preview group is still hidden here, so traverseVisible visits only the original shell.
  model.bodyMesh.traverseVisible(node => {
    if (!node.isMesh || !spec.materials.includes(node.material.name)) return;
    const pieces = cutPanel(node.geometry, spec);
    if (!pieces) return;
    originals.push(node);
    const {shell,panel} = pieces;
    model.ownGeometries.push(shell,panel);
    const fixed = new T.Mesh(shell,node.material);
    fixed.castShadow = node.castShadow;
    fixed.receiveShadow = node.receiveShadow;
    engineBay.add(fixed);
    const cover = new T.Mesh(panel,node.material);
    cover.position.copy(bonnet.position).negate();
    bonnet.add(cover);
    if (node.material.side === T.FrontSide) {
      const underside = new T.Mesh(panel,liner);
      underside.position.copy(cover.position);
      bonnet.add(underside);
    }
  });
  const parts = assembly();
  const z = (spec.hinge[0]+spec.lip[0])/2;
  engineWell(parts, spec);
  spec.build(parts);
  const engine = parts.finish(engineBay.name);
  engine.position.set(0,spec.height,z);
  model.ownGeometries.push(engine.geometry);
  model.ownMaterials.push(engine.material);
  engineBay.add(engine);
  return {originals, updateStruts: fitHardware(model,spec)};
}

const black = 0x141820, iron = 0x434e60, alloy = 0xc1ccdb, red = 0xdf291c;
const amber = 0xffb020, blue = 0x175ecc;
const sides = [-1,1];

// Ribs rotate with the panel. Each gas strut extends between a fixed mount and the moving lid.
function fitHardware(model, {hinge, lip}) {
  const [z0,y0,w0] = hinge, [z1,y1,w1] = lip;
  const dz = z1-z0, dy = y1-y0;
  const ribs = assembly();
  const rods = [];
  const up = new T.Vector3(0,1,0);
  const end = new T.Vector3();
  const geometry = new T.CylinderGeometry(.011,.011,1,10).translate(0,.5,0);
  const material = new T.MeshStandardMaterial({color:alloy,metalness:.5,roughness:.32});
  model.ownGeometries.push(geometry);
  model.ownMaterials.push(material);
  for (const side of sides) {
    const x = side*(w1-.055);
    ribs.hose(black,.022,[[x,-.066,dz*.04],[x,dy*.38-.076,dz*.38],[x,dy*.91-.078,dz*.91]]);
    ribs.hose(black,.018,[[x,dy*.11-.065,dz*.11],[0,dy*.46-.069,dz*.46],[-x,dy*.82-.072,dz*.82]]);
    ribs.box(iron,.088,.037,.1,x,-.066,dz*.05);
    for (const t of [.12,.59,.8]) ribs.cylinder(alloy,.011,.021,x,t*dy-.094,dz*t);
    const rod = new T.Mesh(geometry, material);
    rod.position.set(side*(w0-.065),y0+dy*.42-.11,z0+dz*.42);
    model.engineBay.add(rod);
    rods.push({rod, mount:new T.Vector3(x,.59*dy-.079,dz*.59)});
  }
  ribs.box(black,w1*2-.08,.035,.043,0,-.068,dz*.055);
  const frame = ribs.finish('Cover reinforcement');
  model.ownGeometries.push(frame.geometry);
  model.ownMaterials.push(frame.material);
  model.bonnet.add(frame);
  return () => {
    for (const {rod,mount} of rods) {
      end.copy(mount).applyQuaternion(model.bonnet.quaternion).add(model.bonnet.position).sub(rod.position);
      rod.scale.y = end.length();
      rod.quaternion.setFromUnitVectors(up,end.normalize());
    }
  };
}

function engineWell({add, box, cylinder, hose}, {hinge, lip, height}) {
  const length = Math.abs(lip[0]-hinge[0]);
  const width = hinge[2] + lip[2];
  const front = Math.sign(lip[0]);
  box(black,width+.32,.06,length+.17,0,-.31,0);
  for (const edge of [hinge,lip]) {
    const top = edge[1]-height-.065;
    const z = (edge === lip ? front : -front)*(length/2+.012);
    box(black,edge[2]*2+.024,.32+top,.09,0,(top-.32)/2,z);
  }
  for (const s of sides) {
    const x = s*(hinge[2]-.1), z = -front*length*.28;
    // Match the sloping, tapered opening so the inner walls stay below the fenders.
    const wall = new T.BoxGeometry(.076,.4,length);
    const position = wall.attributes.position;
    for (let i=0; i<position.count; i++) {
      const edge = position.getZ(i)*front > 0 ? lip : hinge;
      position.setX(i, position.getX(i) + s*(edge[2]-.023));
      position.setY(i, position.getY(i) > 0 ? edge[1]-height-.083 : -.32);
    }
    wall.computeVertexNormals();
    add(wall,black,0,0,0);
    cylinder(iron,.092,.28,x,-.085,z);
    cylinder(alloy,.064,.025,x,.06,z);
    cylinder(black,.037,.03,x,.069,z);
    cylinder(alloy,.016,.035,x,.077,z);
    for (const a of [0,2.094,4.189]) cylinder(alloy,.009,.017,x+.076*Math.sin(a),.057,z+.076*Math.cos(a));
    // Wiring harness along the firewall.
    hose(iron,.016,[[x,.004,z],[x*.85,.047,-front*length*.4],[x*.44,.048,-front*length*.44],[0,0,-front*length*.44]]);
  }
  box(iron,width*.81,.06,.075,0,lip[1]-height-.08,front*(length/2-.04));
  for (const x of [-.36,-.24,.24,.36]) cylinder(alloy,.012,.017,x,lip[1]-height-.045,front*(length/2-.04));
}

function turbo({add, cylinder}, x,y,z) {
  add(new T.TorusGeometry(.069,.033,10,24),alloy,x,y,z,Math.PI/2);
  cylinder(iron,.053,.036,x,y,z);
  cylinder(black,.037,.036,x,y+.003,z);
  cylinder(alloy,.014,.05,x,y+.01,z);
}

function diesel(parts) {
  const {box,cylinder,hose} = parts;
  box(iron,.37,.34,.7,0,-.185,0);
  box(black,.32,.088,.65,0,.017,0);
  box(iron,.23,.02,.54,-.018,.064,.015);
  for (let i = 0; i < 4; i++) {
    const z = i*.138-.19;
    box(black,.22,.026,.064,-.036,.078,z);
    cylinder(alloy,.023,.09,.137,.05,z);
    hose(alloy,.012,[[.137,.092,z],[.19,.096,z],[.206,.045,z+.03]]);
    hose(iron,.038,[[-.15,-.052,z],[-.25,-.02,z],[-.29,-.015,-.12]]);
  }
  cylinder(alloy,.019,.57,.206,.042,0,Math.PI/2);
  cylinder(amber,.042,.03,-.057,.089,-.227);
  box(black,.052,.012,.012,-.057,.104,-.227);
  turbo(parts,-.299,.018,-.156);
  box(black,.262,.22,.32,.415,-.093,-.115);
  for (let i=0;i<8;i++) box(iron,.209,.014,.014,.415,.019,-.238+i*.034);
  hose(alloy,.041,[[-.395,0,-.156],[-.457,.014,-.07],[-.412,.036,.248],[-.226,.027,.3],[-.147,.021,.28]]);
  hose(black,.045,[[.412,.003,.014],[.393,.035,.245],[.264,.024,.349],[.1,.01,.316]]);
  box(iron,.195,.183,.244,-.462,-.1,.006);
  for (const s of sides) box(s<0?red:black,.052,.036,.041,-.47,.009,.089*s);
}

function boxer(parts) {
  const {box,cylinder,hose} = parts;
  box(iron,.86,.215,.48,0,-.158,-.063);
  for (const s of sides) {
    box(black,.19,.087,.429,s*.357,-.031,-.078);
    for (const z of [-.18,.025]) {
      hose(red,.043,[[s*.102,.049,z+.043],[s*.222,.067,z],[s*.303,.009,z]]);
      cylinder(alloy,.014,.02,s*.41,.017,z);
    }
    cylinder(blue,.054,.071,s*.35,-.008,-.303,Math.PI/2);
    hose(alloy,.05,[[s*.35,-.008,-.32],[s*.34,-.012,-.407],[s*.172,-.042,-.433]]);
  }
  box(red,.252,.124,.278,0,.004,-.083);
  box(black,.19,.022,.068,0,.066,-.132);
  turbo(parts,-.407,.03,.146);
  box(iron,.62,.082,.293,0,.075,.247);
  box(black,.481,.02,.249,0,.112,.244);
  for (let i=0; i<21; i++) box(alloy,.012,.019,.237,i*.022-.22,.121,.244);
  for (const s of sides) box(alloy,.059,.084,.283,.271*s,.083,.247);
  box(iron,.43,.156,.128,0,-.096,-.421);
  box(black,.374,.032,.11,0,-.019,-.421);
  for (let i=0;i<10;i++) box(alloy,.012,.011,.086,i*.036-.162,-.003,-.421);
  cylinder(blue,.061,.088,0,.061,.071,Math.PI/2);
  hose(black,.048,[[.29,.068,.245],[.393,.061,.214],[.482,-.003,.064],[.467,-.046,-.148]]);
  cylinder(amber,.033,.03,.355,.024,.082);
}

function twinTurboSix(parts) {
  const {box,cylinder,hose} = parts;
  box(iron,.51,.264,.76,0,-.176,0);
  for (const s of sides) {
    box(red,.175,.16,.626,s*.228,-.066,.027,0,0,-s*.28);
    box(black,.062,.024,.566,s*.251,.019,.027,0,0,-s*.28);
    for (const z of [-.186,.024,.234]) {
      hose(alloy,.043,[[0,.046,z+.044],[s*.116,.058,z],[s*.177,.01,z-.046]]);
      cylinder(alloy,.013,.026,s*.25,.034,z);
    }
    turbo(parts,s*.39,-.02,.024);
    hose(alloy,.049,[[s*.394,-.048,-.044],[s*.404,-.024,-.338],[s*.321,-.016,-.444],[s*.084,.038,-.298]]);
    cylinder(black,.057,.086,s*.398,-.035,-.217,Math.PI/2);
    hose(black,.043,[[s*.39,-.039,.112],[s*.403,.01,.292],[s*.282,.033,.409],[s*.14,-.036,.415]]);
  }
  for (const x of [-.094,.094]) {
    cylinder(black,.085,.069,x,-.151,-.405,Math.PI/2);
    cylinder(iron,.067,.071,x,-.151,-.406,Math.PI/2);
    cylinder(alloy,.023,.075,x,-.151,-.408,Math.PI/2);
  }
  box(alloy,.2,.095,.685,0,.05,.016);
  box(iron,.094,.014,.524,0,.101,.02);
  for (let i=0;i<6;i++) box(alloy,.088,.011,.017,0,.112,.18-i*.064);
  box(red,.074,.015,.042,0,.112,-.18);
}

function flatSix({box,add,cylinder,hose}) {
  box(iron,.82,.199,.572,0,-.137,0);
  for (const s of sides) {
    box(red,.166,.106,.51,s*.324,-.019,0);
    for (const x of [.29,.319,.348]) box(alloy,.009,.012,.439,s*x,.036,0);
    for (const z of [-.176,0,.176]) {
      const x = s*.149;
      hose(alloy,.044,[[s*.264,-.04,z],[x,.009,z],[x,.067,z]]);
      add(new T.CylinderGeometry(.069,.046,.077,24),red,x,.093,z);
      cylinder(black,.058,.01,x,.132,z);
      add(new T.TorusGeometry(.063,.007,8,24),alloy,x,.135,z,Math.PI/2);
      cylinder(alloy,.01,.014,s*.385,.032,z);
    }
    hose(iron,.027,[[s*.369,-.032,.225],[s*.305,.016,.293],[s*.052,.033,.296]]);
  }
  box(black,.129,.119,.622,0,.012,0);
  box(iron,.082,.022,.54,0,.069,0);
  cylinder(amber,.034,.018,0,.087,.211);
  for (const s of sides) {
    box(iron,.125,.031,.428,s*.436,-.023,0);
    for (let i=0;i<8;i++) box(black,.081,.014,.019,s*.436,0,i*.046-.159);
  }
}

function hybridV8(parts) {
  const {box,cylinder,hose} = parts;
  // The two red cam covers, intake casting and braces are already in Strada_ExteriorCabin.
  for (const s of sides) {
    turbo(parts,s*.382,.012,.089);
    for (let i=0;i<4;i++) {
      const z = -.217+i*.097;
      cylinder(iron,.026,.025,s*.238,.014,z);
      cylinder(alloy,.014,.026,s*.238,.018,z);
    }
    hose(alloy,.039,[[s*.378,.012,.125],[s*.33,.037,.259],[s*.143,.013,.284]]);
    for (const offset of [0,.04]) {
      hose(0xff650a,.016,[[s*(.38+offset),.005,-.344],[s*(.384+offset),.023,-.151],
        [s*(.316+offset),.048,-.057],[s*(.316+offset),.01,.206],[s*(.183+offset),.035,.337],[s*.075,.006,.349]]);
    }
  }
  box(iron,.319,.176,.159,0,-.051,.346);
  for (let i=0;i<8;i++) box(alloy,.011,.018,.108,i*.033-.116,.039,.346);
  for (let i=0;i<5;i++) box(alloy,.139,.018,.014,0,.072,i*.056-.151);
}
