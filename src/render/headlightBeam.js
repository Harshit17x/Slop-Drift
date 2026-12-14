import * as THREE from 'three';

export const LOW = Object.freeze({ intensity: 3500, distance: 110, angle: 32, penumbra: 0.78, drop: 0.75, reach: 34, spread: 1.3, lens: 1.25 });
export const HIGH = Object.freeze({ intensity: 10500, distance: 240, angle: 21, penumbra: 0.66, drop: 0.15, reach: 70, spread: 0.25, lens: 1.85 });

// The two driving lights have distinct ranges. Leave brake, reverse and scenery spots alone.
// Work in view space, relative to the beam axis, so the cutoff follows the car up a hill.
const BEAM = /* glsl */ `
  if ( directLight.visible && ( spotLight.distance == ${LOW.distance}.0 || spotLight.distance == ${HIGH.distance}.0 ) ) {
    bool dipped = spotLight.distance == ${LOW.distance}.0;
    float elevation = dot( spotLight.direction - directLight.direction, viewMatrix[ 1 ].xyz );
    float cutoff = dipped ? 1.0 - smoothstep( 0.005, 0.047, elevation )
                          : 1.0 - smoothstep( 0.07, 0.26, elevation );
    // Compress the overlapping hotspots before the BRDF and bloom. Keep distant light
    // and lamp colour, with some headroom for grazing reflections on wet asphalt.
    float incidence = saturate( dot( geometryNormal, directLight.direction ) );
    // Use the on-axis peak so compression preserves the soft edges of each beam.
    vec3 delta = geometryPosition - spotLight.position;
    float dist2 = dot( delta, delta );
    float peak = max3( spotLight.color ) * ( 0.075 + incidence ) / max( dist2, 0.01 );
    float nearFade = smoothstep( 0.36, 14.0, dist2 );
    directLight.color *= cutoff * nearFade / ( 1.0 + peak / ( dipped ? 2.3 : 3.0 ) );
  }
`;

export function shapeHeadlightBeams(fragment) {
  // Paper and clay may have expanded the lighting chunk already.
  return fragment.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin)
    // Three unrolls the spot loop. A uniform branch around each complete light saves the
    // cost of the inactive beams (and brake/reverse spots) without changing the program.
    .replace(/(getSpotLightInfo\([^;]+;)([\s\S]*?RE_Direct\s*\([^;]+;)/,
      `if ( max3( spotLight.color ) > 0.0 ) {\n$1\n${BEAM}\n$2\n}`);
}
