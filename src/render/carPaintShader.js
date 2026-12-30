import * as THREE from 'three';

/**
 * Multi-layer automotive finish shader (`onBeforeCompile` on MeshStandardMaterial /
 * MeshPhysicalMaterial):
 *  - 3-stop viewing-angle colour blend (Crevice -> Base -> Fresnel Flop highlight)
 *  - Car-local micro-metallic aluminum flake sparkle (attenuated by view distance)
 *  - Per-pixel UV paint mask / rim alloy mask (`diffuseColor.a`) with halo-free unpreblend
 *    for textured cars (`GT_Body` mode 1, `GT_Wheel` mode 2), restoring `diffuseColor.a = opacity`
 *    so remote-player ghost fading still fades the whole vehicle cleanly
 *  - Calibrated Vertex AO tint (`uVertexAoStrength`) for Thar baked BVH AO + subtle molded grain
 *    (`uGrainStrength`) for matte cladding, rubber tyres and rugged hardtop panels
 *
 * Designed to be patched BEFORE `patchUnderglow(material)` so `onBeforeCompile` and
 * `customProgramCacheKey` chain cleanly, with zero per-frame allocations when changing paint/rims.
 */

const _hsl = { h: 0, s: 0, l: 0 };
const _skinCache = new Map();
const SKIN_GPU_KEEP = 6;
let _fallbackSkinTex = null;

function fallbackSkinTexture() {
  if (!_fallbackSkinTex) {
    _fallbackSkinTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    _fallbackSkinTex.needsUpdate = true;
  }
  return _fallbackSkinTex;
}

/** Load and cache a car skin texture (`512x512` seamless wrap WebP), notifying active listeners on load. */
export function loadSkinTexture(url, onReady, retry = true) {
  if (!url || typeof Image === 'undefined') return null;
  let entry = _skinCache.get(url);
  if (entry) {
    _skinCache.delete(url); // most recently used goes last
    _skinCache.set(url, entry);
  } else {
    // Keep the GPU copies of the last few skins only (20 x 1024^2 is ~80 MB). A trimmed texture is still a
    // valid Texture: three.js re-uploads it if a material shows it again.
    for (const [oldUrl, old] of _skinCache) {
      if (_skinCache.size < SKIN_GPU_KEEP) break;
      if (old.ready) old.tex.dispose();
      _skinCache.delete(oldUrl);
    }
    entry = { tex: null, ready: false, waiters: [] };
    _skinCache.set(url, entry);
    const tex = new THREE.TextureLoader().load(url, () => {
      entry.ready = true;
      for (const cb of entry.waiters.splice(0)) cb(tex);
    }, undefined, () => {
      // A transient failure must not poison future selections of this paint.
      if (_skinCache.get(url) === entry) _skinCache.delete(url);
      const waiting = entry.waiters.splice(0);
      tex.dispose();
      // Retry a dropped image once while the material still needs it.
      if (retry && waiting.length) setTimeout(() => {
        loadSkinTexture(url, image => {
          for (const cb of waiting) cb(image);
        }, false);
      }, 250);
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 8;
    entry.tex = tex;
  }
  if (entry.ready) {
    onReady?.(entry.tex);
  } else if (onReady) {
    entry.waiters.push(onReady);
  }
  return entry.tex;
}

export const PAINT_MODES = Object.freeze({
  SOLID_PAINT: 0, // Solid paint slot (Thar_Paint, Tokyo_Paint, RJ_Paint, ProceduralCar body)
  MASKED_BODY: 1, // Alpha mask or GT3 R chassis-space panel boundaries
  MASKED_RIM: 2,  // Track GT3 GT_Wheel (map.a = alloy spoke/lip mask, 0 = tire rubber)
  TRIM_ONLY: 3,   // Non-paint parts receiving Vertex AO strength / molded micro-grain
});

export const SKIN_FINISHES = Object.freeze({
  GLOSS: 0,
  SATIN: 1,
  CARBON: 2,
  BRUSHED: 3,
});

// These worlds have their own palette and surface treatment.
const STYLISED_MAPS = new Set(['paper', 'clay', 'pixel']);
let _emptyCube;

function emptyCube() {
  if (!_emptyCube) {
    const black = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    _emptyCube = new THREE.CubeTexture(Array(6).fill(black));
    _emptyCube.generateMipmaps = false;
    _emptyCube.minFilter = THREE.LinearFilter;
    _emptyCube.needsUpdate = true;
  }
  return _emptyCube;
}

export function supportsPaintDetails(mapId) {
  return !STYLISED_MAPS.has(mapId);
}

export function setCarPaintQuality(model, quality, mapId) {
  const layers = supportsPaintDetails(mapId) ? quality?.flakeLayers ?? 0 : 0;
  for (const material of model.paintMaterials || [model.bodyMaterial]) {
    const data = material?.userData;
    if (!data?.carPaintUniforms || (data.flakeLayers ?? 0) === layers) continue;
    const uniforms = data.carPaintUniforms;
    uniforms.uLive ??= { value: emptyCube() };
    uniforms.uLiveMix ??= { value: 0 };
    uniforms.uLive.value = emptyCube();
    uniforms.uLiveMix.value = 0;
    data.flakeLayers = layers;
    material.needsUpdate = true;
  }
}

// Only the active car receives a live target. Cached cars must not retain it.
export function setCarReflection(model, texture, weight) {
  const panels = model.paintMaterials;
  const count = panels ? panels.length : 1;
  for (let i = 0; i < count; i++) {
    const panel = panels ? panels[i] : model.bodyMaterial;
    const u = panel?.userData?.carPaintUniforms;
    if (!u?.uLive) continue;
    u.uLive.value = texture || emptyCube();
    u.uLiveMix.value = texture ? weight : 0;
  }
}

/**
 * Compute shared chassis-local bounding box across a vehicle's paintable body meshes so
 * `sampleCarSkin` maps front-to-rear & spine-to-rocker proportionally on every silhouette.
 */
export function computeCarPaintBounds(meshesOrRoot, predicate = null) {
  const box = new THREE.Box3();
  const meshBox = new THREE.Box3();
  const rootInv = new THREE.Matrix4();
  const relMat = new THREE.Matrix4();
  const items = Array.isArray(meshesOrRoot) ? meshesOrRoot : [];
  if (!Array.isArray(meshesOrRoot) && meshesOrRoot?.traverse) {
    meshesOrRoot.updateMatrixWorld?.(true);
    rootInv.copy(meshesOrRoot.matrixWorld).invert();
    meshesOrRoot.traverse((node) => {
      if (node.isMesh && (!predicate || predicate(node))) items.push(node);
    });
  }
  for (const mesh of items) {
    if (!mesh?.geometry) continue;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    if (!mesh.geometry.boundingBox) continue;
    meshBox.copy(mesh.geometry.boundingBox);
    if (!Array.isArray(meshesOrRoot) && meshesOrRoot?.matrixWorld) {
      relMat.multiplyMatrices(rootInv, mesh.matrixWorld);
      meshBox.applyMatrix4(relMat);
    }
    box.union(meshBox);
  }
  if (box.isEmpty()) {
    return { min: [-1.05, 0.12, -2.35], size: [2.10, 1.30, 4.70] };
  }
  const size = new THREE.Vector3();
  box.getSize(size);
  return {
    min: [box.min.x, box.min.y, box.min.z],
    size: [Math.max(0.2, size.x), Math.max(0.2, size.y), Math.max(0.4, size.z)],
  };
}

/**
 * Derive rich Crevice (deep curve/shadow) and Fresnel Flop (grazing highlight) colours from any
 * PAINT_OPTIONS entry or hex colour, while respecting explicit overrides (`creviceColor`, `flopColor`).
 */
export function derivePaintColors(paintOrColor, outBase, outCrevice, outFlop) {
  const isObj = paintOrColor && typeof paintOrColor === 'object' && !paintOrColor.isColor;
  const hex = isObj ? paintOrColor.color : paintOrColor;
  outBase.set(hex ?? 0xd62828);
  outBase.getHSL(_hsl);

  if (isObj && paintOrColor.creviceColor != null) {
    outCrevice.set(paintOrColor.creviceColor);
  } else {
    // Richer, deeper tone in crevices/concave curves (chromatic paints saturate instead of turning grey).
    const cSat = _hsl.s < 0.08 ? _hsl.s : Math.min(1, _hsl.s * 1.18 + 0.06);
    const cLum = Math.max(0.012, _hsl.l * (_hsl.l > 0.6 ? 0.58 : 0.48));
    outCrevice.setHSL(_hsl.h, cSat, cLum);
  }

  if (isObj && paintOrColor.flopColor != null) {
    outFlop.set(paintOrColor.flopColor);
  } else {
    // Grazing Fresnel flop shifts gently toward cool sky-silver or warm metallic sheen.
    const fHue = (_hsl.h + (_hsl.s < 0.12 ? 0.58 : _hsl.h < 0.45 ? 0.035 : -0.04) + 1) % 1;
    const fSat = _hsl.s < 0.08 ? 0.14 : Math.min(1, _hsl.s * 0.92 + 0.05);
    const fLum = Math.min(0.95, Math.max(_hsl.l * 1.32, _hsl.l + 0.14));
    outFlop.setHSL(fHue, fSat, fLum);
  }
}

const VERTEX_PARS = /* glsl */ `
varying vec3 vCarLocalPos;
varying vec3 vCarLocalNormal;
`;

const VERTEX_MAIN = /* glsl */ `
vCarLocalPos = transformed;
vCarLocalNormal = objectNormal;
`;

const FRAGMENT_PARS = /* glsl */ `
varying vec3 vCarLocalPos;
varying vec3 vCarLocalNormal;
uniform float uPaintMode;
uniform float uNightFill;
uniform sampler2D uSkinMap;
uniform sampler2D uDoorBoard;
uniform vec3 uDoorFit; // centre Z, centre Y, width
uniform vec4 uBonnetFit; // nose Z, cowl Z, half-width at nose and cowl
uniform float uCarbonHood; // 0 stock, 1 fitted mask, 2 dedicated bonnet material
uniform float uSkinMix;
uniform vec3 uCarBoundsMin;
uniform vec3 uCarBoundsSize;
uniform float uSkinScale;
uniform float uSkinIridescence;
uniform float uSkinFinish;
uniform float uClearcoatRough;
uniform vec3 uPaintBase;
uniform vec3 uPaintCrevice;
uniform vec3 uPaintFlop;
uniform float uPaintFlake;
uniform float uPaintBlend;
uniform float uSaltline;
uniform float uPaintMetalness;
uniform float uPaintRoughness;
uniform float uPaintClearcoat;
uniform vec3 uRimColor;
uniform float uRimMetalness;
uniform float uRimRoughness;
uniform float uVertexAoStrength;
uniform float uGrainStrength;

vec3 serviceStripes(vec3 coat) {
  if(uSaltline<.5)return coat;
  float band=abs(vCarLocalPos.x-.29);
  float stripe=1.-smoothstep(.064,.075,band);
  stripe=max(stripe,1.-smoothstep(.011,.019,abs(band-.105)));
  return mix(coat,vec3(.71,.66,.45),stripe*.91);
}
float carHash31( vec3 p ) {
  p = fract( p * vec3( 443.8975, 397.2973, 491.1871 ) );
  p += dot( p, p.yxz + 19.19 );
  return fract( ( p.x + p.y ) * p.z );
}

// Smooth conformal car-shell wrap mapping anchored strictly to each car's physical bounds:
// x = nose (-Z) to tail (+Z) with bumper-face wrap; y = bilateral spine (0.5) to lower skirts (0 / 1).
vec2 carWrapUv( vec3 pos ) {
  vec3 sz = max( uCarBoundsSize, vec3( 0.1 ) );
  vec3 c  = uCarBoundsMin + sz * 0.5;
  float nx = ( pos.x - c.x ) / max( sz.x * 0.5, 0.05 );
  float ny = clamp( ( pos.y - uCarBoundsMin.y ) / max( sz.y, 0.05 ), 0.0, 1.0 );
  float nz = clamp( ( pos.z - uCarBoundsMin.z ) / max( sz.z, 0.05 ), 0.0, 1.0 );

  // Reserve space for the return over each bumper. Clamping an outward
  // normal offset here smeared one border texel across the nose and tail.
  float drop = 0.095 * ( 1.0 - smoothstep( 0.0, 0.65, ny ) );
  float uLong = mix( 0.10, 0.90, nz ) + ( 2.0 * nz - 1.0 ) * drop;

  float dy = ny + 0.42;
  float halfAngle = atan( nx * 0.92, dy );
  float vGirth = clamp( 0.5 + halfAngle / 2.28, 0.002, 0.998 );

  if ( uSkinScale > 1.01 ) {
    return vec2( fract( uLong * uSkinScale ), clamp( 0.5 + ( vGirth - 0.5 ) * uSkinScale, 0.002, 0.998 ) );
  }
  return vec2( uLong, vGirth );
}

vec3 sampleCarSkin( vec3 pos ) {
  return texture2D( uSkinMap, carWrapUv( pos ) ).rgb;
}

vec3 applyPpfIridescence( vec3 baseCol, vec3 flopCol, vec3 nrm, float dotNV ) {
  if ( uSkinIridescence <= 0.005 ) return baseCol;
  float grazing = pow( clamp( 1.0 - dotNV, 0.0, 1.0 ), 1.25 );
  float iriPhase = grazing * 1.42 + dot( normalize( nrm ), vec3( 0.31, 0.54, 0.24 ) ) * 0.28;
  vec3 spectral = 0.5 + 0.5 * cos( 6.28318 * ( iriPhase * 0.72 + vec3( 0.00, 0.33, 0.67 ) ) );
  vec3 iriTint = mix( flopCol, spectral * max( length( flopCol ) * 0.85, 0.72 ), 0.62 );
  float baseLuma = clamp( dot( baseCol, vec3( 0.299, 0.587, 0.114 ) ), 0.08, 1.0 );
  vec3 shifted = mix( baseCol * iriTint * 1.55, baseCol * 0.55 + iriTint * ( 0.32 + 0.42 * baseLuma ), 0.55 );
  return mix( baseCol, clamp( shifted, 0.0, 1.0 ), uSkinIridescence * grazing );
}
`;

const FRAGMENT_MAP_AFTER = /* glsl */ `
float carZoneMask = 0.0;
if ( uPaintMode > 0.5 && uPaintMode < 2.5 ) {
  carZoneMask = opacity > 0.001 ? clamp( diffuseColor.a / opacity, 0.0, 1.0 ) : 0.0;
  diffuseColor.a = opacity;
}
`;

// The 992 shell has separate glazing, aero and lamp meshes. Its old atlas
// still has road-car lights, reflections and white padding baked into the UVs.
// Define the exposed carbon boundaries in metres so mip levels cannot bleed.
const GT3R_MASK = /* glsl */ `
vec3 panel = vec3(abs(vCarLocalPos.x), vCarLocalPos.yz);
float axle = panel.z < 0.0 ? 0.340 : 0.355;
float arch = length(vec2(abs(panel.z) - 1.2535, panel.y - axle));
float sill = panel.y - (0.211 + smoothstep(0.18, 0.89, panel.z) * 0.132);
float line = min(sill, arch - axle - 0.012);
if (panel.z < -1.72) line = min(line, panel.y - 0.438 + 0.08 * smoothstep(0.73, 0.89, panel.x));
if (panel.z > 1.71) line = min(line, panel.y - 0.608 + 0.14 * smoothstep(0.76, 0.94, panel.x));
if (panel.y > 0.845 && panel.x > 0.81) line = -1.0;
if (panel.x < 0.61 && panel.y < 0.42) line = -1.0;
float aa = clamp(fwidth(line), 0.001, 0.012);
float carZoneMask = smoothstep(-aa, aa, line);
float pinstripe = 1.0 - smoothstep(0.004, 0.004 + aa, abs(sill + 0.017));
pinstripe *= step(abs(panel.z), 0.86) * step(0.82, panel.x);
diffuseColor.rgb = mix(vec3(0.012, 0.016, 0.021), vec3(0.74, 0.036, 0.016), pinstripe);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82), carZoneMask);
`;

const FRAGMENT_COLOR_REPLACE = /* glsl */ `
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
  diffuseColor.rgb *= mix( vec3( 1.0 ), vColor.rgb, uVertexAoStrength );
#endif
`;

const FRAGMENT_ROUGH_AFTER = /* glsl */ `
if ( uPaintMode > 0.5 && uPaintMode < 1.5 ) {
  roughnessFactor = mix( roughnessFactor, uPaintRoughness, carZoneMask );
} else if ( uPaintMode > 1.5 && uPaintMode < 2.5 ) {
  roughnessFactor = mix( roughnessFactor, uRimRoughness, carZoneMask );
}
if ( uSkinMix > 0.005 && uPaintMode < 1.5 ) {
  float ppfMask = uPaintMode < 0.5 ? 1.0 : carZoneMask;
  float carDistPpf = length( vViewPosition );
  float ppfFade = 1.0 / ( 1.0 + carDistPpf * 0.16 );
  vec2 wuv = carWrapUv( vCarLocalPos );
  if ( uSkinFinish > 2.5 ) {
    // Brushed metallic foil: anisotropic longitudinal grain modulation
    float brush = sin( wuv.y * 1900.0 + sin( wuv.x * 90.0 ) * 2.5 ) * 0.5 + 0.5;
    // Fade the grain once a pixel spans more than ~a fifth of a stripe, before it aliases into moire.
    brush = mix( 0.5, brush, 1.0 - smoothstep( 0.15, 0.5, fwidth( wuv.y ) * 1900.0 / 6.2831 ) );
    roughnessFactor = mix( roughnessFactor, clamp( roughnessFactor + ( brush - 0.5 ) * 0.12 * ppfFade, 0.06, 0.68 ), ppfMask );
  } else if ( uSkinFinish > 1.5 ) {
    // 2x2 diagonal twill carbon weave specular micro-relief
    float tw = step( 2.0, mod( floor( wuv.x * 460.0 ) + floor( wuv.y * 460.0 ), 4.0 ) );
    float twAa = 1.0 - smoothstep( 0.25, 0.6, max( fwidth( wuv.x ), fwidth( wuv.y ) ) * 460.0 );
    float weaveMod = mix( 0.035, mix( -0.07, 0.14, tw ), twAa ) * ppfFade;
    roughnessFactor = mix( roughnessFactor, clamp( roughnessFactor + weaveMod, 0.08, 0.85 ), ppfMask );
  } else if ( uSkinFinish > 0.5 ) {
    // Satin stealth PPF: silky velvet sheen with subtle micro-pebble dispersion
    float satinGrain = ( carHash31( floor( vCarLocalPos * 260.0 ) ) - 0.5 ) * 0.05 * ppfFade
      * ( 1.0 - smoothstep( 0.35, 0.9, length( fwidth( vCarLocalPos ) ) * 260.0 ) );
    roughnessFactor = mix( roughnessFactor, clamp( max( roughnessFactor, 0.34 ) + satinGrain, 0.24, 0.78 ), ppfMask );
  }
}
if ( uGrainStrength > 0.001 ) {
  float carDist = length( vViewPosition );
  float grainFade = 1.0 / ( 1.0 + carDist * 0.28 );
  float microGrain = ( carHash31( floor( vCarLocalPos * 180.0 ) ) - 0.5 ) * ( 1.0 - smoothstep( 0.35, 0.9, length( fwidth( vCarLocalPos ) ) * 180.0 ) );
  roughnessFactor = clamp( roughnessFactor + microGrain * uGrainStrength * 0.5 * grainFade, 0.04, 1.0 );
}
`;

const FRAGMENT_METAL_AFTER = /* glsl */ `
if ( uPaintMode > 0.5 && uPaintMode < 1.5 ) {
  metalnessFactor = mix( metalnessFactor, uPaintMetalness, carZoneMask );
} else if ( uPaintMode > 1.5 && uPaintMode < 2.5 ) {
  metalnessFactor = mix( metalnessFactor, uRimMetalness, carZoneMask );
}
`;

// The section of a jittered ellipsoid through the panel gives each flake
// a different rounded outline. Skew the grid away from the panel axes so
// the roof and doors cannot all fall between rows of flakes.
const FLAKE_PARS = /* glsl */ `
uniform mat3 normalMatrix;
uniform samplerCube uLive;
uniform float uLiveMix;
vec3 flakeHash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

vec3 metalFlakes(vec3 p, float lod) {
  vec3 grid = mat3(1., 2., 2., 2., 1., -2., -2., 2., -1.) * p / 3.;
  vec3 sum = vec3(0.);
  // Crossfade between two fixed pitches so the grains stay on the body as the camera moves.
  for (int i = 0; i < 2; i++) {
    vec3 pos = grid * exp2(floor(lod) + float(i));
    vec3 cell = floor(pos);
    vec3 delta = fract(pos) - 0.35 - 0.30 * flakeHash(cell);
    vec3 tilt = flakeHash(cell + 43.57) * 2.0 - 1.0;
    float radius = 0.18 + 0.15 * carHash31(cell + 8.0);
    float along = dot(delta, tilt);
    float d = sqrt(dot(delta, delta) + along * along);
    float grain = 1.0 - smoothstep(radius * 0.54, radius + 0.02, d);
    sum += tilt * grain * (i == 0 ? 1.0 - fract(lod) : fract(lod));
  }
  return sum;
}
`;

const FLAKE_NORMALS = /* glsl */ `
{
  float px = length(fwidth(vCarLocalPos));
  float visibility = carGloss * (1.0 - smoothstep(0.35, 0.9, px * 230.0));
  if (visibility > 0.0 && uPaintFlake > 0.0) {
    float lod = clamp(-log2(max(px * 1.55, 1e-5)), 8.1, 10.4);
    vec3 tilt = metalFlakes(vCarLocalPos, lod);
    #ifdef CAR_DEEP_FLAKES
      // A dimmer population just below the surface shifts in parallax by up to 0.12 mm.
      vec3 ray = normalize(normalize(vViewPosition) * normalMatrix);
      tilt += 0.44 * metalFlakes(vCarLocalPos + 0.019 - ray * 0.00012, lod + 0.43);
    #endif
    normal = normalize(normal + normalMatrix * tilt * 0.18 * saturate(uPaintFlake * 2.5) * visibility);
  }
  #if defined(CAR_DEEP_FLAKES) && defined(USE_CLEARCOAT)
    // Very shallow orange peel bends only the top reflection.
    float coatDetail = carGloss * (1.0 - smoothstep(0.002, 0.008, px));
    if (coatDetail > 0.0) {
      vec3 p = vCarLocalPos * vec3(207., 231., 197.);
      vec3 ripple = sin(p.zxy + 0.67 * p.yzx + sin(p + 0.47 * p.zxy));
      clearcoatNormal = normalize(clearcoatNormal + normalMatrix * ripple * 0.0016 * coatDetail);
    }
  #endif
}
`;

function baseCoat(flakes) {
  const colourGrain = flakes ? 'uPaintFlake > 0.001 && carGloss == 0.0' : 'uPaintFlake > 0.001';
  return /* glsl */ `
{
  float dotNV = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
  float carDist = length( vViewPosition );
  float detailFade = 1.0 / ( 1.0 + carDist * 0.25 );

  if ( uPaintMode < 0.5 ) {
    // Solid / skinned car bodywork (Hatch, Thar, Tokyo, Raijin): normalized conformal PPF wrap
    float flopT = pow( 1.0 - dotNV, 2.3 ) * uPaintBlend;
    float crownT = smoothstep( 0.22, 0.94, dotNV );
    vec3 coatColor = mix( uPaintCrevice, uPaintBase, mix( 0.48, 1.0, crownT ) );
    if ( uSkinMix > 0.005 ) {
      vec3 skinTex = sampleCarSkin( vCarLocalPos );
      coatColor = mix( coatColor, skinTex * mix( 0.92, 1.08, crownT ), uSkinMix );
    }
    vec3 skinFlop = mix( coatColor * 1.12 + vec3( 0.02 ), mix( coatColor * 0.75 + uPaintFlop * 0.38, max( uPaintFlop * 0.58 + coatColor * 0.48, coatColor * 1.06 ), clamp( dot( coatColor, vec3( 0.33 ) ) + 0.25, 0.0, 1.0 ) ), uSkinIridescence * 0.85 );
    vec3 flopTarget = mix( uPaintFlop, skinFlop, uSkinMix * 0.85 );
    coatColor = mix( coatColor, flopTarget, flopT );
    coatColor = applyPpfIridescence( coatColor, uPaintFlop, vCarLocalNormal, dotNV );
    if ( ${colourGrain} ) {
      float f1 = carHash31( floor( vCarLocalPos * 230.0 ) );
      float sparkle = smoothstep( 0.80, 0.99, f1 ) * uPaintFlake * detailFade * ( 0.35 + 0.65 * dotNV )
        * ( 1.0 - smoothstep( 0.35, 0.9, length( fwidth( vCarLocalPos ) ) * 230.0 ) ); // no sparkle crawl when flakes go sub-pixel
      coatColor = mix( coatColor, flopTarget * 1.14 + vec3( 0.05 ), sparkle );
    }
    vec3 aoOnly = vec3( 1.0 );
    #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
      aoOnly = mix( vec3( 1.0 ), vColor.rgb, uVertexAoStrength );
    #endif
    diffuseColor.rgb = serviceStripes(coatColor) * aoOnly;
  } else if ( uPaintMode < 1.5 ) {
    // Track GT3 GT_Body: halo-free trim separation + normalized conformal PPF wrap on painted panels
    vec3 cleanTrim = diffuseColor.rgb * clamp( 1.0 - carZoneMask * mix( 0.88, 1.05, uSkinMix ), 0.0, 1.0 );
    float panelAo = clamp( mix( 0.82, 1.02, diffuseColor.g / max( carZoneMask, 0.35 ) ), 0.76, 1.02 );
    float flopT = pow( 1.0 - dotNV, 2.3 ) * uPaintBlend;
    float crownT = smoothstep( 0.22, 0.94, dotNV );
    vec3 coatColor = mix( uPaintCrevice, uPaintBase, mix( 0.48, 1.0, crownT ) );
    if ( uSkinMix > 0.005 ) {
      vec3 skinTex = sampleCarSkin( vCarLocalPos );
      coatColor = mix( coatColor, skinTex * mix( 0.92, 1.08, crownT ), uSkinMix );
    }
    vec3 skinFlop = mix( coatColor * 1.12 + vec3( 0.02 ), mix( coatColor * 0.75 + uPaintFlop * 0.38, max( uPaintFlop * 0.58 + coatColor * 0.48, coatColor * 1.06 ), clamp( dot( coatColor, vec3( 0.33 ) ) + 0.25, 0.0, 1.0 ) ), uSkinIridescence * 0.85 );
    vec3 flopTarget = mix( uPaintFlop, skinFlop, uSkinMix * 0.85 );
    coatColor = mix( coatColor, flopTarget, flopT );
    coatColor = applyPpfIridescence( coatColor, uPaintFlop, vCarLocalNormal, dotNV );
    if ( ${colourGrain} ) {
      float f1 = carHash31( floor( vCarLocalPos * 230.0 ) );
      float sparkle = smoothstep( 0.80, 0.99, f1 ) * uPaintFlake * detailFade * ( 0.35 + 0.65 * dotNV )
        * ( 1.0 - smoothstep( 0.35, 0.9, length( fwidth( vCarLocalPos ) ) * 230.0 ) ); // no sparkle crawl when flakes go sub-pixel
      coatColor = mix( coatColor, flopTarget * 1.14 + vec3( 0.05 ), sparkle );
    }
    diffuseColor.rgb = cleanTrim + serviceStripes(coatColor) * ( panelAo * carZoneMask );
  } else if ( uPaintMode < 2.5 ) {
    // Track GT3 GT_Wheel: halo-free separation between matte dark tire & forged tintable alloy rim
    vec3 cleanTire = max( diffuseColor.rgb - vec3( carZoneMask * 0.52 ), vec3( 0.0 ) );
    float spokeShade = clamp( mix( 0.58, 1.12, diffuseColor.g / max( carZoneMask, 0.35 ) ), 0.45, 1.12 );
    diffuseColor.rgb = cleanTire + ( uRimColor * spokeShade ) * carZoneMask;
  } else if ( uGrainStrength > 0.001 ) {
    // Molded plastic cladding, matte rubber, or rugged roof micro-grain
    float grain = ( carHash31( floor( vCarLocalPos * 180.0 ) ) - 0.5 ) * uGrainStrength * detailFade
      * ( 1.0 - smoothstep( 0.35, 0.9, length( fwidth( vCarLocalPos ) ) * 180.0 ) );
    diffuseColor.rgb = max( diffuseColor.rgb * ( 1.0 + grain * 0.35 ), vec3( 0.0 ) );
  }
}
`;
}

// Panel-local artwork follows the same vertices as the wrap, including the moving Supra lid.
// Flip Z only on the right door, where the driver's forward direction is screen-right.
function fittedPanels(flakes) {
  return /* glsl */ `
if ( uPaintMode < 1.5 || uCarbonHood > 0.5 ) {
  vec3 p = vCarLocalPos;
  if ( uDoorFit.z > 0.0 && abs(p.x) > 0.60 && abs(vCarLocalNormal.x) > 0.48 ) {
    vec2 uvBoard = vec2( -sign(p.x) * (p.z - uDoorFit.x), (p.y - uDoorFit.y) * 1.6 ) / uDoorFit.z + 0.5;
    if ( all(greaterThan(uvBoard,vec2(0.0))) && all(lessThan(uvBoard,vec2(1.0))) ) {
      vec4 board = texture2D(uDoorBoard, uvBoard);
      diffuseColor.rgb = mix(diffuseColor.rgb, board.rgb, board.a);
      roughnessFactor = mix(roughnessFactor, 0.46, board.a);
      metalnessFactor *= 1.0 - board.a;${flakes ? '\n      carGloss *= 1.0 - board.a;' : ''}
    }
  }
  if ( uCarbonHood > 0.5 ) {
    float t = (p.z - uBonnetFit.x) / max(uBonnetFit.y - uBonnetFit.x, 0.01);
    float edge = mix(uBonnetFit.z, uBonnetFit.w, t) - abs(p.x);
    if ( uCarbonHood > 1.5 || (p.y > 0.42 && vCarLocalNormal.y > 0.44 &&
         t > 0.0 && t < 1.0 && edge > 0.0) ) {
      vec2 weave = vec2(p.x+p.z, p.z-p.x) * 96.0;
      float detail = 1.0 - smoothstep(0.25, 0.92, length(fwidth(weave)));
      float thread = sin(weave.x * 3.14159) * sin(weave.y * 6.28318) * detail;
      diffuseColor.rgb = vec3(0.039,0.045,0.054) * (1.0 + 0.66 * thread);
      roughnessFactor = 0.32 + 0.12 * thread;
      metalnessFactor = 0.25;${flakes ? '\n      carGloss = 0.0;' : ''}
    }
  }
}
`;
}

// Opaque number boards and the fitted carbon lid cover the original finish.
// Keep the old colour grain on satin, carbon and brushed wraps.
const GLOSS_MASK = /* glsl */ `
float carGloss = uPaintMode < 0.5 ? 1.0 : carZoneMask;
if (uSkinFinish > 0.5 || uPaintRoughness >= 0.30 || uPaintMode > 1.5) carGloss = 0.0;
`;
const LEGACY_PAINT = baseCoat(false) + '\n' + fittedPanels(false);
const FLAKE_PAINT = GLOSS_MASK + baseCoat(true) + fittedPanels(true) + FLAKE_NORMALS;

// Keep the night sky fill visible behind dark trees. Compress the combined
// moon glint on metal and lacquer so a bright spot keeps its paint colour.
const NIGHT_GLOSS = /* glsl */ `
#ifdef USE_CLEARCOAT
  vec3 directGlint = reflectedLight.directSpecular + clearcoatSpecularDirect * material.clearcoat;
  float peak = max(directGlint.r, max(directGlint.g, directGlint.b));
  float shoulder = 1.0 / (1.0 + 0.48 * max(0.0, peak - 0.36));
  float gain = mix(1.0, shoulder, carGloss * uNightFill);
  reflectedLight.directSpecular *= gain;
  clearcoatSpecularDirect *= gain;
#endif
  carLiveCoverage *= 0.55;
`;

// A broad, cool sky reflection on the painted shell. Keep its hue from the
// actual wrap, including on metallic panels with very little diffuse light.
// This doesn't add scene lights or raise the exposure of the road and sky.
function nightReflection(live) {
  return /* glsl */ `
if ( uNightFill > 0.0 && uPaintMode < 1.5 ) {
  vec3 N = inverseTransformDirection( normal, viewMatrix );
  float sky = smoothstep( -0.45, 0.85, N.y );
  float edge = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 );
  float panel = uPaintMode < 0.5 ? 1.0 : carZoneMask;
  vec3 bounce = diffuseColor.rgb * mix( 0.15, 0.53, sky );
  vec3 sheen = vec3( 0.62, 0.78, 1.0 ) * ( 0.012 + 0.05 * sky + 0.17 * edge );
${live ? NIGHT_GLOSS : ''}  reflectedLight.indirectSpecular += ( bounce + sheen ) * panel * uNightFill${live ? ' * (1.0 - carLiveCoverage) * mix(1.0, 0.72, carGloss)' : ''};
}
`;
}

// Capture over transparent black. Where no nearby object is present the
// existing prefiltered sky fills in, including on partially covered texels.
const LOCAL_REFLECTION = /* glsl */ `
float carLiveCoverage = 0.0;
#if defined(USE_CLEARCOAT) && defined(RE_IndirectSpecular)
{
  float amount = uLiveMix * carGloss * (1.0 - smoothstep(0.08, 0.30, material.clearcoatRoughness));
  if (uLiveMix > 0.0) {
    vec3 R = reflect(-geometryViewDir, geometryClearcoatNormal);
    R = normalize((vec4(R, 0.0) * viewMatrix).xyz);
    // Filter by the wider of the lacquer lobe and a screen pixel. Sampling
    // only the base level aliases trees on wheel arches and sharp creases.
    float footprint = max(length(dFdx(R)), length(dFdy(R)));
    float lobe = 2.0 * pow2(material.clearcoatRoughness);
    float texels = float(textureSize(uLive, 0).x) * max(footprint, lobe);
    vec4 localLight = textureLod(uLive, R, log2(max(1.0, texels)));
    carLiveCoverage = amount * localLight.a;
    clearcoatRadiance = clearcoatRadiance * (1.0 - carLiveCoverage) + amount * localLight.rgb;
  }
}
#endif
`;

const FRAGMENT_CLEARCOAT_AFTER = /* glsl */ `
#ifdef USE_CLEARCOAT
if ( uPaintMode < 0.5 ) {
  material.clearcoatRoughness = clamp( uClearcoatRough, 0.03, 0.65 );
} else if ( uPaintMode > 0.5 && uPaintMode < 1.5 ) {
  // Track GT3: full lacquer clearcoat on paint & optical glass (low roughness), satin coat on woven carbon
  float trimCoat = roughnessFactor < 0.08 ? 0.90 : ( roughnessFactor < 0.45 ? 0.28 : 0.04 );
  material.clearcoat = saturate( mix( trimCoat, uPaintClearcoat, carZoneMask ) );
  material.clearcoatRoughness = clamp( mix( material.clearcoatRoughness, uClearcoatRough, carZoneMask ), 0.03, 0.65 );
} else if ( uPaintMode > 1.5 && uPaintMode < 2.5 ) {
  material.clearcoat = saturate( mix( 0.0, 0.42, carZoneMask ) );
}
#endif
`;

// Preserve the normal-derivative roughness that Three calculates for
// curved panels. Restoring just the paint uniform discarded this term.
const FILTERED_CLEARCOAT = FRAGMENT_CLEARCOAT_AFTER + /* glsl */ `
#ifdef USE_CLEARCOAT
  float coatBlur = max(material.clearcoatRoughness, 0.0525) + geometryRoughness;
  material.clearcoatRoughness = mix(material.clearcoatRoughness, min(1.0, coatBlur), carGloss);
#endif
`;

/**
 * Attach multi-layer automotive paint & micro-detail uniforms to a MeshStandard/PhysicalMaterial.
 * Call BEFORE `patchUnderglow(material)`.
 */
export function patchCarPaint(material, options = {}) {
  if (!material?.isMeshStandardMaterial) return material;
  if (material.userData.carPaintUniforms) {
    setCarPaintUniforms(material, options);
    return material;
  }

  const mode = options.mode ?? PAINT_MODES.TRIM_ONLY;
  const boundsMin = options.carBoundsMin ?? [-1.05, 0.12, -2.35];
  const boundsSize = options.carBoundsSize ?? [2.10, 1.30, 4.70];
  const paintUniforms = {
    uPaintMode: { value: mode },
    uNightFill: { value: 0 },
    uSaltline: {value:0},
    uSkinMap: { value: fallbackSkinTexture() },
    uDoorBoard: { value: fallbackSkinTexture() },
    uDoorFit: { value: new THREE.Vector3() },
    uBonnetFit: { value: new THREE.Vector4(0, 0, 0, 0) },
    uCarbonHood: { value: 0 },
    uSkinMix: { value: 0 },
    uCarBoundsMin: { value: new THREE.Vector3(boundsMin[0], boundsMin[1], boundsMin[2]) },
    uCarBoundsSize: { value: new THREE.Vector3(boundsSize[0], boundsSize[1], boundsSize[2]) },
    uSkinScale: { value: options.skinScale ?? 1.0 },
    uSkinIridescence: { value: options.iridescence ?? 0.0 },
    uSkinFinish: { value: options.finishMode ?? 0.0 },
    uClearcoatRough: { value: options.clearcoatRoughness ?? material.clearcoatRoughness ?? 0.06 },
    uPaintBase: { value: new THREE.Color(0xe9eef5) },
    uPaintCrevice: { value: new THREE.Color(0x8a95a6) },
    uPaintFlop: { value: new THREE.Color(0xffffff) },
    uPaintFlake: { value: options.flake ?? 0.18 },
    uPaintBlend: { value: options.blend ?? 0.65 },
    uPaintMetalness: { value: options.paintMetalness ?? material.metalness ?? 0.32 },
    uPaintRoughness: { value: options.paintRoughness ?? material.roughness ?? 0.16 },
    uPaintClearcoat: { value: options.paintClearcoat ?? material.clearcoat ?? 0.88 },
    uRimColor: { value: new THREE.Color(options.rimColor ?? 0xbfc4ca) },
    uRimMetalness: { value: options.rimMetalness ?? 0.88 },
    uRimRoughness: { value: options.rimRoughness ?? 0.20 },
    uVertexAoStrength: { value: options.vertexAoStrength ?? 0.55 },
    uGrainStrength: { value: options.grainStrength ?? 0.0 },
  };
  material.userData.carPaintUniforms = paintUniforms;
  setCarPaintUniforms(material, options);

  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = function onBeforeCompile(shader, renderer) {
    previous?.call(this, shader, renderer);
    const layers = this.userData.flakeLayers;
    if (layers === 2) shader.defines = { ...shader.defines, CAR_DEEP_FLAKES: '' };
    const pars = layers ? FRAGMENT_PARS + FLAKE_PARS : FRAGMENT_PARS;
    const paint = layers ? FLAKE_PAINT : LEGACY_PAINT;
    Object.assign(shader.uniforms, paintUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${pars}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${options.panelMask === 'gt3r' ? GT3R_MASK : FRAGMENT_MAP_AFTER}`)
      .replace('#include <color_fragment>', FRAGMENT_COLOR_REPLACE)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAGMENT_ROUGH_AFTER}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${FRAGMENT_METAL_AFTER}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${nightReflection(layers)}`)
      .replace('#include <lights_physical_fragment>', `${paint}\n#include <lights_physical_fragment>\n${layers ? FILTERED_CLEARCOAT : FRAGMENT_CLEARCOAT_AFTER}`);
    if (layers) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${LOCAL_REFLECTION}`);
    }
  };
  material.customProgramCacheKey = function customProgramCacheKey() {
    const prev = previousKey ? previousKey.call(this) : '';
    const key = `${prev}|car-paint-skin-v4|${options.panelMask || 'atlas'}`;
    return this.userData.flakeLayers ? `${key}|flakes-${this.userData.flakeLayers}` : key;
  };
  material.needsUpdate = true;
  return material;
}

// A slow or failed download must not show the previous wrap over the new base paint.
function setSkin(u, url) {
  if (url && u._wantedSkinUrl === url && u.uSkinMix.value === 1) return;
  u._wantedSkinUrl = url;
  u.uSkinMix.value = 0;
  u.uSkinMap.value = fallbackSkinTexture();
  if (url) loadSkinTexture(url, (tex) => {
    if (u._wantedSkinUrl !== url) return;
    u.uSkinMap.value = tex;
    u.uSkinMix.value = 1;
  });
}

/** Update live paint/rim uniforms in-place with zero heap allocations or shader recompiles. */
export function setCarPaintUniforms(material, options = {}) {
  const u = material?.userData?.carPaintUniforms;
  if (!u) return;
  if (options.mode !== undefined) u.uPaintMode.value = options.mode;
  if (options.carBoundsMin) u.uCarBoundsMin.value.set(options.carBoundsMin[0], options.carBoundsMin[1], options.carBoundsMin[2]);
  if (options.carBoundsSize) u.uCarBoundsSize.value.set(options.carBoundsSize[0], options.carBoundsSize[1], options.carBoundsSize[2]);
  if (options.paint !== undefined) {
    u.uSaltline.value=options.paint?.id==='saltline'?1:0;
    derivePaintColors(options.paint, u.uPaintBase.value, u.uPaintCrevice.value, u.uPaintFlop.value);
    const isObj = options.paint && typeof options.paint === 'object' && !options.paint.isColor;
    if (isObj) {
      if (options.paint.flake !== undefined) u.uPaintFlake.value = options.paint.flake;
      if (options.paint.blend !== undefined) u.uPaintBlend.value = options.paint.blend;
      if (options.paint.metalness !== undefined) u.uPaintMetalness.value = options.paint.metalness;
      if (options.paint.roughness !== undefined) u.uPaintRoughness.value = options.paint.roughness;
      if (options.paint.clearcoat !== undefined) u.uPaintClearcoat.value = options.paint.clearcoat;
      u.uSkinScale.value = options.paint.skinScale ?? 1.0;
      u.uSkinIridescence.value = options.paint.iridescence ?? 0.0;
      u.uSkinFinish.value = options.paint.finishMode ?? 0.0;
      u.uClearcoatRough.value = options.paint.clearcoatRoughness ?? (options.paint.roughness > 0.28 ? 0.28 : 0.05);
      setSkin(u, options.paint.skinUrl);
    }
  } else if (options.skinUrl !== undefined) {
    setSkin(u, options.skinUrl);
  } else if (options.color !== undefined) {
    u.uSaltline.value=0;
    derivePaintColors(options.color, u.uPaintBase.value, u.uPaintCrevice.value, u.uPaintFlop.value);
  }
  if (options.skinScale !== undefined) u.uSkinScale.value = options.skinScale;
  if (options.iridescence !== undefined) u.uSkinIridescence.value = options.iridescence;
  if (options.finishMode !== undefined) u.uSkinFinish.value = options.finishMode;
  if (options.clearcoatRoughness !== undefined) u.uClearcoatRough.value = options.clearcoatRoughness;
  if (options.flake !== undefined) u.uPaintFlake.value = options.flake;
  if (options.blend !== undefined) u.uPaintBlend.value = options.blend;
  if (options.paintMetalness !== undefined) u.uPaintMetalness.value = options.paintMetalness;
  if (options.paintRoughness !== undefined) u.uPaintRoughness.value = options.paintRoughness;
  if (options.paintClearcoat !== undefined) u.uPaintClearcoat.value = options.paintClearcoat;
  if (options.rimColor !== undefined) u.uRimColor.value.set(options.rimColor);
  if (options.rimMetalness !== undefined) u.uRimMetalness.value = options.rimMetalness;
  if (options.rimRoughness !== undefined) u.uRimRoughness.value = options.rimRoughness;
  if (options.vertexAoStrength !== undefined) u.uVertexAoStrength.value = options.vertexAoStrength;
  if (options.grainStrength !== undefined) u.uGrainStrength.value = options.grainStrength;
}
