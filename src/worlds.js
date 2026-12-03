import * as THREE from 'three';
import { buildSpaTrack } from './spa-drive.js';
import { createSpaStartGantry, enhanceSpaMaterials, getLampGlowTexture, repairSpaGeometry } from './spa-enhance.js';

/** 清理 GLB 中自带的 240mm 样例车，强化 39 种材质微质感，对齐发车线至原点 (+Z 前进) 并提取闭环中心线。 */
function alignSpaCircuit(gltf) {
  const { scene, animations = [] } = gltf;
  scene.updateMatrixWorld(true);

  let specimen = null;
  let startFinish = null;
  const toRemove = [];

  scene.traverse((node) => {
    const name = node.name || '';
    if (!specimen && /animated.?route/i.test(name) && /stem|240/i.test(name)) {
      specimen = node;
    }
    if (!startFinish && /start.?\/?.?finish/i.test(name)) {
      startFinish = node;
    }
    if (/06.*stem|stem.?racing|stationary.?scale.?specimen|240.?mm/i.test(name)) {
      toRemove.push(node);
    }
  });

  const worldPos = new THREE.Vector3(-7.4219, 4.2826, -28.241);
  let yaw = -2.61887;
  const specimenParentMatrix = new THREE.Matrix4();

  if (specimen) {
    specimen.getWorldPosition(worldPos);
    const quat = new THREE.Quaternion();
    specimen.getWorldQuaternion(quat);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(quat);
    yaw = Math.atan2(forward.x, forward.z);
    if (specimen.parent) {
      specimen.parent.updateWorldMatrix(true, false);
      specimenParentMatrix.copy(specimen.parent.matrixWorld);
    }
  } else {
    const rootNode = scene.children[0];
    if (rootNode) {
      rootNode.updateWorldMatrix(true, false);
      specimenParentMatrix.copy(rootNode.matrixWorld);
    }
  }

  if (startFinish) {
    const startBox = new THREE.Box3().setFromObject(startFinish);
    if (!startBox.isEmpty()) {
      worldPos.y = (startBox.min.y + startBox.max.y) * 0.5;
    }
  }

  for (const node of toRemove) {
    if (node.parent) node.parent.remove(node);
  }

  let legendGroup = null;
  scene.traverse((node) => {
    const nm = (node.name || '').toLowerCase();
    if (!legendGroup && /turn.?identifiers|map.?legend/.test(nm)) {
      legendGroup = node;
    }
    if (!node.isMesh) return;
    // 树林（25.6 万面）与远山地形（27.9 万面）不参与车底 PCF 阴影接收，直接砍半 GPU 片元开销。
    const isRoadSurface = /asphalt|shoulder|kerb|grid|start.?\/?.?finish|white.?line/.test(nm);
    node.receiveShadow = isRoadSurface;
    node.castShadow = false;
  });

  enhanceSpaMaterials(scene);

  const pivot = new THREE.Group();
  pivot.name = 'Spa-Francorchamps 1:24 Circuit';
  scene.position.sub(worldPos);
  pivot.add(scene);
  pivot.rotation.y = -yaw;

  // 在斯帕起终点正前方挂载精致 1:24 F1 碳钢发车龙门架与 5 组真实发光红灯盒
  const startGantry = createSpaStartGantry();
  pivot.add(startGantry.group);
  pivot.updateMatrixWorld(true);

  let track = null;
  const lapClip = animations[0];
  const posTrack = lapClip?.tracks.find((t) => /\.position$/i.test(t.name));
  if (posTrack && posTrack.values.length >= 9) {
    const values = posTrack.values;
    const rawPts = [];
    const v = new THREE.Vector3();
    const rotY = new THREE.Matrix4().makeRotationY(-yaw);
    for (let i = 0; i < values.length; i += 3) {
      v.set(values[i], values[i + 1], values[i + 2]).applyMatrix4(specimenParentMatrix);
      v.sub(worldPos).applyMatrix4(rotY);
      rawPts.push([v.x, v.y, v.z]);
    }
    track = buildSpaTrack(rawPts);
  }

  // 一次性修复全部 53 处悬空碎石/缓冲区劈穿护栏穿帮，并预烘焙 O(1) 真实柏油高度与横坡表。
  repairSpaGeometry(pivot, track);

  return { group: pivot, track, startGantry, legendGroup };
}

/**
 * 为 2022 世界总决赛微缩赛道的 5 盏实体起跑红灯、3 盏终点绿灯与背光计时大屏创建动态控制器。
 * 直接按材质名定位 red signal lens 子网格，彻底解决 GLTFLoader 多 primitive 拆组导致灯不亮的问题。
 */
function createWorldFinalsDragRig(scene) {
  scene.updateMatrixWorld(true);
  const foundStartLamps = [];
  const foundFinishLamps = [];
  let displayMaterial = null;
  const glowTex = getLampGlowTexture();
  const box = new THREE.Box3();
  const center = new THREE.Vector3();

  scene.traverse((node) => {
    if (!node.isMesh) return;
    const mats = Array.isArray(node.material) ? node.material : [node.material];

    mats.forEach((m, i) => {
      if (!m) return;
      const mName = m.name || '';
      if (/red.?signal.?lens/i.test(mName)) {
        const cloned = m.clone();
        cloned.color.setHex(0x280909);
        cloned.emissive = new THREE.Color(0xff1e0e);
        cloned.emissiveIntensity = 0;
        cloned.roughness = 0.2;
        if (Array.isArray(node.material)) {
          const nextMats = [...node.material];
          nextMats[i] = cloned;
          node.material = nextMats;
        } else {
          node.material = cloned;
        }
        box.setFromObject(node);
        box.getCenter(center);

        // 挂载紧贴灯罩正前方的真实 LED 柔光光晕
        let glowMat = null;
        if (glowTex) {
          glowMat = new THREE.SpriteMaterial({
            map: glowTex,
            color: center.z < 10 ? 0xff2814 : 0x26ff84,
            transparent: true,
            opacity: 0,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            depthTest: true,
          });
          const sprite = new THREE.Sprite(glowMat);
          sprite.position.set(center.x, center.y, center.z - 0.009);
          sprite.scale.set(0.056, 0.056, 1);
          scene.add(sprite);
        }

        const entry = { x: center.x, y: center.y, z: center.z, mat: cloned, glowMat };
        if (center.z < 10) foundStartLamps.push(entry);
        else foundFinishLamps.push(entry);
      } else if (/backlit.?timing.?display/i.test(mName)) {
        const cloned = m.clone();
        if (Array.isArray(node.material)) {
          const nextMats = [...node.material];
          nextMats[i] = cloned;
          node.material = nextMats;
        } else {
          node.material = cloned;
        }
        displayMaterial = cloned;
      }
    });
  });

  // 从面对发车门 (-Z 看向 +Z) 的视觉左到右排序：+X 在左，-X 在右，故按 x 降序排 0..4！
  foundStartLamps.sort((a, b) => b.x - a.x);
  foundFinishLamps.sort((a, b) => b.x - a.x);

  // 发车门红光点光源，亮灯时把真实红光映照到龙门架与赛车前翼
  const startGlowLight = new THREE.PointLight(0xff2210, 0, 1.3, 2);
  startGlowLight.position.set(-0.073, 0.275, 0.42);
  scene.add(startGlowLight);

  let canvas = null;
  let ctx = null;
  let texture = null;
  if (typeof document !== 'undefined' && displayMaterial) {
    canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 576;
    ctx = canvas.getContext('2d');
    texture = new THREE.CanvasTexture(canvas);
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    displayMaterial.map = texture;
    displayMaterial.emissiveMap = texture;
    displayMaterial.emissive = new THREE.Color(0xffffff);
    displayMaterial.emissiveIntensity = 0.92;
    displayMaterial.roughness = 0.32;
    displayMaterial.needsUpdate = true;
  }

  function drawDisplay({
    title = 'SET!',
    titleColor = '#f4f6f8',
    reaction = '',
    race = '',
    total = '',
    avgSpeed = '',
    peakSpeed = '',
    jumpStart = false,
  } = {}) {
    if (!ctx || !texture) return;
    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = '#14171c';
    ctx.fillRect(0, 0, w, h);

    const grad = ctx.createRadialGradient(w * 0.5, h * 0.15, 20, w * 0.5, h * 0.5, w * 0.65);
    grad.addColorStop(0, '#232933');
    grad.addColorStop(1, '#111419');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = jumpStart ? '#ff4a3d' : titleColor;
    ctx.font = '800 72px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText(title, w * 0.5, 68);

    const drawColumn = (cx, colTitle, rows, active) => {
      ctx.fillStyle = active ? '#ffbe7d' : '#b7c3d0';
      ctx.font = '700 32px system-ui, -apple-system, Arial, sans-serif';
      ctx.fillText(colTitle, cx, 134);

      rows.forEach(([label, value], i) => {
        const yLabel = 186 + i * 124;
        const boxY = yLabel + 22;
        const boxW = 368;
        const boxH = 74;

        ctx.fillStyle = '#e5ebf2';
        ctx.font = '700 26px system-ui, -apple-system, Arial, sans-serif';
        ctx.fillText(label, cx, yLabel);

        ctx.fillStyle = '#0c0f13';
        ctx.fillRect(cx - boxW / 2, boxY, boxW, boxH);
        ctx.lineWidth = 6;
        ctx.strokeStyle = active ? '#e22a2a' : '#8a2323';
        ctx.strokeRect(cx - boxW / 2, boxY, boxW, boxH);

        if (value) {
          ctx.fillStyle = jumpStart && active ? '#ff4a3d' : '#ff5538';
          ctx.font = '800 44px "JetBrains Mono", Consolas, monospace';
          ctx.fillText(value, cx, boxY + boxH * 0.53);
        }
      });
    };

    drawColumn(
      w * 0.27,
      'DRAGON DANCE',
      [
        ['REACTION TIME', reaction],
        ['RACE TIME', race],
        ['TOTAL RACE TIME', total],
      ],
      true,
    );
    drawColumn(
      w * 0.73,
      'PERFORMANCE',
      [
        ['AVERAGE SPEED', avgSpeed],
        ['PEAK SPEED', peakSpeed],
        ['TRACK LENGTH', avgSpeed ? '20.00 m' : ''],
      ],
      false,
    );

    texture.needsUpdate = true;
  }

  drawDisplay({ title: 'SET!' });

  return {
    setStartLights(litCount, flashRed = false) {
      foundStartLamps.forEach((lamp, i) => {
        const lit = i < litCount;
        lamp.mat.color.setHex(lit ? (flashRed ? 0xff4c24 : 0xff2c14) : 0x280909);
        lamp.mat.emissive.setHex(flashRed ? 0xff3c14 : 0xff1608);
        lamp.mat.emissiveIntensity = lit ? (flashRed ? 9.5 : 8.0) : 0;
        lamp.mat.toneMapped = !lit;
        if (lamp.glowMat) {
          lamp.glowMat.opacity = lit ? 0.95 : 0;
        }
      });
      startGlowLight.intensity = litCount > 0 ? 0.22 + litCount * 0.22 : 0;
    },
    setFinishLights(on) {
      foundFinishLamps.forEach((lamp) => {
        lamp.mat.color.setHex(on ? 0x32ff8a : 0x280909);
        lamp.mat.emissive.setHex(0x1eff78);
        lamp.mat.emissiveIntensity = on ? 7.5 : 0;
        lamp.mat.toneMapped = !on;
        if (lamp.glowMat) {
          lamp.glowMat.opacity = on ? 0.92 : 0;
        }
      });
    },
    updateDisplay: drawDisplay,
    displayCamera: {
      eye: [-0.0735, 0.226, 0.142],
      target: [-0.0735, 0.203, 0.502],
      fov: 40,
    },
    startCamera: {
      eye: [0.16, 0.185, -0.34],
      target: [-0.04, 0.165, 0.5],
      fov: 45,
    },
  };
}

const worlds = {
  'tai-hang': {
    load: () => import('./worlds/tai-hang.js').then(({ createTaiHang }) => ({ group: createTaiHang() })),
    sky: 0xb9cbd4,
    skyTop: 0x628eb5,
    skyHorizon: 0xd4dfe6,
    skyGround: 0x525d64,
    hemiSky: 0xd8ecff,
    hemiGround: 0x6e5f4f,
    clouds: 0.36,
    fog: [24, 76],
    sunlight: 0xfff0d7,
    light: [2.4, 4.8, 2.2],
    roamBounds: { minX: -16, maxX: 16, minZ: -20, maxZ: 14 },
    overview: {
      eye: [2.4, 1.8, 4.7],
      target: [-2.4, 2.4, -5.7],
      fov: 53,
      portraitEye: [2, 2.7, 6.1],
      maxDistance: 35,
    },
  },
  spa: {
    estimatedBytes: 36_850_000,
    load: async (loader, onProgress) => {
      const gltf = await loader.loadAsync('./assets/spa-francorchamps.glb', onProgress);
      return alignSpaCircuit(gltf);
    },
    sky: 0xa9c4dc,
    skyTop: 0x3b72b4,
    skyHorizon: 0xcbe0f0,
    skyGround: 0x435648,
    hemiSky: 0xc8e4ff,
    hemiGround: 0x4b5c42,
    clouds: 0.52,
    fog: [110, 290],
    sunlight: 0xfff3dc,
    light: [-3.4, 6.8, 3.0],
    closeElevation: 0.08,
    roamBounds: { minX: -52, maxX: 62, minZ: -82, maxZ: 34 },
    overview: {
      eye: [46, 42, 18],
      target: [8.8, -0.4, -30.0],
      fov: 44,
      portraitEye: [56, 56, 26],
      maxDistance: 165,
    },
  },
  'world-finals': {
    estimatedBytes: 2_350_000,
    load: async (loader, onProgress) => {
      const [{ scene }, { createWorldFinalsHall }] = await Promise.all([
        loader.loadAsync('./assets/world-finals.glb', onProgress),
        import('./worlds/world-finals-hall.js'),
      ]);
      scene.traverse((node) => {
        if (!node.isMesh) return;
        node.receiveShadow = true;
        if (/outer.guard|centre.divider/i.test(node.name)) node.userData.cameraOccluder = true;
      });
      const dragRig = createWorldFinalsDragRig(scene);
      scene.add(createWorldFinalsHall());
      return { group: scene, dragRig };
    },
    sky: 0x8c949a,
    skyTop: 0x5c6773,
    skyHorizon: 0x9aa4ae,
    skyGround: 0x3e454d,
    hemiSky: 0xe6eff8,
    hemiGround: 0x4b5058,
    clouds: 0.0,
    fog: [36, 92],
    sunlight: 0xfff8ec,
    light: [1.9, 5, 2.8],
    closeElevation: 0.46,
    roamBounds: { minX: -18, maxX: 18, minZ: -12, maxZ: 32 },
    overview: {
      eye: [12, 10, -10],
      target: [-0.074, -0.15, 8.1],
      fov: 46,
      portraitEye: [4, 21, -8.5],
      maxDistance: 48,
    },
  },
};

export function createWorldLoader(loader) {
  const cache = new Map();
  return function loadWorld(id, onProgress) {
    const config = worlds[id];
    if (!config) return Promise.reject(new Error(`Unknown scene: ${id}`));
    if (!cache.has(id)) {
      const pending = config
        .load(loader, onProgress)
        .then((result) => {
          const group = result.group ?? result;
          group.updateMatrixWorld(true);
          const occluders = [];
          group.traverse((node) => {
            if (node.userData.cameraOccluder && !node.parent?.userData.cameraOccluder) occluders.push(node);
          });
          return {
            config,
            group,
            occluders,
            track: result.track ?? null,
            dragRig: result.dragRig ?? null,
            startGantry: result.startGantry ?? null,
            legendGroup: result.legendGroup ?? null,
          };
        })
        .catch((error) => {
          cache.delete(id);
          throw error;
        });
      cache.set(id, pending);
    }
    return cache.get(id);
  };
}

export function getWorldEstimatedBytes(id) {
  return worlds[id]?.estimatedBytes ?? 0;
}
