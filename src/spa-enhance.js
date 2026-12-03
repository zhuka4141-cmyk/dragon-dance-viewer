import * as THREE from 'three';

/** 生成用于 LED 信号灯的径向柔光光晕纹理。 */
let cachedGlowTexture = null;
export function getLampGlowTexture() {
  if (cachedGlowTexture || typeof document === 'undefined') return cachedGlowTexture;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255, 255, 255, 1)');
  g.addColorStop(0.22, 'rgba(255, 195, 160, 0.92)');
  g.addColorStop(0.55, 'rgba(255, 64, 32, 0.36)');
  g.addColorStop(1, 'rgba(255, 32, 16, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  cachedGlowTexture = new THREE.CanvasTexture(canvas);
  cachedGlowTexture.colorSpace = THREE.SRGBColorSpace;
  return cachedGlowTexture;
}

/** 创建可按场景动态渐变的高性能大气散射天空穹顶（含太阳光晕与柔和流云）。 */
export function createSkyDome() {
  const uniforms = {
    topColor: { value: new THREE.Color(0x5282b8) },
    horizonColor: { value: new THREE.Color(0xc8dae6) },
    groundColor: { value: new THREE.Color(0x59666e) },
    sunDir: { value: new THREE.Vector3(-0.4, 0.72, 0.38).normalize() },
    sunColor: { value: new THREE.Color(0xfff1d2) },
    cloudIntensity: { value: 0.45 },
    time: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 groundColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform float cloudIntensity;
      uniform float time;
      varying vec3 vDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        vec3 dir = normalize(vDir);
        float h = dir.y;
        vec3 sky = h >= 0.0
          ? mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.55))
          : mix(horizonColor, groundColor, pow(clamp(-h, 0.0, 1.0), 0.45));

        float sunAmt = max(dot(dir, normalize(sunDir)), 0.0);
        sky += sunColor * (pow(sunAmt, 8.0) * 0.14 + pow(sunAmt, 96.0) * 0.5 + smoothstep(0.9992, 0.99985, sunAmt) * 1.0);

        if (h > 0.02 && cloudIntensity > 0.01) {
          vec2 uv = dir.xz / (h + 0.18) * 1.45 + vec2(time * 0.003, time * 0.0014);
          float c = noise(uv) * 0.65 + noise(uv * 2.15 + 3.7) * 0.35;
          float cloud = smoothstep(0.55, 0.84, c) * smoothstep(0.02, 0.24, h) * cloudIntensity;
          vec3 cloudCol = mix(vec3(0.93, 0.96, 0.99), sunColor, pow(sunAmt, 3.0) * 0.35);
          sky = mix(sky, cloudCol, cloud);
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(240, 24, 16), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  return { mesh, uniforms };
}
