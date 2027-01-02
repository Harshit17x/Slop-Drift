import { PerspectiveCamera, Vector4 } from 'three';

const viewport = new Vector4();
const scissor = new Vector4();

// Draw before the main view clears the canvas. A separate render target would
// compile a second set of world shaders (linear output without tone mapping).
export function renderInset(renderer, scene, camera, frame = null, primeShadows = false) {
  if (renderer.getRenderTarget()) return false;
  const { width, height } = frame?.image ?? { width: 96, height: 64 };
  if (renderer.domElement.width < width || renderer.domElement.height < height) return false;
  const ratio = renderer.getPixelRatio();
  renderer.getViewport(viewport);
  renderer.getScissor(scissor);
  const test = renderer.getScissorTest();
  const { autoUpdate, needsUpdate } = renderer.shadowMap;
  try {
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = primeShadows;
    renderer.setViewport(0, 0, width / ratio, height / ratio);
    renderer.setScissor(0, 0, width / ratio, height / ratio);
    renderer.setScissorTest(true);
    renderer.render(scene, camera);
    if (frame) renderer.copyFramebufferToTexture(frame);
    return true;
  } finally {
    renderer.setViewport(viewport);
    renderer.setScissor(scissor);
    renderer.setScissorTest(test);
    renderer.shadowMap.autoUpdate = autoUpdate;
    renderer.shadowMap.needsUpdate = needsUpdate;
  }
}

// compileAsync doesn't upload geometry, glove morph targets or dashboard textures.
// Draw just the selected interior once, with the race lighting, before driving.
const WARM_LAYER = 6;
export function warmCockpit(renderer, scene, cockpit) {
  if (!cockpit || cockpit.warmed || cockpit.visible) return;
  const camera = new PerspectiveCamera(72, 1.5, 0.05, 8);
  camera.layers.set(WARM_LAYER);
  cockpit.localToWorld(camera.position.set(0, 0.8, 1.6));
  cockpit.getWorldQuaternion(camera.quaternion);
  const marked = [];
  function include(node) {
    if (node.layers.isEnabled(WARM_LAYER)) return;
    node.layers.enable(WARM_LAYER);
    marked.push(node);
  }
  try {
    // Before the first main frame a comparison sampler has no depth texture.
    // Allocate it once on the cockpit layer. Mirrors can reuse it thereafter.
    let primeShadows = false;
    scene.traverseVisible(node => {
      if (!node.isLight) return;
      include(node);
      if (renderer.shadowMap.enabled && node.castShadow && !node.shadow?.map) primeShadows = true;
    });
    cockpit.visible = true;
    if (cockpit.rearView) cockpit.rearView.screen.material = cockpit.rearView.feed;
    cockpit.traverseVisible(node => { if (node.isMesh) include(node); });
    cockpit.warmed = renderInset(renderer, scene, camera, null, primeShadows);
  } catch (error) {
    console.warn('Cockpit preloading unavailable', error);
  } finally {
    cockpit.rearView?.reset();
    cockpit.visible = false;
    for (const node of marked) node.layers.disable(WARM_LAYER);
  }
}
