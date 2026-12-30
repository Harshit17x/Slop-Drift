import * as T from 'three';

// The first band of the atlas wraps the outboard sidewall, the rest wraps the tread.
// Keep the grooves and lettering on the spinning wheel, independent of the player's alloy.
export function compoundMaterial(stage) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const accent = [null,'#f1f2ee','#3bdeff','#ffbe25'][stage];
  const name = [null,'SEMI SLICK','WIDE ANGLE','PRO SPEC'][stage];
  const band = (y,h,color) => {
    ctx.fillStyle = color;
    ctx.fillRect(0,y,1024,h);
  };
  band(0,256,'#24262b');
  band(6,4,accent);
  band(77,2,'#5b6266');
  band(84,3,'#111317');
  if (stage === 3) band(13,3,accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'italic 900 39px sans-serif';
  for (const x of [0,512,1024]) {
    ctx.fillStyle = accent;
    ctx.fillText(name,x,44);
    for (const sign of [-1,1]) {
      ctx.fillStyle = accent;
      for (let i=0;i<stage;i++) ctx.fillRect(x+sign*(152+i*13)-4,31,8,26);
    }
  }
  ctx.fillStyle = '#cbd0d4';
  ctx.font = 'italic 800 25px sans-serif';
  for (const x of [256,768]) ctx.fillText('SD  ///  0'+stage,x,44);

  band(94,162,'#34373b');
  // Semi-slick shoulder cuts, directional drift tread, or slick rubber with wear dots.
  for (let x=-32;x<1056;x+=32) {
    for (const edge of [94,256]) {
      const sign = edge === 94 ? 1 : -1;
      ctx.beginPath();
      if (stage === 3) {
        ctx.arc(x,edge+sign*28,2,0,2*Math.PI);
        ctx.fillStyle = '#181b20';
        ctx.fill();
      } else {
        ctx.moveTo(x,edge);
        ctx.lineTo(x+5,edge+sign*18);
        ctx.lineTo(x+(stage===1 ? 10 : 30),edge+sign*(stage===1 ? 31 : 72));
        ctx.lineWidth = stage===1 ? 4 : 6;
        ctx.strokeStyle = '#101115';
        ctx.stroke();
      }
    }
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = T.RepeatWrapping;
  map.anisotropy = 4;
  return new T.MeshStandardMaterial({map,roughness:.78,emissive:0xffb42e,emissiveIntensity:0});
}

// Revolve an actual tyre cross-section. Width changes inboard as well as outboard,
// keeping the rim bead, rolling radius and suspension centre fixed at every stage.
export function compoundGeometry(stage, rim, radius, face, fit) {
  const wide = stage >= 2;
  const half = fit ? (wide ? fit.wideHalfWidth : fit.halfWidth) : face + (wide ? .037 : .014);
  const tread = half - (fit?.shoulder ?? .023);
  // Narrow shoulders still need an uninterrupted curve from sidewall to tread.
  const shoulderStep = fit && Math.min(.029, fit.shoulder * .52);
  const wall = radius-rim;
  const profile = fit ? [
    [face-.015,rim*.97,90],[face,rim+.008,84],[half,radius-.047,48],
    [half-.004,radius-.029,14],[half-.014,radius-.016,1],
    [half-.014,radius-.016,94],[half-shoulderStep,radius-.008,94],
    [half-fit.shoulder*.65,radius-.003,94],[tread,radius,94],
  ] : [
    [face-.015,rim*.97,90],[face,rim+.008,84],[half,rim+.42*wall,53],
    [half,radius-.033,14],[half-.009,radius-.012,1],
    [half-.009,radius-.012,94],[tread,radius,94],
  ];
  const channels = stage===1 ? [.53,0,-.53] : stage===2 ? [.22,-.22] : [0];
  for (const t of channels) {
    const x = t*tread;
    const v = 175-81*t;
    const w = stage===3 ? .002 : .005;
    profile.push([x+w,radius,v-3],[x+w*.6,radius-.008,v-1],
      [x-w*.6,radius-.008,v+1],[x-w,radius,v+3]);
  }
  profile.push([-tread,radius,255]);
  if (fit) {
    profile.push([-half+fit.shoulder*.65,radius-.003,255],[-half+shoulderStep,radius-.008,255],
      [-half+.014,radius-.016,255],[-half+.004,radius-.029,255],[-half,radius-.047,255]);
  } else {
    profile.push([-half+.009,radius-.012,255],[-half,radius-.032,255],[-half,rim+.04,255]);
  }
  profile.push([-face+.02,rim*.97,255],[face-.015,rim*.97,255]);

  const vertices=[], uv=[], indices=[];
  const segments=64, stride=profile.length;
  for (let i=0;i<=segments;i++) {
    const a=(i/segments-.5)*Math.PI*2;
    for (const [x,r,v] of profile) {
      vertices.push(x,r*Math.cos(a),-r*Math.sin(a));
      uv.push(i/segments,1-v/256);
    }
    if (i===segments) continue;
    for (let j=0;j<stride-1;j++) {
      const n=i*stride+j;
      indices.push(n,n+stride,n+1,n+1,n+stride,n+stride+1);
    }
  }
  const geometry=new T.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geometry.computeVertexNormals();
  return geometry;
}
