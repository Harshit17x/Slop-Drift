import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/**
 * A GLTFLoader that can read the game's GLBs: they are meshopt-compressed (tools/compress_glb.mjs),
 * which a loader without the decoder rejects. Use this instead of `new GLTFLoader()`.
 */
export function createGLTFLoader() {
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
}
