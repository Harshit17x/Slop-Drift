import * as THREE from 'three';

// Keep both beams and their reach, compressing only the brightest part of
// the light on matte clay. Account for the shallow angle across the road.
const softSpots = THREE.ShaderChunk.lights_fragment_begin.replace(
  /getSpotLightInfo\([^;]+;/,
  '$&\n directLight.color /= 1.0 + max3(directLight.color) * (0.045 + saturate(dot(geometryNormal, directLight.direction))) / 1.8;',
);

export function softenHeadlights(material) {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', softSpots);
  };
  material.customProgramCacheKey = () => key + '-clay-spots';
  return material;
}
