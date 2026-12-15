import { speedValue } from '../ui/units.js';
import * as T from 'three';
import { RearView } from './GT3RCockpit.js';

const consoleMap = new URL('../assets/cars/supra-console.webp', import.meta.url).href;

// Curved instrument shroud and centre stack canted towards the left seat.
export function supraDash(cabin, x, { dash, trim, metal, pad, red }) {
  cabin.rearView = new RearView(cabin, side => new T.CircleGeometry(1, 32)
    .scale(.088,.045,1).rotateY(-.18 * side).translate(.954 * side,.95,-.351));
  const add = (g, m) => cabin.add_(g, m);
  const panel = (...args) => cabin.boxGeo(...args);
  const vent = (cx, cy, cz, turn) => {
    const place = g => g.rotateY(turn).translate(cx, cy, cz);
    add(place(new T.CircleGeometry(.045, 28)), pad);
    add(place(new T.TorusGeometry(.046, .006, 8, 36)), trim);
    add(place(new T.TorusGeometry(.042, .001, 5, 36).translate(0, 0, .003)), metal);
    for (const y of [-.024, -.012, 0, .012, .024]) {
      add(place(panel(2 * Math.sqrt(.039 ** 2 - y ** 2), .004, .007, 0, y, .003, -.2)), trim);
    }
    add(place(panel(.022, .007, .009, 0, 0, .008, 0, 0, 0, .003)), metal);
  };
  add(panel(.548, .191, .229, x, .867, -.438, -.15, 0, 0, .066), dash);
  add(panel(.501, .166, .064, x, .875, -.337, -.19, 0, 0, .031), pad);
  add(panel(.303, .438, .129, .004, .665, -.323, -.19, -.29, 0, .046), dash);
  add(panel(.263, .384, .048, .001, .661, -.264, -.19, -.29, 0, .022), trim);
  // Slightly recessed cassette deck below the two round vents.
  if (globalThis.document?.createElementNS) {
    const leather = new T.TextureLoader().load(new URL('../assets/cars/strada/suede.webp', import.meta.url).href);
    leather.wrapS = leather.wrapT = T.RepeatWrapping;
    leather.repeat.set(3, 2);
    leather.colorSpace = T.SRGBColorSpace;
    cabin.textures.push(leather);
    dash.map = leather;
    dash.color.setHex(0x909498);
    const map = new T.TextureLoader().load(consoleMap);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 4;
    cabin.textures.push(map);
    const face = cabin.mat({ map, roughness: .54, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: .28 });
    cabin.mesh(new T.PlaneGeometry(.226, .225).rotateX(-.19).rotateY(-.29).translate(0, .609, -.219), face);
  }
  vent(-.665, .792, -.309, .21);
  vent(.67, .78, -.328, -.2);
  vent(-.061, .792, -.274, -.29);
  vent(.067, .792, -.233, -.29);
  add(panel(.027, .022, .013, 0, .788, -.245, -.19, -.29, 0, .006), red);
  add(panel(.39, .138, .04, .395, .764, -.351, -.15, 0, 0, .023), trim);
  add(panel(.382, .13, .04, .395, .764, -.346, -.15, 0, 0, .023), dash);
  add(panel(.095, .028, .02, .39, .632, -.336, 0, 0, 0, .008), pad);
  for (const side of [-1, 1]) {
    add(panel(.064, .051, .48, side * .712, .617, .06, 0, 0, 0, .021), trim);
    add(panel(.042, .035, .103, side * .728, .74, -.189, 0, 0, 0, .015), pad);
    add(panel(.01, .014, .086, side * .704, .74, -.188, .07, 0, 0, .004), metal);
    add(panel(.188, .018, .017, x + .127 * side, .782, -.279, 0, 0, side * .2, .008), trim);
  }
}

export function supraWheel(cabin, { suede, trim, metal, pad }) {
  const mount = (g, m) => cabin.mesh(g, m, cabin.wheel);
  mount(new T.TorusGeometry(.172, .018, 14, 64), suede);
  mount(new T.TorusGeometry(.157, .0015, 6, 56).translate(0, 0, .009), trim);
  for (const a of [0, Math.PI, -Math.PI / 2]) {
    mount(cabin.boxGeo(.135, .051, .039, .103, 0, -.012, 0, -.15, 0, .017).rotateZ(a), suede);
    mount(cabin.boxGeo(.007, .049, .039, .109, 0, -.01, 0, -.15, 0, .003).rotateZ(a), pad);
  }
  mount(cabin.boxGeo(.187, .131, .071, 0, .001, -.011, 0, 0, 0, .033), trim);
  mount(cabin.boxGeo(.176, .127, .069, 0, .001, -.007, 0, 0, 0, .032), suede);
  for (const [rx, ry, y] of [[.028,.018,.005],[.008,.017,.005],[.023,.008,.011]]) {
    mount(new T.TorusGeometry(1, .065, 7, 30).scale(rx, ry, .022).translate(0, y, .029), metal);
  }
}

export function supraShifter(cabin, { trim, metal, pad }) {
  const stick = cabin.shiftStick;
  cabin.mesh(new T.CylinderGeometry(.011,.015,.142,16).translate(0,.077,0), metal, stick);
  cabin.mesh(new T.SphereGeometry(.036,24,16).scale(.92,1.18,.96).translate(0,.152,0), trim, stick);
  cabin.mesh(new T.TorusGeometry(.026,.002,6,24).rotateX(Math.PI/2).translate(0,.177,0), metal, stick);
  cabin.knobLocal.set(0,.152,0);
  cabin.handbrake.position.set(-.103,.473,.158);
  cabin.mesh(new T.CylinderGeometry(.012,.016,.243,12).translate(0,.121,0), trim, cabin.handbrakeLever);
  cabin.mesh(new T.CylinderGeometry(.018,.018,.128,16).translate(0,.218,0), pad, cabin.handbrakeLever);
  cabin.mesh(new T.CylinderGeometry(.01,.01,.011,12).translate(0,.286,0), metal, cabin.handbrakeLever);
  cabin.leverTopLocal.set(0,.22,0);
}

// The hand reaches the stick, passes through the central neutral gate, then
// takes the next slot. A second request mid-stroke starts from its current pose.
export function moveSupraStick(cabin, motion, dt) {
  const { gear, timer } = motion;
  const stick = cabin.shiftStick.rotation;
  const row = gear === 'R' ? -2 : gear === 'N' ? 0 : Math.floor((gear - 1) / 2) - 1;
  const fore = gear === 'N' ? 0 : gear === 'R' || gear % 2 ? -.2 : .2;
  if (timer < .32) stick.x = T.MathUtils.damp(stick.x, timer > .18 ? 0 : fore, 32, dt);
  if (timer < .26) stick.z = T.MathUtils.damp(stick.z, -.23 * row, 32, dt);
  cabin.handbrakeLever.rotation.x = -1.32 + .53 * motion.pull;
}

export function drawSupra(cabin, state, lights) {
  const { context: c, texture } = cabin.cluster;
  const ink = lights?.night || lights?.mode ? '#ffcb81' : '#fff8ed';
  c.fillStyle = '#101113';
  c.fillRect(0,0,1024,336);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  function text(str,x,y,size,color=ink) {
    c.font = 'bold ' + size + 'px sans-serif';
    c.fillStyle = color;
    c.fillText(str,x,y);
  }
  function dial(x,y,r,value,limit,marks,unit,redline=Infinity) {
    const angle = f => Math.PI * (.76 + 1.48 * f);
    c.save();
    c.translate(x,y);
    c.beginPath();
    c.arc(0,0,r,0,Math.PI*2);
    c.fillStyle = '#1a1c20';
    c.fill();
    c.lineWidth = 5;
    c.strokeStyle = '#45464a';
    c.stroke();
    for (let i=0; i<=marks*5; i++) {
      const f = i / (marks * 5), a = angle(f), major = i % 5 === 0;
      const col=f*limit >= redline ? '#fc4533' : ink;
      c.strokeStyle=col;
      c.lineWidth=major ? 5 : 2;
      c.beginPath();
      c.moveTo(Math.cos(a)*r*.93, Math.sin(a)*r*.93);
      c.lineTo(Math.cos(a)*r*(major ? .81 : .88), Math.sin(a)*r*(major ? .81 : .88));
      c.stroke();
      if (major) text(String(Math.round(f*limit*10)/10), Math.cos(a)*r*.676, Math.sin(a)*r*.676, r*(limit > 100 ? .165 : .19), col);
    }
    text(unit,0,r*.44,r*.137);
    const a=angle(T.MathUtils.clamp(value/limit,0,1));
    c.rotate(a);
    c.fillStyle='#ff5829';
    c.beginPath();
    c.moveTo(-.17*r,-5); c.lineTo(.88*r,0); c.lineTo(-.17*r,5); c.fill();
    c.beginPath(); c.arc(0,0,10,0,Math.PI*2);
    c.fillStyle='#848488'; c.fill();
    c.restore();
  }
  dial(183,175,141,speedValue(Math.abs(state.speedKmh ?? 0), state.displayUnits),state.displayUnits === 'mph' ? 200 : 300,10,state.displayUnits === 'mph' ? 'mph' : 'km/h');
  dial(493,166,158,state.rpm/1000,9,9,'×1000 rpm',state.rpmMax/1000);
  dial(808,150,121,(state.turboLoad ?? 0)*.8,1,5,'BOOST  bar');
  text(String(state.gear ?? 'N'),935,236,47,'#ffae54');
  if (state.rpm >= (state.shiftRpm ?? state.rpmMax*.95)) text('SHIFT',493,201,23,'#ff4932');
  if (lights?.mode===2) text('HI',673,59,26,'#66acff');
  if (lights?.blinkTime < .34 && lights.signal) {
    if (lights.signal!==1) text('◀',348,134,32,'#64ff7e');
    if (lights.signal!==-1) text('▶',962,134,32,'#64ff7e');
  }
  texture.needsUpdate = true;
}
