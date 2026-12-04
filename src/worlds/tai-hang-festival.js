import * as THREE from 'three';
import { buildPath, chaikin, doubleSpiral } from '../festival-path.js';
import { createFestivalAudio } from '../festival-audio.js';

const DRAGON_LENGTH = 67;
const BODY_RINGS = 240;
const RING_SEGS = 12;
const SECTION_COUNT = 31;
const BODY_INCENSE = 9000;
const HEAD_INCENSE = 1500;
const TAIL_INCENSE = 500;
const PEARL_INCENSE = 250;
const SMOKE_COUNT = 700;
const SPARK_COUNT = 400;
const IGNITE_DURATION = 7.0;
const COIL_HOLD_DURATION = 6.0;

function makeRng(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createStrawTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const rng = makeRng(4207);

  ctx.fillStyle = '#5e3b1e';
  ctx.fillRect(0, 0, 256, 256);

  const tones = ['#c99e52', '#a87836', '#dfc074', '#7f5327', '#94632c'];
  for (let i = 0; i < 650; i++) {
    ctx.strokeStyle = tones[Math.floor(rng() * tones.length)];
    ctx.lineWidth = 1 + rng() * 2.2;
    const x = rng() * 256;
    const y = rng() * 256;
    const len = 14 + rng() * 28;
    const ang = (rng() - 0.5) * 0.45;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  // 纵横麻绳纹理
  ctx.strokeStyle = 'rgba(34, 20, 12, 0.42)';
  ctx.lineWidth = 3;
  for (let x = 16; x < 256; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 2);
  tex.needsUpdate = true;
  return tex;
}

function createMoonTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 12, 128, 128, 124);
  g.addColorStop(0, '#fff9e6');
  g.addColorStop(0.68, '#f5e6ba');
  g.addColorStop(0.84, 'rgba(240, 218, 165, 0.55)');
  g.addColorStop(1, 'rgba(240, 218, 165, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // 月海暗斑质感
  ctx.save();
  ctx.beginPath();
  ctx.arc(128, 128, 86, 0, Math.PI * 2);
  ctx.clip();
  const rng = makeRng(1997);
  for (let i = 0; i < 24; i++) {
    ctx.fillStyle = `rgba(175, 152, 112, ${0.06 + rng() * 0.1})`;
    ctx.beginPath();
    ctx.arc(55 + rng() * 146, 55 + rng() * 146, 8 + rng() * 24, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSoftGlowTexture(inner, mid, outer) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, inner);
  g.addColorStop(0.45, mid);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 创建带闪烁与点亮门控的香火发光点着色器材质。 */
function createIncenseShaderMaterial(scale) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: scale },
      uProj: { value: 600 },
    },
    vertexShader: `
      attribute float aSize;
      attribute float aPhase;
      attribute float aLit;
      uniform float uScale;
      uniform float uProj;
      varying float vPhase;
      varying float vLit;
      void main() {
        vPhase = aPhase;
        vLit = aLit;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float dist = max(0.025, -mvPosition.z);
        gl_PointSize = clamp(aSize * uScale * uProj / dist, 0.0, 26.0) * step(0.01, aLit);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying float vPhase;
      varying float vLit;
      void main() {
        if (vLit <= 0.01) discard;
        vec2 c = gl_PointCoord - vec2(0.5);
        float d = length(c) * 2.0;
        if (d > 1.0) discard;
        float flicker = 0.75 + 0.25 * sin(uTime * (6.0 + 5.0 * vPhase) + 20.0 * vPhase);
        float core = exp(-d * d * 5.2);
        float halo = pow(1.0 - d, 1.8) * 0.65;
        vec3 hot = mix(vec3(1.15, 0.34, 0.06), vec3(2.9, 1.95, 0.95), core);
        float alpha = (core + halo) * vLit * flicker;
        gl_FragColor = vec4(hot * vLit * flicker, clamp(alpha, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    toneMapped: false,
  });
}

/** 创建每粒子独立大小与渐变的烟雾/火星点着色器材质（正确处理 1:24 场景缩放）。 */
function createParticleShaderMaterial({ scale, additive = false, isSpark = false }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uScale: { value: scale },
      uProj: { value: 600 },
    },
    vertexShader: `
      attribute float aSize;
      attribute float aAlpha;
      uniform float uScale;
      uniform float uProj;
      varying float vAlpha;
      void main() {
        vAlpha = aAlpha;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float dist = max(0.04, -mvPosition.z);
        gl_PointSize = clamp(aSize * uScale * uProj / dist, 0.0, ${isSpark ? '18.0' : '96.0'}) * step(0.005, aAlpha);
      }
    `,
    fragmentShader: isSpark
      ? `
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.005) discard;
          vec2 c = gl_PointCoord - vec2(0.5);
          float d = length(c) * 2.0;
          if (d > 1.0) discard;
          float core = exp(-d * d * 4.5);
          vec3 col = mix(vec3(1.0, 0.36, 0.05), vec3(2.6, 1.8, 0.7), core);
          gl_FragColor = vec4(col * vAlpha, core * vAlpha);
        }
      `
      : `
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.005) discard;
          vec2 c = gl_PointCoord - vec2(0.5);
          float d = length(c) * 2.0;
          if (d > 1.0) discard;
          float soft = pow(1.0 - d, 2.1);
          gl_FragColor = vec4(vec3(0.48, 0.42, 0.38), soft * vAlpha);
        }
      `,
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    fog: !isSpark,
    toneMapped: !isSpark,
  });
}

/** 构造具有白衫红腰带分区的躯干几何（vertexColors 与 instanceColor 兼容乘法染色）。 */
function makeTorsoGeometry() {
  const top = new THREE.BoxGeometry(0.36, 0.36, 0.22);
  top.translate(0, 0.36, 0);
  const sash = new THREE.BoxGeometry(0.37, 0.14, 0.23);
  sash.translate(0, 0.12, 0);
  const waist = new THREE.BoxGeometry(0.34, 0.14, 0.21);
  waist.translate(0, 0, 0);

  const parts = [
    { geo: top, color: [1, 1, 1] },
    { geo: sash, color: [0.85, 0.16, 0.14] },
    { geo: waist, color: [0.24, 0.26, 0.3] },
  ];
  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];
  let offset = 0;

  for (const { geo, color } of parts) {
    const pos = geo.attributes.position;
    const norm = geo.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      colors.push(color[0], color[1], color[2]);
    }
    if (geo.index) {
      for (const idx of geo.index.array) indices.push(idx + offset);
    }
    offset += pos.count;
    geo.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  merged.setIndex(indices);
  return merged;
}

/** 生成静态构件（龙头/龙尾/龙珠）上的插香骨架与高光香火粒子组。 */
function createStaticIncenseBundle(count, sampler, shaderMat, rng) {
  const linePos = new Float32Array(count * 6);
  const ptPos = new Float32Array(count * 3);
  const ptSize = new Float32Array(count);
  const ptPhase = new Float32Array(count);
  const ptLit = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const { bx, by, bz, dx, dy, dz } = sampler(i, rng);
    const len = 0.20 + rng() * 0.14;
    const tx = bx + dx * len;
    const ty = by + dy * len;
    const tz = bz + dz * len;
    linePos[i * 6] = bx;
    linePos[i * 6 + 1] = by;
    linePos[i * 6 + 2] = bz;
    linePos[i * 6 + 3] = tx;
    linePos[i * 6 + 4] = ty;
    linePos[i * 6 + 5] = tz;

    ptPos[i * 3] = tx;
    ptPos[i * 3 + 1] = ty;
    ptPos[i * 3 + 2] = tz;
    ptSize[i] = 0.24 + rng() * 0.18;
    ptPhase[i] = rng();
    ptLit[i] = 1;
  }

  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
  const lines = new THREE.LineSegments(
    lineGeo,
    new THREE.LineBasicMaterial({ color: 0x5c2212, transparent: true, opacity: 0.78 }),
  );

  const ptGeo = new THREE.BufferGeometry();
  ptGeo.setAttribute('position', new THREE.BufferAttribute(ptPos, 3));
  ptGeo.setAttribute('aSize', new THREE.BufferAttribute(ptSize, 1));
  ptGeo.setAttribute('aPhase', new THREE.BufferAttribute(ptPhase, 1));
  const litAttr = new THREE.BufferAttribute(ptLit, 1);
  ptGeo.setAttribute('aLit', litAttr);

  const points = new THREE.Points(ptGeo, shaderMat);
  points.frustumCulled = false;

  const group = new THREE.Group();
  group.add(lines, points);

  return {
    group,
    setLit(val) {
      ptLit.fill(val);
      litAttr.needsUpdate = true;
    },
  };
}

/** 创建大坑舞火龍节庆完整三维体验组。 */
export function createFireDragonFestival({ layout, materials }) {
  const { FESTIVAL, TAI_HANG_SCALE } = layout;
  const scale = 1 / TAI_HANG_SCALE;
  const rng = makeRng(202609);

  const root = new THREE.Group();
  root.name = 'Tai Hang Fire Dragon Festival';
  root.visible = false;

  const audio = createFestivalAudio();

  // 1. 构造巡游与「打龍餅」双螺旋闭环路线
  const smoothPre = chaikin(FESTIVAL.preSpiralWaypoints, 2, false);
  const spiralRes = doubleSpiral(FESTIVAL.spiral);
  const smoothPost = chaikin([[30, 60.5], ...FESTIVAL.postSpiralWaypoints], 2, false);
  const allPoints = [...smoothPre, ...spiralRes.points, ...smoothPost.slice(1)];
  const holdIndex = smoothPre.length + spiralRes.holdIndex;
  const path = buildPath(allPoints, { closed: true, holdIndex });

  // 2. 材质与公共贴图
  const strawTex = createStrawTexture();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xc28a46,
    map: strawTex,
    roughness: 0.88,
    metalness: 0.04,
  });
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0x3a2416, roughness: 0.9 });
  const redClothMat = new THREE.MeshStandardMaterial({ color: 0xb5241c, roughness: 0.72 });
  const hornMat = new THREE.MeshStandardMaterial({ color: 0xd6a64d, roughness: 0.52, metalness: 0.15 });
  const toothMat = new THREE.MeshStandardMaterial({ color: 0xf5efe0, roughness: 0.4 });
  const eyeGlowMat = new THREE.MeshBasicMaterial({ color: 0xffd24c, toneMapped: false });
  const incenseMat = createIncenseShaderMaterial(scale);

  // 3. 龙身动态网格（240 环 x 12 顶点）
  const ringStride = RING_SEGS + 1;
  const vertCount = (BODY_RINGS + 1) * ringStride;
  const bodyPositions = new Float32Array(vertCount * 3);
  const bodyNormals = new Float32Array(vertCount * 3);
  const bodyUvs = new Float32Array(vertCount * 2);
  const bodyIndices = [];
  for (let i = 0; i <= BODY_RINGS; i++) {
    const u = i / BODY_RINGS;
    for (let j = 0; j <= RING_SEGS; j++) {
      const idx = i * ringStride + j;
      bodyUvs[idx * 2] = u;
      bodyUvs[idx * 2 + 1] = j / RING_SEGS;
      if (i < BODY_RINGS && j < RING_SEGS) {
        const a = idx;
        const b = (i + 1) * ringStride + j;
        const c = (i + 1) * ringStride + j + 1;
        const d = idx + 1;
        bodyIndices.push(a, b, d, b, c, d);
      }
    }
  }
  const bodyGeo = new THREE.BufferGeometry();
  const bodyPosAttr = new THREE.BufferAttribute(bodyPositions, 3);
  const bodyNormAttr = new THREE.BufferAttribute(bodyNormals, 3);
  bodyGeo.setAttribute('position', bodyPosAttr);
  bodyGeo.setAttribute('normal', bodyNormAttr);
  bodyGeo.setAttribute('uv', new THREE.BufferAttribute(bodyUvs, 2));
  bodyGeo.setIndex(bodyIndices);

  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.frustumCulled = false;
  bodyMesh.castShadow = true;
  root.add(bodyMesh);

  // 31 节深色麻绳捆扎环
  const knotGeo = new THREE.TorusGeometry(0.335, 0.036, 6, 14);
  const knotInst = new THREE.InstancedMesh(knotGeo, ropeMat, SECTION_COUNT);
  knotInst.frustumCulled = false;
  root.add(knotInst);

  // 4. 龙头精细建模（局部 +Z 朝前）
  const headGroup = new THREE.Group();
  root.add(headGroup);

  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.45, 16, 12), bodyMat);
  skull.scale.set(1.06, 0.92, 1.52);
  skull.position.set(0, 0.08, -0.05);
  headGroup.add(skull);

  const snout = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.37, 0.72, 12), bodyMat);
  snout.rotation.x = Math.PI / 2;
  snout.scale.set(1.1, 1.0, 0.72);
  snout.position.set(0, 0.06, 0.62);
  headGroup.add(snout);

  for (const side of [-1, 1]) {
    const nostril = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), redClothMat);
    nostril.position.set(side * 0.14, 0.18, 0.92);
    headGroup.add(nostril);

    const eyeSocket = new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 10), hornMat);
    eyeSocket.position.set(side * 0.34, 0.24, 0.28);
    headGroup.add(eyeSocket);

    const eyeOrb = new THREE.Mesh(new THREE.SphereGeometry(0.082, 10, 10), eyeGlowMat);
    eyeOrb.position.set(side * 0.38, 0.25, 0.32);
    headGroup.add(eyeOrb);

    // 分叉金棕龙角
    const hornBase = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.062, 0.78, 8), hornMat);
    hornBase.position.set(side * 0.28, 0.56, -0.22);
    hornBase.rotation.set(-0.55, 0, -side * 0.36);
    headGroup.add(hornBase);

    const hornFork = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.036, 0.42, 6), hornMat);
    hornFork.position.set(side * 0.42, 0.76, -0.34);
    hornFork.rotation.set(-0.2, 0, -side * 0.72);
    headGroup.add(hornFork);

    // 龙须（曲线管道）
    const whiskerCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.22, 0.04, 0.85),
      new THREE.Vector3(side * 0.56, 0.26, 0.78),
      new THREE.Vector3(side * 0.72, 0.05, 0.35),
      new THREE.Vector3(side * 0.58, -0.28, -0.15),
    ]);
    const whisker = new THREE.Mesh(new THREE.TubeGeometry(whiskerCurve, 10, 0.022, 5, false), hornMat);
    headGroup.add(whisker);

    // 龙头抬杆
    const headPole = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 2.5, 6), ropeMat);
    headPole.position.set(side * 0.38, -0.9, 0.15);
    headPole.rotation.z = side * 0.12;
    headGroup.add(headPole);
  }

  // 头顶红色火焰背鳍冠
  for (let i = 0; i < 6; i++) {
    const fin = new THREE.Mesh(new THREE.ConeGeometry(0.09 - i * 0.008, 0.32 - i * 0.02, 6), redClothMat);
    fin.position.set(0, 0.44 - i * 0.02, 0.18 - i * 0.16);
    fin.rotation.x = -0.45;
    headGroup.add(fin);
  }

  // 活动下颌、红舌与白獠牙
  const jawGroup = new THREE.Group();
  jawGroup.position.set(0, -0.12, 0.15);
  headGroup.add(jawGroup);

  const lowerJaw = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.72), bodyMat);
  lowerJaw.position.set(0, -0.06, 0.34);
  jawGroup.add(lowerJaw);

  const tongue = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.05, 0.48), redClothMat);
  tongue.position.set(0, 0.02, 0.36);
  jawGroup.add(tongue);

  for (let t = 0; t < 4; t++) {
    for (const side of [-1, 1]) {
      const upperFang = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.12, 5), toothMat);
      upperFang.position.set(side * (0.14 - t * 0.015), -0.06, 0.36 + t * 0.13);
      upperFang.rotation.x = Math.PI;
      headGroup.add(upperFang);

      const lowerFang = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.1, 5), toothMat);
      lowerFang.position.set(side * (0.13 - t * 0.015), 0.03, 0.25 + t * 0.12);
      jawGroup.add(lowerFang);
    }
  }

  const headIncense = createStaticIncenseBundle(
    HEAD_INCENSE,
    (i, r) => {
      const phi = (r() - 0.5) * Math.PI * 1.45;
      const z = -0.55 + r() * 1.45;
      const rad = z > 0.35 ? 0.32 : 0.44;
      const bx = Math.sin(phi) * rad;
      const by = Math.cos(phi) * rad * 0.85 + 0.06;
      const dx = Math.sin(phi) * 0.85 + (r() - 0.5) * 0.25;
      const dy = Math.cos(phi) * 0.85 + 0.15;
      const dz = (z > 0.35 ? 0.35 : -0.1) + (r() - 0.5) * 0.25;
      const l = Math.hypot(dx, dy, dz) || 1;
      return { bx, by, bz: z, dx: dx / l, dy: dy / l, dz: dz / l };
    },
    incenseMat,
    rng,
  );
  headGroup.add(headIncense.group);

  // 5. 龙尾与尾扇
  const tailGroup = new THREE.Group();
  root.add(tailGroup);
  const tailCone = new THREE.Mesh(new THREE.ConeGeometry(0.18, 1.35, 10), bodyMat);
  tailCone.rotation.x = -Math.PI / 2 - 0.28;
  tailCone.position.set(0, 0.24, -0.55);
  tailGroup.add(tailCone);
  for (let i = -2; i <= 2; i++) {
    const fan = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.72, 6), i % 2 === 0 ? hornMat : redClothMat);
    fan.position.set(i * 0.07, 0.56, -1.12);
    fan.rotation.x = -1.25;
    fan.rotation.z = -i * 0.18;
    tailGroup.add(fan);
  }
  const tailIncense = createStaticIncenseBundle(
    TAIL_INCENSE,
    (_i, r) => {
      const ang = (r() - 0.5) * Math.PI * 1.3;
      const u = r();
      const bz = -u * 1.15;
      const by = u * 0.42;
      const rad = 0.15 * (1 - u * 0.6);
      const bx = Math.sin(ang) * rad;
      const dx = Math.sin(ang) * 0.8;
      const dy = Math.cos(ang) * 0.8 + 0.3;
      const dz = -0.35;
      const l = Math.hypot(dx, dy, dz) || 1;
      return { bx, by: by + Math.cos(ang) * rad, bz, dx: dx / l, dy: dy / l, dz: dz / l };
    },
    incenseMat,
    rng,
  );
  tailGroup.add(tailIncense.group);

  // 6. 两颗龙珠（插满香火的沙田柚）
  const pearls = [0, 1].map((idx) => {
    const g = new THREE.Group();
    const pomelo = new THREE.Mesh(new THREE.SphereGeometry(0.35, 14, 12), bodyMat);
    g.add(pomelo);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 2.05, 6), ropeMat);
    pole.position.y = -1.15;
    g.add(pole);
    const bundle = createStaticIncenseBundle(
      PEARL_INCENSE,
      (_i, r) => {
        const theta = r() * Math.PI * 2;
        const cosP = r() * 1.75 - 0.75; // 避开正底杆口
        const sinP = Math.sqrt(Math.max(0, 1 - cosP * cosP));
        const dx = Math.cos(theta) * sinP;
        const dy = cosP;
        const dz = Math.sin(theta) * sinP;
        return { bx: dx * 0.34, by: dy * 0.34, bz: dz * 0.34, dx, dy, dz };
      },
      incenseMat,
      rng,
    );
    g.add(bundle.group);
    root.add(g);
    return { group: g, bundle, phaseOffset: idx * Math.PI };
  });

  // 7. 龙身 9,000 枝长寿香预分配数据
  const bodyStickMeta = Array.from({ length: BODY_INCENSE }, () => {
    const sRaw = rng();
    const ringPosF = sRaw * BODY_RINGS;
    const rIdx = Math.min(BODY_RINGS - 1, Math.floor(ringPosF));
    const rFrac = ringPosF - rIdx;
    // 跳过正底部的 0.3π 楔形区域以免刺入抬杆手头顶
    const phi = (0.15 * Math.PI) + rng() * (1.7 * Math.PI) - Math.PI * 0.5;
    const len = 0.22 + rng() * 0.11;
    const tilt = (rng() - 0.5) * 0.26;
    return { sRaw, rIdx, rFrac, cosPhi: Math.cos(phi), sinPhi: Math.sin(phi), len, tilt };
  });

  const bodyLinePos = new Float32Array(BODY_INCENSE * 6);
  const bodyPtPos = new Float32Array(BODY_INCENSE * 3);
  const bodyPtSize = new Float32Array(BODY_INCENSE);
  const bodyPtPhase = new Float32Array(BODY_INCENSE);
  const bodyPtLit = new Float32Array(BODY_INCENSE);
  for (let i = 0; i < BODY_INCENSE; i++) {
    bodyPtSize[i] = 0.23 + rng() * 0.16;
    bodyPtPhase[i] = rng();
  }
  const bodyLineGeo = new THREE.BufferGeometry();
  const bodyLineAttr = new THREE.BufferAttribute(bodyLinePos, 3);
  bodyLineGeo.setAttribute('position', bodyLineAttr);
  const bodyLineObj = new THREE.LineSegments(
    bodyLineGeo,
    new THREE.LineBasicMaterial({ color: 0x5c2212, transparent: true, opacity: 0.72 }),
  );
  bodyLineObj.frustumCulled = false;
  root.add(bodyLineObj);

  const bodyPtGeo = new THREE.BufferGeometry();
  const bodyPtPosAttr = new THREE.BufferAttribute(bodyPtPos, 3);
  const bodyPtLitAttr = new THREE.BufferAttribute(bodyPtLit, 1);
  bodyPtGeo.setAttribute('position', bodyPtPosAttr);
  bodyPtGeo.setAttribute('aSize', new THREE.BufferAttribute(bodyPtSize, 1));
  bodyPtGeo.setAttribute('aPhase', new THREE.BufferAttribute(bodyPtPhase, 1));
  bodyPtGeo.setAttribute('aLit', bodyPtLitAttr);
  const bodyPtObj = new THREE.Points(bodyPtGeo, incenseMat);
  bodyPtObj.frustumCulled = false;
  root.add(bodyPtObj);

  // 8. 烟雾（700 粒子）与火星（400 粒子）
  const smokeMat = createParticleShaderMaterial({ scale, additive: false, isSpark: false });
  const smokePos = new Float32Array(SMOKE_COUNT * 3);
  const smokeVel = new Float32Array(SMOKE_COUNT * 3);
  const smokeLife = new Float32Array(SMOKE_COUNT);
  const smokeMaxLife = new Float32Array(SMOKE_COUNT);
  const smokeSize = new Float32Array(SMOKE_COUNT);
  const smokeAlpha = new Float32Array(SMOKE_COUNT);
  const smokeGeo = new THREE.BufferGeometry();
  const smokePosAttr = new THREE.BufferAttribute(smokePos, 3);
  const smokeSizeAttr = new THREE.BufferAttribute(smokeSize, 1);
  const smokeAlphaAttr = new THREE.BufferAttribute(smokeAlpha, 1);
  smokeGeo.setAttribute('position', smokePosAttr);
  smokeGeo.setAttribute('aSize', smokeSizeAttr);
  smokeGeo.setAttribute('aAlpha', smokeAlphaAttr);
  const smokePoints = new THREE.Points(smokeGeo, smokeMat);
  smokePoints.frustumCulled = false;
  root.add(smokePoints);

  const sparkMat = createParticleShaderMaterial({ scale, additive: true, isSpark: true });
  const sparkPos = new Float32Array(SPARK_COUNT * 3);
  const sparkVel = new Float32Array(SPARK_COUNT * 3);
  const sparkLife = new Float32Array(SPARK_COUNT);
  const sparkMaxLife = new Float32Array(SPARK_COUNT);
  const sparkSize = new Float32Array(SPARK_COUNT);
  const sparkAlpha = new Float32Array(SPARK_COUNT);
  const sparkGeo = new THREE.BufferGeometry();
  const sparkPosAttr = new THREE.BufferAttribute(sparkPos, 3);
  const sparkSizeAttr = new THREE.BufferAttribute(sparkSize, 1);
  const sparkAlphaAttr = new THREE.BufferAttribute(sparkAlpha, 1);
  sparkGeo.setAttribute('position', sparkPosAttr);
  sparkGeo.setAttribute('aSize', sparkSizeAttr);
  sparkGeo.setAttribute('aAlpha', sparkAlphaAttr);
  const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
  sparkPoints.frustumCulled = false;
  root.add(sparkPoints);

  let smokeCursor = 0;
  let sparkCursor = 0;
  function emitSmoke(x, y, z) {
    const i = smokeCursor % SMOKE_COUNT;
    smokeCursor++;
    smokePos[i * 3] = x + (rng() - 0.5) * 0.4;
    smokePos[i * 3 + 1] = y + 0.25;
    smokePos[i * 3 + 2] = z + (rng() - 0.5) * 0.4;
    smokeVel[i * 3] = 0.28 + rng() * 0.22; // 微风向 +X 飘移
    smokeVel[i * 3 + 1] = 0.36 + rng() * 0.24;
    smokeVel[i * 3 + 2] = (rng() - 0.5) * 0.18;
    const ttl = 4.0 + rng() * 2.0;
    smokeLife[i] = ttl;
    smokeMaxLife[i] = ttl;
    smokeSize[i] = 0.35;
    smokeAlpha[i] = 0.01;
  }

  function emitSpark(x, y, z, burst = false) {
    const i = sparkCursor % SPARK_COUNT;
    sparkCursor++;
    sparkPos[i * 3] = x + (rng() - 0.5) * 0.5;
    sparkPos[i * 3 + 1] = y + (rng() - 0.2) * 0.4;
    sparkPos[i * 3 + 2] = z + (rng() - 0.5) * 0.5;
    const spd = burst ? 2.4 + rng() * 3.8 : 0.9 + rng() * 1.5;
    const ang = rng() * Math.PI * 2;
    sparkVel[i * 3] = Math.cos(ang) * spd * 0.7;
    sparkVel[i * 3 + 1] = (burst ? 1.8 : 0.8) + rng() * 2.6;
    sparkVel[i * 3 + 2] = Math.sin(ang) * spd * 0.7;
    const ttl = 0.7 + rng() * 0.85;
    sparkLife[i] = ttl;
    sparkMaxLife[i] = ttl;
    sparkSize[i] = burst ? 0.34 : 0.25;
    sparkAlpha[i] = 1;
  }

  // 9. 沿龙身分布 5 盏暖橙 PointLight（distance 使用场景单位）
  const fireLights = Array.from({ length: 5 }, () => {
    const pt = new THREE.PointLight(0xff7a2a, 0, 0.65, 2);
    root.add(pt);
    return pt;
  });

  // 10. 表演者 + 360 位观众共享 6 套 InstancedMesh
  const HEAD_PERFORMERS = 3;
  const BODY_BEARERS = SECTION_COUNT; // 31
  const TAIL_PERFORMERS = 1;
  const PEARL_BEARERS = 2;
  const CHILD_LANTERNS = 12;
  const DRUM_CREW = 6;
  const PARADE_CAST = HEAD_PERFORMERS + BODY_BEARERS + TAIL_PERFORMERS + PEARL_BEARERS + CHILD_LANTERNS + DRUM_CREW;
  const AUDIENCE_COUNT = 360;
  const TOTAL_PEOPLE = PARADE_CAST + AUDIENCE_COUNT;

  const personTorsoMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
  const personSkinMat = new THREE.MeshStandardMaterial({ color: 0xdfb18d, roughness: 0.75 });
  const personDarkMat = new THREE.MeshStandardMaterial({ color: 0x22262c, roughness: 0.85 });
  const personWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.8 });

  const torsoGeo = makeTorsoGeometry();
  const headGeo = new THREE.SphereGeometry(0.13, 8, 8);
  const legGeo = new THREE.BoxGeometry(0.13, 0.62, 0.14);
  legGeo.translate(0, -0.31, 0);
  const armGeo = new THREE.BoxGeometry(0.11, 0.52, 0.12);
  armGeo.translate(0, -0.22, 0);

  const torsoInst = new THREE.InstancedMesh(torsoGeo, personTorsoMat, TOTAL_PEOPLE);
  const headInst = new THREE.InstancedMesh(headGeo, personSkinMat, TOTAL_PEOPLE);
  const legLInst = new THREE.InstancedMesh(legGeo, personDarkMat, TOTAL_PEOPLE);
  const legRInst = new THREE.InstancedMesh(legGeo, personDarkMat, TOTAL_PEOPLE);
  const armLInst = new THREE.InstancedMesh(armGeo, personWhiteMat, TOTAL_PEOPLE);
  const armRInst = new THREE.InstancedMesh(armGeo, personWhiteMat, TOTAL_PEOPLE);
  for (const im of [torsoInst, headInst, legLInst, legRInst, armLInst, armRInst]) {
    im.frustumCulled = false;
    root.add(im);
  }

  // 舞龙竹杆（31 根连向龙腹）
  const poleGeo = new THREE.CylinderGeometry(0.025, 0.028, 1, 6);
  const bodyPoleInst = new THREE.InstancedMesh(poleGeo, ropeMat, BODY_BEARERS);
  bodyPoleInst.frustumCulled = false;
  root.add(bodyPoleInst);

  // 小童手提发光粉红莲花灯
  const lotusGeo = new THREE.OctahedronGeometry(0.18, 0);
  const lotusMat = new THREE.MeshBasicMaterial({ color: 0xff7eb8, toneMapped: false });
  const lotusInst = new THREE.InstancedMesh(lotusGeo, lotusMat, CHILD_LANTERNS);
  lotusInst.frustumCulled = false;
  root.add(lotusInst);

  // 红木鼓车（龙尾后方 6 m）
  const drumCart = new THREE.Group();
  const cartBed = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.28, 2.2), new THREE.MeshStandardMaterial({ color: 0x3b2316, roughness: 0.8 }));
  cartBed.position.y = 0.42;
  drumCart.add(cartBed);
  const bigDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.85, 16), redClothMat);
  bigDrum.rotation.z = Math.PI / 2;
  bigDrum.position.set(0, 1.05, 0);
  drumCart.add(bigDrum);
  const cartLamp = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffb84a, toneMapped: false }));
  cartLamp.position.set(0, 1.75, 0.85);
  drumCart.add(cartLamp);
  root.add(drumCart);

  // 预先分布 360 位观众并计算站位、朝向、铁马护栏及亮屏手机
  const audienceData = [];
  const phoneHolders = [];
  const barrierTransforms = [];
  const audienceColors = [0xd8dad6, 0x3c4c5c, 0x9c3834, 0x4b5c49, 0xc8a468, 0x2f343b, 0xc47e5c];
  const bands = FESTIVAL.audienceBands;
  for (let i = 0; i < AUDIENCE_COUNT; i++) {
    const band = bands[i % bands.length];
    const t = rng();
    const row = rng() > 0.55 ? 0.65 : 0;
    const x = THREE.MathUtils.lerp(band.x0, band.x1, t) - band.nx * row + (rng() - 0.5) * 0.25;
    const z = THREE.MathUtils.lerp(band.z0, band.z1, t) - band.nz * row + (rng() - 0.5) * 0.25;
    const yaw = Math.atan2(band.nx, band.nz) + (rng() - 0.5) * 0.32;
    const personScale = 0.92 + rng() * 0.16;
    const color = new THREE.Color(audienceColors[Math.floor(rng() * audienceColors.length)]);
    const hasPhone = rng() < 0.2;
    audienceData.push({ x, z, yaw, personScale, phase: rng() * Math.PI * 2, hasPhone });
    torsoInst.setColorAt(PARADE_CAST + i, color);
    armLInst.setColorAt(PARADE_CAST + i, color);
    armRInst.setColorAt(PARADE_CAST + i, color);
    if (hasPhone) phoneHolders.push(i);
  }
  const whiteTint = new THREE.Color(0xffffff);
  const childTint = new THREE.Color(0xffe2ea);
  const crewTint = new THREE.Color(0xe63b2e);
  for (let i = 0; i < PARADE_CAST; i++) {
    const c = i >= PARADE_CAST - DRUM_CREW ? crewTint : i >= PARADE_CAST - DRUM_CREW - CHILD_LANTERNS ? childTint : whiteTint;
    torsoInst.setColorAt(i, c);
    armLInst.setColorAt(i, whiteTint);
    armRInst.setColorAt(i, whiteTint);
  }
  torsoInst.instanceColor.needsUpdate = true;
  armLInst.instanceColor.needsUpdate = true;
  armRInst.instanceColor.needsUpdate = true;

  // 手机屏幕发光 InstancedMesh
  const phoneGeo = new THREE.BoxGeometry(0.08, 0.14, 0.02);
  const phoneMat = new THREE.MeshBasicMaterial({ color: 0xcfe8ff, toneMapped: false });
  const phoneInst = new THREE.InstancedMesh(phoneGeo, phoneMat, Math.max(1, phoneHolders.length));
  phoneInst.frustumCulled = false;
  root.add(phoneInst);

  // 沿路缘布置铁马护栏
  const barrierM = new THREE.Matrix4();
  const barrierQ = new THREE.Quaternion();
  const barrierPos = new THREE.Vector3();
  const barrierScale = new THREE.Vector3(1, 1, 1);
  for (const band of bands) {
    const len = Math.hypot(band.x1 - band.x0, band.z1 - band.z0);
    const count = Math.max(1, Math.floor(len / 2.2));
    const yaw = Math.atan2(band.nx, band.nz);
    barrierQ.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    for (let k = 0; k < count; k++) {
      const t = (k + 0.5) / count;
      const bx = THREE.MathUtils.lerp(band.x0, band.x1, t) + band.nx * band.barrierOffset;
      const bz = THREE.MathUtils.lerp(band.z0, band.z1, t) + band.nz * band.barrierOffset;
      barrierPos.set(bx, 0.56, bz);
      barrierM.compose(barrierPos, barrierQ, barrierScale);
      barrierTransforms.push(barrierM.clone());
    }
  }
  const barrierGeo = new THREE.BoxGeometry(1.9, 0.96, 0.08);
  const barrierInst = new THREE.InstancedMesh(
    barrierGeo,
    new THREE.MeshStandardMaterial({ color: 0x9aa2a8, metalness: 0.65, roughness: 0.4 }),
    Math.max(1, barrierTransforms.length),
  );
  barrierTransforms.forEach((m, i) => barrierInst.setMatrixAt(i, m));
  barrierInst.instanceMatrix.needsUpdate = true;
  root.add(barrierInst);

  // 11. 跨街传统红灯笼串、路灯暖光晕与夜空满月
  const lanternCoords = [];
  const wireMat = new THREE.LineBasicMaterial({ color: 0x1a1a1d });
  for (const span of FESTIVAL.lanternSpans) {
    const pts = [];
    const spanLen = Math.hypot(span.x1 - span.x0, span.z1 - span.z0);
    const segs = 12;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const sag = Math.sin(u * Math.PI) * 0.55;
      pts.push(new THREE.Vector3(THREE.MathUtils.lerp(span.x0, span.x1, u), span.y - sag, THREE.MathUtils.lerp(span.z0, span.z1, u)));
    }
    const wireGeo = new THREE.BufferGeometry().setFromPoints(pts);
    root.add(new THREE.Line(wireGeo, wireMat));

    const lCount = Math.max(2, Math.floor(spanLen / 2.0));
    for (let j = 1; j < lCount; j++) {
      const u = j / lCount;
      const sag = Math.sin(u * Math.PI) * 0.55;
      lanternCoords.push({
        x: THREE.MathUtils.lerp(span.x0, span.x1, u),
        y: span.y - sag - 0.24,
        z: THREE.MathUtils.lerp(span.z0, span.z1, u),
        isOrange: (j + Math.round(span.z0)) % 3 === 0,
      });
    }
  }
  const lanternGeo = new THREE.SphereGeometry(0.24, 10, 8);
  lanternGeo.scale(0.95, 1.25, 0.95);
  const lanternMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const lanternInst = new THREE.InstancedMesh(lanternGeo, lanternMat, Math.max(1, lanternCoords.length));
  const lDummy = new THREE.Object3D();
  const cRed = new THREE.Color(0xff381e);
  const cOrange = new THREE.Color(0xff9b2a);
  lanternCoords.forEach((l, i) => {
    lDummy.position.set(l.x, l.y, l.z);
    lDummy.updateMatrix();
    lanternInst.setMatrixAt(i, lDummy.matrix);
    lanternInst.setColorAt(i, l.isOrange ? cOrange : cRed);
  });
  lanternInst.instanceMatrix.needsUpdate = true;
  if (lanternInst.instanceColor) lanternInst.instanceColor.needsUpdate = true;
  root.add(lanternInst);

  // 路灯暖色光晕
  const lampGlowTex = createSoftGlowTexture('rgba(255, 224, 160, 0.95)', 'rgba(255, 158, 66, 0.32)', 'rgba(255, 120, 30, 0)');
  if (lampGlowTex) {
    const spriteMat = new THREE.SpriteMaterial({
      map: lampGlowTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const allLamps = [
      { x: -4.31, z: -15.80, angle: Math.PI / 2 },
      { x: 4.89, z: -4.48, angle: -Math.PI / 2 },
      { x: 4.88, z: 12.26, angle: -Math.PI / 2 },
      ...FESTIVAL.lampPoles,
    ];
    for (const lp of allLamps) {
      const sp = new THREE.Sprite(spriteMat);
      sp.position.set(lp.x + Math.sin(lp.angle) * 0.9, 5.45, lp.z + Math.cos(lp.angle) * 0.9);
      sp.scale.set(2.4, 2.4, 1);
      root.add(sp);
    }
  }

  // 夜空满月（位于 root 外世界空间相对相机方向，但挂在 root 上按反向 24 倍距离定位！）
  const moonTex = createMoonTexture();
  const moonMat = new THREE.SpriteMaterial({
    map: moonTex,
    transparent: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const moonSprite = new THREE.Sprite(moonMat);
  const moonScale = 16 * TAI_HANG_SCALE;
  moonSprite.scale.set(moonScale, moonScale, 1);
  root.add(moonSprite);

  // 12. 帧状态缓存与零分配矩阵辅助对象
  const ringCenters = Array.from({ length: BODY_RINGS + 1 }, () => new THREE.Vector3());
  const ringTans = Array.from({ length: BODY_RINGS + 1 }, () => new THREE.Vector3());
  const ringRights = Array.from({ length: BODY_RINGS + 1 }, () => new THREE.Vector3());
  const ringUps = Array.from({ length: BODY_RINGS + 1 }, () => new THREE.Vector3());
  const UP_VEC = new THREE.Vector3(0, 1, 0);
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpS = new THREE.Vector3();
  const focusLocal = new THREE.Vector3();
  const obsWorld = new THREE.Vector3();
  const camLocal = new THREE.Vector3();
  const moonDir = new THREE.Vector3(-0.4, 0.35, -0.85).normalize();

  let active = false;
  let stagePhase = 'ignite'; // 'ignite' | 'parade' | 'coilHold'
  let timer = 0;
  let totalTime = 0;
  let dHead = 0;
  let prevDHead = 0;
  let stepDist = 0;
  let igniteFront = -2;
  let holdCooldown = 0;
  let smokeTimer = 0;
  let sparkTimer = 0;
  let stageLabel = '蓮花宮前 · 點睛起龍';

  // 辅助放置一名表演者或观众到 InstancedMesh 中
  const pMat = new THREE.Matrix4();
  const pPos = new THREE.Vector3();
  const pQuat = new THREE.Quaternion();
  const pScale = new THREE.Vector3();
  const pSubQ = new THREE.Quaternion();
  const X_AXIS = new THREE.Vector3(1, 0, 0);
  const Y_AXIS = new THREE.Vector3(0, 1, 0);
  const Z_AXIS = new THREE.Vector3(0, 0, 1);

  function setPersonPose(idx, x, z, yaw, stridePhase, armMode, scaleP = 1) {
    pQuat.setFromAxisAngle(Y_AXIS, yaw);
    pScale.setScalar(scaleP);

    // 躯干 & 头
    pPos.set(x, 0.92 * scaleP, z);
    pMat.compose(pPos, pQuat, pScale);
    torsoInst.setMatrixAt(idx, pMat);

    pPos.set(x, 1.56 * scaleP, z);
    pMat.compose(pPos, pQuat, pScale);
    headInst.setMatrixAt(idx, pMat);

    // 双腿跨步摆动
    const legSwing = Math.sin(stridePhase) * 0.45;
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? -1 : 1;
      const offX = Math.cos(yaw) * 0.1 * sign * scaleP;
      const offZ = -Math.sin(yaw) * 0.1 * sign * scaleP;
      pSubQ.setFromAxisAngle(X_AXIS, side === 0 ? legSwing : -legSwing);
      pSubQ.premultiply(pQuat);
      pPos.set(x + offX, 0.68 * scaleP, z + offZ);
      pMat.compose(pPos, pSubQ, pScale);
      (side === 0 ? legLInst : legRInst).setMatrixAt(idx, pMat);
    }

    // 双臂姿态：'holdPole' 上举 | 'cheer' 挥手欢呼 | 'idle' 自然垂下 | 'lantern' 右手提灯
    const armSwing = Math.sin(stridePhase) * 0.25;
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? -1 : 1;
      const offX = Math.cos(yaw) * 0.24 * sign * scaleP;
      const offZ = -Math.sin(yaw) * 0.24 * sign * scaleP;
      if (armMode === 'holdPole') {
        pSubQ.setFromAxisAngle(X_AXIS, -2.55);
      } else if (armMode === 'cheer' && side === 1) {
        pSubQ.setFromAxisAngle(X_AXIS, -2.4 + Math.sin(totalTime * 9 + idx) * 0.35);
      } else if (armMode === 'lantern' && side === 1) {
        pSubQ.setFromAxisAngle(X_AXIS, -1.05);
      } else {
        pSubQ.setFromAxisAngle(X_AXIS, side === 0 ? -armSwing : armSwing);
      }
      pSubQ.premultiply(pQuat);
      pPos.set(x + offX, 1.36 * scaleP, z + offZ);
      pMat.compose(pPos, pSubQ, pScale);
      (side === 0 ? armLInst : armRInst).setMatrixAt(idx, pMat);
    }
  }

  function resolveStageLabel(hx, hz) {
    if (stagePhase === 'ignite') return '蓮花宮前 · 點睛起龍';
    const cur = path.sample(dHead);
    if (stagePhase === 'coilHold' || cur.calm > 0.45) return '銅鑼灣道 · 打龍餅';
    if (hx > 45 && hz > -45 && hz < 45) return '浣紗街巡遊';
    if (hx > -10 && hx < 10 && hz > -48 && hz < 48) return '書館街 · 火龍文化館前';
    if (hz <= -45) return '蓮花街巡遊';
    return '大坑火龍巡遊';
  }

  function resetTimeline() {
    stagePhase = 'ignite';
    timer = 0;
    totalTime = 0;
    dHead = 0;
    prevDHead = 0;
    stepDist = 0;
    igniteFront = -2;
    holdCooldown = 0;
    smokeLife.fill(0);
    smokeAlpha.fill(0);
    sparkLife.fill(0);
    sparkAlpha.fill(0);
    headIncense.setLit(0);
    tailIncense.setLit(0);
    pearls.forEach((p) => p.bundle.setLit(0));
    const s0 = path.sample(0);
    focusLocal.set(s0.x, 2.35, s0.z);
    stageLabel = '蓮花宮前 · 點睛起龍';
  }

  function update(dt, camera, renderer) {
    if (!active) return;
    const safeDt = Math.min(0.05, Math.max(0, dt));
    totalTime += safeDt;
    timer += safeDt;
    if (holdCooldown > 0) holdCooldown -= safeDt;

    // 同步着色器像素投影系数
    const fovRad = (camera.fov * Math.PI) / 180;
    const bufH = renderer ? renderer.domElement.height : 800;
    const proj = bufH / (2 * Math.tan(fovRad * 0.5));
    incenseMat.uniforms.uTime.value = totalTime;
    incenseMat.uniforms.uProj.value = proj;
    smokeMat.uniforms.uProj.value = proj;
    sparkMat.uniforms.uProj.value = proj;

    // 满月跟随相机偏移，高悬大坑夜空
    root.worldToLocal(camLocal.copy(camera.position));
    moonSprite.position.copy(camLocal).addScaledVector(moonDir, 120 * TAI_HANG_SCALE);

    // 推进阶段与龙头弧长
    const headSampleNow = path.sample(dHead);
    let currentSpeed = 0;
    let headLiftFactor = 0;

    if (stagePhase === 'ignite') {
      igniteFront = -2 + (timer / IGNITE_DURATION) * 72;
      const frac = Math.min(1, timer / IGNITE_DURATION);
      audio.setIntensity(0.32 + frac * 0.35);
      if (timer >= IGNITE_DURATION) {
        stagePhase = 'parade';
        timer = 0;
        igniteFront = 999;
      }
    } else if (stagePhase === 'parade') {
      igniteFront = 999;
      const waveSpeed = 2.0 + 0.5 * Math.sin((totalTime * Math.PI * 2) / 8);
      currentSpeed = THREE.MathUtils.lerp(waveSpeed, 1.2, Math.min(1, headSampleNow.calm));
      prevDHead = dHead;
      dHead = (dHead + currentSpeed * safeDt) % path.length;
      stepDist += currentSpeed * safeDt;
      audio.setIntensity(0.55 + headSampleNow.calm * 0.2);

      if (
        path.holdDistance != null &&
        holdCooldown <= 0 &&
        prevDHead < path.holdDistance &&
        dHead >= path.holdDistance
      ) {
        stagePhase = 'coilHold';
        timer = 0;
        holdCooldown = 25;
        audio.setIntensity(1.0);
        audio.cheer();
        for (let b = 0; b < 300; b++) {
          emitSpark(headSampleNow.x, 3.8, headSampleNow.z, true);
        }
      }
    } else if (stagePhase === 'coilHold') {
      igniteFront = 999;
      const u = timer / COIL_HOLD_DURATION;
      headLiftFactor = Math.sin(Math.min(1, u) * Math.PI);
      audio.setIntensity(1.0);
      if (timer >= COIL_HOLD_DURATION) {
        stagePhase = 'parade';
        timer = 0;
      }
    }

    // 1. 计算 241 个龙身断面位置、切线、标架与 9,000 枝香火
    for (let i = 0; i <= BODY_RINGS; i++) {
      const s = i / BODY_RINGS;
      const smp = path.sample(dHead - s * DRAGON_LENGTH);
      const waveAmp = 1 - 0.7 * smp.calm;
      const swayAmp = 1 - 0.8 * smp.calm;
      const lift = s < 0.14 ? headLiftFactor * 1.6 * Math.cos((s / 0.14) * Math.PI * 0.5) : 0;
      const y = 2.35 + 0.45 * Math.sin(2 * Math.PI * 0.55 * totalTime - 6.0 * s) * waveAmp + lift;
      const sway = 0.55 * Math.sin(2 * Math.PI * 0.35 * totalTime - 4.2 * s) * swayAmp;
      const rx = -smp.tz;
      const rz = smp.tx;
      ringCenters[i].set(smp.x + rx * sway, y, smp.z + rz * sway);
    }

    for (let i = 0; i <= BODY_RINGS; i++) {
      const prev = ringCenters[Math.max(0, i - 1)];
      const next = ringCenters[Math.min(BODY_RINGS, i + 1)];
      const T = ringTans[i].subVectors(next, prev).normalize();
      // 注意路径从头 (i=0) 到尾 (i=240)，龙前进方向为 prev - next
      T.negate();
      const R = ringRights[i].crossVectors(T, UP_VEC);
      if (R.lengthSq() < 1e-5) R.set(1, 0, 0);
      else R.normalize();
      const U = ringUps[i].crossVectors(R, T).normalize();

      const s = i / BODY_RINGS;
      let r = 0.32 * (0.94 + 0.08 * Math.sin(s * SECTION_COUNT * Math.PI * 2));
      if (s > 0.9) {
        const taper = (s - 0.9) / 0.1;
        r = THREE.MathUtils.lerp(r, 0.08, taper);
      }

      const c = ringCenters[i];
      for (let j = 0; j <= RING_SEGS; j++) {
        const phi = (j / RING_SEGS) * Math.PI * 2;
        const cp = Math.cos(phi);
        const sp = Math.sin(phi);
        const nx = R.x * cp + U.x * sp;
        const ny = R.y * cp + U.y * sp;
        const nz = R.z * cp + U.z * sp;
        const idx = i * ringStride + j;
        bodyPositions[idx * 3] = c.x + nx * r;
        bodyPositions[idx * 3 + 1] = c.y + ny * r;
        bodyPositions[idx * 3 + 2] = c.z + nz * r;
        bodyNormals[idx * 3] = nx;
        bodyNormals[idx * 3 + 1] = ny;
        bodyNormals[idx * 3 + 2] = nz;
      }
    }
    bodyPosAttr.needsUpdate = true;
    bodyNormAttr.needsUpdate = true;

    // 31 节绳结环位置更新
    for (let k = 0; k < SECTION_COUNT; k++) {
      const ringF = ((k + 1) / (SECTION_COUNT + 1)) * BODY_RINGS;
      const ri = Math.floor(ringF);
      tmpA.copy(ringCenters[ri]);
      tmpQ.setFromUnitVectors(Z_AXIS, ringTans[ri]);
      tmpS.setScalar(1);
      tmpM.compose(tmpA, tmpQ, tmpS);
      knotInst.setMatrixAt(k, tmpM);
    }
    knotInst.instanceMatrix.needsUpdate = true;

    // 龙头、龙尾、下颌与双珠定位
    const headC = ringCenters[0];
    const headTan = ringTans[0];
    headGroup.position.copy(headC);
    const headYaw = Math.atan2(headTan.x, headTan.z) + (stagePhase === 'coilHold' ? Math.sin(totalTime * 2.2) * 0.25 : 0);
    const headPitch = -0.06 - headLiftFactor * 0.5 + Math.sin(totalTime * 3.1) * 0.05;
    headGroup.rotation.set(headPitch, headYaw, Math.sin(totalTime * 2.2) * 0.06, 'YXZ');
    jawGroup.rotation.x = 0.22 + Math.sin(totalTime * 3.4) * 0.14;
    focusLocal.copy(headC);

    const tailC = ringCenters[BODY_RINGS];
    const tailTan = ringTans[BODY_RINGS];
    tailGroup.position.copy(tailC);
    tailGroup.rotation.set(0, Math.atan2(tailTan.x, tailTan.z), 0, 'YXZ');

    // 点亮门控同步
    const headLit = stagePhase === 'ignite' ? THREE.MathUtils.smoothstep(igniteFront, -1.5, 1.5) : 1;
    const tailLit = stagePhase === 'ignite' ? THREE.MathUtils.smoothstep(igniteFront, 65, 68) : 1;
    headIncense.setLit(headLit);
    tailIncense.setLit(tailLit);

    // 龙珠与持珠人
    for (let p = 0; p < pearls.length; p++) {
      const pearl = pearls[p];
      const sideSign = p === 0 ? -1 : 1;
      const leadD = dHead + 3.0 + p * 1.1;
      const pSmp = path.sample(leadD);
      const figX = Math.sin(totalTime * 2.4 + pearl.phaseOffset) * 0.85 + sideSign * 0.85;
      const figY = Math.sin(totalTime * 4.8 + pearl.phaseOffset) * 0.35;
      const px = pSmp.x + (-pSmp.tz) * figX;
      const pz = pSmp.z + pSmp.tx * figX;
      pearl.group.position.set(px, 2.55 + figY, pz);
      pearl.group.rotation.y = Math.atan2(-pSmp.tx, -pSmp.tz);
      pearl.bundle.setLit(headLit);

      // 持珠者（倒退走面向龙头）
      const bearerIdx = HEAD_PERFORMERS + BODY_BEARERS + TAIL_PERFORMERS + p;
      setPersonPose(bearerIdx, px, pz, Math.atan2(-pSmp.tx, -pSmp.tz), stepDist * (Math.PI / 1.1), 'holdPole');
    }

    // 9,000 枝龙身长寿香实时位置写入
    for (let i = 0; i < BODY_INCENSE; i++) {
      const m = bodyStickMeta[i];
      const i0 = m.rIdx;
      const i1 = i0 + 1;
      const f = m.rFrac;
      const cx = ringCenters[i0].x + (ringCenters[i1].x - ringCenters[i0].x) * f;
      const cy = ringCenters[i0].y + (ringCenters[i1].y - ringCenters[i0].y) * f;
      const cz = ringCenters[i0].z + (ringCenters[i1].z - ringCenters[i0].z) * f;

      const rx = ringRights[i0].x + (ringRights[i1].x - ringRights[i0].x) * f;
      const ry = ringRights[i0].y + (ringRights[i1].y - ringRights[i0].y) * f;
      const rz = ringRights[i0].z + (ringRights[i1].z - ringRights[i0].z) * f;

      const ux = ringUps[i0].x + (ringUps[i1].x - ringUps[i0].x) * f;
      const uy = ringUps[i0].y + (ringUps[i1].y - ringUps[i0].y) * f;
      const uz = ringUps[i0].z + (ringUps[i1].z - ringUps[i0].z) * f;

      const tx = ringTans[i0].x + (ringTans[i1].x - ringTans[i0].x) * f;
      const ty = ringTans[i0].y + (ringTans[i1].y - ringTans[i0].y) * f;
      const tz = ringTans[i0].z + (ringTans[i1].z - ringTans[i0].z) * f;

      const nx = rx * m.cosPhi + ux * m.sinPhi;
      const ny = ry * m.cosPhi + uy * m.sinPhi;
      const nz = rz * m.cosPhi + uz * m.sinPhi;

      const rad = m.sRaw > 0.9 ? THREE.MathUtils.lerp(0.32, 0.08, (m.sRaw - 0.9) / 0.1) : 0.315;
      const bx = cx + nx * rad;
      const by = cy + ny * rad;
      const bz = cz + nz * rad;

      const dx = nx + tx * m.tilt;
      const dy = ny + ty * m.tilt + 0.12;
      const dz = nz + tz * m.tilt;
      const dInv = m.len / (Math.hypot(dx, dy, dz) || 1);
      const ex = bx + dx * dInv;
      const ey = by + dy * dInv;
      const ez = bz + dz * dInv;

      bodyLinePos[i * 6] = bx;
      bodyLinePos[i * 6 + 1] = by;
      bodyLinePos[i * 6 + 2] = bz;
      bodyLinePos[i * 6 + 3] = ex;
      bodyLinePos[i * 6 + 4] = ey;
      bodyLinePos[i * 6 + 5] = ez;

      bodyPtPos[i * 3] = ex;
      bodyPtPos[i * 3 + 1] = ey;
      bodyPtPos[i * 3 + 2] = ez;

      const distAlong = m.sRaw * DRAGON_LENGTH;
      bodyPtLit[i] =
        stagePhase === 'ignite'
          ? THREE.MathUtils.smoothstep(igniteFront, distAlong - 1.5, distAlong + 1.5)
          : 1;
    }
    bodyLineAttr.needsUpdate = true;
    bodyPtPosAttr.needsUpdate = true;
    bodyPtLitAttr.needsUpdate = true;

    // 5 盏动态暖橙火光 PointLight
    for (let l = 0; l < fireLights.length; l++) {
      const rIdx = Math.min(BODY_RINGS, Math.round((l / (fireLights.length - 1)) * BODY_RINGS * 0.85));
      const pos = ringCenters[rIdx];
      fireLights[l].position.set(pos.x, pos.y + 0.4, pos.z);
      const litGate = stagePhase === 'ignite' ? THREE.MathUtils.smoothstep(igniteFront, (rIdx / BODY_RINGS) * DRAGON_LENGTH - 2, (rIdx / BODY_RINGS) * DRAGON_LENGTH + 2) : 1;
      fireLights[l].intensity = (0.38 + Math.sin(totalTime * 9 + l * 1.7) * 0.08) * litGate;
    }

    // 烟雾与火星粒子发射与推进
    smokeTimer += safeDt * 60;
    while (smokeTimer >= 1) {
      smokeTimer -= 1;
      const maxRing = stagePhase === 'ignite' ? Math.max(4, Math.floor((Math.max(0, igniteFront) / DRAGON_LENGTH) * BODY_RINGS)) : BODY_RINGS;
      const rc = ringCenters[Math.floor(rng() * Math.min(BODY_RINGS, maxRing))];
      emitSmoke(rc.x, rc.y, rc.z);
    }
    sparkTimer += safeDt * (stagePhase === 'coilHold' ? 90 : 40);
    while (sparkTimer >= 1) {
      sparkTimer -= 1;
      const maxRing = stagePhase === 'ignite' ? Math.max(4, Math.floor((Math.max(0, igniteFront) / DRAGON_LENGTH) * BODY_RINGS)) : BODY_RINGS;
      const rc = ringCenters[Math.floor(rng() * Math.min(BODY_RINGS, maxRing))];
      emitSpark(rc.x, rc.y + 0.3, rc.z, stagePhase === 'coilHold');
    }

    for (let i = 0; i < SMOKE_COUNT; i++) {
      if (smokeLife[i] <= 0) {
        smokeAlpha[i] = 0;
        continue;
      }
      smokeLife[i] -= safeDt;
      const age = 1 - Math.max(0, smokeLife[i]) / smokeMaxLife[i];
      smokePos[i * 3] += smokeVel[i * 3] * safeDt;
      smokePos[i * 3 + 1] += smokeVel[i * 3 + 1] * safeDt;
      smokePos[i * 3 + 2] += smokeVel[i * 3 + 2] * safeDt;
      smokeSize[i] = THREE.MathUtils.lerp(0.3, 1.6, age);
      smokeAlpha[i] = Math.sin(Math.min(1, age * 4) * Math.PI * 0.5) * 0.35 * (1 - age);
    }
    smokePosAttr.needsUpdate = true;
    smokeSizeAttr.needsUpdate = true;
    smokeAlphaAttr.needsUpdate = true;

    for (let i = 0; i < SPARK_COUNT; i++) {
      if (sparkLife[i] <= 0) {
        sparkAlpha[i] = 0;
        continue;
      }
      sparkLife[i] -= safeDt;
      const rem = Math.max(0, sparkLife[i]) / sparkMaxLife[i];
      sparkVel[i * 3 + 1] -= 4.8 * safeDt;
      sparkVel[i * 3] *= 1 - Math.min(1, safeDt * 1.4);
      sparkVel[i * 3 + 2] *= 1 - Math.min(1, safeDt * 1.4);
      sparkPos[i * 3] += sparkVel[i * 3] * safeDt;
      sparkPos[i * 3 + 1] += sparkVel[i * 3 + 1] * safeDt;
      sparkPos[i * 3 + 2] += sparkVel[i * 3 + 2] * safeDt;
      sparkAlpha[i] = rem * rem;
    }
    sparkPosAttr.needsUpdate = true;
    sparkSizeAttr.needsUpdate = true;
    sparkAlphaAttr.needsUpdate = true;

    // 11. 表演者队伍同步更新（龙头3 + 龙身31 + 龙尾1 + 持珠2 + 莲花灯小童12 + 鼓车6）
    const stride = stepDist * (Math.PI / 1.1);
    setPersonPose(0, headC.x + headTan.x * 0.5, headC.z + headTan.z * 0.5, headYaw, stride, 'holdPole');
    setPersonPose(1, headC.x - headTan.z * 0.55, headC.z + headTan.x * 0.55, headYaw, stride + 0.6, 'holdPole');
    setPersonPose(2, headC.x + headTan.z * 0.55, headC.z - headTan.x * 0.55, headYaw, stride + 1.2, 'holdPole');

    for (let k = 0; k < BODY_BEARERS; k++) {
      const rIdx = Math.min(BODY_RINGS, Math.round(((k + 0.5) / BODY_BEARERS) * BODY_RINGS));
      const c = ringCenters[rIdx];
      const tan = ringTans[rIdx];
      const pyaw = Math.atan2(tan.x, tan.z);
      const sideJitter = (k % 2 === 0 ? 1 : -1) * 0.14;
      const px = c.x - tan.z * sideJitter;
      const pz = c.z + tan.x * sideJitter;
      setPersonPose(HEAD_PERFORMERS + k, px, pz, pyaw, stride + k * 0.55, 'holdPole');

      // 竹杆精准连通扛杆手高举双手高度 (~1.62) 至龙腹底部 (c.y - 0.2)
      const handY = 1.62;
      const topY = Math.max(handY + 0.1, c.y - 0.18);
      const pLen = topY - handY;
      tmpA.set((px + c.x) * 0.5, (handY + topY) * 0.5, (pz + c.z) * 0.5);
      tmpB.set(c.x - px, pLen, c.z - pz);
      const dist = tmpB.length() || 1;
      tmpQ.setFromUnitVectors(UP_VEC, tmpB.divideScalar(dist));
      tmpS.set(1, dist, 1);
      tmpM.compose(tmpA, tmpQ, tmpS);
      bodyPoleInst.setMatrixAt(k, tmpM);
    }
    bodyPoleInst.instanceMatrix.needsUpdate = true;

    setPersonPose(
      HEAD_PERFORMERS + BODY_BEARERS,
      tailC.x,
      tailC.z,
      Math.atan2(tailTan.x, tailTan.z),
      stride + 2.1,
      'holdPole',
    );

    // 12 名提粉红莲花灯小童（排列在龙头前方两翼）
    const childBase = HEAD_PERFORMERS + BODY_BEARERS + TAIL_PERFORMERS + PEARL_BEARERS;
    for (let c = 0; c < CHILD_LANTERNS; c++) {
      const row = Math.floor(c / 2);
      const side = c % 2 === 0 ? -1.45 : 1.45;
      const smp = path.sample(dHead + 5.4 + row * 1.35);
      const cx = smp.x + (-smp.tz) * side;
      const cz = smp.z + smp.tx * side;
      const cyaw = Math.atan2(smp.tx, smp.tz);
      setPersonPose(childBase + c, cx, cz, cyaw, stride + c * 0.5, 'lantern', 0.75);

      const lx = cx + Math.cos(cyaw) * 0.22 + Math.sin(cyaw) * 0.34;
      const lz = cz - Math.sin(cyaw) * 0.22 + Math.cos(cyaw) * 0.34;
      tmpA.set(lx, 0.96 + Math.sin(totalTime * 4 + c) * 0.05, lz);
      tmpQ.setFromAxisAngle(Y_AXIS, totalTime * 1.4 + c);
      tmpS.setScalar(1);
      tmpM.compose(tmpA, tmpQ, tmpS);
      lotusInst.setMatrixAt(c, tmpM);
    }
    lotusInst.instanceMatrix.needsUpdate = true;

    // 红木大鼓花车与 6 名鼓手/锣手（龙尾后方 6 m）
    const cartSmp = path.sample(dHead - DRAGON_LENGTH - 6.0);
    drumCart.position.set(cartSmp.x, 0, cartSmp.z);
    drumCart.rotation.y = Math.atan2(cartSmp.tx, cartSmp.tz);
    const crewBase = childBase + CHILD_LANTERNS;
    for (let d = 0; d < DRUM_CREW; d++) {
      const side = d % 2 === 0 ? -1.15 : 1.15;
      const back = (Math.floor(d / 2) - 1) * 1.2;
      const cx = cartSmp.x + (-cartSmp.tz) * side + cartSmp.tx * back;
      const cz = cartSmp.z + cartSmp.tx * side + cartSmp.tz * back;
      setPersonPose(crewBase + d, cx, cz, drumCart.rotation.y, stride + d * 0.4, d < 2 ? 'cheer' : 'idle');
    }

    // 12. 360 位街坊观众（接近龙头 6 m 内兴奋举臂挥舞）与手机亮光
    let phonePtr = 0;
    for (let i = 0; i < AUDIENCE_COUNT; i++) {
      const aud = audienceData[i];
      const distToHead = Math.hypot(aud.x - headC.x, aud.z - headC.z);
      const nearDragon = distToHead < 6.0 || stagePhase === 'coilHold';
      const sway = Math.sin(totalTime * 2.1 + aud.phase) * 0.12;
      setPersonPose(
        PARADE_CAST + i,
        aud.x,
        aud.z,
        aud.yaw + sway,
        0,
        nearDragon ? 'cheer' : 'idle',
        aud.personScale,
      );
      if (aud.hasPhone && phonePtr < phoneInst.count) {
        const liftY = nearDragon ? 1.72 : 1.32;
        tmpA.set(aud.x + Math.sin(aud.yaw) * 0.34, liftY * aud.personScale, aud.z + Math.cos(aud.yaw) * 0.34);
        tmpQ.setFromAxisAngle(Y_AXIS, aud.yaw);
        tmpS.setScalar(1);
        tmpM.compose(tmpA, tmpQ, tmpS);
        phoneInst.setMatrixAt(phonePtr++, tmpM);
      }
    }
    phoneInst.instanceMatrix.needsUpdate = true;

    torsoInst.instanceMatrix.needsUpdate = true;
    headInst.instanceMatrix.needsUpdate = true;
    legLInst.instanceMatrix.needsUpdate = true;
    legRInst.instanceMatrix.needsUpdate = true;
    armLInst.instanceMatrix.needsUpdate = true;
    armRInst.instanceMatrix.needsUpdate = true;

    stageLabel = resolveStageLabel(headC.x, headC.z);
  }

  function setActive(on) {
    const next = Boolean(on);
    if (next === active) return;
    active = next;
    root.visible = next;
    if (materials?.glass) {
      materials.glass.emissive.setHex(next ? 0x2a1d0e : 0x000000);
      materials.glass.emissiveIntensity = next ? 1.0 : 0;
      materials.glass.needsUpdate = true;
    }
    if (next) {
      resetTimeline();
      audio.start();
    } else {
      audio.stop();
    }
  }

  /** 返回场景单位下的动态碰撞圆（龙头 + 龙身抽样 + 龙尾 + 鼓车），供 free-drive.js 避让。 */
  function getObstacles() {
    if (!active) return [];
    const list = [];
    const rScene = 0.9 / TAI_HANG_SCALE;
    root.updateMatrixWorld();
    const pushAt = (vec, r = rScene) => {
      obsWorld.copy(vec);
      root.localToWorld(obsWorld);
      list.push({ x: obsWorld.x, z: obsWorld.z, r });
    };
    pushAt(headGroup.position, 1.15 / TAI_HANG_SCALE);
    for (let i = 10; i < BODY_RINGS; i += 14) {
      pushAt(ringCenters[i], rScene);
    }
    pushAt(tailGroup.position, rScene);
    pushAt(drumCart.position, 1.25 / TAI_HANG_SCALE);
    return list;
  }

  /** 获取龙头当前焦点（世界场景单位），供相机跟拍火龙使用。 */
  function getFocus(target) {
    root.updateMatrixWorld();
    target.copy(focusLocal);
    return root.localToWorld(target);
  }

  function getState() {
    return {
      active,
      phase: stagePhase,
      label: stageLabel,
      muted: audio.muted,
    };
  }

  function setMuted(m) {
    return audio.setMuted(m);
  }

  return {
    group: root,
    setActive,
    update,
    getObstacles,
    getFocus,
    getState,
    setMuted,
  };
}
