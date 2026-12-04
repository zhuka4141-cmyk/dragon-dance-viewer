import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * 舞火龍夜间香火辉光后处理管线：EffectComposer + RenderPass + 半分辨率 UnrealBloomPass + OutputPass。
 */
export function createBloom(renderer, scene, camera) {
  const sizeVec = new THREE.Vector2();
  renderer.getSize(sizeVec);
  let lastW = Math.max(1, sizeVec.x);
  let lastH = Math.max(1, sizeVec.y);
  let lastDpr = renderer.getPixelRatio();

  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(lastDpr);
  composer.setSize(lastW, lastH);

  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(1, Math.floor(lastW * 0.5)), Math.max(1, Math.floor(lastH * 0.5))),
    0.85,
    0.6,
    0.78,
  );
  const outputPass = new OutputPass();

  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);

  function render() {
    renderer.getSize(sizeVec);
    const w = Math.max(1, sizeVec.x);
    const h = Math.max(1, sizeVec.y);
    const dpr = renderer.getPixelRatio();
    if (w !== lastW || h !== lastH || dpr !== lastDpr) {
      lastW = w;
      lastH = h;
      lastDpr = dpr;
      composer.setPixelRatio(dpr);
      composer.setSize(w, h);
      bloomPass.resolution.set(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
    }
    composer.render();
  }

  function dispose() {
    bloomPass.dispose?.();
    outputPass.dispose?.();
    composer.dispose?.();
  }

  return { render, dispose };
}
