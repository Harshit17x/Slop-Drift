import { speedValue } from '../ui/units.js';
import * as THREE from 'three';

// SF90 Stradale press kit, pp. 10–11. The game keeps its own Strada identity.
// Only the selected supercar loads these tiling maps. Cockpit owns their lifetime.
export function stradaSurfaces(cabin, { dash, trim, seat, suede, red, spokeMetal }) {
  if (!globalThis.document?.createElementNS) return;
  const loader = new THREE.TextureLoader();
  const cover = (url, materials, x, y) => {
    const map = loader.load(url);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(x, y);
    map.anisotropy = 4;
    cabin.textures.push(map);
    for (const mat of materials) {
      mat.map = map;
      mat.color.setHex(0xffffff);
    }
  };
  cover(new URL('../assets/cars/strada/suede.webp', import.meta.url).href, [dash, seat, suede], 3, 2);
  cover(new URL('../assets/cars/strada/twill.webp', import.meta.url).href, [trim, spokeMetal], 2, 1);
  cover(new URL('../assets/cars/strada/leather.webp', import.meta.url).href, [red], 2, 1);
  trim.roughness = .34;
  trim.metalness = .28;
}

export function stradaDash(cabin, { dash, trim, metal, pad, red }) {
  const box = (...args) => cabin.boxGeo(...args);
  // Wrap the scuttle out to the wider screen base, closing the gap above the dash.
  cabin.add_(box(1.82,.115,.38,0,.79,-.933,.09,0,0,.032),dash);
  for (const s of [-1,1]) {
    cabin.add_(box(.18,.25,1.08,s*.815,.70,-.27,0,0,0,.035),dash);
    cabin.add_(box(.092,.026,.94,s*.788,.82,-.25,0,0,0,.011),red);
    cabin.add_(box(.55,.087,.074,s*.422,.765,-.321,-.14,0,0,.025),trim);
    cabin.add_(box(.53,.006,.01,s*.422,.801,-.286),red);
  }
  // Recessed, horizontally slatted air outlets and passenger-side blade.
  for (const x of [-.699,-.036,.124,.669]) {
    cabin.add_(box(.135,.099,.063,x,.822,-.326,-.16,0,0,.023),trim);
    cabin.add_(box(.117,.078,.033,x,.82,-.291,-.16,0,0,.015),pad);
    for (const offset of [-.022,0,.022]) {
      cabin.add_(box(.106,.004,.016,x,.818+offset,-.272-offset*.16,-.28),metal);
    }
  }
  cabin.add_(box(.38,.064,.04,.394,.826,-.332,0,0,0,.012),pad);
  cabin.add_(box(.359,.005,.016,.394,.847,-.308),metal);
  // Central bridge with three polished gated selectors.
  cabin.add_(box(.186,.162,.49,0,.532,-.12,.27,0,0,.029),trim);
  for (const x of [-.05,0,.05]) {
    cabin.add_(box(.037,.016,.14,x,.633,-.214,.27,0,0,.006),metal);
    cabin.add_(box(.016,.01,.116,x,.643,-.211,.27),pad);
    cabin.add_(box(.031,.026,.026,x,.656,-.204,.27,0,0,.006),metal);
  }
}

export function stradaWheel(cabin, { suede, trim, metal, red, pad, marigold }) {
  const wheel = cabin.wheel;
  const rim = [];
  for (let i=0; i<36; i++) {
    const a = Math.PI*i/18;
    rim.push(new THREE.Vector3(.172*Math.sin(a), THREE.MathUtils.clamp(.172*Math.cos(a),-.137,.144),0));
  }
  const curve = new THREE.CatmullRomCurve3(rim,true);
  cabin.mesh(new THREE.TubeGeometry(curve,72,.018,10,true),suede,wheel);
  cabin.mesh(cabin.boxGeo(.153,.035,.038,0,.144,0,0,0,0,.015),trim,wheel);
  cabin.shiftLeds = [];
  for (let i=-4; i<=4; i++) {
    const led = cabin.mat({color:0x311714, toneMapped:false},true);
    cabin.shiftLeds.push(led);
    cabin.mesh(new THREE.CircleGeometry(.0043,10).translate(i*.014,.144,.020),led,wheel);
  }
  cabin.paddles = [];
  for (const s of [-1,1]) {
    // The paddles are on the column, so the rim can rotate past them.
    const paddle = new THREE.Group();
    paddle.position.set(s*.132,.027,-.046);
    cabin.wheelMount.add(paddle);
    cabin.paddles.push(paddle);
    cabin.mesh(cabin.boxGeo(.043,.181,.012,0,0,0,0,0,s*.145,.006),metal,paddle);
    cabin.mesh(cabin.boxGeo(.119,.064,.028,s*.093,.006,-.011,0,0,s*.1,.012),trim,wheel);
    cabin.mesh(cabin.boxGeo(.062,.04,.009,s*.093,.009,.005,0,0,s*.1,.004),pad,wheel);
    cabin.mesh(cabin.boxGeo(.026,.11,.019,s*.035,-.081,-.006,0,0,-s*.32,.008),trim,wheel);
    cabin.mesh(cabin.boxGeo(.033,.011,.012,s*.108,.048,.007,0,0,0,.004),red,wheel);
    for (let j=-1; j<=1; j++) {
      cabin.mesh(cabin.boxGeo(.009,.003,.003,s*.093+j*.014,.009,.011),metal,wheel);
    }
  }
  const disc = (r,x,y,z,mat) => cabin.mesh(new THREE.CylinderGeometry(r,r*1.1,.013,32)
    .rotateX(Math.PI/2).translate(x,y,z),mat,wheel);
  disc(.063,0,0,.005,pad);
  disc(.027,0,0,.014,metal);
  disc(.023,0,0,.022,marigold);
  disc(.017,.085,-.036,.012,red);
  cabin.mesh(cabin.boxGeo(.006,.019,.006,.088,-.032,.02,0,0,-.53),pad,wheel);
  disc(.013,-.085,-.036,.012,metal);
}

// 16-inch diagonal at the supercar's 0.84 scale, with both ends bowed towards the driver.
export function stradaDisplay(cabin, driverX, material, trim) {
  const screen = new THREE.PlaneGeometry(.452,.168,24,1);
  const pos = screen.attributes.position;
  for (let i=0; i<pos.count; i++) pos.setZ(i,.50*pos.getX(i)**2);
  screen.rotateX(-.20).translate(driverX,.931,-.353);
  cabin.mesh(screen,material);
  cabin.add_(cabin.boxGeo(.472,.189,.042,driverX,.932,-.378,-.20,0,0,.017),trim);
}

export function drawStradaDisplay(cabin,state) {
  const {context:c,texture} = cabin.cluster;
  const reverse = state.gear === 'R';
  const rpm = reverse ? 0 : Math.round(state.rpm || 0);
  const fraction = Math.min(1,rpm/(state.rpmMax || 8000));
  const speed = speedValue(Math.abs(state.speedKmh ?? (state.speed || 0) * 3.6), state.displayUnits);
  c.fillStyle = '#070c11';
  c.fillRect(0,0,768,288);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  function label(value,x,y,size,color='#f5f6f8') {
    c.fillStyle = color;
    c.font = 'italic 700 '+size+'px Arial, sans-serif';
    c.fillText(String(value),x,y);
  }
  const start = .78*Math.PI, span = 1.44*Math.PI;
  function arc(radius,from,to,width,color) {
    c.beginPath();
    c.strokeStyle = color;
    c.lineWidth = width;
    c.arc(384,148,radius,start+span*from,start+span*to);
    c.stroke();
  }
  arc(125,0,1,10,'#343d47');
  arc(125,0,fraction,10,'#f4bb19');
  arc(125,.93,1,10,'#f43a25');
  for (let i=0; i<=8; i++) {
    const a = start + span*i/8;
    label(i,384+101*Math.cos(a),148+101*Math.sin(a),23,i===8?'#ff563b':'#fcce51');
  }
  label(state.gear ?? 'N',384,144,108);
  label(rpm+' RPM',652,232,24,'#ffcd36');
  label(state.displayUnits === 'mph' ? 'MPH' : 'KM/H',126,195,21,'#abbcc7');
  label(speed,126,126,77);
  label(reverse?'eDRIVE':'HYBRID',635,81,31,'#6dd9ff');
  for (const [i,amount] of [state.throttle,state.brake].entries()) {
    const y = 139+i*51;
    label(i?'BRK':'ACC',561,y,19,'#cedae5');
    c.fillStyle = '#2a3542';
    c.fillRect(595,y-6,129,12);
    c.fillStyle = i?'#ff564b':'#72ded9';
    c.fillRect(595,y-6,129*(amount||0),12);
  }
  cabin.shiftLeds.forEach((led,i) => led.color.setHex(fraction < .64+i*.043 ? 0x36181b : i<6 ? 0xff2811 : 0x94caff));
  texture.needsUpdate = true;
}
