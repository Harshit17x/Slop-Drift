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

// A display stand beside the rear wheel, so a kit can be inspected even before it is fitted.
export function nitrousDisplay() {
  const { add, box, cylinder, hose, finish } = assembly();
  const blue = 0x1159e6;
  box(black,.42,.048,.36,0,.028,0);
  box(iron,.28,.052,.25,0,.074,0);
  cylinder(blue,.128,.49,0,.35,0);
  add(new T.SphereGeometry(.128,32,16),blue,0,.595,0);
  for (const y of [.16,.55]) {
    cylinder(steel,.134,.042,0,y,0);
    box(iron,.06,.046,.03,0,y,.13);
    cylinder(steel,.009,.016,0,y,.15,Math.PI/2);
  }
  cylinder(black,.06,.039,0,.72,0);
  cylinder(brass,.034,.111,0,.789,0);
  cylinder(red,.062,.023,0,.852,0);
  cylinder(brass,.023,.178,0,.783,0,0,0,Math.PI/2);
  cylinder(black,.056,.044,.096,.797,.02,Math.PI/2);
  cylinder(0xfaf4db,.045,.008,.096,.797,.045,Math.PI/2);
  box(red,.006,.062,.004,.096,.797,.052,0,0,-.52);
  hose(black,.014,[[-.067,.784,0],[-.181,.754,0],[-.21,.4,.02],[-.15,.09,.13],[-.12,.04,.43],[-.48,.026,.5]]);
  const rack = finish('NitrousDisplay');
  const label = document.createElement('canvas');
  label.width = 256;
  label.height = 128;
  const ctx = label.getContext('2d');
  ctx.fillStyle = '#fbf8ed';
  ctx.fillRect(0,0,256,128);
  ctx.fillStyle = '#ef3820';
  ctx.fillRect(0,0,256,15);
  ctx.fillStyle = '#112c6d';
  ctx.font = 'italic 900 85px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('N₂O',128,100);
  const texture = new T.CanvasTexture(label);
  texture.colorSpace = T.SRGBColorSpace;
  const wrap = new T.CylinderGeometry(.129,.129,.152,32,1,true,-1.18,2.36);
  const decal = new T.Mesh(wrap,new T.MeshStandardMaterial({map:texture,roughness:.52}));
  decal.position.y = .35;
  rack.add(decal);
  rack.rotation.y = Math.PI / 2;
  return rack;
}
