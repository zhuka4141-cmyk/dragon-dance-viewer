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

/** 轻量级世界空间 PBR 微纹理注入（单次噪声 + 宏观色变，高画质且 GPU 开销极低）。 */
function injectWorldMicroDetail(material, mode) {
  if (!material || material.userData.__microEnhanced) return;
  material.userData.__microEnhanced = true;

  const configMap = {
    asphalt: { scale: 68.0, strength: 0.13, roughDelta: 0.1, macroScale: 4.5, macroStrength: 0.07 },
    terrain: { scale: 14.0, strength: 0.14, roughDelta: 0.05, macroScale: 1.1, macroStrength: 0.12 },
    gravel: { scale: 115.0, strength: 0.2, roughDelta: 0.09, macroScale: 9.0, macroStrength: 0.07 },
    kerb: { scale: 52.0, strength: 0.09, roughDelta: 0.08, macroScale: 5.0, macroStrength: 0.05 },
    concrete: { scale: 40.0, strength: 0.1, roughDelta: 0.08, macroScale: 3.5, macroStrength: 0.06 },
  };
  const cfg = configMap[mode] ?? configMap.asphalt;

  material.customProgramCacheKey = () => `spa-micro-lite-${mode}-v2`;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSpaWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vSpaWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSpaWorldPos;
        float spaHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float spaNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(spaHash(i), spaHash(i + vec2(1.0, 0.0)), f.x),
            mix(spaHash(i + vec2(0.0, 1.0)), spaHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec2 wp = vSpaWorldPos.xz;
          float fine = spaNoise(wp * ${cfg.scale.toFixed(1)});
          float macro = spaNoise(wp * ${cfg.macroScale.toFixed(2)});
          float grain = (fine - 0.5) * 2.0 * ${cfg.strength.toFixed(3)} + (macro - 0.5) * 2.0 * ${cfg.macroStrength.toFixed(3)};
          diffuseColor.rgb *= (1.0 + grain);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          float rn = spaNoise(vSpaWorldPos.xz * ${(cfg.scale * 0.7).toFixed(1)});
          roughnessFactor = clamp(roughnessFactor + (rn - 0.5) * ${(cfg.roughDelta * 2.0).toFixed(3)}, 0.14, 0.98);
        }`,
      );
  };
  material.needsUpdate = true;
}

/**
 * 修复 Spa-Francorchamps_1-24.glb 中的全部几何悬空穿帮、劈穿护栏缓冲区、背面透蓝天与 Z-fighting 闪烁：
 * 1. 构建阿登地形 2D 空间海拔查找表；
 * 2. 将 32 块悬空 gravel apron / run-off 及 Service shoulder 外缘顶点平滑压回真实地形表面（杜绝凌空跳板劈穿金属护栏）；
 * 3. 开启地形/路面双面渲染避免低角度背面剔除透出蓝天；
 * 4. 设置分级 polygonOffset 彻底消除白线/路肩/碎石/沥青之间的红白蓝闪烁撕裂。
 */
export function repairSpaGeometry(pivot, track) {
  pivot.updateMatrixWorld(true);

  let reliefMesh = null;
  let asphaltMesh = null;
  const repairTargets = [];

  pivot.traverse((node) => {
    if (!node.isMesh || !node.geometry?.attributes?.position) return;
    const nm = (node.name || '').toLowerCase();
    if (/digital.?elevation/.test(nm)) reliefMesh = node;
    if (/f1 gp asphalt/.test(nm)) asphaltMesh = node;
    if (/gravel|run-off|service.?shoulder/.test(nm)) {
      repairTargets.push(node);
    }
  });

  // 1. 提取 F1 柏油路面真实世界顶点，构建 O(1) 精确路面高度与横坡表
  const v = new THREE.Vector3();
  if (asphaltMesh && track?.attachRoadProfile) {
    asphaltMesh.updateWorldMatrix(true, false);
    const posAttr = asphaltMesh.geometry.attributes.position;
    const asphaltPts = new Array(posAttr.count);
    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(asphaltMesh.matrixWorld);
      asphaltPts[i] = [v.x, v.y, v.z];
    }
    track.attachRoadProfile(asphaltPts);
  }

  // 2. 构建阿登地形 2D 网格海拔表（用于压平所有悬空碎石/缓冲区与路肩外缘）
  if (!reliefMesh) return;
  reliefMesh.updateWorldMatrix(true, false);
  const rPos = reliefMesh.geometry.attributes.position;
  const cell = 0.45;
  const terrainSum = new Map();
  const terrainCnt = new Map();
  for (let i = 0; i < rPos.count; i++) {
    v.fromBufferAttribute(rPos, i).applyMatrix4(reliefMesh.matrixWorld);
    const key = `${Math.round(v.x / cell)},${Math.round(v.z / cell)}`;
    terrainSum.set(key, (terrainSum.get(key) ?? 0) + v.y);
    terrainCnt.set(key, (terrainCnt.get(key) ?? 0) + 1);
  }

  function queryTerrainY(wx, wz) {
    const gx = Math.round(wx / cell);
    const gz = Math.round(wz / cell);
    const directKey = `${gx},${gz}`;
    const c0 = terrainCnt.get(directKey);
    if (c0) return terrainSum.get(directKey) / c0;
    let sum = 0;
    let cnt = 0;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const k = `${gx + ox},${gz + oz}`;
        const c = terrainCnt.get(k);
        if (c) {
          sum += terrainSum.get(k);
          cnt += c;
        }
      }
    }
    return cnt > 0 ? sum / cnt : null;
  }

  // 3. 对全部悬空 gravel apron / run-off / Service shoulder 外缘执行平滑贴地压合
  const invWorld = new THREE.Matrix4();
  const localV = new THREE.Vector3();

  for (const mesh of repairTargets) {
    mesh.updateWorldMatrix(true, false);
    invWorld.copy(mesh.matrixWorld).invert();
    const pos = mesh.geometry.attributes.position;
    const isShoulder = /service.?shoulder/i.test(mesh.name || '');
    let modified = false;

    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      const ty = queryTerrainY(v.x, v.z);
      if (ty == null) continue;

      const over = v.y - ty;
      if (isShoulder) {
        // 路肩悬空外缘压回地形表面并轻微埋入 4mm 封印接缝，彻底消除底边漏蓝天。
        if (over > 0.022) {
          const blend = Math.min(1, (over - 0.022) / 0.055);
          v.y = THREE.MathUtils.lerp(v.y, ty + 0.004, blend);
          localV.copy(v).applyMatrix4(invWorld);
          pos.setXYZ(i, localV.x, localV.y, localV.z);
          modified = true;
        }
      } else {
        // gravel apron 与 run-off：凡高出地形超过 1.8cm（悬空跳板劈穿护栏）一律平滑贴合山坡地形。
        if (over > 0.018) {
          v.y = ty + 0.01;
          localV.copy(v).applyMatrix4(invWorld);
          pos.setXYZ(i, localV.x, localV.y, localV.z);
          modified = true;
        } else if (over < -0.025) {
          // 扎入山坡过深的边缘轻微抬齐避免破面穿帮
          v.y = ty + 0.006;
          localV.copy(v).applyMatrix4(invWorld);
          pos.setXYZ(i, localV.x, localV.y, localV.z);
          modified = true;
        }
      }
    }

    if (modified) {
      pos.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
    }
  }
}

/** 全面强化斯帕 1:24 GLB 的 39 种材质微质感、双面防漏空与分级防 Z-fighting 偏移。 */
export function enhanceSpaMaterials(root) {
  const visited = new Set();
  root.traverse((node) => {
    if (!node.isMesh) return;
    const nodeName = (node.name || '').toLowerCase();
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    for (const mat of mats) {
      if (!mat || visited.has(mat)) continue;
      visited.add(mat);
      const name = (mat.name || '').toLowerCase();

      if (/white|paint|ivory/.test(name) && /white|grid|start/.test(nodeName)) {
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -3;
        mat.polygonOffsetUnits = -3;
      } else if (/asphalt/.test(name)) {
        mat.roughness = 0.84;
        mat.metalness = 0.04;
        mat.envMapIntensity = 0.78;
        mat.side = THREE.DoubleSide;
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -1;
        mat.polygonOffsetUnits = -1;
        injectWorldMicroDetail(mat, 'asphalt');
      } else if (/shoulder/.test(name)) {
        mat.roughness = 0.88;
        mat.side = THREE.DoubleSide;
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = 1;
        mat.polygonOffsetUnits = 1;
        injectWorldMicroDetail(mat, 'asphalt');
      } else if (/kerb/.test(name)) {
        mat.roughness = 0.66;
        mat.envMapIntensity = 0.85;
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -2;
        mat.polygonOffsetUnits = -2;
        injectWorldMicroDetail(mat, 'kerb');
      } else if (/gravel|limestone/.test(name)) {
        mat.roughness = 0.95;
        mat.envMapIntensity = 0.6;
        mat.side = THREE.DoubleSide;
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = 2;
        mat.polygonOffsetUnits = 2;
        injectWorldMicroDetail(mat, 'gravel');
      } else if (/green|run-off/.test(name)) {
        mat.roughness = 0.9;
        mat.side = THREE.DoubleSide;
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = 1;
        mat.polygonOffsetUnits = 1;
        injectWorldMicroDetail(mat, 'terrain');
      } else if (/canopy|woodland|forest/.test(name)) {
        // 树林 25.6 万面不注入额外片元噪声以保满帧 120Hz，只调优柔和漫反射
        mat.roughness = 0.9;
        mat.envMapIntensity = 0.65;
      } else if (/glazing/.test(name)) {
        mat.roughness = 0.14;
        mat.metalness = 0.45;
        mat.envMapIntensity = 1.6;
      } else if (/zinc|aluminum|barrier|seam/.test(name)) {
        mat.roughness = Math.min(mat.roughness ?? 0.5, 0.42);
        mat.metalness = Math.max(mat.metalness ?? 0.25, 0.52);
        mat.envMapIntensity = 1.25;
      } else if (/concrete|cladding|mineral/.test(name)) {
        mat.roughness = 0.82;
        injectWorldMicroDetail(mat, 'concrete');
      } else if (/relief|terrain|bedrock/.test(name) || /relief|terrain/.test(nodeName)) {
        mat.roughness = 0.92;
        mat.envMapIntensity = 0.62;
        mat.side = THREE.DoubleSide;
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = 2;
        mat.polygonOffsetUnits = 2;
        injectWorldMicroDetail(mat, 'terrain');
      } else if (/signal green/.test(name)) {
        mat.emissive = new THREE.Color(0x1ee66b);
        mat.emissiveIntensity = 1.6;
      }
    }
  });
}

/** 在斯帕起点发车线上方搭建精细 1:24 F1 碳钢发车龙门架与 5 组真实发光红灯盒。 */
export function createSpaStartGantry() {
  const group = new THREE.Group();
  group.name = 'Spa F1 Start Gantry';
  group.position.set(0, 0, 0.76);

  const steelMat = new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.42, metalness: 0.72 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x3b444f, roughness: 0.35, metalness: 0.68 });
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x11151a, roughness: 0.55, metalness: 0.3 });

  const halfSpan = 0.42;
  const height = 0.295;

  for (const side of [-1, 1]) {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.022, 0.056), trimMat);
    base.position.set(side * halfSpan, 0.011, 0);
    group.add(base);

    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.022, height, 0.026), steelMat);
    pillar.position.set(side * halfSpan, height * 0.5, 0);
    group.add(pillar);

    const brace = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.075, 0.012), trimMat);
    brace.position.set(side * (halfSpan - 0.024), height - 0.032, 0);
    brace.rotation.z = side * 0.65;
    group.add(brace);
  }

  const beam = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 2 + 0.03, 0.024, 0.032), steelMat);
  beam.position.set(0, height, 0);
  group.add(beam);

  let bannerTex = null;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 160;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#141921';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#d9231f';
    ctx.fillRect(0, 0, c.width, 16);
    ctx.fillStyle = '#f0b429';
    ctx.fillRect(0, c.height - 12, c.width, 12);
    ctx.fillStyle = '#f5f7fa';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 58px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText('SPA-FRANCORCHAMPS · BELGIAN GP', c.width / 2, c.height / 2 + 2);
    bannerTex = new THREE.CanvasTexture(c);
    bannerTex.colorSpace = THREE.SRGBColorSpace;
    bannerTex.anisotropy = 4;
  }
  const bannerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: bannerTex,
    roughness: 0.45,
    metalness: 0.12,
  });
  const banner = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 1.88, 0.052, 0.014), [
    steelMat, steelMat, steelMat, steelMat, bannerMat, bannerMat,
  ]);
  banner.position.set(0, height + 0.036, 0);
  group.add(banner);

  const glowTex = getLampGlowTexture();
  const pods = [];
  const podSpacing = 0.072;
  const startX = -podSpacing * 2;

  for (let i = 0; i < 5; i++) {
    const px = startX + i * podSpacing;
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.056, 0.028), housingMat);
    pod.position.set(px, height - 0.036, -0.008);
    group.add(pod);

    const lensMat = new THREE.MeshStandardMaterial({
      color: 0x260808,
      emissive: new THREE.Color(0xff1a0a),
      emissiveIntensity: 0,
      roughness: 0.18,
      metalness: 0.1,
    });
    const glows = [];
    for (const dy of [0.012, -0.012]) {
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.008, 16), lensMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(px, height - 0.036 + dy, -0.022);
      group.add(lens);

      if (glowTex) {
        const spriteMat = new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xff2814,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const sprite = new THREE.Sprite(spriteMat);
        sprite.position.set(px, height - 0.036 + dy, -0.028);
        sprite.scale.set(0.068, 0.068, 1);
        group.add(sprite);
        glows.push(spriteMat);
      }
    }
    pods.push({ lensMat, glows });
  }

  const gantryLight = new THREE.PointLight(0xff2210, 0, 1.4, 2);
  gantryLight.position.set(0, height - 0.05, -0.08);
  group.add(gantryLight);

  return {
    group,
    setLights(litCount) {
      pods.forEach(({ lensMat, glows }, idx) => {
        const lit = idx < litCount;
        lensMat.color.setHex(lit ? 0xff3b24 : 0x260808);
        lensMat.emissiveIntensity = lit ? 7.5 : 0;
        lensMat.toneMapped = !lit;
        for (const gm of glows) gm.opacity = lit ? 0.92 : 0;
      });
      gantryLight.intensity = litCount > 0 ? 0.25 + litCount * 0.22 : 0;
    },
  };
}
