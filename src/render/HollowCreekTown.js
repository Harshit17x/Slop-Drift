import { buildTexturedGrassGeometry } from './Scenery.js';
import { HollowWeather } from './HollowWeather.js';
import { HOLLOW_COUPE_URL } from './sceneryAssets.js';
import { inDepot } from '../world/hollowDistricts.js';
import { buildCreekIndustry } from './hollowIndustry.js';
import { buildLandmarks } from './hollowLandmarks.js';
import { buildHollowCave } from './HollowCave.js';
import { HollowBats } from './HollowBats.js';
import { buildHorrorProps } from './hollowHorror.js';
import { createGLTFLoader } from './gltf.js';
import * as T from 'three';
import { createRandom } from '../world/noise.js';

const sheetURL = new URL('../assets/maps/hollow-facades.webp',import.meta.url).href;
function spillTexture() {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
  const c=canvas.getContext('2d'),g=c.createRadialGradient(32,32,0,32,32,32);
  g.addColorStop(0,'rgba(255,224,164,.95)');g.addColorStop(.35,'rgba(255,160,66,.42)');
  g.addColorStop(.7,'rgba(255,110,30,.12)');g.addColorStop(1,'rgba(255,90,20,0)');
  c.fillStyle=g;c.fillRect(0,0,64,64);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;return map;
}
// Two cutout planes preserve the crown silhouette as the car passes the tree.
function winterTree(tile) {
  const positions=[],uv=[],indices=[];
  for(const [x,z] of [[.5,0],[0,.5]]){
    const start=positions.length/3;
    positions.push(-x,0,-z, x,0,z, x,1,z, -x,1,-z);
    const left=(tile+.004)/2,right=(tile+.996)/2;
    uv.push(left,.012, right,.012, right,.995, left,.995);
    indices.push(start,start+1,start+2,start,start+2,start+3);
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geometry.setIndex(indices);geometry.computeVertexNormals();
  return geometry;
}
function gable() {
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute([
    -.5,0,-.5, .5,0,-.5, .5,0,.5, -.5,0,.5, 0,1,-.5, 0,1,.5
  ],3));
  g.setIndex([0,4,1,3,2,5,0,3,5,0,5,4,1,4,5,1,5,2]);
  const geo=g.toNonIndexed(),uv=[],v=geo.attributes.position;
  for(let i=0;i<v.count;i++)uv.push(v.getZ(i)+.5,(v.getY(i)+.15*Math.abs(v.getX(i)))*.65);
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geo.computeVertexNormals();g.dispose();return geo;
}
function trainSidingTexture() {
  const canvas=document.createElement('canvas');canvas.width=256;canvas.height=256;
  const c=canvas.getContext('2d');
  c.fillStyle='#525a52';c.fillRect(0,0,256,256);
  // Weathered timber planks & rusted steel seams.
  for(let x=0;x<256;x+=16){
    c.fillStyle=x%32===0?'rgba(24,28,24,.46)':'rgba(78,62,48,.26)';
    c.fillRect(x,0,2,256);
  }
  for(let y=0;y<256;y+=64){
    c.fillStyle='rgba(26,20,18,.58)';c.fillRect(0,y,256,3);
  }
  // Rust drips and moss stains.
  for(let i=0;i<160;i++){
    const x=Math.abs(Math.sin(i*12.7))*256,y=Math.abs(Math.cos(i*41.3))*256;
    c.fillStyle=i%3===0?'rgba(148,76,44,.34)':i%3===1?'rgba(66,98,52,.36)':'rgba(22,26,24,.28)';
    c.fillRect(x,y,4+(i%14),12+(i%28));
  }
  const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;
  tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.anisotropy=4;return tex;
}
function crowGeometry() {
  const p = [
    // Sleek perched body & tail silhouette
    0, 0, .28,  -.08, .08, -.08,   0, .14, .18,
    0, 0, .28,   0, .14, .18,     .08, .08, -.08,
    // Pointed beak
    0, .13, .18,  -.03, .13, .30,  .03, .13, .30,
    // Slightly cupped perched wings
    -.06, .08, .06,  -.26, .16, -.12,  -.02, .05, -.24,
     .06, .08, .06,   .02, .05, -.24,   .26, .16, -.12,
  ];
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(p,3));
  g.computeVertexNormals();
  return g;
}
function candleFlameGeometry() {
  const positions=[],uvs=[],indices=[];
  for(const [x,z] of [[.5,0],[0,.5]]){
    const b=positions.length/3;
    positions.push(-x,-.5,-z, x,-.5,z, x,.5,z, -x,.5,-z);
    uvs.push(0,0, 1,0, 1,1, 0,1);
    indices.push(b,b+1,b+2,b,b+2,b+3);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
  g.setIndex(indices);return g;
}
function candleFlameTexture() {
  const canvas=document.createElement('canvas');canvas.width=64;canvas.height=96;
  const c=canvas.getContext('2d');
  const g=c.createRadialGradient(32,58,1,32,54,36);
  g.addColorStop(0,'rgba(255,255,235,1)');g.addColorStop(.26,'rgba(255,215,120,.95)');
  g.addColorStop(.55,'rgba(255,130,30,.65)');g.addColorStop(1,'rgba(180,40,0,0)');
  c.fillStyle=g;c.beginPath();c.moveTo(32,6);c.bezierCurveTo(46,32,54,54,46,74);
  c.bezierCurveTo(40,86,24,86,18,74);c.bezierCurveTo(10,54,18,32,32,6);c.fill();
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;return map;
}
function signTexture(text) {
  const canvas=document.createElement('canvas'); canvas.width=512; canvas.height=96;
  const c=canvas.getContext('2d');
  c.fillStyle='#213237';c.fillRect(0,0,512,96);
  c.strokeStyle='#aaa78e';c.lineWidth=3;c.strokeRect(6,6,500,84);
  c.fillStyle='#d4d3bb';c.font='bold 37px Georgia';c.textAlign='center';c.textBaseline='middle';c.fillText(text,256,48,475);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;return map;
}
export class HollowCreekTown {
  constructor({world,quality}) {
    this.group=new T.Group();this.group.name='Hollow Creek districts';
    this.world=world;
    this.lamps=[];this.lampMats={};this.clock=0;this.outage=0;this.chunks=[];this.textures=[];
    const random=createRandom(3927), cube=new T.BoxGeometry(),roof=gable();
    const stone=new T.MeshStandardMaterial({color:0x626c70,roughness:.88,side:T.DoubleSide});
    const wood=new T.MeshStandardMaterial({color:0x584d45,roughness:.86});
    const iron=new T.MeshStandardMaterial({color:0x364249,roughness:.62});
    const amber=new T.MeshBasicMaterial({color:0xffdb91});
    const faded=new T.MeshStandardMaterial({color:0x929b94,roughness:.74});
    const texture=new T.TextureLoader().load(sheetURL);texture.colorSpace=T.SRGBColorSpace;
    texture.anisotropy=4;this.textures.push(texture);
    const walls=new T.MeshStandardMaterial({map:texture,roughness:.78});
    this.parts={stone:[cube,stone],roof:[roof,stone],wood:[cube,wood],iron:[cube,iron],lamp:[cube,amber],paint:[cube,faded],
      spire:[new T.ConeGeometry(.62,1,8),stone], crown:[new T.IcosahedronGeometry(.5,0),wood]};
    for(let i=0;i<4;i++){
      const geom=cube.clone(),uv=geom.attributes.uv;
      for(let j=0;j<uv.count;j++) uv.setXY(j,(i%2+.008+.984*uv.getX(j))/2,((i<2?1:0)+.008+.984*uv.getY(j))/2);
      this.parts['wall'+i]=[geom,walls];
    }
    const tradeMap=new T.TextureLoader().load(new URL('../assets/maps/hollow-trade-atlas.webp',import.meta.url).href);
    tradeMap.colorSpace=T.SRGBColorSpace;tradeMap.anisotropy=4;this.textures.push(tradeMap);
    const tradeWalls=new T.MeshStandardMaterial({map:tradeMap,bumpMap:tradeMap,bumpScale:.045,roughness:.83});
    ['pharmacy','parcels','oxidised','setwall'].forEach((key,i)=>{
      const geometry=this.parts['wall'+i][0].clone();
      if(i<2){
        // Only the street elevation carries signage. Corrugated siding wraps
        // the remaining walls, including the elevation facing the hinterland.
        const uv=geometry.attributes.uv,metal=this.parts.wall2[0].attributes.uv;
        const normal=geometry.attributes.normal,streetNormal=i===0?1:-1;
        for(let j=0;j<uv.count;j++)if(normal.getZ(j)!==streetNormal)uv.setXY(j,metal.getX(j),metal.getY(j));
      }
      this.parts[key]=[geometry,tradeWalls];
    });
    this.parts.crate=[cube,new T.MeshStandardMaterial({color:0x6b5840,roughness:.92})];
    const tiles=new T.TextureLoader().load(new URL('../assets/maps/hollow-roof.webp',import.meta.url).href);
    tiles.colorSpace=T.SRGBColorSpace;tiles.wrapS=tiles.wrapT=T.RepeatWrapping;tiles.repeat.set(2,1);
    this.textures.push(tiles);this.parts.roof=[roof,new T.MeshStandardMaterial({map:tiles,bumpMap:tiles,bumpScale:.06,roughness:.78,side:T.DoubleSide,color:0xacb4b2})];
    const districts=['CLOCK SQUARE','HOLLOW CREEK','VANISHING ROAD','SIGNAL TUNNEL','THE LAST GARAGE','BLACKWATER MILL'];
    districts.forEach((label,i)=>{
      const map=signTexture(label);this.textures.push(map);
      this.parts['sign'+i]=[cube,new T.MeshStandardMaterial({map,roughness:.84})];
    });
    const batches=new Map(), transform=new T.Object3D();
    const place=(key,x,y,z,w,h,d,yaw=0,roll=0)=>{
      const k=Math.floor(x/100)+','+Math.floor(z/100);
      if(!batches.has(k)) batches.set(k,new Map());
      const group=batches.get(k);
      if(!group.has(key))group.set(key,[]);
      transform.position.set(x,y,z); transform.rotation.set(0,yaw,roll,'YXZ');transform.scale.set(w,h,d);
      transform.updateMatrix();group.get(key).push(transform.matrix.clone());
    };
    const beam=(key,a,b,r)=>{
      const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z;
      place(key,(a.x+b.x)/2,(a.y+b.y)/2,(a.z+b.z)/2,r,Math.hypot(dx,dy,dz),r,
        Math.atan2(-dz,dx),-Math.atan2(Math.hypot(dx,dz),dy));
    };
    const loc={};
    const clear=(x,z,r)=>!world.roads.some(rd=>rd.locate(x,z,loc)&&!loc.beyondEnd&&loc.distance<loc.halfWidth+r+1);
    const obstacles=[];
    const leaves=new T.TextureLoader().load(new URL('../assets/maps/alpine-foliage.webp',import.meta.url).href);
    leaves.colorSpace=T.SRGBColorSpace;this.textures.push(leaves);
    const canopy=new T.MeshStandardMaterial({map:leaves,alphaTest:.34,vertexColors:true,side:T.DoubleSide,color:0x88968a,roughness:1});
    this.windTime={value:0};
    canopy.onBeforeCompile=s=>{
      s.uniforms.hcWind=this.windTime;
      s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nuniform float hcWind;')
        .replace('#include <begin_vertex>','#include <begin_vertex>\ntransformed.x+=sin(hcWind+instanceMatrix[3].z*.31)*position.y*.019;');
    };
    const winterMap=new T.TextureLoader().load(new URL('../assets/maps/hollow-winter-trees.webp',import.meta.url).href);
    winterMap.colorSpace=T.SRGBColorSpace;this.textures.push(winterMap);
    const twigs=new T.MeshLambertMaterial({map:winterMap,side:T.DoubleSide,alphaTest:.32,alphaToCoverage:true,color:0xaeb2ac});
    this.parts.elm=[winterTree(0),twigs];this.parts.willow=[winterTree(1),twigs];
    this.parts.scrub=[buildTexturedGrassGeometry(),canopy];
    this.parts.slab=[cube,new T.MeshStandardMaterial({color:0x66635a,roughness:.9})];
    this.parts.rubber=[cube,new T.MeshStandardMaterial({color:0x242827,roughness:.88})];
    this.parts.rock=[new T.DodecahedronGeometry(.56),stone];
    this.parts.drum=[new T.CylinderGeometry(.5,.5,1,12),new T.MeshStandardMaterial({color:0x615043,metalness:.52,roughness:.72})];
    this.parts.wheel=[new T.CylinderGeometry(.5,.5,1,14).rotateX(Math.PI/2),iron];
    this.parts.rim=[new T.CylinderGeometry(.51,.51,1,12),iron];
    const pavement=new T.TextureLoader().load(new URL('../assets/maps/hollow-road.webp',import.meta.url).href);
    pavement.colorSpace=T.SRGBColorSpace;this.textures.push(pavement);
    this.parts.slab[1].map=pavement;this.parts.slab[1].color.setHex(0xbab2a4);
    const lightTex=document.createElement('canvas');lightTex.width=lightTex.height=96;
    const lc=lightTex.getContext('2d'),falloff=lc.createRadialGradient(48,48,1,48,48,47);
    falloff.addColorStop(0,'rgba(255,225,166,.55)');falloff.addColorStop(.28,'rgba(253,202,125,.24)');falloff.addColorStop(1,'rgba(246,199,123,0)');
    lc.fillStyle=falloff;lc.fillRect(0,0,96,96);
    const lightMap=new T.CanvasTexture(lightTex);this.textures.push(lightMap);
    const spill=new T.PlaneGeometry(1,1);spill.rotateX(-Math.PI/2);
    this.parts.spill=[spill,new T.MeshBasicMaterial({map:lightMap,color:0xd3bd8c,transparent:true,depthWrite:false,blending:T.AdditiveBlending,polygonOffset:true,polygonOffsetFactor:-1})];
    this.parts.tunnelLamp=[cube,amber];this.parts.exitLamp=[cube,amber];this.parts.trainLamp=[cube,amber];
    this.parts.redLamp=[cube,new T.MeshBasicMaterial({color:0xff3024})];
    // Horror dressing and the abandoned train. The candle flame uses crossed
    // glowing additive cards and the train carries weathered dark siding.
    const boneMat=new T.MeshStandardMaterial({color:0xc9bfaa,roughness:.93});
    const pumpkinMat=new T.MeshStandardMaterial({color:0x8a3d12,roughness:.86});
    const pumpkinGlow=new T.MeshBasicMaterial({color:0xffa842});
    const soilMat=new T.MeshStandardMaterial({color:0x221b15,roughness:1});
    const clothMat=new T.MeshStandardMaterial({color:0x4d4332,roughness:.96});
    const burlapMat=new T.MeshStandardMaterial({color:0x9c8460,roughness:.95});
    const hatMat=new T.MeshStandardMaterial({color:0x1b1713,roughness:.96});
    const rustMat=new T.MeshStandardMaterial({color:0x6c4838,roughness:.94,metalness:.2});
    const darkGlass=new T.MeshBasicMaterial({color:0x070c0e});
    const vineMat=new T.MeshStandardMaterial({map:leaves,alphaTest:.28,color:0x507238,roughness:.95,side:T.DoubleSide});
    const trainTex=trainSidingTexture();this.textures.push(trainTex);
    const trainBodyMat=new T.MeshStandardMaterial({map:trainTex,bumpMap:trainTex,bumpScale:.04,color:0xaeb6ac,roughness:.86,metalness:.18});
    const trainRoofMat=new T.MeshStandardMaterial({color:0x525852,roughness:.88,metalness:.2});
    const trainCoachMat=new T.MeshStandardMaterial({map:trainTex,bumpMap:trainTex,bumpScale:.035,color:0xab6c5a,roughness:.86,metalness:.12});
    const candleFlameTex=candleFlameTexture();this.textures.push(candleFlameTex);
    const candleFlameMat=new T.MeshBasicMaterial({map:candleFlameTex,color:0xffc26b,transparent:true,blending:T.AdditiveBlending,depthWrite:false,side:T.DoubleSide});
    this.parts.candle=[new T.CylinderGeometry(.45,.56,1,8),new T.MeshStandardMaterial({color:0xded5b8,roughness:.82})];
    this.parts.flame=[candleFlameGeometry(),candleFlameMat];
    this.parts.candleSpill=[spill,new T.MeshBasicMaterial({map:lightMap,color:0xff9c48,transparent:true,opacity:.56,depthWrite:false,blending:T.AdditiveBlending,polygonOffset:true,polygonOffsetFactor:-1})];
    this.parts.skull=[new T.SphereGeometry(.5,8,6),boneMat];
    this.parts.bone=[cube,boneMat];
    this.parts.crow=[crowGeometry(),new T.MeshStandardMaterial({color:0x14171a,roughness:.84,side:T.DoubleSide})];
    this.parts.pumpkin=[new T.SphereGeometry(.5,10,7),new T.MeshStandardMaterial({color:0xb85218,roughness:.82})];
    this.parts.stem=[new T.CylinderGeometry(.45,.62,1,6),new T.MeshStandardMaterial({color:0x46582a,roughness:.9})];
    this.parts.pumpkinFace=[cube,pumpkinGlow];
    this.parts.mound=[new T.SphereGeometry(.5,10,6),soilMat];
    this.parts.grave=[cube,new T.MeshStandardMaterial({color:0x6d746c,roughness:.94})];
    this.parts.scareBody=[cube,clothMat];
    this.parts.scareHead=[new T.SphereGeometry(.5,9,7),burlapMat];
    this.parts.scareHat=[new T.ConeGeometry(.5,1,7),hatMat];
    this.parts.rust=[cube,rustMat];
    this.parts.glass=[cube,darkGlass];
    this.parts.carWheel=[new T.CylinderGeometry(.5,.5,1,14).rotateZ(Math.PI/2),iron];
    this.parts.vine=[cube,vineMat];
    this.parts.trainBody=[cube,trainBodyMat];
    this.parts.trainCoach=[cube,trainCoachMat];
    this.parts.trainRoof=[cube,trainRoofMat];
    this.parts.trainWindow=[cube,darkGlass];
    this.parts.trainWheel=[new T.CylinderGeometry(.5,.5,1,14).rotateX(Math.PI/2),iron];
    this.parts.boiler=[new T.CylinderGeometry(.5,.5,1,14).rotateZ(Math.PI/2),trainBodyMat];
    this.parts.stack=[new T.CylinderGeometry(.42,.52,1,10),iron];
    this.parts.dome=[new T.SphereGeometry(.5,10,6),trainBodyMat];
    this.parts.wreckSpill=[spill,new T.MeshBasicMaterial({map:lightMap,color:0xffc670,transparent:true,opacity:.36,depthWrite:false,blending:T.AdditiveBlending,polygonOffset:true,polygonOffsetFactor:-1})];
    this.textures.push(this.parts.candleSpill[1].map);
    for(const rd of world.roads) {
      let pole=null;
      for(let s=12,i=0;s<rd.length;s+=rd.id===2?36:rd.id===1?16:rd.id===0&&s<1750?18:23,i++){
        const f=rd.frameAt(s,{}), yaw=Math.atan2(f.rx,f.rz);
        for(const side of [-1,1]){
          const offset=side*(rd.config.halfWidth+(rd.id<=1?7.4:9)+random()*(rd.id<=1?2.8:5));
          const x=f.x+offset*f.rx,z=f.z+offset*f.rz;
          const w=8+random()*7,d=7+random()*3;
          if(world.depots.some(depot=>inDepot(x,z,depot,9)) || !clear(x,z,Math.min(d*.56+1,w*.57)) || rd.id===9 || (rd.id===1 && Math.abs(s-470)<30 && side<0) ||
             Object.values(world.sites).some(p=>Math.hypot(p.x-x,p.z-z)<(p.id==='factory'?45:32)) ||
             Math.hypot((world.creek.x-x)/102,(world.creek.z-z)/90)<1.1)continue;
          // Nothing is built on the massif: houses would hang off the cave roof
          // or be swallowed by the portal face.
          if(world.cave && rd.id===world.cave.roadId && s>world.cave.s0-100 && s<world.cave.s1+100)continue;
          if(world.cave && world.heightAt(x,z)-f.y>9)continue;
          if(rd.id===2 && (s<1800 || s>5200) && i%7!==0)continue;
          const y=world.heightAt(x,z)-.48;
          const type=rd.id===1?(i%7===0?2:0):rd.id===2?(i%5===0?3:0):Math.floor(s/590)%3===1?1:i%4===0?3:0;
          const h=type===1?12+random()*11:type===3?8+random()*5:5.3+random()*3;
          const masonry=rd.id===1 && (Math.floor(s/125)%3!==1);
          place('wall'+type,x,y+h/2,z,w,h,d,yaw);
          const frontZ=side*(d*.5+.08),sx=x-frontZ*f.rx,sz=z-frontZ*f.rz;
          if(masonry){
            place('setwall',sx,y+.77,sz,w,1.55,.18,yaw);
            if(i%3===0)place('wood',sx,y+2.7,sz,w*.49,.28,.44,yaw);
          }
          if(type===1){
            // Awnings, cornices and downpipes break up the storefront silhouette.
            place('oxidised',sx-side*.64*f.rx,y+3.1,sz-side*.64*f.rz,w*.86,.3,1.6,yaw);
            place('stone',x,y+h-.6,z,w+.27,.24,d+.22,yaw);
            if(i%4===2){
              // Fire escapes hang off the masonry. The landing, balusters
              // and diagonal stair leave distinct silhouettes above the awning.
              for(let floor=4.8;floor<h-1.5;floor+=3.4){
                const bx=sx-side*f.rx*.68,bz=sz-side*f.rz*.68;
                place('iron',bx,y+floor,bz,4.5,.12,1.45,yaw);
                const ox=bx-side*f.rx*.69,oz=bz-side*f.rz*.69;
                place('iron',ox,y+floor+.95,oz,4.5,.07,.065,yaw);
                for(const j of [-2,-1,0,1,2])place('iron',ox+f.tx*j,y+floor+.47,oz+f.tz*j,.055,.94,.055);
                if(floor+3.4<h-1.5)beam('iron',{x:ox-2*f.tx,y:y+floor,z:oz-2*f.tz},
                  {x:ox+2*f.tx,y:y+floor+3.4,z:oz+2*f.tz},.18);
              }
            }
            place('iron',sx+f.tx*w*.43,y+h*.46,sz+f.tz*w*.43,.13,h*.91,.13);
          }
          if(type===3 && i%2===0){
            place('oxidised',sx,y+2.2,sz,w*.56,4.4,.24,yaw);
            for(const k of [-1,1])place('iron',sx+k*w*.3*f.tx,y+2.5,sz+k*w*.3*f.tz,.18,5,.26,yaw);
          }
          obstacles.push(x,z,Math.min(w,d)*.53);
          if(type!==1)place('roof',x,y+h-.12,z,d+.8,2.3,w+.65,yaw+Math.PI/2);
          else place('stone',x,y+h,z,w+.55,.45,d+.55,yaw);
          const front=side*(d*.5+1.0),px=x-front*f.rx,pz=z-front*f.rz;
          if(i%3===1){
            place('wall1',x+2.4*f.tx,y+h+1.1,z+2.4*f.tz,.84,3.1,.88,yaw);
            place('stone',x+2.4*f.tx,y+h+2.7,z+2.4*f.tz,1,.22,1,yaw);
          }
          if(type===0 && i%4!==2){
            place('roof',px,y+2.6,pz,2.3,1.05,w+.5,yaw+Math.PI/2);
            for(const end of [-1,1])place('wood',px+end*w*.42*f.tx,y+1.3,pz+end*w*.42*f.tz,.13,2.6,.13);
          }
          if(type===0 && i%3===0)for(const j of [-3,-2,-1,0,1,2,3]){
            const gx=px+f.tx*(7+j*.7)-side*f.rx*2.8,gz=pz+f.tz*(7+j*.7)-side*f.rz*2.8;
            if(clear(gx,gz,.3))place('wood',gx,world.heightAt(gx,gz)+.57,gz,.15,1.14,.085,yaw,j*.012);
          }
          // Stock and street furniture stay against the frontage, leaving the
          // driving line and the side-street turning aprons open.
          if(type!==0 && i%5===1 && clear(px,pz,1.35)){
            for(let k=0;k<2;k++){
              const bx=px+f.tx*(1.1*k-1.3),bz=pz+f.tz*(1.1*k-1.3),by=world.heightAt(bx,bz);
              place('drum',bx,by+.49,bz,.64,.98,.64);
              for(const lift of [.23,.74])place('rim',bx,by+lift,bz,.66,.045,.66);
            }
          }else if(type===0 && i%4===1){
            for(let step=0;step<3;step++){
              const back=side*(1.6-step*.35),ax=px-back*f.rx+w*.21*f.tx,az=pz-back*f.rz+w*.21*f.tz;
              if(clear(ax,az,.8))place('slab',ax,world.heightAt(ax,az)+.07*step,az,1.65,.16+.13*step,.42,yaw);
            }
          }
          if(i%2===0){
            const tx=x-side*6*f.rx+8*f.tx,tz=z-side*6*f.rz+8*f.tz;
            if(clear(tx,tz,1.5) && !world.depots.some(d=>inDepot(tx,tz,d,2))){
              const h=7+random()*4.5,w=h*(.75+.21*random());
              place(rd.id===0 && s>2040 && s<2480?'willow':'elm',tx,world.heightAt(tx,tz)-.05,tz,w,h,w,random()*Math.PI);
              obstacles.push(tx,tz,.27);
            }
          }
        }
        // Cracked sidewalks and gutter stones, interrupted at every crossing.
        if(rd.id<=1)for(const side of [-1,1]){
          for(let j=0;j<5;j++){
            const edge=rd.frameAt(s+j*4.55,{}),off=(edge.halfWidth+2.05)*side;
            const x=edge.x+edge.rx*off,z=edge.z+edge.rz*off;
            if(!clear(x,z,.43))continue;
            const y=world.heightAt(x,z), angle=Math.atan2(edge.tx,edge.tz);
            place('slab',x,y+.025,z,2,.15,4.47,angle);
            if((i+j)%5===0) {
              for(let k=0;k<5;k++){
                const ox=side*(2+random()*2.6), xx=x+ox*edge.rx+random()*edge.tx,zz=z+ox*edge.rz+random()*edge.tz;
                place('scrub',xx,world.heightAt(xx,zz)+.14,zz,1+random(),.45+random()*.8,.85+random());
              }
              if(i%4===0)place('rock',x,y+.16,z,.7,.33,.4,angle);
            }
          }
          if(i%9===0){const off=side*(f.halfWidth+4.7),x=f.x+f.rx*off,z=f.z+f.rz*off,y=world.heightAt(x,z);
            if(clear(x,z,1)){place('wood',x,y+.5,z,.53,.12,2.6,Math.atan2(f.tx,f.tz));
              for(const v of [-.85,.85])place('iron',x+f.tx*v,y+.22,z+f.tz*v,.22,.48,.4);}
          }
        }
        const cavePole=world.cave && rd.id===world.cave.roadId && s>world.cave.s0-46 && s<world.cave.s1+46;
        if(cavePole){pole=null;}
        else if(i%2===0){
          const x=f.x+(rd.config.halfWidth+2)*f.rx,z=f.z+(rd.config.halfWidth+2)*f.rz,y=world.heightAt(x,z);
          if(!clear(x,z,.35)){pole=null;continue;}
          place('wood',x,y+3.6,z,.22,7.2,.22,yaw);
          place('wood',x,y+6.7,z,2.4,.14,.15,yaw+Math.PI/2);
          const top={x,y:y+6.75,z};
          if(pole){
            const sag={x:(pole.x+x)/2,y:(pole.y+top.y)/2-1.2,z:(pole.z+z)/2};
            beam('iron',pole,sag,.047);beam('iron',sag,top,.047);
          }
          pole=top;
          if(i%6===0){
            place('iron',x-f.rx*.7,y+4.3,z-f.rz*.7,.14,.14,1.6,yaw);
            place('lamp',x-f.rx*1.4,y+4.03,z-f.rz*1.4,.37,.44,.37);
            const lx=x-f.rx*3.6,lz=z-f.rz*3.6;
            place('spill',lx,world.heightAt(lx,lz)+.085,lz,7.2,1,9,yaw);
          }
        }
        if(rd.id===0 && i%22===0)for(let j=-3;j<=3;j++)
          place('paint',f.x+j*f.rx,f.y+.035,f.z+j*f.rz,.43,.012,2.5,Math.atan2(f.tx,f.tz));
      }
    }
    const feature=(rid,s,offset)=>{
      const f=world.roads[rid].frameAt(s,{});const x=f.x+f.rx*offset,z=f.z+f.rz*offset;
      return {x,z,y:world.heightAt(x,z),yaw:Math.atan2(f.tx,f.tz)};
    };
    const tower=feature(1,470,-20);
    place('slab',tower.x,tower.y-.055,tower.z,30,.19,23,tower.yaw);
    for(const s of [458,482]){
      const p=feature(1,s,-10);place('iron',p.x,p.y+1.65,p.z,.15,3.3,.15);
      place('lamp',p.x,p.y+3.36,p.z,.34,.49,.34);
    }
    place('wall2',tower.x,tower.y+9,tower.z,6,18,6,tower.yaw);
    place('spire',tower.x,tower.y+23,tower.z,9,11,9,tower.yaw);
    const clock=document.createElement('canvas');clock.width=clock.height=128;
    const face=clock.getContext('2d');face.fillStyle='#333f40';face.fillRect(0,0,128,128);face.fillStyle='#b3b1a0';face.beginPath();face.arc(64,64,55,0,7);face.fill();
    face.strokeStyle='#293333';face.lineWidth=5;face.beginPath();face.moveTo(42,73);face.lineTo(64,64);face.lineTo(74,24);face.stroke();
    const dial=new T.CanvasTexture(clock);dial.colorSpace=T.SRGBColorSpace;this.textures.push(dial);
    this.parts.clock=[cube,new T.MeshStandardMaterial({map:dial})];
    place('clock',tower.x,tower.y+15,tower.z,6.08,3.9,6.08,tower.yaw);
    for(const [idx,r,s] of [[0,1,425],[3,2,3930],[4,0,60],[5,2,4940],...world.roads.slice(3,9).map(rd=>[rd.id%2===1?0:2,rd.id,32])]){
      const p=feature(r,s,7.6);
      place('wood',p.x,p.y+1.55,p.z,.17,3.1,.17,p.yaw);
      place('sign'+idx,p.x,p.y+2.75,p.z,4.7,.92,.13,p.yaw);
    }
    const signs=new Map();
    const registerSign=label=>{
      if(signs.has(label))return signs.get(label);
      const key='site'+signs.size, map=signTexture(label);this.textures.push(map);
      this.parts[key]=[cube,new T.MeshStandardMaterial({map,roughness:.72})];signs.set(label,key);return key;
    };
    this.parts.window=[cube,new T.MeshBasicMaterial({color:0x87c6ad})];
    buildLandmarks(world,place,registerSign,obstacles,beam);
    // Warm flickering oil lamps at the station & graveyard silhouette the overgrown train & church without washing them out.
    const rail=world.sites.rail;
    if(rail){
      const side=Math.sign(rail.offset);
      const lx=rail.x-rail.rx*12.2*side, lz=rail.z-rail.rz*12.2*side;
      const lamp=new T.PointLight(0xff9848,36,42,1.45);
      lamp.position.set(lx,rail.y+3.3,lz);
      this.group.add(lamp);this.stationLamp=lamp;
      const locoLx=rail.x+rail.tx*13-rail.rx*11.5*side, locoLz=rail.z+rail.tz*13-rail.rz*11.5*side;
      const locoLamp=new T.PointLight(0xff8438,30,36,1.45);
      locoLamp.position.set(locoLx,rail.y+3.3,locoLz);
      this.group.add(locoLamp);this.stationLocoLamp=locoLamp;
      const glow=new T.Sprite(new T.SpriteMaterial({map:this.parts.spill[1].map,color:0xff9c48,transparent:true,opacity:.5,blending:T.AdditiveBlending,depthWrite:false}));
      glow.position.copy(lamp.position);glow.scale.set(3.2,3.2,1);
      this.group.add(glow);this.stationGlow=glow;
    }
    const church=world.sites.church;
    if(church){
      const cs=Math.sign(church.offset);
      const chLamp=new T.PointLight(0xff8c3e,34,40,1.4);
      chLamp.position.set(church.x+church.tx*7.6-church.rx*8*cs,church.y+2.8,church.z+church.tz*7.6-church.rz*8*cs);
      this.group.add(chLamp);this.churchLamp=chLamp;
      const spireLamp=new T.PointLight(0x9ec0d8,18,38,1.35);
      spireLamp.position.set(church.x-church.tx*5-church.rx*10*cs,church.y+12,church.z-church.tz*5-church.rz*10*cs);
      this.group.add(spireLamp);this.churchSpireLamp=spireLamp;
    }
    buildCreekIndustry(world,place,beam,registerSign,obstacles);
    const cave=buildHollowCave(world,random);
    if(cave){this.cave=cave;this.group.add(cave.group);obstacles.push(...cave.obstacles);}
    this.bats=new HollowBats(world,random);this.group.add(this.bats.group);
    this.forestEyes=buildHorrorProps(world,place,random,clear,obstacles,world.cave)||[];
    if(this.forestEyes.length){
      this.eyeDummy=new T.Object3D();
      this.eyeGeo=new T.SphereGeometry(.055,6,5);
      this.eyeMat=new T.MeshBasicMaterial({color:0xd8f5c8,fog:false});
      this.forestEyeMesh=new T.InstancedMesh(this.eyeGeo,this.eyeMat,this.forestEyes.length*2);
      this.forestEyeMesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      this.forestEyeMesh.frustumCulled=false;
      this.group.add(this.forestEyeMesh);
    }
    // Stone foundations, collapsed fencing, evergreen silhouettes and gutters
    // keep the roadside readable as it changes from settlement into forest.
    for(let s=0;s<world.roads[2].length;s+=11){
      const f=world.roads[2].frameAt(s,{});
      for(const side of [-1,1]){
        const off=side*(9+random()*36),x=f.x+off*f.rx,z=f.z+off*f.rz;
        if(world.cave && s>world.cave.s0-60 && s<world.cave.s1+60 && Math.abs(off)<34)continue;
        if(!clear(x,z,3)||world.depots.some(d=>inDepot(x,z,d,5))||Object.values(world.sites).some(p=>Math.hypot(p.x-x,p.z-z)<38))continue;
        const y=world.heightAt(x,z),h=7+random()*9;
        const crown=h*(.74+.25*random());
        place(s<2300?'willow':'elm',x,y,z,crown,h,crown,random()*Math.PI);
        obstacles.push(x,z,.32);
        const offset=side*(38+random()*18),bx=f.x+offset*f.rx,bz=f.z+offset*f.rz;
        if(clear(bx,bz,4) && !world.depots.some(d=>inDepot(bx,bz,d,6)) &&
           !Object.values(world.sites).some(p=>Math.hypot(p.x-bx,p.z-bz)<40)){
          const height=11+random()*9;
          place(s>1800 && s<2700?'willow':'elm',bx,world.heightAt(bx,bz),bz,height*.93,height,height*.93,random()*Math.PI);
        }
      }
    }
    // Thickets and cuts form a second layer behind the boundary rail. Preserve
    // the clear silhouettes of the ferry, mine entrance and timber headframe.
    const outer=world.roads[2];
    for(let s=8;s<outer.length;s+=8.4){
      if(world.cave && s>world.cave.s0-60 && s<world.cave.s1+60)continue;
      const f=outer.frameAt(s,{}),offset=-(outer.config.halfWidth+4+random()*7);
      const x=f.x+offset*f.rx,z=f.z+offset*f.rz;
      if(!clear(x,z,2.4) || world.depots.some(d=>inDepot(x,z,d,8)) ||
         Object.values(world.sites).some(p=>Math.hypot(x-p.x,z-p.z)<38))continue;
      const y=world.heightAt(x,z), rot=Math.atan2(f.tx,f.tz);
      if((s>3200 && s<3900) || (s>4600 && s<4800)){
        const h=2+.9*Math.sin(s/28)+random()*1.8;
        place('setwall',x,y+h*.46,z,2.6,h,7.8,rot);
        place('rock',x-2*f.rx,y+h*.75,z-2*f.rz,4.8,h,5.6,rot);
      }else if(s<1780 || s>5250){
        const h=7+random()*8;place('willow',x,y,z,h*.77,h,h*.77,random()*6.28);
        for(let j=0;j<3;j++)place('scrub',x+f.tx*j,y,z+f.tz*j,2.6,1.8,2.4,random()*6.28);
      }
    }
    // Willow beds behind the incline obscure the bare horizon while the logbook
    // and the towers occupy the foreground. Leave a channel for the cross street.
    // The next row reads through alley mouths and around the parcel siding.
    // Keep the water sightline and the discoverable landmark yards open.
    for(const rd of world.roads.slice(0,2)){
      for(let s=8;s<rd.length;s+=21){
        const f=rd.frameAt(s,{});
        for(const side of [-1,1]){
          const off=side*(27+random()*22),x=f.x+off*f.rx,z=f.z+off*f.rz;
          if(!clear(x,z,6)||world.depots.some(d=>inDepot(x,z,d,2))||
             Object.values(world.sites).some(p=>Math.hypot(x-p.x,z-p.z)<40)||
             Math.hypot((x-world.creek.x)/106,(z-world.creek.z)/95)<1.25)continue;
          const h=8+random()*11,w=h*(.68+random()*.28);
          place(s%130<62?'elm':'willow',x,world.heightAt(x,z),z,w,h,w,random()*Math.PI);
        }
      }
    }
    const incline=world.depots.find(d=>d.id==='tram');
    for(let n=0;n<100;n++){
      const along=(random()-.5)*198,back=48+random()*48;
      const x=incline.x+along*incline.tx+back*incline.rx,z=incline.z+along*incline.tz+back*incline.rz;
      if(!clear(x,z,5))continue;
      const h=8+random()*12;
      place(n%4?'elm':'willow',x,world.heightAt(x,z),z,h*.85,h,h*.85,random()*Math.PI);
    }
    // The shutter is inside the maintenance road, clear of the ranked tunnel.
    const gate=world.roads[9].frameAt(28,{});
    this.gate=new T.Group();this.gate.position.set(gate.x,gate.y,gate.z);
    this.gate.rotation.y=Math.atan2(gate.tx,gate.tz);
    const bars=new T.InstancedMesh(cube,iron,13),barM=new T.Object3D();
    for(let i=-6;i<=6;i++){
      barM.position.set(i*.49,1.67,0);barM.scale.set(.095,3.35,.13);barM.updateMatrix();bars.setMatrixAt(i+6,barM.matrix);
    }
    bars.computeBoundingSphere();this.gate.add(bars);
    const cross=new T.Mesh(cube,wood);cross.position.y=1.2;cross.scale.set(6.4,.28,.22);this.gate.add(cross);
    this.group.add(this.gate);this.gateBase=gate.y;
    // Empty lift shafts and the frames of unfinished flats across the water.
    const wharf=world.sites.wharf;
    for(let i=-3;i<4;i++){
      const x=wharf.x-wharf.rx*(208+14*Math.cos(i))+i*15*wharf.tx;
      const z=wharf.z-wharf.rz*(208+14*Math.cos(i))+i*15*wharf.tz;
      const y=world.heightAt(x,z),floors=3+Math.floor(random()*6),yaw=Math.atan2(wharf.rx,wharf.rz);
      for(let k=0;k<floors;k++)place('stone',x,y+3.1*k,z,9.8,.4,8,yaw);
      for(const a of [-1,1])for(const b of [-1,1])
        place('iron',x+a*4.3*wharf.tx+b*3.5*wharf.rx,y+floors*1.55,z+a*4.3*wharf.tz+b*3.5*wharf.rz,.45,floors*3.1,.45,yaw);
    }
    const lake=world.creek;
    const lakeMat=new T.MeshStandardMaterial({color:0x34525e,roughness:.18,metalness:.42});
    const water=new T.Mesh(new T.CircleGeometry(1,72),lakeMat);
    water.rotation.x=-Math.PI/2;water.scale.set(98,86,1);
    water.position.set(lake.x,lake.y,lake.z);this.group.add(water);this.lake=water;
    // A timber causeway spans the creek bed on the outer approach to the mine.
    for(let s=1830;s<1870;s+=.62){
      const f=world.roads[2].frameAt(s,{}),yaw=Math.atan2(f.tx,f.tz);
      place('wood',f.x,f.y+.015,f.z,2*f.halfWidth,.055,.595,yaw);
      if(Math.round((s-1830)/.62)%7===0)for(const sign of [-1,1]){
        const x=f.x+sign*(f.halfWidth+.7)*f.rx,z=f.z+sign*(f.halfWidth+.7)*f.rz;
        place('wood',x,f.y-.68,z,.31,3.4,.31,yaw);place('wood',x,f.y+.77,z,.15,.16,4.5,yaw);
      }
    }
    for(const id of ['fuel','rail','factory']){
      const p=world.sites[id];
      for(let i=0;i<15;i++)for(const tire of [-.77,.77]){
        const off=p.offset*(i/16),f=world.roads[p.roadId].frameAt(p.s-29+i*2.1,{});
        const x=f.x+f.rx*(off+tire),z=f.z+f.rz*(off+tire);
        place('rubber',x,world.heightAt(x,z)+.045,z,.18,.018,1.75,Math.atan2(f.tx+.34*Math.sign(off)*f.rx,f.tz+.34*Math.sign(off)*f.rz));
      }
    }
    world.setObstacles(obstacles);
    for(const [key,parts] of batches){
      const group=new T.Group(),[cx,cz]=key.split(',').map(Number);
      group.userData.cx=cx*100+50;group.userData.cz=cz*100+50;
      for(const [name,matrices] of parts){
        const mesh=new T.InstancedMesh(...this.parts[name],matrices.length);
        matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));mesh.computeBoundingSphere();
        if(['lamp','spill','window','tunnelLamp','exitLamp','trainLamp','redLamp','wreckSpill'].includes(name)){
          // Shared per-kind live/dark materials (colour driven once per frame) replace per-mesh clones.
          const set=this.lampMats[name]||(this.lampMats[name]={live:mesh.material.clone(),dark:mesh.material.clone()});
          mesh.material=set.live;
          this.lamps.push({mesh,cx:group.userData.cx,cz:group.userData.cz,kind:name});
        }
        group.add(mesh);
      }
      this.chunks.push(group);this.group.add(group);
    }
    this.weather=new HollowWeather(world,random);this.group.add(this.weather.group);
    this.setQuality(quality);
  }
  async loadCoupe(world){
    const {scene}=await createGLTFLoader().loadAsync(HOLLOW_COUPE_URL);
    const p=world.sites.factory,x=p.x+p.tx*15,z=p.z+p.tz*15;
    scene.position.set(x,world.heightAt(x,z)+.04,z);scene.rotation.y=.28+Math.atan2(p.tx,p.tz);
    this.group.add(scene);this.coupe=scene;
  }
  setQuality(q){
    this.range=170+45*(q?.terrainLod||1);
    this.effectScale=q?.effects??1;
    const shadows=!q||q.shadowMapSize>0;
    for(const group of this.chunks){
      for(const mesh of group.children)mesh.receiveShadow=shadows;
    }
    this.cave?.group.traverse(o=>{if(o.isMesh)o.receiveShadow=shadows;});
    // Torch lights in the cave by tier (8 / 4 / 2): each one is evaluated per pixel by every lit material.
    // Set once per quality change (a light-count change recompiles shaders, so never per frame).
    const caveLights=!q||q.shadowMapSize>=2048?8:q.shadowMapSize>0?4:2;
    this.cave?.lights?.forEach((light,i)=>{light.visible=i<caveLights;});
    this.weather?.setQuality?.(q);
  }
  update(position,dt=0,night=this.weather.night,carPosition=position){
    for(const group of this.chunks) group.visible=Math.abs(position.x-group.userData.cx)<this.range && Math.abs(position.z-group.userData.cz)<this.range;
    this.clock+=dt;this.windTime.value=this.clock;
    let insideCave=false,targetDark=0;
    const cave=this.world?.cave;
    if(cave && carPosition){
      const loc=this.caveLoc||(this.caveLoc={});
      if(this.world.locate(carPosition.x,carPosition.z,loc) && loc.roadId===cave.roadId && !loc.beyondEnd &&
         loc.s>=cave.s0 && loc.s<=cave.s1 && loc.distance<cave.shellHalf+2.5){
        insideCave=true;this.caveS=loc.s;
        const depth=Math.min(this.caveS-cave.s0,cave.s1-this.caveS);
        targetDark=Math.min(1,Math.max(.22,depth/16));
      }
    }
    const rate=dt>0?(1-Math.exp(-dt*5)):1;
    this.caveDarkness=(this.caveDarkness||0)+(targetDark-(this.caveDarkness||0))*rate;
    if(insideCave && !this.insideCave && this.bats){
      this.caveVisits=(this.caveVisits||0)+1;
      const road=this.world.roads[cave.roadId],mid=(cave.s0+cave.s1)*.5;
      const dir=this.caveS<mid?1:-1;
      const mouth=road.frameAt(this.caveS+dir*16,{});
      const deep=road.frameAt(this.caveS+dir*65,{});
      const ceiling=mouth.y+cave.shellHeight-1.2;
      // Panicked bats erupt out of the cave archway straight past the car into the night sky.
      this.bats.burst(mouth.x,mouth.y+5.2,mouth.z,44,-dir*mouth.tx,-dir*mouth.tz,ceiling);
      this.bats.spawnAmbient({x:deep.x,y:deep.y,z:deep.z},18,deep.y+cave.shellHeight-1.2,true);
      this.onCaveEnter?.();
    }
    this.insideCave=insideCave;
    this.weather.update(position,dt,night,(this.weatherStrength??1)*this.effectScale,insideCave);
    this.cave?.update(dt,carPosition,insideCave);
    this.bats?.update(dt,this.clock,carPosition,insideCave,night);
    // Eyes only show at night outside the cave; hide them once on the way out, then skip the loop.
    const eyesOn=night && !insideCave;
    if(this.forestEyeMesh && carPosition && (eyesOn || this.eyesLive!==false)){
      this.eyesLive=eyesOn;
      for(let i=0;i<this.forestEyes.length;i+=1){
        const e=this.forestEyes[i];
        const dist=Math.hypot(e.x-carPosition.x,e.z-carPosition.z);
        const show=night && !insideCave && dist>22 && dist<115 && Math.sin(this.clock*.6+i*2.1)>-.78;
        for(const s of [-1,1]){
          const idx=i*2+(s<0?0:1);
          if(!show){this.eyeDummy.position.set(0,-500,0);this.eyeDummy.scale.setScalar(0);}
          else{this.eyeDummy.position.set(e.x+e.rx*s*.14,e.y,e.z+e.rz*s*.14);this.eyeDummy.scale.setScalar(1);}
          this.eyeDummy.updateMatrix();this.forestEyeMesh.setMatrixAt(idx,this.eyeDummy.matrix);
        }
      }
      this.forestEyeMesh.instanceMatrix.needsUpdate=true;
    }
    if(this.stationLamp){
      const flicker=.82+.12*Math.sin(this.clock*7.3)+.06*Math.sin(this.clock*19.7);
      this.stationLamp.intensity=36*flicker;
      if(this.stationLocoLamp)this.stationLocoLamp.intensity=30*(.75+.25*Math.sin(this.clock*9.1+1));
      if(this.churchLamp)this.churchLamp.intensity=28*(.78+.22*Math.sin(this.clock*8.3+2));
      this.stationGlow.material.opacity=.36+.12*flicker;
    }else if(this.churchLamp){
      this.churchLamp.intensity=28*(.78+.22*Math.sin(this.clock*8.3+2));
    }
    this.gate.position.y=this.gateBase+(this.exitKnown?4.25:0);
    if(this.outage>0)this.outage=Math.max(0,this.outage-dt);
    // Colours are per kind; only the outage radius is per chunk, so each mesh just swaps between the kind's live and dark material.
    const live={},dark={};
    for(const kind in this.lampMats){
      const {live:l,dark:d}=this.lampMats[kind],windowLight=kind==='window';
      let level=windowLight?.62+.35*Math.sin(this.clock*.9):1;
      if(kind==='tunnelLamp')level*=.72+.27*Math.sin(this.clock*(1+(this.tunnelPhase||0)%3));
      if(kind==='exitLamp')level=this.exitKnown?1:.012;
      if(kind==='trainLamp')level=this.trainUntil>this.clock ? .6+.4*Math.sin(this.clock*4) : .005;
      if(kind==='redLamp')l.color.setHex(0xff3024).multiplyScalar(.42+.52*(.5+.5*Math.sin(this.clock*2.4)));
      else if(kind==='wreckSpill')l.color.setHex(0xffb460).multiplyScalar(Math.sin(this.clock*13.7)>-.35?.7:.08);
      else l.color.setHex(windowLight||kind==='exitLamp'?0x87c6ad:0xffdb91).multiplyScalar(level);
      // Lamps that ignore outages keep the live material.
      const ignores=kind==='exitLamp'||kind==='trainLamp'||kind==='redLamp'||kind==='wreckSpill';
      live[kind]=l;dark[kind]=ignores?l:d;
      if(!ignores)d.color.setHex(windowLight?0x87c6ad:0xffdb91).multiplyScalar(.022*(kind==='tunnelLamp'?.72+.27*Math.sin(this.clock*(1+(this.tunnelPhase||0)%3)):1));
    }
    for(const light of this.lamps){
      if(!light.mesh.parent.visible)continue;
      const distance=Math.hypot(light.cx-(this.outageX??0),light.cz-(this.outageZ??0));
      const isDark=this.outage>0 && (this.townBlackout || distance<(30-this.outage)*34);
      light.mesh.material=(isDark?dark:live)[light.kind];
    }
  }
  dispose(){
    this.weather.dispose();
    this.cave?.dispose();
    this.bats?.dispose();
    if(this.coupe){
      const resources=new Set();this.coupe.traverse(o=>{if(o.isMesh){resources.add(o.geometry);resources.add(o.material);}});
      resources.forEach(r=>r.dispose());
    }
    this.lake.geometry.dispose();this.lake.material.dispose();for(const set of Object.values(this.lampMats)){set.live.dispose();set.dark.dispose();}
    this.stationLamp?.dispose();this.stationLocoLamp?.dispose();this.churchLamp?.dispose();this.churchSpireLamp?.dispose();this.stationGlow?.material.dispose();
    this.eyeGeo?.dispose();this.eyeMat?.dispose();
    this.group.traverse(o=>{if(o.isInstancedMesh)o.dispose();});
    for(const item of new Set(Object.values(this.parts).flat()))item.dispose();
    for(const tex of this.textures)tex.dispose();
    this.group.removeFromParent();
  }
}
