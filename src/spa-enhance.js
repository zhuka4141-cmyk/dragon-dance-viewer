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

/** 供车漆、玻璃与金属反射使用的低分辨率户外环境。 */
export function createOutdoorEnvironment({ skyTop, skyHorizon, skyGround, sunlight, light }) {
  const width = 128;
  const height = 64;
  const pixels = new Uint16Array(width * height * 4);
  const zenith = new THREE.Color(skyTop);
  const horizon = new THREE.Color(skyHorizon);
  const ground = new THREE.Color(skyGround).multiplyScalar(0.37);
  const whiteCloud = new THREE.Color(0xe7e7e1);
  const sun = new THREE.Color(sunlight);
  const direction = new THREE.Vector3(...light).normalize();
  const color = new THREE.Color();
  const highlight = new THREE.Color();
  const toHalf = THREE.DataUtils.toHalfFloat;

  for (let j = 0; j < height; j++) {
    const altitude = ((j + 0.5) / height - 0.5) * Math.PI;
    const y = Math.sin(altitude);
    const radius = Math.cos(altitude);
    for (let i = 0; i < width; i++) {
      const azimuth = ((i + 0.5) / width - 0.5) * Math.PI * 2;
      const x = radius * Math.cos(azimuth);
      const z = radius * Math.sin(azimuth);
      const sunlight = Math.max(0, x * direction.x + y * direction.y + z * direction.z);
      if (y < 0) {
        color.copy(ground).lerp(horizon, Math.exp(y * 16) * 0.91);
      } else {
        const clouds = Math.max(0, Math.sin(x * 8 + z * 4) * Math.sin(z * 6 + y * 7) - 0.16) * Math.min(1, y * 5);
        color.copy(horizon).lerp(zenith, Math.sqrt(y)).lerp(whiteCloud, clouds * 0.78);
        color.add(highlight.copy(sun).multiplyScalar(sunlight ** 20 * 0.22 + sunlight ** 120 * 1.5));
      }
      const offset = (j * width + i) * 4;
      pixels[offset] = toHalf(color.r);
      pixels[offset + 1] = toHalf(color.g);
      pixels[offset + 2] = toHalf(color.b);
      pixels[offset + 3] = toHalf(1);
    }
  }

  const texture = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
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
    landscape: { value: 0 },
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
      uniform float landscape;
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

      float cloudField(vec2 p) {
        mat2 turn = mat2(0.84, -0.54, 0.54, 0.84);
        float shape = noise(p) * 0.57;
        p = turn * p * 2.07 + 6.3;
        shape += noise(p) * 0.26;
        p = turn * p * 2.05 + 4.8;
        return shape + noise(p) * 0.11 + noise(p * 2.1 + 8.4) * 0.06;
      }

      void main() {
        vec3 dir = normalize(vDir);
        float h = dir.y;
        vec3 sky = h >= 0.0
          ? mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.55))
          : mix(horizonColor, groundColor, pow(clamp(-h, 0.0, 1.0), 0.45));

        float sunAmt = max(dot(dir, normalize(sunDir)), 0.0);
        if (landscape > 0.5) {
          vec3 day = mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.52));
          float horizon = exp(-max(0.0, h) * 6.0);
          day += sunColor * pow(sunAmt, 12.0) * (0.07 + horizon * 0.12);
          vec2 wind = vec2(time * 0.012, time * 0.004);
          vec2 uv = dir.xz / (max(0.0, h) + 0.19) * 2.45 + wind;
          float shape = cloudField(uv);
          float cover = smoothstep(0.485, 0.645, shape) * smoothstep(0.003, 0.115, h) * cloudIntensity;
          float lightEdge = clamp((shape - cloudField(uv + sunDir.xz * 0.14)) * 4.5 + 0.67, 0.24, 1.0);
          vec3 shade = mix(vec3(0.40, 0.49, 0.62), vec3(1.22, 1.17, 1.09), lightEdge);
          day = mix(day, shade + sunColor * pow(sunAmt, 14.0) * 0.2, cover);
          day += sunColor * (pow(sunAmt, 95.0) * 0.38 + smoothstep(0.9989, 0.9997, sunAmt) * 3.6) * (1.0 - cover * 0.85);
          day = mix(mix(groundColor, horizonColor, exp(min(0.0, h) * 10.0)), day, smoothstep(-0.05, 0.015, h));
          gl_FragColor = vec4(day, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          return;
        }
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
