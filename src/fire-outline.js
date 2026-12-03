import * as THREE from 'three';
import { damp } from './motion.js';

export function createFireOutline(renderer) {
  const mask = new THREE.WebGLRenderTarget(1, 1);
  const maskScene = new THREE.Scene();
  const maskMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const overlay = new THREE.Scene();
  const screenCamera = new THREE.Camera();
  const uniforms = {
    mask: { value: mask.texture },
    pixel: { value: new THREE.Vector2() },
    time: { value: 0 },
    intensity: { value: 0 },
  };
  const surface = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    vertexShader: `
      varying vec2 uvScreen;
      void main() {
        uvScreen = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D mask;
      uniform vec2 pixel;
      uniform float time;
      uniform float intensity;
      varying vec2 uvScreen;

      float sampleMask(vec2 offset) {
        return texture2D(mask, uvScreen + offset * pixel).r;
      }

      float spread(float r) {
        vec2 d = vec2(r, 0.0);
        vec2 k = vec2(r * 0.707);
        float cardinal = max(max(sampleMask(d.xy), sampleMask(-d.xy)),
                             max(sampleMask(d.yx), sampleMask(-d.yx)));
        float diagonal = max(max(sampleMask(k), sampleMask(-k)),
                             max(sampleMask(vec2(k.x, -k.y)), sampleMask(vec2(-k.x, k.y))));
        return max(cardinal, diagonal);
      }

      void main() {
        if (intensity <= 0.002) discard;
        float interior = sampleMask(vec2(0.0));
        if (interior > 0.98) discard;
        float glow = spread(3.2) * 0.26 + spread(6.0) * 0.1;
        float core = spread(1.55);
        vec2 p = uvScreen / pixel;
        float flicker = 0.5 + 0.5 * sin(p.x * 0.32 + sin(p.y * 0.25 - time * 6.0) - time * 8.0);
        float lift = (1.6 + 5.2 * flicker) * (0.45 + 0.55 * intensity);
        float curl = sin(p.y * 0.36 - time * 10.0) * 1.6;
        float flame = max(sampleMask(vec2(curl, -lift)), sampleMask(vec2(curl * 0.5, -lift * 0.6)));
        flame *= 0.25 + 0.45 * flicker;
        float alpha = max(core * 0.98, max(glow, flame)) * (1.0 - interior) * intensity;
        if (alpha < 0.01) discard;
        vec3 color = mix(vec3(1.0, 0.22, 0.015), vec3(1.0, 0.82, 0.36), core * 0.85);
        gl_FragColor = vec4(color, alpha);
      }
    `,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), surface);
  quad.frustumCulled = false;
  overlay.add(quad);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let activePart = null;
  let renderedPart = null;
  let meshes = [];
  let started = 0;
  let intensity = 0;

  function mountPart(object) {
    renderedPart = object;
    maskScene.clear();
    meshes = [];
    object?.traverse((source) => {
      if (!source.isMesh) return;
      const mesh = new THREE.Mesh(source.geometry, maskMaterial);
      mesh.matrixAutoUpdate = false;
      maskScene.add(mesh);
      meshes.push({ source, mesh });
    });
  }

  return {
    get animated() {
      const target = activePart ? 1 : 0;
      const fading = Math.abs(target - intensity) > 0.004;
      if (fading) return true;
      return activePart !== null && !reducedMotion.matches;
    },
    resize(width, height) {
      mask.setSize(width, height);
      uniforms.pixel.value.set(1 / width, 1 / height);
    },
    select(object) {
      if (activePart === object) return;
      activePart = object;
      if (object) {
        if (renderedPart !== object) {
          started = performance.now();
          mountPart(object);
          // 切换到新零件时从低亮度顺滑燃起，避免硬闪。
          intensity = Math.min(intensity, 0.18);
        }
      }
    },
    render(camera, now, dt = 1 / 60) {
      const target = activePart ? 1 : 0;
      const speed = target > intensity ? 18 : 13;
      intensity = damp(intensity, target, reducedMotion.matches ? 26 : speed, dt);
      if (Math.abs(target - intensity) <= 0.004) intensity = target;
      uniforms.intensity.value = intensity;

      if (!activePart && intensity <= 0.004) {
        if (renderedPart) mountPart(null);
        return;
      }
      if (!renderedPart) return;

      for (const { source, mesh } of meshes) {
        mesh.matrix.copy(source.matrixWorld);
        mesh.matrixWorldNeedsUpdate = true;
      }
      uniforms.time.value = reducedMotion.matches ? 0 : (now - started) / 1000;
      renderer.setRenderTarget(mask);
      renderer.render(maskScene, camera);
      renderer.setRenderTarget(null);
      renderer.autoClear = false;
      try {
        renderer.render(overlay, screenCamera);
      } finally {
        renderer.autoClear = true;
      }
    },
  };
}
