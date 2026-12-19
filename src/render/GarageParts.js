import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const black = 0x171b23, steel = 0xa8b4c3, iron = 0x45505f, red = 0xdf2922, brass = 0xffbc31;

// Static inspection pieces share one vertex-colour draw per assembly. Built only on first use.
export function assembly() {
  const parts = [];
  function add(shape, color, x, y, z, rx = 0, ry = 0, rz = 0) {
    const g = shape.index ? shape.toNonIndexed() : shape;
    if (shape !== g) shape.dispose();
    g.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
    const tint = new T.Color(color);
    const colors = new T.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3);
    for (let i = 0; i < colors.count; i++) colors.setXYZ(i, tint.r, tint.g, tint.b);
    g.setAttribute('color', colors);
    parts.push(g);
  }
  const box = (color, w, h, d, ...pose) =>
    add(new RoundedBoxGeometry(w,h,d,1,Math.min(.018, w/4, h/4, d/4)), color, ...pose);
  const cylinder = (color, r, h, ...pose) => add(new T.CylinderGeometry(r,r,h,24),color,...pose);
  const hose = (color, r, points) => {
    const path = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)));
    add(new T.TubeGeometry(path, 20, r, 8), color, 0, 0, 0);
  };
  function finish(name) {
    const geometry = mergeGeometries(parts);
    for (const piece of parts) piece.dispose();
    const material = new T.MeshStandardMaterial({vertexColors:true, metalness:.36, roughness:.36,
      emissive:0x07090e, side:T.DoubleSide});
    const mesh = new T.Mesh(geometry,material);
    mesh.name = name;
    return mesh;
  }
  return { add, box, cylinder, hose, finish };
}

// Rally four. The cam cover, headers, intercooler pipework and air box sit below the bonnet.
export function rallyEngine(model) {
  const { box, cylinder, hose, finish } = assembly();
  box(black, 1.53,.08,1.25, 0,.30,-1.47);
  box(black, 1.49,.51,.12, 0,.57,-.95);
  box(iron, 1.43,.23,.12, 0,.53,-2);
  for (const side of [-1,1]) {
    box(black,.25,.34,1.14, side*.63,.51,-1.48);
    cylinder(iron,.11,.04,side*.61,.706,-1.23);
    cylinder(steel,.075,.025,side*.61,.73,-1.23);
    cylinder(black,.034,.03,side*.61,.75,-1.23);
    for (const z of [-1.05,-1.4,-1.72,-1.92]) cylinder(steel,.015,.02,side*.66,.685,z);
  }
  box(iron,.64,.29,.43, -.02,.49,-1.46);
  box(steel,.67,.075,.38, -.02,.65,-1.46);
  box(red,.61,.087,.32, -.02,.711,-1.46);
  box(black,.56,.02,.086, -.02,.755,-1.46);
  for (const x of [-.23,-.09,.05,.19]) {
    box(iron,.075,.026,.07, x,.77,-1.46);
    cylinder(steel,.013,.01,x,.759,-1.575);
    hose(steel,.043,[[x,.6,-1.59],[x,.647,-1.71],[x*.75,.56,-1.79],[.22,.45,-1.8]]);
    hose(black,.016,[[x,.77,-1.46],[x,.764,-1.34],[x,.69,-1.21]]);
  }
  cylinder(black,.045,.038,-.254,.765,-1.37);
  box(brass,.054,.01,.018,-.254,.787,-1.37);
  box(black,.30,.19,.26,-.50,.611,-1.68);
  for (let i=0;i<8;i++) box(iron,.013,.014,.20, -.63+i*.036,.71,-1.68);
  cylinder(steel,.123,.16,.395,.58,-1.71,Math.PI/2);
  cylinder(iron,.08,.034,.395,.58,-1.795,Math.PI/2);
  hose(steel,.056,[[.395,.58,-1.8],[.395,.58,-1.9],[.56,.64,-1.9],[.55,.709,-1.46],[.38,.68,-1.38],[.31,.63,-1.43]]);
  hose(iron,.055,[[-.47,.68,-1.59],[-.44,.72,-1.32],[-.35,.68,-1.16],[.03,.68,-1.16]]);
  for (const x of [-.44,.55]) cylinder(red,.062,.055,x,.718,-1.49,Math.PI/2);
  box(steel,1.32,.04,.085,0,.70,-1.97);
  cylinder(brass,.038,.018,.24,.729,-1.965);
  const bay = finish('RallyEngine');
  model.materials.push(bay.material);
  return bay;
}

export const bottleColours = [[0x394862,iron],[0x1159e6,red],[0x143ccc,red],[0xc9eaf1,0x06cbff]];

// A workshop stand beside the rear axle. The rack stays empty on cars without factory nitrous.
export function nitrousDisplay(stage, factoryKit, ports) {
  const { add, box, cylinder, hose, finish } = assembly();
  const twin = stage >= 2, cryo = stage === 3;
  const empty = !factoryKit && !stage;
  const width = twin ? .755 : .455;
  const [colour, accent] = bottleColours[stage];
  const height = stage ? .6 : .50;
  const radius = cryo ? .145 : stage ? .127 : .111;
  const xs = twin ? [-.17,.17] : [0];
  box(black,width,.05,.395,0,.03,0);
  box(iron,width-.04,.028,.363,0,.065,0);
  box(black,width-.09,.07,.045,0,.55,-.142);
  for (const x of xs) {
    box(iron,.082,.58,.043,x,.33,-.153);
    cylinder(black,radius+.018,.05,x,.098,0);
    cylinder(iron,radius,.012,x,.124,0);
    box(iron,.069,.046,.064,x,.108,-.133);
    for (const y of [.205,height-.038]) {
      add(new T.CylinderGeometry(radius+.012,radius+.012,.042,32,1,true),steel,x,y,0);
      box(iron,.064,.048,.026,x,y,radius+.015);
      box(iron,.052,.035,.047,x,y,-.132);
      cylinder(steel,.009,.018,x,y,radius+.032,Math.PI/2);
    }
    if (empty) continue;
    const top = height+radius;
    cylinder(colour,radius,height-.113,x,(height+.113)/2,0);
    add(new T.SphereGeometry(radius,32,12,0,2*Math.PI,0,Math.PI/2),colour,x,height,0);
    cylinder(black,.056,.032,x,top,0);
    cylinder(brass,.032,.11,x,top+.058,0);
    cylinder(accent,.058,.024,x,top+.124,0);
    cylinder(steel,.017,.008,x,top+.14,0);
    cylinder(brass,.023,.19,x,top+.057,0,0,0,Math.PI/2);
    if (!stage) continue;
    const gauge = x + (x<0 ? -.094 : .094);
    cylinder(black,.056,.046,gauge,top+.069,.02,Math.PI/2);
    cylinder(0xfaf4db,.046,.008,gauge,top+.069,.046,Math.PI/2);
    box(red,.006,.063,.004,gauge,top+.069,.052,0,0,-.5);
    cylinder(iron,.008,.008,gauge,top+.069,.055,Math.PI/2);
    // Feed hose and solenoid. On a dual purge kit the two outlets join at the centre.
    const sign=x<0 ? -1 : 1;
    const out = x-sign*.148;
    hose(black,.013,[[x-sign*.077,top+.058,0],[out,top+.038,-.035],
      [out,.39,-.1],[out,.14,-.028],[x,.113,.145]]);
    if (twin) {
      cylinder(steel,.028,.094,x-sign*.086,top+.063,0);
      hose(steel,.012,[[x-sign*.086,top+.09,0],[x-sign*.094,top+.143,0],[0,top+.152,0]]);
    }
    if (cryo) {
      for (let i=0;i<4;i++) {
        add(new T.TorusGeometry(radius+.003,.009,8,32),0x05bcff,x,.47+i*.022,0,Math.PI/2);
      }
    }
  }
  if (stage === 1) {
    box(black,.08,.145,.071,-.172,.20,.11);
    cylinder(brass,.022,.068,-.172,.297,.11);
    hose(steel,.012,[[-.172,.31,.11],[-.19,.44,.065],[-.182,.732,.025],[-.078,.786,0]]);
  } else if (stage === 2) {
    box(black,.538,.065,.077,0,.13,.146);
    for (const x of [-.17,.17]) {
      cylinder(brass,.023,.043,x,.13,.20,Math.PI/2);
      cylinder(black,.012,.009,x,.13,.225,Math.PI/2);
    }
  } else if (cryo) {
    box(0x124490,.647,.067,.055,0,.172,.189);
    for (let i=0;i<ports;i++) {
      const x=.56*(i/(ports-1)-.5);
      cylinder(brass,.017,.07,x,.21,.19);
      hose(0x33cfff,.009,[[x,.238,.19],[x*.97,.276,.17],[x*.92,.27,.13]]);
      cylinder(steel,.014,.042,x,.13,.19);
    }
  }
  const rack = finish(empty ? 'Empty nitrous rack' : ['Factory bottle','Dry shot','Dual purge','Direct port'][stage]);
  rack.material.emissive.setHex(0xffb42e);
  rack.material.emissiveIntensity = 0;
  rack.rotation.y = Math.PI / 2 - .24;
  if (empty) return rack;
  const label = document.createElement('canvas');
  label.width = 256;
  label.height = 144;
  const ctx = label.getContext('2d');
  ctx.fillStyle = cryo ? '#102753' : '#fbf8ed';
  ctx.fillRect(0,0,256,144);
  ctx.fillStyle = cryo ? '#12dcff' : '#ef3820';
  ctx.fillRect(0,0,256,13);
  ctx.fillStyle = cryo ? '#ffffff' : '#112c6d';
  ctx.font = 'italic 900 80px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('N',82,84);
  ctx.fillText('O',176,84);
  ctx.font = 'italic 900 45px sans-serif';
  ctx.fillText('2',129,96);
  ctx.font = '900 22px sans-serif';
  ctx.fillText(['FACTORY','DRY SHOT','DUAL PURGE','DIRECT PORT'][stage],128,126);
  const texture = new T.CanvasTexture(label);
  texture.colorSpace = T.SRGBColorSpace;
  const wrap = new T.CylinderGeometry(radius+.001,radius+.001,.165,32,1,true,-1.18,2.36);
  const material = new T.MeshStandardMaterial({map:texture,roughness:.52});
  for (const x of xs) {
    const decal = new T.Mesh(wrap,material);
    decal.position.set(x,stage ? .362 : .336,0);
    rack.add(decal);
  }
  return rack;
}
