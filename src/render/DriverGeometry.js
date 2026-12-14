import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const V = (x,y,z) => new T.Vector3(x,y,z);
const TAU = Math.PI * 2;

// Bake the different panels, seams and trim into one vertex-coloured draw per moving part.
export function tint(g, hex) {
  const c = new T.Color(hex);
  const rgb = new T.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3);
  for (let i = 0; i < rgb.count; i++) rgb.setXYZ(i, c.r, c.g, c.b);
  return g.setAttribute('color', rgb);
}

export function batch(parts) {
  return mergeGeometries(parts);
}

// Elliptical sections along local Z. Offsetting section centres gives the palm its
// arch and the sleeve its taper. UVs are in fabric swatches, independent of tessellation.
export function loft(rows, sides = 16, folds = 0) {
  const p = [], uv = [], indices = [];
  let distance = 0;
  rows.forEach(([z,rx,ry,x=0,y=0], i) => {
    if (i) distance += z - rows[i-1][0];
    for (let j = 0; j <= sides; j++) {
      const u = j / sides, a = TAU * u;
      const ripple = folds * Math.cos(3*a + i*.9);
      p.push(x + (rx+ripple)*Math.cos(a), y + (ry+ripple)*Math.sin(a), z);
      uv.push(u*2, distance*10);
      if (i && j) {
        const b = i * (sides + 1) + j, a = b - sides - 1;
        indices.push(a-1,a,b, a-1,b,b-1);
      }
    }
  });
  const g = new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(p,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setIndex(indices);
  g.computeVertexNormals();
  // Join normals at the UV cut.
  const n = g.attributes.normal, normal = V(0,0,0);
  for (let i=0; i<n.count; i+=sides+1) {
    normal.fromBufferAttribute(n,i).add(V(0,0,0).fromBufferAttribute(n,i+sides)).normalize();
    n.setXYZ(i,normal.x,normal.y,normal.z);
    n.setXYZ(i+sides,normal.x,normal.y,normal.z);
  }
  return g;
}

// Swept, variable-radius sections for the fingertips, thumb pad and piping.
function curve(points, radii, sides=8) {
  const path = new T.CatmullRomCurve3(points.map(p=>V(...p)));
  const count = (points.length-1)*2;
  const g = new T.TubeGeometry(path,count,1,sides,false);
  const {position:p,uv} = g.attributes;
  const centre = V(0,0,0), pos = V(0,0,0);
  const length = path.getLength();
  for (let i=0; i<=count; i++) {
    const t = i/count;
    path.getPointAt(t,centre);
    const r = typeof radii === 'number' ? radii : T.MathUtils.lerp(
      radii[Math.floor(i/2)],radii[Math.ceil(i/2)],(i%2)*.5);
    for (let j=0; j<=sides; j++) {
      const k = i*(sides+1)+j;
      pos.fromBufferAttribute(p,k).sub(centre).multiplyScalar(r).add(centre);
      p.setXYZ(k,pos.x,pos.y,pos.z);
      uv.setXY(k,t*length*10,j/sides);
    }
  }
  g.computeVertexNormals();
  return g;
}

const piping = 0xedece3;
const charcoal = 0x535760;

// Right glove in the rim frame. +Y points to the index finger, +X outboard,
// +Z back to the wrist. Mirror the finished mesh for the left hand.
function fingers(open, paddle) {
  const parts = [];
  for (let i=0; i<4; i++) {
    const y = [.034,.011,-.011,-.032][i];
    const size = [1,1.04,.98,.86][i];
    const spread = open * (.026 - i*.002);
    const pull = i === 0 ? paddle*.012 : 0;
    const radius = [.009,.014,.012,.011,.012,.0105,.01,.010,.001].map(r=>r*size);
    const path = [
      [.025,y,.024],[.032,y,.012],[.031,y,-.003],[.027+spread*.28,y,-.016],
      [.016+spread*.65,y,-.027],[.001+spread,y,-.031-spread*.34],
      [-.016+spread*1.4,y,-.027-spread*.7-pull],[-.027+spread*1.75,y,-.014-spread-pull],
      [-.029+spread*2,y,-.004-spread*1.3-pull],
    ];
    parts.push(tint(curve(path,radius,10),i%2 ? 0x50555e : 0x5c616b));
  }
  const t = open*.022;
  parts.push(tint(curve([[.007,-.012,.052],[-.002,.002,.041],[-.013,.017,.032],
    [-.023-t*.5,.027,.023],[-.031-t,.034,.015+t],[-.035-t,.038,.01+t],
    [-.036-t,.041,.003+t],[-.036-t,.042,-.001+t]], [.017,.023,.021,.019,.016,.0155,.014,.001],14),0x616671));
  return batch(parts);
}

export function gloveGeometry() {
  const rows = [
    [-.009,.003,.029,.028,.001], [.002,.012,.04,.029,.001],
    [.014,.017,.045,.024,0], [.024,.022,.046,.018,-.002],
    [.036,.027,.043,.012,-.009], [.05,.028,.04,.011,-.021],
    [.059,.026,.038,.013,-.036], [.068,.026,.037,.016,-.048],
    [.076,.026,.031,.018,-.055], [.084,.013,.018,.018,-.060],
  ];
  // Trace seams on the palm itself so they stay on its curved surface.
  function seam(angles, start=1) {
    return angles.map((angle,i) => {
      const [z,rx,ry,x,y] = rows[i+start];
      return [x+(rx+.0006)*Math.cos(angle), y+(ry+.0006)*Math.sin(angle), z];
    });
  }
  const edge = seam([1.16,1.24,1.29,1.38,1.42,1.46,1.5,1.5,1.5]);
  const back = seam([-.87,-.64,-.35,.04,.43,1.05,1.52],1);
  const panels = [
    tint(loft(rows,24),charcoal),
    tint(curve(edge,.00135),piping),tint(curve(back,.0011),piping),
    tint(curve(seam([-.93,-.70,-.41,-.02,.37,.99,1.46]),.001),0x252931),
  ];
  const g = batch([...panels,fingers(0,0)]);
  // Release opens all four fingers and the thumb. A paddle squeeze only bends the index.
  const release = batch([...panels,fingers(1,0)]);
  const squeeze = batch([...panels,fingers(0,1)]);
  for (const key of ['position','normal']) g.morphAttributes[key] = [release.attributes[key],squeeze.attributes[key]];
  return g;
}

export function sleeveGeometry(upper, colour, accent) {
  // Rest length of 30 cm. The wrist closure rides on the forearm, so it
  // follows the elbow even when the palm is rotating around a lever.
  const rows = upper ? [
    [-.05,.008],[-.04,.047],[0,.067],[.056,.065],[.13,.055],[.16,.061],
    [.17,.056],[.22,.052],[.246,.055],[.26,.049],[.28,.054],[.30,.053],[.33,.04],[.347,.003],
  ] : [
    [-.034,.004],[-.02,.041],[0,.052],[.024,.056],[.036,.05],[.048,.056],
    [.055,.052],[.086,.056],[.121,.051],[.139,.054],[.15,.049],[.166,.052],
    [.182,.044],[.194,.048],[.21,.041],[.22,.044],[.23,.037],[.27,.034],[.294,.018],
  ];
  const parts = [tint(loft(rows.map(([z,r])=>[z,r,r*.94]),16,.0024),colour)];
  if (!upper) {
    for (const side of [-1,1]) {
      const stitches = rows.slice(1,-2).map(([z,r],i)=>{
        const a = Math.PI/2+side*.55;
        const radius = r+.0024*Math.cos(3*a+(i+1)*.9);
        return [radius*Math.cos(a), (radius-r*.06)*Math.sin(a), z];
      });
      parts.push(tint(curve(stitches,.00085,5),0xa0a4ae));
    }
    const band = [[.219,.035],[.222,.041],[.226,.042],[.23,.04],[.26,.039],
      [.263,.043],[.267,.043],[.293,.041],[.296,.038],[.303,.036],[.312,.03],[.316,.002]];
    parts.push(tint(loft(band.map(([z,r])=>[z,r,r*.98])),0x51545c));
    for (const z of [.233,.239,.245,.251,.257,.266,.292]) {
      parts.push(tint(new T.TorusGeometry(z<.26 ? .04 : .042,.0014,4,20).translate(0,0,z),z<.26?0x36383e:0x96999e));
    }
    parts.push(tint(new T.BoxGeometry(.018,.004,.024).translate(0,.040,.279),accent));
    for(const x of [-.007,.007]) parts.push(tint(new T.BoxGeometry(.0007,.001,.02).translate(x,.042,.279),piping));
  }
  return batch(parts);
}
