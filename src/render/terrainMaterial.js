import * as THREE from 'three';
import { softenHeadlights } from './clay/light.js';

// The terrain is drawn as flat grid patches that are displaced in the vertex shader from a height
// texture, and shaded in the fragment shader from world position, slope and altitude. Everything is
// layered onto MeshStandardMaterial, so standard lights, shadow maps and scene fog keep working.

const VERTEX_PARS = /* glsl */ `
attribute vec2 aChunk;
attribute float aSkirt;
uniform highp sampler2D uHeightMap;
uniform float uLodStep;
uniform float uCell;
uniform float uHalf;
uniform float uSkirtDepth;
varying vec3 vTerrainPos;
#ifdef PAPER_GROUND
varying vec3 vPaperNormal;
#endif
`;

// Paper Vale: the true surface normal from the node's neighbours (float heights), so the shadow map's normal bias
// follows the slope (no acne on banks at grazing light) and shading has no 8-bit normal banding. Other maps keep
// the flat up normal (their normals come from the control texture in the fragment shader).
const VERTEX_NORMAL = /* glsl */ `
#ifdef PAPER_GROUND
ivec2 paperTexel = ivec2(floor(aChunk / uLodStep + position.xz + 0.5));
ivec2 paperLast = textureSize(uHeightMap, 0) - 1;
float paperL = texelFetch(uHeightMap, clamp(paperTexel - ivec2(1, 0), ivec2(0), paperLast), 0).r;
float paperR = texelFetch(uHeightMap, clamp(paperTexel + ivec2(1, 0), ivec2(0), paperLast), 0).r;
float paperU = texelFetch(uHeightMap, clamp(paperTexel - ivec2(0, 1), ivec2(0), paperLast), 0).r;
float paperD = texelFetch(uHeightMap, clamp(paperTexel + ivec2(0, 1), ivec2(0), paperLast), 0).r;
float paperSpan = 2.0 * uCell * uLodStep;
vec3 objectNormal = normalize(vec3((paperL - paperR) / paperSpan, 1.0, (paperU - paperD) / paperSpan));
vPaperNormal = objectNormal;
#else
vec3 objectNormal = vec3(0.0, 1.0, 0.0);
#endif
`;

const VERTEX_BEGIN = /* glsl */ `
// Patch vertices sit on grid nodes: fetch the exact node height (no filtering, no cracks inside a level).
ivec2 terrainTexel = ivec2(floor(aChunk / uLodStep + position.xz + 0.5));
float terrainHeight = texelFetch(uHeightMap, terrainTexel, 0).r;
vec2 terrainNode = aChunk + position.xz * uLodStep;
vec3 transformed = vec3(terrainNode.x * uCell - uHalf, terrainHeight - aSkirt * uSkirtDepth, terrainNode.y * uCell - uHalf);
vTerrainPos = vec3(transformed.x, terrainHeight, transformed.z);
`;

const FRAGMENT_PARS = /* glsl */ `
uniform sampler2D uControl;   // rg: world normal xz, b: baked occlusion, a: road proximity
uniform sampler2D uNoise;     // four channels of tiling fractal noise
uniform sampler2D uSunShade;  // large-scale terrain shadow for the current sun
uniform float uControlScale;
uniform float uControlBias;
uniform float uHalf;
uniform float uSnowLine;
uniform float uTreeLine;
uniform float uWaterLevel;
uniform float uValleyFloor;
uniform float uRainforest;
 #ifdef APEX_CUTS
uniform sampler2D uCutRock;
#endif
#ifdef HOLLOW_YARDS
uniform sampler2D uYardGravel;
#endif
#ifdef PIXEL_GROUND
float pixelHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
#endif
#ifdef PAPER_GROUND
uniform sampler2D uPaperFibre; // r: fine tooth, g: soft cloud, b: strands, a: mid mottle (createPaperFibreTexture)
float paperHash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float paperSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
// The palette is authored as sRGB hexes (docs/paper-vale.md); shading happens in linear light.
vec3 paperInk(float r, float g, float b) { return pow(vec3(r, g, b) / 255.0, vec3(2.2)); }
// The patchwork (src/world/paperFields.js), baked by TerrainView as one texel per lattice cell: the cell's field
// site x, z, cropId + tone * 0.98, furrow angle. The fragment runs the same Voronoi as paperFields.sample.
uniform highp sampler2D uFieldSites;
uniform vec3 uFieldOrigin;      // first lattice cell (i, j), cell size (m)
uniform vec3 uCropBase[9];      // CROPS base / row inks (linear), row spacing (m)
uniform vec3 uCropRow[9];
uniform float uCropRows[9];
uniform vec4 uVillageGreen;     // the green's spine, (x, z) to (x, z)
uniform vec2 uVillageRadius;    // half width of the green, its mower-stripe width
uniform vec4 uPondBank;         // pond centre x, z, its long axis angle, bank width (in pond radii)
uniform vec2 uPondRadii;
uniform vec4 uPaperGrade;       // time of day: x saturation, y print contrast, z night
uniform vec3 uPaperTint;
varying vec3 vPaperNormal;
vec4 paperSiteAt(ivec2 cell) {
  ivec2 last = textureSize(uFieldSites, 0) - 1;
  return texelFetch(uFieldSites, clamp(cell - ivec2(uFieldOrigin.xy), ivec2(0), last), 0);
}
// Box-filtered stripes: the share of [x - w/2, x + w/2] covered by bands [k, k + duty). Rows filter themselves to
// their mean tone once a row is under a pixel or two, so they never shimmer or moire at distance or grazing angles.
float paperStripeSum(float x, float duty) { return floor(x) * duty + min(fract(x), duty); }
float paperStripes(float x, float duty, float w) {
  w = max(w, 1e-3);
  float box = (paperStripeSum(x + 0.5 * w, duty) - paperStripeSum(x - 0.5 * w, duty)) / w;
  // a box filter still beats at one to two periods a pixel: settle to the mean through that range
  return mix(box, duty, smoothstep(0.45, 1.3, w));
}
// Printed dots of radius r on a jittered unit grid (q in cells), present in a share of cells; w is the pixel size in
// cells. Fades to its mean coverage as the cells shrink to a few pixels.
float paperDots(vec2 q, float r, float presence, float w, float salt) {
  vec2 id = floor(q);
  r *= 0.65 + 0.7 * paperHash(id + salt + 1.9); // hand-stamped: no two dots quite the same size
  vec2 centre = vec2(paperHash(id + salt + 7.1), paperHash(id + salt + 3.3)) * (1.0 - 2.0 * r) + r;
  float d = length(fract(q) - centre);
  float cover = (1.0 - smoothstep(r - w, r + w, d)) * step(paperHash(id + salt), presence);
  return mix(cover, 3.14159 * r * r * presence, smoothstep(0.12, 0.4, w));
}
#endif
#ifdef HOLLOW_PORTALS
uniform vec4 uCavePortalA;
uniform vec4 uCaveDirA;
uniform vec4 uCavePortalB;
uniform vec4 uCaveDirB;
bool inCavePortal(vec3 wp, vec4 portal, vec4 dir) {
  vec3 rel = wp - portal.xyz;
  float along = dot(rel.xz, dir.xz);
  if (along < -3.0 || along > 26.0) return false;
  float lat = abs(rel.x * -dir.z + rel.z * dir.x);
  float roadY = portal.y + along * dir.y;
  float dy = wp.y - roadY;
  if (dy < -2.0 || dy > dir.w) return false;
  float nx = lat / max(1.0, portal.w);
  float ny = max(0.0, dy) / max(1.0, dir.w);
  return (nx * nx + ny * ny) < 1.0;
}
#endif
#ifdef LUNAR_GROUND
uniform sampler2D uRegolith;
#endif
uniform float uSunShadeStrength;
uniform vec4 uGrassBank;      // xy: centre (world x, z), z: radius (0 = none); grass holds on steeper banks inside
varying vec3 vTerrainPos;
float terrainOcclusion = 1.0;
float terrainSunShade = 1.0;
vec3 terrainWorldNormal = vec3(0.0, 1.0, 0.0);
float terrainRoughness = 1.0;

// Triplanar lookup: projecting only from above (xz) stretches detail into vertical streaks on
// cuts and cliffs. Blend top and side projections by how much the surface faces each axis.
vec4 terrainTriplanar(vec3 p, vec3 weights, float scale) {
  vec4 top = texture2D(uNoise, p.xz / scale);
  if (weights.y > 0.995) return top;
  vec4 sideX = texture2D(uNoise, p.zy / scale + 0.37);
  vec4 sideZ = texture2D(uNoise, p.xy / scale + 0.61);
  return top * weights.y + sideX * weights.x + sideZ * weights.z;
}
`;

const FRAGMENT_COLOR = /* glsl */ `
{
  vec3 wp = vTerrainPos;
  #ifdef HOLLOW_PORTALS
  if (inCavePortal(wp, uCavePortalA, uCaveDirA) || inCavePortal(wp, uCavePortalB, uCaveDirB)) discard;
  #endif
  vec2 controlUv = (wp.xz + uHalf) * uControlScale + uControlBias;
  vec4 control = texture2D(uControl, controlUv);
  vec2 nxz = control.rg * 2.0 - 1.0;
  vec3 nW = normalize(vec3(nxz.x, sqrt(max(0.02, 1.0 - dot(nxz, nxz))), nxz.y));
  float viewDistance = length(cameraPosition - wp);

  vec3 triWeights = pow(abs(nW), vec3(4.0));
  triWeights /= triWeights.x + triWeights.y + triWeights.z;
  vec4 nBroad = texture2D(uNoise, wp.xz / 620.0);
  vec4 nMid = terrainTriplanar(wp + vec3(nBroad.x, 0.0, nBroad.y) * 25.0, triWeights, 71.0);
  #ifdef APEX_CUTS
    vec4 nFine = viewDistance<950. ? terrainTriplanar(wp,triWeights,9.3) : nMid;
    vec4 nMicro = viewDistance<160. ? texture2D(uNoise,wp.xz/1.9) : nFine;
  #else
    // Skip the fine (3 taps) and micro (3 taps) triplanar reads where their faded detail is already gone;
    // the cut-overs sit past the fades so there is no visible seam.
    vec4 nFine = viewDistance < 1600.0 ? terrainTriplanar(wp, triWeights, 9.3) : nMid;
    vec4 nMicro = viewDistance < 220.0 ? terrainTriplanar(wp, triWeights, 1.9) : nFine;
  #endif
  float nearFade = 1.0 - smoothstep(40.0, 160.0, viewDistance);
  float midFade = 1.0 - smoothstep(350.0, 1400.0, viewDistance);

  // Fine relief: sharper rock crevices and grass-tuft micro-normals up close.
  vec2 bump = (nFine.xy - 0.5) * 0.65 * midFade + (nMicro.zw - 0.5) * 0.58 * nearFade;
  float slopeRaw = 1.0 - nW.y;

  float altitude = wp.y + (nBroad.r - 0.5) * 70.0 + (nMid.g - 0.5) * 22.0;
  float alpine = smoothstep(uTreeLine - 70.0, uTreeLine + 55.0, altitude);
  // Above the tree line vegetation gives up sooner, so bare ground starts on gentler slopes.
  float alpineBias = alpine;
  // Thresholds on 1 - normal.y: ~0.23 is a 40 degree slope, ~0.37 is 51 degrees.
  // Slightly softer slope threshold keeps grassy alpine banks green beside embankments.
  float bank = uGrassBank.z > 0.0 ? 1.0 - smoothstep(uGrassBank.z * 0.8, uGrassBank.z, distance(wp.xz, uGrassBank.xy)) : 0.0;
  float steep = smoothstep(0.23 + 0.28 * bank, 0.37 + 0.30 * bank, slopeRaw + (nMid.b - 0.5) * 0.1 + alpineBias * 0.05);
  float scree = smoothstep(0.145 + 0.28 * bank, 0.26 + 0.30 * bank, slopeRaw + (nMid.a - 0.5) * 0.09 + alpineBias * 0.07);

  // Directional blade/tuft grass micro-detail so meadow slopes read as textured turf up close.
  float tuft = smoothstep(0.25, 0.82, nMicro.r * 0.62 + nFine.g * 0.38);
  vec3 meadow = mix(vec3(0.095, 0.165, 0.045), vec3(0.195, 0.245, 0.068), nMid.r);
  meadow = mix(meadow * 0.88, meadow * 1.24 + vec3(0.015, 0.02, 0.0), tuft * nearFade);
  vec3 forest = mix(vec3(0.048, 0.098, 0.036), vec3(0.092, 0.148, 0.048), nMid.g);
  vec3 turf = mix(vec3(0.175, 0.195, 0.082), vec3(0.275, 0.242, 0.118), nMid.b);
  turf = mix(turf * 0.88, turf * 1.16, tuft * nearFade);
  float forestBand = smoothstep(uValleyFloor + 20.0, uValleyFloor + 85.0, altitude) * (1.0 - alpine);
  forestBand *= smoothstep(0.30, 0.62, nBroad.g + nMid.a * 0.35);
  vec3 cover = mix(meadow, forest, forestBand);
  cover = mix(cover, turf, alpine);
  cover *= 0.82 + 0.36 * nFine.r * midFade + 0.22 * (nMicro.r - 0.5) * nearFade;

  vec3 earth = mix(vec3(0.15, 0.118, 0.084), vec3(0.245, 0.20, 0.145), nMid.r);
  earth = mix(earth, vec3(0.265, 0.25, 0.23), alpine * 0.8);
  earth *= 0.78 + 0.44 * nFine.g * midFade + 0.2 * (nMicro.b - 0.5) * nearFade;

  // Rock in distinct horizontal beds so cuts and cliffs read as layered granite/slate, not a flat wash.
  float strataPhase = dot(wp, vec3(0.16, 0.52, -0.11)) + nMid.r * 7.2 + nBroad.b * 12.0 + nFine.a * 1.7;
  float strata = smoothstep(0.18, 0.82, sin(strataPhase) * 0.5 + 0.5);
  float seams = smoothstep(0.86, 0.98, sin(strataPhase * 2.4 + 1.7) * 0.5 + 0.5) * smoothstep(0.32, 0.64, nMid.b);
  vec3 rock = mix(vec3(0.105, 0.102, 0.10), vec3(0.275, 0.26, 0.24), strata * 0.38 + nMid.g * 0.34 + nFine.b * 0.28);
  rock = mix(rock, vec3(0.23, 0.185, 0.145), nBroad.a * 0.45);
  rock = mix(rock, rock * vec3(0.84, 0.94, 0.78), (1.0 - alpine) * smoothstep(0.58, 0.86, nFine.g) * 0.28); // valley rock lichen
  rock *= 0.68 + 0.58 * nFine.r * midFade + 0.40 * (nMicro.g - 0.5) * nearFade;
  rock *= 1.0 - seams * 0.38;

  vec3 albedo = mix(cover, earth, scree);
  #ifdef APEX_CUTS
    float cut = smoothstep(.09,.21,slopeRaw) * smoothstep(48.,90.,wp.y);
    if(cut>.005){
      vec2 axis = nW.x*nW.x>nW.z*nW.z?wp.zy:wp.xy;
      vec3 faces = texture2D(uCutRock,axis*.19+nBroad.xy*.5).rgb;
      vec3 ledges = texture2D(uCutRock,wp.xz*.14).rgb;
      rock=mix(rock,mix(faces,ledges,triWeights.y*.67),.85);
      steep=max(steep,cut*.83);
    }
  #endif
  albedo = mix(albedo, rock, steep);
  float rockSheen = mix(0.88, 0.64, smoothstep(0.45, 0.85, nFine.b) * nearFade);
  float rough = mix(mix(0.96, 0.93, scree), rockSheen, steep);

  // The flat carved bed beside the road blends gravel edge into alpine grass rather than bare mud.
  float bed = control.a * (1.0 - smoothstep(0.06, 0.16, slopeRaw));
  vec3 ditch = mix(earth * 0.88, cover * 1.02, smoothstep(0.22, 0.64, nFine.a + (nMicro.b - 0.5) * 0.34 * nearFade));
  albedo = mix(albedo, ditch, bed);

  // Pale shore and dark wet ground around and under the water.
  float shore = 1.0 - smoothstep(uWaterLevel + 0.4, uWaterLevel + 3.2, wp.y + (nMid.b - 0.5) * 1.5);
  albedo = mix(albedo, vec3(0.36, 0.33, 0.25) * (0.85 + 0.3 * nFine.r), shore * (1.0 - steep));
  albedo *= 1.0 - 0.55 * smoothstep(uWaterLevel + 0.2, uWaterLevel - 2.5, wp.y);

  // Snow settles above the snow line, creeping lower in gullies and thinning on steep faces.
  float snowEdge = altitude + (nFine.r - 0.5) * 16.0 * midFade - bed * 14.0;
  float snow = smoothstep(uSnowLine - 28.0, uSnowLine + 34.0, snowEdge);
  snow *= 1.0 - smoothstep(0.26, 0.5, slopeRaw + (nFine.g - 0.5) * 0.1);
  float dusting = smoothstep(uSnowLine - 95.0, uSnowLine - 10.0, snowEdge) * smoothstep(0.54, 0.8, nMid.a + nFine.b * 0.3) * (1.0 - steep);
  snow = clamp(max(snow, dusting * 0.78), 0.0, 1.0);
  // Wind-packed drifts and a cooler tint in hollows, so large snowfields are not a flat white sheet.
  float drift = nMid.b * 0.6 + nFine.a * 0.4;
  vec3 snowColor = mix(vec3(0.68, 0.76, 0.88), vec3(0.91, 0.93, 0.96), smoothstep(0.24, 0.74, drift));
  snowColor *= 0.9 + 0.12 * nMicro.r * nearFade;
  snowColor = mix(snowColor * vec3(0.88, 0.93, 1.0), snowColor, clamp(control.b / 0.86, 0.0, 1.0));
  albedo = mix(albedo, snowColor, snow);
  rough = mix(rough, 0.44, snow);
  bump *= 1.0 - snow * 0.72;

  if (uRainforest > 0.5) {
    float patches = smoothstep(0.38, 0.69, nMid.g*0.45+nFine.r*0.55);
    vec3 litter = mix(vec3(0.039,0.027,0.016),vec3(0.135,0.080,0.036),nMicro.r);
    vec3 moss = mix(vec3(0.033,0.052,0.019),vec3(0.091,0.116,0.038),nFine.g);
    albedo = mix(mix(litter,moss,patches),rock*0.56,steep*0.72);
    albedo *= 0.72+0.38*smoothstep(0.39,0.61,nMicro.a);
  }
  terrainWorldNormal = normalize(nW + vec3(bump.x, 0.0, bump.y) * (0.46 + 0.74 * steep));
  // Occlusion is stored with 0.86 as "open ground"; ridges go slightly above, gullies well below.
  terrainOcclusion = clamp(control.b / 0.86, 0.0, 1.16);
  terrainSunShade = mix(1.0, texture2D(uSunShade, controlUv).r, uSunShadeStrength);
  terrainRoughness = rough;
  #ifdef HOLLOW_YARDS
    vec3 grit = texture2D(uYardGravel, wp.xz * .27 + nMid.xy * .11).rgb;
    float grain = dot(grit, vec3(.30,.59,.11));
    float weeds = smoothstep(.38,.73, nFine.g*.45 + nMid.r*.55 - bed*.15);
    vec3 silt = mix(vec3(.057,.045,.032), vec3(.12,.135,.068),weeds);
    vec3 yardAlbedo = silt * (.49 + 3.3 * sqrt(grain)) * (.70 + .54*nMicro.b);
    albedo = mix(yardAlbedo, rock * .78, steep * .92);
    terrainRoughness = mix(mix(.56,.94,weeds), rockSheen, steep);
  #endif
  #ifdef PAPER_GROUND
  {
    // Paper Vale: the ground is one printed sheet (papercraft laws 2 and 7), cut into a patchwork of printed
    // fields (src/world/paperFields.js): each field a paper patch in its crop's ink with its own tone, crop rows
    // printed along its furrow angle, a dark cut line and a soft warm layer shadow at every border (the hedgerows
    // stand there), a mown verge beside the road, the village green and the pond's damp bank. Everything is
    // filtered by its pixel footprint so rows and dots melt into their mean tone with distance. No snow, rock,
    // strata, specular or bump.
    vec2 p = wp.xz;
    vec2 dpx = dFdx(p);
    vec2 dpy = dFdy(p);
    float px = max(max(length(dpx), length(dpy)), 1e-4); // metres per pixel (the longer axis: grazing views blur)
    float detail = (1.0 - smoothstep(320.0, 1100.0, viewDistance)) * uPaperGrade.y;

    vec4 fibreA = texture2D(uPaperFibre, p / 16.0);
    vec4 fibreB = texture2D(uPaperFibre, p / (16.0 / 3.73) + vec2(0.37, 0.61));
    vec4 fibreCloud = texture2D(uPaperFibre, p / 47.0 + vec2(0.13, 0.71));
    float fibreNear = 1.0 - smoothstep(30.0, 140.0, viewDistance);
    // Ink printed on rough stock skips the low tooth: a coverage factor for every printed mark.
    float inkTooth = mix(0.9, clamp(0.86 + (fibreB.r - 0.5) * 0.7 + (fibreA.b - 0.5) * 0.9, 0.35, 1.0), fibreNear);

    // ---- the field under this point: the 3x3 lattice cells around it hold every site that can own it
    float fieldCell = uFieldOrigin.z;
    ivec2 home = ivec2(floor(p / fieldCell));
    vec4 sites[9];
    vec4 site = vec4(0.0);
    float nearest = 1e12;
    int owner = 4;
    for (int k = 0; k < 9; k++) {
      vec4 candidate = paperSiteAt(home + ivec2(k % 3 - 1, k / 3 - 1));
      sites[k] = candidate;
      vec2 d = candidate.xy - p;
      float dd = dot(d, d);
      if (dd < nearest) { nearest = dd; owner = k; site = candidate; }
    }
    float edge = 1e6;      // metres to the nearest field border
    float otherTone = 0.0;
    for (int k = 0; k < 9; k++) {
      if (k == owner) continue;
      vec2 d = sites[k].xy - p;
      float e = (dot(d, d) - nearest) / (2.0 * max(distance(sites[k].xy, site.xy), 1e-3));
      if (e < edge) { edge = e; otherTone = fract(sites[k].z); }
    }
    int crop = int(site.z);
    float tone = fract(site.z) / 0.98;
    vec3 base = uCropBase[crop] * (0.9 + 0.2 * tone);
    base *= mix(vec3(0.97, 1.0, 1.04), vec3(1.04, 1.0, 0.93), tone); // some fields lean warm, some cool
    vec3 rowInk = uCropRow[crop] * (0.9 + 0.2 * tone);
    float spacing = uCropRows[crop];
    vec2 furrow = vec2(cos(site.w), sin(site.w));
    vec2 across2 = vec2(-furrow.y, furrow.x);
    vec2 rel = p - site.xy;
    float along = dot(rel, furrow);
    // hand-ruled rows: a slow wobble across the field
    float across = dot(rel, across2) + (nMid.x - 0.5) * 0.9 + (nFine.y - 0.5) * 0.18 * midFade;
    float wAcross = abs(dot(dpx, across2)) + abs(dot(dpy, across2)); // metres per pixel across the rows
    float wAlong = abs(dot(dpx, furrow)) + abs(dot(dpy, furrow));

    // a soft printed wash across each patch, so big fields are never one flat ink
    base *= 0.94 + 0.12 * nMid.g + (fibreCloud.g - 0.5) * 0.05;
    vec3 paper = base;
    if (crop == 0 || crop == 1) {
      // wheat and barley: a thin ruled row line, and between the rows printed ears, little chevrons pointing along
      float u = across / spacing;
      float wU = wAcross / spacing;
      float rows = paperStripes(u, crop == 0 ? 0.16 : 0.12, wU);
      float pitch = crop == 0 ? 0.62 : 0.5;
      float band = fract(u) - 0.58;
      float chevron = (along + abs(band) * spacing * (crop == 0 ? 0.75 : 1.1)) / pitch + paperHash(vec2(floor(u), 5.0));
      float wChevron = (wAlong + wAcross * (crop == 0 ? 0.75 : 1.1)) / pitch;
      float ears = paperStripes(chevron, 0.3, wChevron) * smoothstep(0.36, 0.26, abs(band));
      rows = mix(crop == 0 ? 0.16 : 0.12, rows, detail);
      ears = mix(0.3 * 0.62, ears, detail);
      paper = mix(paper, mix(base, rowInk, 0.55) * vec3(1.02, 0.98, 0.92), ears * inkTooth * 0.8);
      paper = mix(paper, rowInk * 0.9, rows * inkTooth * 0.9);
    } else if (crop == 5) {
      // ploughed: dark furrows and a pale ridge between them
      float rows = mix(0.46, paperStripes(across / spacing, 0.46, wAcross / spacing), detail);
      float ridge = mix(0.12, paperStripes(across / spacing + 0.6, 0.12, wAcross / spacing), detail);
      paper = mix(paper, rowInk, rows * inkTooth);
      paper = mix(paper, base * vec3(1.16, 1.12, 1.06), ridge * 0.7);
    } else if (crop == 6 || crop == 7) {
      // lavender bushes and cabbages: round heads in rows over olive soil
      vec3 soil = mix(base, paperInk(150.0, 140.0, 96.0), crop == 6 ? 0.62 : 0.5);
      float pitch = crop == 6 ? 1.0 : 1.3;
      vec2 q = vec2(across / spacing, along / pitch + paperHash(vec2(floor(across / spacing), 9.0)));
      vec2 cellW = vec2(wAcross / spacing, wAlong / pitch);
      float w = max(cellW.x, cellW.y);
      vec2 f = fract(q) - 0.5;
      float r = crop == 6 ? 0.42 : 0.36;
      float d = length(f * vec2(1.0, crop == 6 ? 0.8 : 1.0));
      float head = 1.0 - smoothstep(r - w, r + w, d);
      float mean = 3.14159 * r * r * (crop == 6 ? 1.25 : 1.0);
      head = mix(mean, head, detail * (1.0 - smoothstep(0.12, 0.4, w)));
      float core = mix(0.25, 1.0 - smoothstep(r * 0.35 - w, r * 0.35 + w, length(f - vec2(-0.06, 0.05))), detail * (1.0 - smoothstep(0.08, 0.3, w)));
      paper = mix(soil, base, head * inkTooth);
      paper = mix(paper, rowInk, head * core * 0.55);
    } else if (crop == 2) {
      // rapeseed: flat bright print with a faint speckle
      paper *= 1.06;
      paper = mix(paper, rowInk, paperDots(p / 0.8, 0.16, 0.55, px / 0.8, 2.0) * 0.4 * detail);
    } else if (crop == 3) {
      // pasture: dark tufts and pale clover dots
      paper = mix(paper, rowInk * 0.9, paperDots(p / 1.1, 0.1, 0.5, px / 1.1, 5.0) * 0.45 * inkTooth * detail);
      paper = mix(paper, base * vec3(1.12, 1.13, 1.04), paperDots(p / 0.8 + 3.7, 0.09, 0.45, px / 0.8, 11.0) * 0.55 * detail);
    } else if (crop == 4) {
      // meadow: grass speckle and wildflowers (cream, buttercup, lilac)
      paper = mix(paper, rowInk, paperDots(p / 1.1, 0.14, 0.6, px / 1.1, 13.0) * 0.7 * inkTooth * detail);
      vec2 fq = p / 1.35 + 7.3;
      float pickFlower = paperHash(floor(fq) + 2.9);
      vec3 flower = pickFlower < 0.45 ? paperInk(241.0, 228.0, 196.0) : pickFlower < 0.75 ? paperInk(227.0, 198.0, 74.0) : paperInk(180.0, 154.0, 200.0);
      float bloom = paperDots(fq, 0.1, 0.5, px / 1.35, 17.0);
      paper = mix(paper, flower, bloom * inkTooth * detail * (1.0 - smoothstep(0.1, 0.35, px / 1.35)));
      paper = mix(paper, paper * vec3(1.05, 1.03, 1.0), bloom * smoothstep(0.1, 0.35, px / 1.35) * 0.5 * detail);
    } else {
      // copse floor: leaf-litter blotches and dark leaf dots under the trees
      float litter = smoothstep(0.48, 0.6, nFine.r * 0.55 + nMid.g * 0.45);
      paper = mix(paper, rowInk, mix(0.4, litter, detail) * 0.7);
      paper = mix(paper, rowInk * 0.8, paperDots(p / 1.0, 0.15, 0.6, px, 23.0) * 0.6 * detail);
    }

    // ---- field borders: a dark cut line, a soft warm shadow on the lower patch, a pale lip on the upper one
    float lineHalf = 0.17;
    float lineCover = min(1.0, 2.0 * lineHalf / px);
    float cutLine = (1.0 - smoothstep(lineHalf - 0.5 * px, lineHalf + 0.5 * px, edge)) * lineCover;
    float under = step(fract(site.z), otherTone);
    float layerShadow = under * (1.0 - smoothstep(lineHalf, lineHalf + 2.2, edge)) * (1.0 - smoothstep(0.6, 2.5, px));
    float lip = (1.0 - under) * (1.0 - smoothstep(lineHalf + 0.12, lineHalf + 0.12 + px, edge)) * min(1.0, 0.2 / px);
    float hedgeShade = 1.0 - smoothstep(0.0, 3.2, edge);
    paper *= mix(vec3(1.0), vec3(0.8, 0.73, 0.62), layerShadow * 0.75 + hedgeShade * 0.18);
    paper = mix(paper, paper * vec3(1.12, 1.1, 1.05), lip * 0.6);
    vec3 cutInk = paperInk(78.0, 70.0, 44.0);
    paper = mix(paper, cutInk, cutLine * 0.85);

    // ---- the village green: a mown lawn with mower stripes along the street
    vec2 greenAxis = uVillageGreen.zw - uVillageGreen.xy;
    float greenT = clamp(dot(p - uVillageGreen.xy, greenAxis) / max(dot(greenAxis, greenAxis), 1e-3), 0.0, 1.0);
    vec2 greenFoot = uVillageGreen.xy + greenAxis * greenT;
    float greenDist = distance(p, greenFoot) - uVillageRadius.x + (nMid.b - 0.5) * 10.0 + (nFine.r - 0.5) * 1.2 * midFade;
    float greenCover = 1.0 - smoothstep(-0.5 * px, 0.5 * px, greenDist);
    if (greenDist < 3.0) {
      vec2 greenSide = normalize(vec2(-greenAxis.y, greenAxis.x));
      float stripe = mix(0.5, paperStripes(dot(p - uVillageGreen.xy, greenSide) / uVillageRadius.y, 0.5, (abs(dot(dpx, greenSide)) + abs(dot(dpy, greenSide))) / uVillageRadius.y), detail);
      vec3 lawn = paperInk(172.0, 194.0, 112.0) * mix(0.93, 1.06, stripe);
      lawn = mix(lawn, paperInk(150.0, 172.0, 96.0), paperDots(p / 1.2 + 1.3, 0.12, 0.5, px / 1.2, 31.0) * 0.6 * detail);
      vec2 dq = p / 1.6 + 4.1;
      float daisy = paperDots(dq, 0.08, 0.22, px / 1.6, 37.0) * (1.0 - smoothstep(0.08, 0.3, px / 1.6));
      lawn = mix(lawn, paperInk(246.0, 238.0, 214.0), daisy * detail * inkTooth);
      // the field outside the green sits a layer lower: it takes the green's shadow
      paper *= mix(vec3(1.0), vec3(0.8, 0.73, 0.62), (1.0 - smoothstep(0.0, 2.0, greenDist)) * (1.0 - greenCover) * 0.7);
      paper = mix(paper, lawn, greenCover);
      paper = mix(paper, cutInk, (1.0 - smoothstep(lineHalf - 0.5 * px, lineHalf + 0.5 * px, abs(greenDist))) * lineCover * 0.8);
    }

    // ---- the pond's bank: damp dark meadow with reed ticks, inside a cut ring (the pond card lies on top)
    vec2 pondRel = p - uPondBank.xy;
    vec2 pondAxis = vec2(cos(uPondBank.z), sin(uPondBank.z));
    vec2 pondLocal = vec2(dot(pondRel, pondAxis), dot(pondRel, vec2(-pondAxis.y, pondAxis.x))) / uPondRadii;
    float pondR = length(pondLocal);
    float pondMetres = (pondR - 1.0 - uPondBank.w) * min(uPondRadii.x, uPondRadii.y) + (nFine.g - 0.5) * 2.0 + (nMid.a - 0.5) * 3.0;
    if (pondMetres < 3.0) {
      float bankCover = 1.0 - smoothstep(-0.5 * px, 0.5 * px, pondMetres);
      vec3 bank = mix(paperInk(118.0, 134.0, 84.0), paperInk(96.0, 112.0, 72.0), smoothstep(1.2, 0.95, pondR));
      vec2 rq = p / 0.7;
      float reed = paperDots(rq, 0.09, 0.4, px / 0.7, 41.0) * (1.0 - smoothstep(0.08, 0.3, px / 0.7));
      bank = mix(bank, paperInk(70.0, 84.0, 50.0), reed * detail * inkTooth);
      paper *= mix(vec3(1.0), vec3(0.8, 0.73, 0.62), (1.0 - smoothstep(0.0, 2.0, pondMetres)) * (1.0 - bankCover) * 0.7);
      paper = mix(paper, bank, bankCover);
      paper = mix(paper, cutInk, (1.0 - smoothstep(lineHalf - 0.5 * px, lineHalf + 0.5 * px, abs(pondMetres))) * lineCover * 0.8);
    }

    // ---- the mown verge beside the road: a pale strip laid over the fields (the road's own verge band carries it
    // on to the card). control.a falls from 1 to 0 over ~8 m: a ~0.18 / m slope at its middle.
    float vergeLevel = 0.6 + (nFine.r - 0.5) * 0.05 * midFade + (nMid.b - 0.5) * 0.07;
    float vergeMetres = (control.a - vergeLevel) / 0.18; // > 0 on the verge
    if (vergeMetres > -3.0) {
      float vergeCover = smoothstep(-0.5 * px, 0.5 * px, vergeMetres);
      // (at night the mown strip stays a touch lighter than the darkened fields, framing the dark road card)
      vec3 mown = paperInk(198.0, 206.0, 150.0) * mix(1.0, 1.12, uPaperGrade.z);
      mown = mix(mown, paperInk(176.0, 188.0, 128.0), paperDots(p / 0.95 + 0.7, 0.12, 0.55, px / 0.95, 43.0) * 0.55 * detail * inkTooth);
      paper *= mix(vec3(1.0), vec3(0.8, 0.73, 0.62), (1.0 - smoothstep(0.0, 1.8, -vergeMetres)) * (1.0 - vergeCover) * 0.7);
      paper = mix(paper, mown, vergeCover);
      paper = mix(paper, paperInk(130.0, 140.0, 88.0), (1.0 - smoothstep(0.14 - 0.5 * px, 0.14 + 0.5 * px, abs(vergeMetres))) * min(1.0, 0.28 / px) * 0.8);
    }

    // Printed grass ticks and seed-dot triplets near the car on grass (pasture, meadow, green, verge).
    float motifFade = 1.0 - smoothstep(45.0, 110.0, viewDistance);
    float grassy = max(float(crop == 3 || crop == 4 || crop == 8), max(greenCover, smoothstep(-0.2, 0.2, vergeMetres)));
    if (motifFade * grassy > 0.0) {
      vec2 cellP = p / 3.4;
      vec2 cellId = floor(cellP);
      float pick = paperHash(cellId);
      vec2 jitter = vec2(paperHash(cellId + 17.3), paperHash(cellId + 41.9)) - 0.5;
      vec2 local = (fract(cellP) - 0.5 - jitter * 0.45) * 3.4;
      float angle = paperHash(cellId + 5.7) * 6.2832;
      local = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * local;
      float motif = 1e3;
      if (pick < 0.34) {
        motif = min(motif, paperSegment(local, vec2(-0.08, -0.22), vec2(-0.3, 0.26)));
        motif = min(motif, paperSegment(local, vec2(0.0, -0.22), vec2(0.02, 0.34)));
        motif = min(motif, paperSegment(local, vec2(0.08, -0.22), vec2(0.32, 0.22)));
        motif -= 0.055;
      } else if (pick < 0.5) {
        motif = min(motif, length(local - vec2(-0.2, -0.08)) - 0.1);
        motif = min(motif, length(local - vec2(0.16, -0.14)) - 0.09);
        motif = min(motif, length(local - vec2(0.0, 0.18)) - 0.11);
      }
      float motifInk = 1.0 - smoothstep(-px * 0.75, px * 0.75, motif);
      // Below about a pixel and a half wide they would only shimmer: let them go.
      motifInk *= motifFade * grassy * smoothstep(0.11, 0.05, px);
      vec3 motifColor = pick < 0.34 ? paper * vec3(0.66, 0.7, 0.6) : paper * vec3(0.78, 0.7, 0.58);
      paper = mix(paper, motifColor, motifInk * 0.85);
    }

    // Two-scale paper fibre fixed to the surface (x1 and x3.73 with an offset so the repeat never lines up), a soft
    // cloud, and a slow per-sheet mottle. Quiet: a few percent each.
    float tooth = (fibreA.r - 0.5) * 0.06 + (fibreB.r - 0.5) * 0.05 * fibreNear + (fibreA.b - 0.5) * 0.12 + (fibreB.b - 0.5) * 0.06 * fibreNear;
    float cloud = (fibreA.g - 0.5) * 0.05 + (fibreCloud.a - 0.5) * 0.07 + (nBroad.b - 0.5) * 0.06;
    paper *= 1.0 + tooth + cloud;
    // Light falls a touch warmer on the fibre's raised strands.
    paper *= mix(vec3(1.0), vec3(1.02, 1.0, 0.97), clamp((fibreA.b - 0.5) * 3.0, 0.0, 1.0));

    // Time of day: dusk prints richer and warmer, night cooler and greyer under the moon.
    float luma = dot(paper, vec3(0.2126, 0.7152, 0.0722));
    paper = max(mix(vec3(luma), paper, uPaperGrade.x), 0.0) * uPaperTint;

    albedo = paper;
    terrainRoughness = 1.0;
    // The true slope from the height field (see VERTEX_NORMAL), with only a whisper of fibre relief near the car.
    terrainWorldNormal = normalize(normalize(vPaperNormal) + vec3(fibreA.g - 0.5, 0.0, fibreA.a - 0.5) * 0.02 * fibreNear);
    terrainOcclusion = mix(1.0, terrainOcclusion, 0.6);
  }
  #endif
  #ifdef PIXEL_GROUND
  {
    // Bloodmoon Crimson (pixelcore: vary by patches, never per pixel; every mark at least two art pixels): grass in three tones laid
    // in patches tens of metres across, dark moss and leaf litter where the broad noise says wood, paler meadows with
    // flowers, worn earth near the road and stone on the steep. No fine relief or texture: under PixelPass's palette
    // snap it would turn into speckle. Colours are unlit mid-tones on the foliage, dirt and stone ramps, linear.
    vec4 patches = texture2D(uNoise, wp.xz / 160.0);
    vec4 nLocal = texture2D(uNoise, wp.xz / 67.0 + 0.41);
    float roadNear = control.a;
    float tone = patches.r * 0.75 + nBroad.g * 0.25;
    vec3 grass = tone < 0.4 ? vec3(0.027, 0.102, 0.034) : tone < 0.62 ? vec3(0.05, 0.195, 0.042) : vec3(0.112, 0.323, 0.048);
    float forest = step(0.6, nBroad.b * 0.6 + patches.b * 0.4);
    grass = mix(grass, nLocal.r < 0.6 ? vec3(0.023, 0.068, 0.03) : vec3(0.112, 0.061, 0.032), forest);
    // Meadows: one flower colour per patch, as square dots on a jittered 0.9 m grid that thin out before a dot would
    // shrink under two art pixels (the low-res target's derivatives give metres per art pixel).
    vec2 cell = floor(wp.xz / 0.9);
    vec2 spot = abs(wp.xz / 0.9 - cell - 0.25 - 0.5 * vec2(pixelHash(cell), pixelHash(cell + 17.3)));
    float dotPx = 0.36 / max(length(fwidth(wp.xz)), 1e-4);
    float flowering = step(max(spot.x, spot.y), 0.2) * step(pixelHash(cell + 5.1), 0.7 * smoothstep(2.0, 4.0, dotPx));
    vec3 flower = nLocal.a < 0.45 ? vec3(0.871, 0.578, 0.051) : nLocal.a < 0.58 ? vec3(0.745, 0.162, 0.527) : vec3(0.839, 0.807, 0.871);
    float meadow = step(0.7, nLocal.b) * (1.0 - forest) * step(roadNear, 0.3);
    grass = mix(grass, mix(vec3(0.181, 0.392, 0.061), flower, flowering), meadow);
    // Along the road: one grass tone that meets the verge's grass without a seam, worn into earth in patches.
    grass = mix(grass, vec3(0.05, 0.195, 0.042), step(0.55, roadNear));
    float wear = step(0.72 - 0.2 * roadNear, patches.g * 0.5 + nLocal.g * 0.5) * step(0.25, roadNear) * (1.0 - step(0.12, slopeRaw));
    albedo = mix(grass, vec3(0.254, 0.144, 0.065), wear);
    albedo = mix(albedo, vec3(0.156, 0.156, 0.216), step(0.5, steep));
    terrainWorldNormal = nW;
    terrainRoughness = 1.0;
    // Flat light like the toon pieces: no smooth gully ramp, and the hill's own shade lit or not.
    terrainOcclusion = 1.0;
    terrainSunShade = mix(0.2, 1.0, step(0.6, terrainSunShade));
  }
  #endif
  #ifdef LUNAR_GROUND
  {
    // Silver fines collect in depressions, with darker basalt exposed on the walls.
    vec2 uv = wp.xz + 0.37 * wp.y;
    float grain = texture2D(uRegolith, uv / 6.0).r;
    float talus = texture2D(uRegolith, uv.yx / 27.0 + nMid.rb * 0.11).r;
    float flats = smoothstep(0.22, 0.77, nMid.r * 0.54 + nBroad.b * 0.46);
    vec3 dust = mix(vec3(0.26, 0.28, 0.33), vec3(0.55, 0.56, 0.59), flats);
    albedo = mix(dust, vec3(0.155, 0.17, 0.20), smoothstep(0.03, 0.32, slopeRaw + 0.12 * (nFine.b - 0.5)));
    albedo *= (0.27 + 1.45 * grain + 1.16 * talus) * (0.73 + 0.54 * nFine.g);
    terrainWorldNormal = normalize(nW + vec3(bump.x, 0.0, bump.y) * 0.7);
    terrainRoughness = 0.97;
  }
  #endif
  #ifdef CLAY_GROUND
  {
    // Broad swathes of coloured clay with softly pinched edges and shallow
    // finger smears. Keep the same grassy lip as the road's rolled verge.
    float ribbon = nMid.r * 0.38 + nBroad.g * 0.62;
    vec3 turfClay = mix(vec3(0.12, 0.36, 0.10), vec3(0.34, 0.57, 0.115), smoothstep(0.32, 0.68, ribbon));
    turfClay = mix(turfClay, vec3(0.54, 0.63, 0.15), 0.65 * smoothstep(0.63, 0.71, nBroad.b));
    turfClay = mix(turfClay, vec3(0.28, 0.48, 0.095), smoothstep(0.4, 0.95, control.a));
    albedo = turfClay * (0.92 + 0.16 * nFine.y);
    terrainWorldNormal = normalize(nW + vec3(nFine.r - 0.5, 0.0, nFine.g - 0.5) * nearFade * 0.115);
    terrainRoughness = 0.86;
    terrainOcclusion = mix(1.0, terrainOcclusion, 0.55);
  }
  #endif
  diffuseColor.rgb = albedo * mix(0.72, 1.0, min(1.0, terrainOcclusion));
}
`;

const FRAGMENT_NORMAL = /* glsl */ `
normal = normalize((viewMatrix * vec4(terrainWorldNormal, 0.0)).xyz);
`;

const FRAGMENT_LIGHTS_END = /* glsl */ `
reflectedLight.indirectDiffuse *= terrainOcclusion;
#ifdef PAPER_GROUND
// Dead matte card: no specular, no reflections. Where the hill shades itself the key leaks the world's warm amber
// (the shadow map's leak is patched into lights_fragment_begin, see paperLeakLights).
reflectedLight.directDiffuse *= mix(PAPER_LEAK, vec3(1.0), terrainSunShade);
reflectedLight.directSpecular = vec3(0.0);
reflectedLight.indirectSpecular = vec3(0.0);
reflectedLight.indirectDiffuse *= vec3(1.06, 0.97, 0.86);
#else
reflectedLight.directDiffuse *= terrainSunShade;
reflectedLight.directSpecular *= terrainSunShade;
#endif
#ifdef PIXEL_GROUND
// No sheen: it follows the view, so its bands would slide over the ground as the camera moves.
reflectedLight.directSpecular = vec3(0.0);
reflectedLight.indirectSpecular = vec3(0.0);
#endif
`;

/**
 * Shared uniforms for every terrain level of detail.
 * @param {object} options
 * @param {THREE.Texture} options.control  RGBA8 at grid resolution.
 * @param {THREE.Texture} options.noise    Tiling RGBA noise.
 * @param {THREE.Texture} options.sunShade Coarse R8 sun shadow.
 */
export function createTerrainUniforms({ control, noise, sunShade, grid, mountain, rainforest = false, grassBank = null }) {
  return {
    uControl: { value: control },
    uNoise: { value: noise },
    uSunShade: { value: sunShade },
    // Texel centres sit on grid nodes: uv = (node + 0.5) / size.
    uControlScale: { value: 1 / (grid.cell * grid.size) },
    uControlBias: { value: 0.5 / grid.size },
    uCell: { value: grid.cell },
    uHalf: { value: grid.half },
    uSnowLine: { value: mountain.snowLine },
    uTreeLine: { value: mountain.treeLine },
    uWaterLevel: { value: mountain.waterLevel },
    uRainforest: { value: rainforest ? 1 : 0 },
    uValleyFloor: { value: mountain.valleyFloor },
    uSunShadeStrength: { value: 0.8 },
    uGrassBank: { value: new THREE.Vector4(grassBank?.x ?? 0, grassBank?.z ?? 0, grassBank?.radius ?? 0, 0) },
  };
}

/**
 * Paper shadows leak the world's colour (papercraft law 3, look.md section 2): in shadow the key is not cut to zero
 * but multiplied by a warm amber leak, irradiance = key * mix(leak, 1, lit). Patches the shadow-casting directional
 * lights of a MeshStandardMaterial fragment shader (call from onBeforeCompile, after any other replacements) and
 * defines PAPER_LEAK. Leak: the brief's shadow tint #8a6a3a (linear), a third stronger. Left unpatched if three's chunk ever changes shape.
 */
export function paperLeakLights(fragmentShader, leak = '0.34, 0.19, 0.056') {
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  const shadowed = /directLight\.color \*= \( directLight\.visible && receiveShadow \) \? (getShadow\( directionalShadowMap\[ i \][^;]*\)) : 1\.0;/;
  const leaky = shadowed.test(chunk)
    ? chunk.replace(shadowed, 'directLight.color *= ( directLight.visible && receiveShadow ) ? mix( PAPER_LEAK, vec3( 1.0 ), $1 ) : vec3( 1.0 );')
    : chunk;
  return fragmentShader
    .replace('#include <common>', `#include <common>\nconst vec3 PAPER_LEAK = vec3( ${leak} );`)
    .replace('#include <lights_fragment_begin>', leaky);
}

/** One material per level of detail: they share a program and differ only in three uniforms. */
export function createTerrainMaterial(shared, { heightMap, lodStep, skirtDepth }) {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  if(shared.uCutRock)material.defines={APEX_CUTS:1};
  if(shared.uYardGravel)material.defines={HOLLOW_YARDS:1,...(shared.uCavePortalA?{HOLLOW_PORTALS:1}:{})};
  if (shared.uPaperFibre) material.defines = { PAPER_GROUND: 1 };
  if (shared.uPixelGround) material.defines = { PIXEL_GROUND: 1 };
  if (shared.uRegolith) material.defines = { LUNAR_GROUND: 1 };
  if (shared.uClayGround) material.defines = { CLAY_GROUND: 1 };
  const own = {
    uHeightMap: { value: heightMap },
    uLodStep: { value: lodStep },
    uSkirtDepth: { value: skirtDepth },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <beginnormal_vertex>', VERTEX_NORMAL)
      .replace('#include <begin_vertex>', VERTEX_BEGIN);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <map_fragment>', FRAGMENT_COLOR)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = terrainRoughness;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAGMENT_NORMAL}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${FRAGMENT_LIGHTS_END}`);
    if (shared.uPaperFibre) shader.fragmentShader = paperLeakLights(shader.fragmentShader);
    // Bloodmoon Crimson: the sun in thirds, as the toon pieces step it (same mean brightness, so the ground keeps its tones).
    if (shared.uPixelGround) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>',
      THREE.ShaderChunk.lights_physical_pars_fragment.replace('vec3 irradiance = dotNL * directLight.color;',
        'vec3 irradiance = floor( dotNL * 3.0 + 0.5 ) / 3.0 * directLight.color;'));
  };
  material.customProgramCacheKey = () => 'slop-terrain-v8';
  material.userData.terrainUniforms = own;
  if (shared.uClayGround) softenHeadlights(material);
  return material;
}

// Each octave reuses the same lattice and interpolation weights across every row
// and column. Wrap the final interval back to the first sample for a seamless tile.
function addNoiseOctave(field, size, lattice, period, amplitude) {
  const left = new Uint16Array(size);
  const right = new Uint16Array(size);
  const weight = new Float64Array(size);
  for (let i = 0; i < size; i += 1) {
    const coord = (i / size) * period;
    left[i] = Math.floor(coord);
    right[i] = (left[i] + 1) % period;
    const t = coord - left[i];
    weight[i] = t * t * (3 - 2 * t);
  }
  for (let y = 0; y < size; y += 1) {
    const rowA = left[y] * period;
    const rowB = right[y] * period;
    const v = weight[y];
    for (let x = 0; x < size; x += 1) {
      const u = weight[x];
      const a = lattice[rowA + left[x]];
      const b = lattice[rowA + right[x]];
      const c = lattice[rowB + left[x]];
      const d = lattice[rowB + right[x]];
      field[y * size + x] += (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * amplitude;
    }
  }
}

/** 256x256 RGBA texture of tiling fractal value noise, one independent pattern per channel. */
export function createNoiseTexture(seed = 7) {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  // Hash each lattice point once per octave. Keep full precision until the final byte conversion.
  const field = new Float64Array(size * size);
  for (let channel = 0; channel < 4; channel += 1) {
    field.fill(0);
    for (let octave = 0; octave < 5; octave += 1) {
      const period = 4 << octave;
      const salt = channel * 13 + octave;
      const lattice = new Float64Array(period * period);
      for (let y = 0; y < period; y += 1) {
        for (let x = 0; x < period; x += 1) {
          let h = (seed + salt * 7919) ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
          h = Math.imul(h ^ (h >>> 13), 1274126177);
          lattice[y * period + x] = ((h ^ (h >>> 16)) >>> 0) / 4294967295;
        }
      }
      addNoiseOctave(field, size, lattice, period, 0.5 ** (octave + 1));
    }
    for (let i = 0; i < field.length; i += 1) {
      // Stretch the contrast: the raw sum clusters around the middle.
      const stretched = Math.min(1, Math.max(0, (field[i] / 0.96875 - 0.5) * 1.7 + 0.5));
      data[i * 4 + channel] = Math.round(stretched * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/**
 * 512x512 tileable paper stock for Paper Vale (one quiet fibre, papercraft look.md section 2), as a DataTexture so
 * it builds without a canvas. r: fine tooth, g: soft cloud, b: short straight-ish strands around 0.5 (lighter and
 * darker), a: mid-scale mottle. All channels centre on 0.5; the shaders use them as small +- multipliers.
 */
export function createPaperFibreTexture(seed = 11) {
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  let state = (seed * 2654435761) >>> 0 || 1;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  const periodicNoise = (periods) => {
    const field = new Float32Array(size * size);
    let total = 0;
    periods.forEach((period, octave) => {
      const lattice = new Float32Array(period * period);
      for (let i = 0; i < lattice.length; i += 1) lattice[i] = random();
      const amplitude = 1 / (octave + 1);
      total += amplitude;
      addNoiseOctave(field, size, lattice, period, amplitude);
    });
    for (let i = 0; i < field.length; i += 1) field[i] /= total;
    return field;
  };
  const tooth = periodicNoise([128, 256]);
  const cloud = periodicNoise([4, 8, 16]);
  const mottle = periodicNoise([12, 24, 48]);

  // Strands: short, nearly straight, 1-1.5 px wide, mostly a little lighter than the stock, some darker.
  const strands = new Float32Array(size * size);
  for (let n = 0; n < 2600; n += 1) {
    const x0 = random() * size;
    const y0 = random() * size;
    const angle = random() * Math.PI * 2;
    const bend = (random() - 0.5) * 0.08;
    const length = 5 + random() * random() * 22;
    const strength = (random() < 0.72 ? 1 : -0.8) * (0.18 + random() * 0.22);
    let x = x0;
    let y = y0;
    let heading = angle;
    for (let t = 0; t < length; t += 0.5) {
      heading += bend * 0.5;
      x += Math.cos(heading) * 0.5;
      y += Math.sin(heading) * 0.5;
      const fade = Math.sin((t / length) * Math.PI);
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const fx = x - ix;
      const fy = y - iy;
      const splat = (px, py, w) => {
        const i = (((py % size) + size) % size) * size + (((px % size) + size) % size);
        strands[i] += strength * fade * w * 0.5;
      };
      splat(ix, iy, (1 - fx) * (1 - fy));
      splat(ix + 1, iy, fx * (1 - fy));
      splat(ix, iy + 1, (1 - fx) * fy);
      splat(ix + 1, iy + 1, fx * fy);
    }
  }
  const byte = (value) => Math.max(0, Math.min(255, Math.round(value * 255)));
  for (let i = 0; i < size * size; i += 1) {
    data[i * 4] = byte((tooth[i] - 0.5) * 2.2 + 0.5);
    data[i * 4 + 1] = byte((cloud[i] - 0.5) * 2.0 + 0.5);
    data[i * 4 + 2] = byte(0.5 + Math.max(-0.5, Math.min(0.5, strands[i])));
    data[i * 4 + 3] = byte((mottle[i] - 0.5) * 2.0 + 0.5);
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
