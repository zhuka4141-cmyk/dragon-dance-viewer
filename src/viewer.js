import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createFireOutline } from './fire-outline.js';
import { createCarPose } from './car-pose.js';
import { createWorldLoader, getWorldEstimatedBytes } from './worlds.js';
import { clampDt, damp, normalizeLoadProgress, stepSpring } from './motion.js';
import { REF_HIGH_SPEED_KMH, createRaceEngine } from './spa-drive.js';
import { createFreeDriveEngine } from './free-drive.js';
import { clampTargetOutsideBuildings, resolveCameraPosition } from './camera-guard.js';
import { createEngineAudio } from './engine-audio.js';
import { createSkyDome } from './spa-enhance.js';

const DRAGON_ESTIMATED_BYTES = 18_350_000;

/** 轮胎侧滑与砂石烟尘粒子尾迹系统。 */
function createPlumeSystem(scene, { color = 0xeef6ff, size = 0.024, count = 80 } = {}) {
  const positions = new Float32Array(count * 3);
  const velocities = new Float32Array(count * 3);
  const life = new Float32Array(count);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color,
    size,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.visible = false;
  scene.add(points);

  let cursor = 0;

  function reset() {
    life.fill(0);
    positions.fill(-999);
    material.opacity = 0;
    points.visible = false;
  }

  function emit(x, y, z, vx, vy, vz, ttl = 0.35) {
    points.visible = true;
    const idx = cursor % count;
    cursor++;
    positions[idx * 3] = x;
    positions[idx * 3 + 1] = y;
    positions[idx * 3 + 2] = z;
    velocities[idx * 3] = vx;
    velocities[idx * 3 + 1] = vy;
    velocities[idx * 3 + 2] = vz;
    life[idx] = ttl;
  }

  function step(dt, baseOpacity = 0.65, nextColor = null) {
    if (nextColor != null) material.color.setHex(nextColor);
    let alive = 0;
    for (let i = 0; i < count; i++) {
      if (life[i] <= 0) {
        positions[i * 3 + 1] = -999;
        continue;
      }
      life[i] -= dt;
      alive++;
      positions[i * 3] += velocities[i * 3] * dt;
      positions[i * 3 + 1] += velocities[i * 3 + 1] * dt;
      positions[i * 3 + 2] += velocities[i * 3 + 2] * dt;
      velocities[i * 3] *= 1 - Math.min(1, dt * 3.5);
      velocities[i * 3 + 2] *= 1 - Math.min(1, dt * 3.5);
    }
    geometry.attributes.position.needsUpdate = true;
    material.opacity = alive > 0 ? Math.min(baseOpacity, (alive / count) * baseOpacity * 1.8) : 0;
    if (alive === 0) points.visible = false;
    return alive > 0;
  }

  return { reset, emit, step };
}

export async function createViewer(container, parts, events) {
  const reportProgress = (ratio, stage) => events.onProgress?.({ ratio, stage });
  reportProgress(0.05, '初始化三维渲染引擎');

  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.006, 360);
  const defaultDirection = new THREE.Vector3(1.35, 0.49, 1.65).normalize();
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.rotateSpeed = 0.85;
  controls.zoomSpeed = 0.92;
  controls.maxPolarAngle = Math.PI / 2 - 0.075;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.domElement.setAttribute('aria-label', '龙舞赛车交互三维模型');

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const loadWorld = createWorldLoader(loader);
  let model;
  let mappings;
  let helmetNode = null;
  try {
    reportProgress(0.08, '加载三维赛车模型');
    ({ scene: model } = await loader.loadAsync('./assets/dragon.glb', (progress) => {
      const p = normalizeLoadProgress(progress.loaded, progress.total, DRAGON_ESTIMATED_BYTES);
      reportProgress(0.08 + p * 0.7, '加载三维赛车模型');
    }));
    reportProgress(0.8, '解析赛车部件与环境光照');
    const nodes = new Map(model.children.map((node) => [node.name, node]));
    helmetNode = nodes.get('helmet') ?? null;
    mappings = parts.map(({ id, offset }) => {
      const object = nodes.get(id);
      if (!object) throw new Error(`Missing glTF part: ${id}`);
      return { id, object, home: object.position.clone(), travel: new THREE.Vector3(...offset) };
    });
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    scene.environment = pmrem.fromScene(room).texture;
    room.dispose();
    pmrem.dispose();
    reportProgress(0.86, '构建默认三维场景');
  } catch (error) {
    controls.dispose();
    renderer.dispose();
    throw error;
  }

  const carRig = new THREE.Group();
  carRig.name = 'DragonDance Car Rig';
  carRig.add(model);
  scene.add(carRig);

  const pose = createCarPose(model, mappings);
  pose.set(0);

  // 精确记录每个轮子/轮盖在组装态下的初始四元数与共享轮心枢轴（同侧轮盖与轮胎共享同一转向主销与滚动轴）。
  const wheelBox = new THREE.Box3();
  const axlePivotByKey = new Map();
  for (const { id, object } of mappings) {
    const m = id.match(/^(front|rear)-wheel-(l|r)$/);
    if (!m) continue;
    wheelBox.setFromObject(object);
    const centerWorld = wheelBox.getCenter(new THREE.Vector3());
    axlePivotByKey.set(`${m[1]}-${m[2]}`, model.worldToLocal(centerWorld));
  }

  const wheelSpinners = mappings
    .filter(({ id }) => /^(front|rear)-(wheel|cap)-/.test(id))
    .map(({ id, object, home }) => {
      const m = id.match(/^(front|rear)-(?:wheel|cap)-(l|r)$/);
      const sharedPivot = m ? axlePivotByKey.get(`${m[1]}-${m[2]}`) : null;
      let pivotInModel;
      if (sharedPivot) {
        pivotInModel = sharedPivot.clone();
      } else {
        wheelBox.setFromObject(object);
        pivotInModel = model.worldToLocal(wheelBox.getCenter(new THREE.Vector3()));
      }
      const pivotRel = pivotInModel.sub(home);
      return {
        id,
        object,
        home: home.clone(),
        homeQuat: object.quaternion.clone(),
        pivotRel,
        isFront: id.startsWith('front-'),
      };
    });

  const X_AXIS = new THREE.Vector3(1, 0, 0);
  const Y_AXIS = new THREE.Vector3(0, 1, 0);
  const qSpin = new THREE.Quaternion();
  const qSteer = new THREE.Quaternion();
  const deltaQuat = new THREE.Quaternion();
  const wheelPivotVec = new THREE.Vector3();

  function applyWheelTransform(spinRad, frontSteerRad = 0) {
    for (const { object, home, homeQuat, pivotRel, isFront } of wheelSpinners) {
      const steer = isFront ? frontSteerRad : 0;
      qSpin.setFromAxisAngle(X_AXIS, spinRad);
      if (steer !== 0) {
        qSteer.setFromAxisAngle(Y_AXIS, steer);
        deltaQuat.copy(qSteer).multiply(qSpin);
      } else {
        deltaQuat.copy(qSpin);
      }
      // 必须左乘保留 glTF 节点原本自带的 +90° 初始姿态 homeQuat，防止轮子横转错轴！
      object.quaternion.copy(deltaQuat).multiply(homeQuat);
      wheelPivotVec.copy(pivotRel).applyQuaternion(deltaQuat);
      object.position.copy(home).add(pivotRel).sub(wheelPivotVec);
    }
  }

  // 天空穹顶与三点自然光照系统（主阳 + 天地双色环境漫反射 + 冷色轮廓光）
  const skyDome = createSkyDome();
  scene.add(skyDome.mesh);

  const hemi = new THREE.HemisphereLight(0xd8ecff, 0x5c5346, 0.72);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff0d7, 2.05);
  key.position.set(1, 3, 2);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -0.55, right: 0.55, top: 0.55, bottom: -0.55, near: 0.1, far: 18 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.0006;
  key.shadow.bias = -0.000015;
  key.shadow.radius = 2.5;
  scene.add(key);
  scene.add(key.target);

  const rim = new THREE.DirectionalLight(0xe4efff, 0.62);
  rim.position.set(-2, 1.4, -3);
  scene.add(rim);

  const skyColor = new THREE.Color(0xb9cbd4);
  const targetSkyColor = new THREE.Color(0xb9cbd4);
  const targetSkyTop = new THREE.Color(0x628eb5);
  const targetSkyHorizon = new THREE.Color(0xd4dfe6);
  const targetSkyGround = new THREE.Color(0x525d64);
  const targetHemiSky = new THREE.Color(0xd8ecff);
  const targetHemiGround = new THREE.Color(0x6e5f4f);
  const targetSunColor = new THREE.Color(0xfff0d7);
  const targetLightPos = new THREE.Vector3(1, 3, 2);
  const fogState = { near: 24, far: 76, targetNear: 24, targetFar: 76, targetClouds: 0.36 };
  const lightGoals = { hemi: 0.72, sun: 2.05, rim: 0.62, exposure: 1.06 };
  scene.background = skyColor;
  scene.fog = new THREE.Fog(skyColor, fogState.near, fogState.far);

  const tirePlume = createPlumeSystem(scene, { color: 0xd8dce0, size: 0.026, count: 60 });
  const audio = createEngineAudio();

  let world;
  let worldRequest = 0;
  let overview = false;
  let lastClose = null;
  let isUserOrbiting = false;

  const roamInput = { x: 0, y: 0 };
  const roamVel = new THREE.Vector3();
  const roamForward = new THREE.Vector3();
  const roamRight = new THREE.Vector3();
  const UP_AXIS = new THREE.Vector3(0, 1, 0);

  let driveMode = null;
  let firstPerson = false;
  let spaEngine = null;
  let streetEngine = null;
  let festivalOn = false;
  let festivalFollow = false;
  let bloom = null;
  const festivalFocus = new THREE.Vector3();
  const lastFestivalFocus = new THREE.Vector3();
  const focusDelta = new THREE.Vector3();
  let driveShadowPrimed = false;
  let prevLightsLit = 0;
  let prevDrivePhase = '';

  function syncHelmetVisibility() {
    if (helmetNode) {
      helmetNode.visible = !(Boolean(driveMode) && firstPerson);
    }
  }
  let driveSavedOverview = false;
  let driveSavedExplode = 1;
  const driveCamPos = new THREE.Vector3();
  const driveCamTarget = new THREE.Vector3();
  const fpvEye = new THREE.Vector3();
  const fpvTarget = new THREE.Vector3();
  const fpvUp = new THREE.Vector3();

  const ids = new Map(mappings.map(({ object, id }) => [object, id]));
  const indexById = new Map(mappings.map(({ id }, idx) => [id, idx]));
  const sphere = new THREE.Sphere();
  let baseDistance = 0;
  let lockedZoomFactor = 1;

  let cameraFlight = null;
  let framingGoal = null;

  const tempVec = new THREE.Vector3();
  const prevCamPos = new THREE.Vector3();
  const prevTarget = new THREE.Vector3();
  const unclippedCamPos = new THREE.Vector3();
  const prevTargetSnap = new THREE.Vector3();
  let hasUnclipped = false;

  function clampCameraWithColliders() {
    const boxes = world?.colliders;
    if (!boxes?.length) return;
    if (overview) {
      prevTargetSnap.copy(controls.target);
      if (clampTargetOutsideBuildings(controls.target, boxes)) {
        unclippedCamPos.x += controls.target.x - prevTargetSnap.x;
        unclippedCamPos.y += controls.target.y - prevTargetSnap.y;
        unclippedCamPos.z += controls.target.z - prevTargetSnap.z;
      }
    }
    const safe = resolveCameraPosition(controls.target, unclippedCamPos, boxes);
    camera.position.set(safe.x, safe.y, safe.z);
    camera.lookAt(controls.target);
  }

  function computeCloseView(preserveZoom) {
    pose.getBoundingSphere(sphere);
    const baseEye = preserveZoom && hasUnclipped ? unclippedCamPos : camera.position;
    const oldDirection = baseEye.clone().sub(controls.target);
    const hasDir = preserveZoom && oldDirection.lengthSq() > 1e-8;
    const zoomFactor = hasDir && baseDistance ? oldDirection.length() / baseDistance : 1;
    const fov = 40;
    const angle = (fov * Math.PI) / 360;
    const smallerAngle = Math.min(angle, Math.atan(Math.tan(angle) * camera.aspect));
    const nextBase = (Math.max(sphere.radius, 0.001) * 1.15) / Math.sin(smallerAngle);
    const defaultDir = world?.config.closeDirection
      ? new THREE.Vector3().fromArray(world.config.closeDirection).normalize()
      : defaultDirection;
    const dir = hasDir ? oldDirection.normalize() : defaultDir;
    const target = sphere.center.clone();
    const eye = target.clone().addScaledVector(dir, nextBase * zoomFactor);
    return {
      baseDistance: nextBase,
      zoomFactor,
      eye,
      target,
      fov,
      near: 0.006,
      minDistance: nextBase * 0.34,
      maxDistance: nextBase * 4,
      maxPolarAngle: Math.PI / 2 - (world?.config.closeElevation ?? 0.075),
    };
  }

  function computeOverviewView() {
    const preset = world?.config.overview;
    if (!preset) return null;
    const portrait = camera.aspect < 0.9;
    return {
      eye: new THREE.Vector3().fromArray((portrait && preset.portraitEye) || preset.eye),
      target: new THREE.Vector3().fromArray(preset.target),
      fov: portrait ? preset.fov + 5 : preset.fov,
      near: 0.03,
      minDistance: 0.38,
      maxDistance: preset.maxDistance ?? 40,
      maxPolarAngle: Math.PI / 2 - 0.075,
    };
  }

  function applyViewImmediate(view) {
    if (!view) return;
    if (view.baseDistance != null) baseDistance = view.baseDistance;
    camera.fov = view.fov;
    camera.near = view.near;
    camera.position.copy(view.eye);
    controls.target.copy(view.target);
    controls.minDistance = view.minDistance;
    controls.maxDistance = view.maxDistance;
    controls.maxPolarAngle = view.maxPolarAngle;
    camera.updateProjectionMatrix();
    controls.update();
    unclippedCamPos.copy(camera.position);
    hasUnclipped = true;
    clampCameraWithColliders();
    cameraFlight = null;
    framingGoal = null;
  }

  function startCameraFlight(view) {
    if (!view) return;
    unclippedCamPos.copy(camera.position);
    hasUnclipped = true;
    if (view.baseDistance != null) baseDistance = view.baseDistance;
    controls.minDistance = Math.min(controls.minDistance, view.minDistance);
    controls.maxDistance = Math.max(controls.maxDistance, view.maxDistance);
    controls.maxPolarAngle = Math.max(controls.maxPolarAngle, view.maxPolarAngle);
    cameraFlight = { ...view };
    framingGoal = null;
    invalidate();
  }

  function updateFraming(preserveZoom, immediate = false) {
    if (overview || driveMode) return;
    const view = computeCloseView(preserveZoom);
    if (immediate) {
      applyViewImmediate(view);
      return;
    }
    baseDistance = view.baseDistance;
    controls.minDistance = view.minDistance;
    controls.maxDistance = view.maxDistance;
    controls.maxPolarAngle = view.maxPolarAngle;
    framingGoal = {
      target: view.target,
      distance: view.baseDistance * (preserveZoom ? lockedZoomFactor : 1),
      maxPolarAngle: view.maxPolarAngle,
    };
    invalidate();
  }

  const explodeSpring = { value: 0, velocity: 0 };
  let explodeTarget = 0;
  let explodeActive = false;

  const worldFade = { value: 0, phase: 'idle', pending: null };

  function applyWorldVisuals(loadedWorld, immediate) {
    const cfg =
      festivalOn && loadedWorld.config.night
        ? { ...loadedWorld.config, ...loadedWorld.config.night }
        : loadedWorld.config;
    targetSkyColor.set(cfg.sky);
    targetSkyTop.set(cfg.skyTop ?? cfg.sky);
    targetSkyHorizon.set(cfg.skyHorizon ?? cfg.sky);
    targetSkyGround.set(cfg.skyGround ?? 0x454e56);
    targetHemiSky.set(cfg.hemiSky ?? 0xd8ecff);
    targetHemiGround.set(cfg.hemiGround ?? 0x5c5346);
    targetSunColor.set(cfg.sunlight);
    targetLightPos.fromArray(cfg.light);
    fogState.targetNear = cfg.fog[0];
    fogState.targetFar = cfg.fog[1];
    fogState.targetClouds = cfg.clouds ?? 0.35;
    lightGoals.hemi = cfg.hemiIntensity ?? 0.72;
    lightGoals.sun = cfg.sunIntensity ?? 2.05;
    lightGoals.rim = cfg.rimIntensity ?? 0.62;
    lightGoals.exposure = cfg.exposure ?? 1.06;

    if (immediate) {
      skyColor.copy(targetSkyColor);
      skyDome.uniforms.topColor.value.copy(targetSkyTop);
      skyDome.uniforms.horizonColor.value.copy(targetSkyHorizon);
      skyDome.uniforms.groundColor.value.copy(targetSkyGround);
      skyDome.uniforms.sunColor.value.copy(targetSunColor);
      skyDome.uniforms.sunDir.value.copy(targetLightPos).normalize();
      skyDome.uniforms.cloudIntensity.value = fogState.targetClouds;
      hemi.color.copy(targetHemiSky);
      hemi.groundColor.copy(targetHemiGround);
      hemi.intensity = lightGoals.hemi;
      scene.fog.color.copy(targetSkyHorizon);
      scene.fog.near = fogState.near = fogState.targetNear;
      scene.fog.far = fogState.far = fogState.targetFar;
      key.color.copy(targetSunColor);
      key.intensity = lightGoals.sun;
      rim.intensity = lightGoals.rim;
      renderer.toneMappingExposure = lightGoals.exposure;
      key.position.copy(targetLightPos);
      key.target.position.set(0, 0, 0);
      key.target.updateMatrixWorld();
    }
  }

  function swapWorldGroup(nextWorld, immediate) {
    const isFirstWorld = !world;
    if (festivalOn) {
      world?.festival?.setActive(false);
      festivalOn = false;
      festivalFollow = false;
    }
    if (world) scene.remove(world.group);
    world = nextWorld;
    scene.add(world.group);
    applyWorldVisuals(world, immediate);
    renderer.shadowMap.needsUpdate = true;
    if (!driveMode) {
      if (overview) {
        const view = computeOverviewView();
        if (immediate) applyViewImmediate(view);
        else startCameraFlight(view);
      } else if (immediate) {
        updateFraming(!isFirstWorld && !world?.config.closeDirection, true);
      } else {
        const closeView = computeCloseView(!world?.config.closeDirection);
        startCameraFlight(closeView);
      }
    }
    hoverDirty = true;
  }

  // 3D 表面锚点与整车 2D 投影包围框计算
  let anchor;
  const projected = new THREE.Vector3();
  const anchorRay = new THREE.Raycaster();
  const anchorDirection = new THREE.Vector3();
  const cornerVec = new THREE.Vector3();

  function blocked(raycaster, distance) {
    if (!world?.occluders.length || distance <= 0.0002) return false;
    raycaster.far = distance - 0.0002;
    const hits = raycaster.intersectObjects(world.occluders, true);
    raycaster.far = Infinity;
    return hits.length > 0;
  }

  function computeCarScreenRect() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return null;
    pose.getBoundingSphere(sphere);
    const { center, radius } = sphere;
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    const rx = radius * 0.92;
    const ry = radius * 0.72;
    const rz = radius * 0.98;
    for (const dx of [-rx, rx]) {
      for (const dy of [-ry, ry]) {
        for (const dz of [-rz, rz]) {
          cornerVec.set(center.x + dx, center.y + dy, center.z + dz).project(camera);
          const sx = (cornerVec.x * 0.5 + 0.5) * w;
          const sy = (0.5 - cornerVec.y * 0.5) * h;
          if (sx < left) left = sx;
          if (sx > right) right = sx;
          if (sy < top) top = sy;
          if (sy > bottom) bottom = sy;
        }
      }
    }
    return {
      left: Math.max(0, left),
      right: Math.min(w, right),
      top: Math.max(0, top),
      bottom: Math.min(h, bottom),
      cx: (left + right) * 0.5,
      cy: (top + bottom) * 0.5,
    };
  }

  function updateAnchor() {
    if (driveMode || !anchor) return;
    const carRect = computeCarScreenRect();

    if (anchor.partIndex != null) {
      pose.getPartWorldCenter(anchor.partIndex, projected);
    } else {
      anchor.object.localToWorld(projected.copy(anchor.point));
    }
    anchorDirection.copy(projected).sub(camera.position);
    const distance = anchorDirection.length();
    projected.project(camera);
    const inView = Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1 && Math.abs(projected.z) <= 1;
    anchorRay.set(camera.position, anchorDirection.normalize());
    const visible = inView && !blocked(anchorRay, distance);
    events.onAnchorMove(
      visible
        ? {
            x: (projected.x * 0.5 + 0.5) * container.clientWidth,
            y: (0.5 - projected.y * 0.5) * container.clientHeight,
          }
        : null,
      carRect,
    );
  }

  const fire = createFireOutline(renderer);
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let hoverPoint = null;
  let hoverDirty = false;
  let externalHoverObject = null;

  function pick(x, y) {
    if (driveMode) return null;
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
    camera.updateMatrixWorld();
    ndc.set(((x - rect.left) / rect.width) * 2 - 1, 1 - ((y - rect.top) / rect.height) * 2);
    ray.setFromCamera(ndc, camera);
    for (const { object, point, distance } of ray.intersectObjects(model.children, true)) {
      let node = object;
      while (node && node !== model && !ids.has(node)) node = node.parent;
      if (ids.has(node)) return blocked(ray, distance) ? null : { object: node, point };
    }
    return null;
  }

  // 零件 5% 不透明度连续平滑淡化
  const FADED_OPACITY = 0.05;
  const partEntries = mappings.map(({ id, object }) => {
    const meshes = [];
    object.traverse((node) => {
      if (!node.isMesh || !node.material) return;
      node.castShadow = true;
      meshes.push({ mesh: node, original: node.material, faded: null });
    });
    return { id, meshes, opacity: 1, target: 1 };
  });
  let selectedId = null;

  function getAnimatedMaterial(entryMesh) {
    if (!entryMesh.faded) {
      const cloneOne = (mat) => {
        const copy = mat.clone();
        copy.userData.baseOpacity = mat.opacity;
        copy.transparent = true;
        copy.depthWrite = false;
        return copy;
      };
      entryMesh.faded = Array.isArray(entryMesh.original)
        ? entryMesh.original.map(cloneOne)
        : cloneOne(entryMesh.original);
    }
    return entryMesh.faded;
  }

  function stepPartFade(dt) {
    let anyActive = false;
    let shadowChanged = false;
    for (const part of partEntries) {
      if (Math.abs(part.opacity - part.target) <= 0.002) {
        if (part.opacity === part.target) continue;
        part.opacity = part.target;
      } else {
        part.opacity = damp(part.opacity, part.target, 12, dt);
        anyActive = true;
      }

      const restoreSolid = part.target >= 0.999 && part.opacity >= 0.992;
      const shouldCastShadow = part.opacity > 0.45;
      for (const item of part.meshes) {
        if (item.mesh.castShadow !== shouldCastShadow) {
          item.mesh.castShadow = shouldCastShadow;
          shadowChanged = true;
        }
        if (restoreSolid) {
          part.opacity = 1;
          item.mesh.material = item.original;
        } else {
          const animated = getAnimatedMaterial(item);
          if (Array.isArray(animated)) {
            for (const m of animated) m.opacity = m.userData.baseOpacity * part.opacity;
          } else {
            animated.opacity = animated.userData.baseOpacity * part.opacity;
          }
          item.mesh.material = animated;
        }
      }
    }
    if (shadowChanged) renderer.shadowMap.needsUpdate = true;
    return anyActive;
  }

  function stepAtmosphere(dt) {
    let active = false;
    const colorAlpha = 1 - Math.exp(-6.5 * dt);

    const lerpColor = (cur, target) => {
      const d = Math.abs(cur.r - target.r) + Math.abs(cur.g - target.g) + Math.abs(cur.b - target.b);
      if (d > 0.001) {
        cur.lerp(target, colorAlpha);
        active = true;
      } else if (d > 0) {
        cur.copy(target);
      }
    };

    lerpColor(skyColor, targetSkyColor);
    lerpColor(skyDome.uniforms.topColor.value, targetSkyTop);
    lerpColor(skyDome.uniforms.horizonColor.value, targetSkyHorizon);
    lerpColor(skyDome.uniforms.groundColor.value, targetSkyGround);
    lerpColor(skyDome.uniforms.sunColor.value, targetSunColor);
    lerpColor(hemi.color, targetHemiSky);
    lerpColor(hemi.groundColor, targetHemiGround);
    lerpColor(key.color, targetSunColor);
    scene.fog.color.copy(skyDome.uniforms.horizonColor.value);

    if (Math.abs(skyDome.uniforms.cloudIntensity.value - fogState.targetClouds) > 0.002) {
      skyDome.uniforms.cloudIntensity.value = damp(skyDome.uniforms.cloudIntensity.value, fogState.targetClouds, 5, dt);
      active = true;
    }

    if (!driveMode) {
      if (key.position.distanceToSquared(targetLightPos) > 1e-4) {
        key.position.lerp(targetLightPos, colorAlpha);
        skyDome.uniforms.sunDir.value.copy(key.position).normalize();
        renderer.shadowMap.needsUpdate = true;
        active = true;
      } else if (!key.position.equals(targetLightPos)) {
        key.position.copy(targetLightPos);
        skyDome.uniforms.sunDir.value.copy(key.position).normalize();
        renderer.shadowMap.needsUpdate = true;
      }
      if (key.target.position.lengthSq() > 1e-6) {
        key.target.position.set(0, 0, 0);
        key.target.updateMatrixWorld();
      }
    }

    if (Math.abs(fogState.near - fogState.targetNear) > 0.05 || Math.abs(fogState.far - fogState.targetFar) > 0.05) {
      fogState.near = damp(fogState.near, fogState.targetNear, 6.5, dt);
      fogState.far = damp(fogState.far, fogState.targetFar, 6.5, dt);
      scene.fog.near = fogState.near;
      scene.fog.far = fogState.far;
      active = true;
    } else {
      fogState.near = scene.fog.near = fogState.targetNear;
      fogState.far = scene.fog.far = fogState.targetFar;
    }

    const dampScalar = (cur, target, setFn) => {
      if (Math.abs(cur - target) > 0.002) {
        setFn(damp(cur, target, 6.5, dt));
        active = true;
      } else if (cur !== target) {
        setFn(target);
      }
    };
    dampScalar(hemi.intensity, lightGoals.hemi, (v) => { hemi.intensity = v; });
    dampScalar(key.intensity, lightGoals.sun, (v) => { key.intensity = v; });
    dampScalar(rim.intensity, lightGoals.rim, (v) => { rim.intensity = v; });
    dampScalar(renderer.toneMappingExposure, lightGoals.exposure, (v) => { renderer.toneMappingExposure = v; });

    return active;
  }

  function stepWorldFade(dt) {
    if (worldFade.phase === 'idle') return false;
    if (worldFade.phase === 'in') {
      worldFade.value = Math.min(0.86, worldFade.value + dt * 5.2);
      events.onWorldTransition?.(worldFade.value);
      if (worldFade.value >= 0.85) {
        if (worldFade.pending) {
          swapWorldGroup(worldFade.pending, false);
          worldFade.pending = null;
        }
        worldFade.phase = 'out';
      }
      return true;
    }
    worldFade.value = damp(worldFade.value, 0, 10, dt);
    if (worldFade.value <= 0.008) {
      worldFade.value = 0;
      worldFade.phase = 'idle';
      events.onWorldTransition?.(0);
      return false;
    }
    events.onWorldTransition?.(worldFade.value);
    return true;
  }

  function stepOverviewRoam(dt) {
    if (!overview || driveMode) {
      roamVel.set(0, 0, 0);
      return false;
    }
    const hasInput = Math.abs(roamInput.x) > 0.01 || Math.abs(roamInput.y) > 0.01;
    if (!hasInput && roamVel.lengthSq() < 1e-5) {
      roamVel.set(0, 0, 0);
      return false;
    }
    if (hasInput) cameraFlight = null;

    camera.getWorldDirection(roamForward);
    roamForward.y = 0;
    if (roamForward.lengthSq() < 1e-6) roamForward.set(0, 0, -1);
    else roamForward.normalize();
    roamRight.crossVectors(roamForward, UP_AXIS).normalize();

    const dist = Math.max(1.2, camera.position.distanceTo(controls.target));
    const maxSpeed = Math.min(24, Math.max(2.2, dist * 0.45));
    const goalVx = (roamForward.x * roamInput.y + roamRight.x * roamInput.x) * maxSpeed;
    const goalVz = (roamForward.z * roamInput.y + roamRight.z * roamInput.x) * maxSpeed;

    roamVel.x = damp(roamVel.x, goalVx, 10, dt);
    roamVel.z = damp(roamVel.z, goalVz, 10, dt);

    const stepX = roamVel.x * dt;
    const stepZ = roamVel.z * dt;
    const bounds = world?.config.roamBounds ?? { minX: -40, maxX: 40, minZ: -40, maxZ: 40 };
    const nextTx = Math.min(bounds.maxX, Math.max(bounds.minX, controls.target.x + stepX));
    const nextTz = Math.min(bounds.maxZ, Math.max(bounds.minZ, controls.target.z + stepZ));
    const appliedX = nextTx - controls.target.x;
    const appliedZ = nextTz - controls.target.z;

    controls.target.x = nextTx;
    controls.target.z = nextTz;
    camera.position.x += appliedX;
    camera.position.z += appliedZ;
    return hasInput || roamVel.lengthSq() > 1e-5;
  }

  // 使用预烘焙 O(1) 真实柏油高度与横坡表贴地，耗时 <0.002ms，彻底消除 27.9 万面 CPU Raycast 卡顿！
  const surfaceState = { y: 0, bankRoll: 0, initialized: false };
  let shadowFrameToggle = 0;

  function stepSpaDrive(dt) {
    if (!spaEngine) return false;
    const st = spaEngine.step(dt);

    // 同步点亮 3D 斯帕发车龙门架上的 5 组实体 F1 红灯！
    world?.startGantry?.setLights(st.phase === 'countdown' ? st.lightsLit : 0);

    if (st.phase === 'countdown' && st.lightsLit > prevLightsLit) {
      audio.playBeep(520, 0.11, 0.24);
    }
    if (prevDrivePhase === 'countdown' && st.phase === 'racing') {
      audio.playBeep(980, 0.26, 0.34);
    }
    if (prevDrivePhase === 'racing' && st.phase === 'finished') {
      audio.playBeep(880, 0.15, 0.32);
      setTimeout(() => audio.playBeep(1174, 0.28, 0.34), 130);
    }
    prevLightsLit = st.lightsLit;
    prevDrivePhase = st.phase;

    audio.updateEngine({
      rpm: st.rpm,
      throttle: st.phase === 'finished' ? 0 : st.rpm > 5800 ? 0.85 : 0.2,
      surface: st.surface,
      speedKmh: st.speedKmh,
      shiftFlash: st.shiftFlash,
      slipIntensity: st.slipIntensity,
      downshiftBlip: st.downshiftBlip,
    });

    // O(1) 实时查询预烘焙真实 3D 柏油高度与横坡角，上坡瞬间抬升绝不埋地穿模！
    const surf = world?.track?.sampleSurface
      ? world.track.sampleSurface(st.x, st.z, st.trackIndex)
      : null;
    const targetY = (surf ? surf.surfaceY : st.y) + 0.002;
    const targetBank = surf ? surf.bankRoll : 0;
    if (!surfaceState.initialized) {
      surfaceState.initialized = true;
      surfaceState.y = targetY;
      surfaceState.bankRoll = targetBank;
    } else {
      surfaceState.y = targetY > surfaceState.y ? targetY : damp(surfaceState.y, targetY, 32, dt);
      surfaceState.bankRoll = damp(surfaceState.bankRoll, targetBank, 18, dt);
    }
    const carY = surfaceState.y;

    carRig.position.set(st.x, carY + st.heave, st.z);
    carRig.rotation.order = 'YXZ';
    carRig.rotation.set(st.pitch, st.yaw, surfaceState.bankRoll + st.roll);
    // 真实前轮左右转向 + 四轮高速同心滚动（保留初始 +90° 姿态 + 共享主销）
    applyWheelTransform(st.wheelSpin, st.frontSteerRad);

    // 高侧滑或冲入砂石缓冲区时，后双轮扬起烟雾/沙尘粒子
    const sinY = Math.sin(st.yaw);
    const cosY = Math.cos(st.yaw);
    if ((st.slipIntensity > 0.22 || (st.surface === 'offtrack' && st.speedKmh > 20)) && st.speedKmh > 12) {
      const dust = st.surface === 'offtrack';
      for (const side of [-0.036, 0.036]) {
        const wx = st.x - sinY * 0.068 - cosY * side;
        const wz = st.z - cosY * 0.068 + sinY * side;
        tirePlume.emit(
          wx,
          carY + 0.012,
          wz,
          -sinY * 0.25 + (Math.random() - 0.5) * 0.12,
          0.08 + Math.random() * 0.08,
          -cosY * 0.25 + (Math.random() - 0.5) * 0.12,
          0.32 + Math.random() * 0.18,
        );
      }
      tirePlume.step(dt, dust ? 0.55 : 0.42, dust ? 0xb5a68e : 0xe4e8ec);
    } else {
      tirePlume.step(dt, 0.42);
    }

    // 静止时不重复刷新阴影贴图；高速行驶时隔帧轻刷以保持满帧丝滑
    if (!driveShadowPrimed || (st.speedKmh > 0.2 && (shadowFrameToggle++ & 1) === 0)) {
      driveShadowPrimed = true;
      key.target.position.set(st.x, carY, st.z);
      key.target.updateMatrixWorld();
      key.position.set(st.x + targetLightPos.x, carY + targetLightPos.y, st.z + targetLightPos.z);
      renderer.shadowMap.needsUpdate = true;
    }

    const speedRatio = Math.min(1, st.speedKmh / (REF_HIGH_SPEED_KMH + 20));

    if (firstPerson) {
      // 真实 F1 车手第一人称驾驶舱视角：隐藏头盔，位于 Halo 拱梁下方平视前翼与双前轮
      carRig.updateMatrixWorld(true);
      fpvEye.set(0, 0.0345, 0.018).applyMatrix4(carRig.matrixWorld);
      fpvTarget.set(-st.steerAngle * 0.04, 0.032, 0.75).applyMatrix4(carRig.matrixWorld);
      fpvUp.set(0, 1, 0).applyQuaternion(carRig.quaternion);

      camera.position.copy(fpvEye);
      controls.target.copy(fpvTarget);
      camera.up.copy(fpvUp);
      camera.fov = damp(camera.fov, 60 + speedRatio * 14, 9, dt);
      camera.near = 0.004;
      camera.updateProjectionMatrix();
      camera.lookAt(controls.target);
    } else {
      // 真实 F1 动感追尾机位（跟随车尾实际速度矢量与侧滑）
      const backDist = 0.42 + speedRatio * 0.11;
      const height = 0.152 + speedRatio * 0.024;

      driveCamPos.set(
        st.x - sinY * backDist - cosY * st.steerAngle * 0.055,
        carY + height,
        st.z - cosY * backDist + sinY * st.steerAngle * 0.055,
      );
      driveCamTarget.set(
        st.x + sinY * (0.3 + speedRatio * 0.34) - cosY * st.steerAngle * 0.03,
        carY + 0.054,
        st.z + cosY * (0.3 + speedRatio * 0.34) + sinY * st.steerAngle * 0.03,
      );

      const camAlpha = 1 - Math.exp(-11.5 * dt);
      if (camera.position.distanceToSquared(driveCamPos) < 1e-8) camera.position.copy(driveCamPos);
      else camera.position.lerp(driveCamPos, camAlpha);
      if (controls.target.distanceToSquared(driveCamTarget) < 1e-8) controls.target.copy(driveCamTarget);
      else controls.target.lerp(driveCamTarget, 1 - Math.exp(-14 * dt));
      camera.up.set(0, 1, 0);
      camera.fov = damp(camera.fov, 44 + speedRatio * 17, 7, dt);
      camera.near = 0.01;
      camera.updateProjectionMatrix();
      camera.lookAt(controls.target);
    }

    events.onDriveTelemetry?.({
      mode: 'spa',
      phase: st.phase,
      lightsLit: st.lightsLit,
      speedKmh: st.speedKmh,
      gear: st.gear,
      rpm: st.rpm,
      lapTime: st.lapTime,
      progress: st.progress,
      maxSpeedKmh: st.maxSpeedKmh,
      surface: st.surface,
      steerAngle: st.steerAngle,
    });
    return true;
  }

  function stepStreetDrive(dt) {
    if (!streetEngine) return false;
    streetEngine.setObstacles(festivalOn && world?.festival ? world.festival.getObstacles() : []);
    const st = streetEngine.step(dt);

    audio.updateEngine({
      rpm: st.rpm,
      throttle: st.speedKmh > 12 ? 0.8 : 0.25,
      surface: st.surface,
      speedKmh: st.speedKmh,
      shiftFlash: st.shiftFlash,
      downshiftBlip: st.downshiftBlip,
      slipIntensity: st.slipIntensity,
    });

    carRig.position.set(st.x, st.heave, st.z);
    carRig.rotation.order = 'YXZ';
    carRig.rotation.set(st.pitch, st.yaw, st.roll);
    applyWheelTransform(st.wheelSpin, st.frontSteerRad);

    const sinY = Math.sin(st.yaw);
    const cosY = Math.cos(st.yaw);
    if (st.slipIntensity > 0.22 && st.speedKmh > 12) {
      for (const side of [-0.036, 0.036]) {
        const wx = st.x - sinY * 0.068 - cosY * side;
        const wz = st.z - cosY * 0.068 + sinY * side;
        tirePlume.emit(
          wx,
          0.012,
          wz,
          -sinY * 0.22 + (Math.random() - 0.5) * 0.1,
          0.07 + Math.random() * 0.06,
          -cosY * 0.22 + (Math.random() - 0.5) * 0.1,
          0.3 + Math.random() * 0.15,
        );
      }
      tirePlume.step(dt, 0.42, 0xe4e8ec);
    } else {
      tirePlume.step(dt, 0.42);
    }

    if (!driveShadowPrimed || (st.speedKmh > 0.2 && (shadowFrameToggle++ & 1) === 0)) {
      driveShadowPrimed = true;
      key.target.position.set(st.x, 0, st.z);
      key.target.updateMatrixWorld();
      key.position.set(st.x + targetLightPos.x, targetLightPos.y, st.z + targetLightPos.z);
      renderer.shadowMap.needsUpdate = true;
    }

    const speedRatio = Math.min(1, st.speedKmh / 160);

    if (firstPerson) {
      carRig.updateMatrixWorld(true);
      fpvEye.set(0, 0.0345, 0.018).applyMatrix4(carRig.matrixWorld);
      fpvTarget.set(-st.steerAngle * 0.04, 0.032, 0.75).applyMatrix4(carRig.matrixWorld);
      fpvUp.set(0, 1, 0).applyQuaternion(carRig.quaternion);

      camera.position.copy(fpvEye);
      controls.target.copy(fpvTarget);
      camera.up.copy(fpvUp);
      camera.fov = damp(camera.fov, 60 + speedRatio * 14, 9, dt);
      camera.near = 0.004;
      camera.updateProjectionMatrix();
      camera.lookAt(controls.target);
    } else {
      const backDist = 0.40 + speedRatio * 0.08;
      const height = 0.15;

      driveCamPos.set(
        st.x - sinY * backDist - cosY * st.steerAngle * 0.045,
        height,
        st.z - cosY * backDist + sinY * st.steerAngle * 0.045,
      );
      driveCamTarget.set(
        st.x + sinY * (0.28 + speedRatio * 0.24) - cosY * st.steerAngle * 0.03,
        0.052,
        st.z + cosY * (0.28 + speedRatio * 0.24) + sinY * st.steerAngle * 0.03,
      );

      if (camera.position.distanceToSquared(driveCamPos) < 1e-8) camera.position.copy(driveCamPos);
      else camera.position.lerp(driveCamPos, 1 - Math.exp(-12 * dt));
      if (controls.target.distanceToSquared(driveCamTarget) < 1e-8) controls.target.copy(driveCamTarget);
      else controls.target.lerp(driveCamTarget, 1 - Math.exp(-15 * dt));
      camera.up.set(0, 1, 0);
      camera.fov = damp(camera.fov, 46 + speedRatio * 10, 7, dt);
      camera.near = 0.01;
      camera.updateProjectionMatrix();
      camera.lookAt(controls.target);
    }

    events.onDriveTelemetry?.({
      mode: 'street',
      speedKmh: st.speedKmh,
      gear: st.gear,
      rpm: st.rpm,
      steerAngle: st.steerAngle,
      elapsed: st.elapsed,
      streetName: st.streetName,
      blockedByDragon: st.blockedByDragon,
    });
    return true;
  }

  function stepCamera(dt) {
    if (driveMode) return false;
    let active = false;

    if (hasUnclipped) {
      camera.position.copy(unclippedCamPos);
    }

    if (cameraFlight) {
      const factor = 1 - Math.exp(-7.5 * dt);
      camera.position.lerp(cameraFlight.eye, factor);
      controls.target.lerp(cameraFlight.target, factor);
      camera.fov = damp(camera.fov, cameraFlight.fov, 7.5, dt);
      camera.near = damp(camera.near, cameraFlight.near, 8.5, dt);
      camera.updateProjectionMatrix();

      unclippedCamPos.copy(camera.position);
      hasUnclipped = true;

      const posLeft = unclippedCamPos.distanceTo(cameraFlight.eye);
      const tgtLeft = controls.target.distanceTo(cameraFlight.target);
      const fovLeft = Math.abs(camera.fov - cameraFlight.fov);
      if (posLeft < 0.002 && tgtLeft < 0.002 && fovLeft < 0.05) {
        applyViewImmediate(cameraFlight);
      } else {
        clampCameraWithColliders();
        active = true;
      }
      return active;
    }

    if (framingGoal && !overview && !isUserOrbiting) {
      const factor = 1 - Math.exp(-8.5 * dt);
      controls.target.lerp(framingGoal.target, factor);
      tempVec.copy(camera.position).sub(controls.target);
      const currentDist = tempVec.length();
      if (currentDist > 1e-6) {
        const nextDist = damp(currentDist, framingGoal.distance, 8.5, dt);
        tempVec.multiplyScalar(nextDist / currentDist);
        camera.position.copy(controls.target).add(tempVec);
      }
      const distLeft = Math.abs(currentDist - framingGoal.distance);
      const tgtLeft = controls.target.distanceTo(framingGoal.target);
      if (distLeft < 0.0006 && tgtLeft < 0.0006) {
        framingGoal = null;
      } else {
        active = true;
      }
    }

    if (stepOverviewRoam(dt)) active = true;

    prevCamPos.copy(camera.position);
    prevTarget.copy(controls.target);
    controls.update(dt);
    const orbitMoving =
      prevCamPos.distanceToSquared(camera.position) > 1e-10 ||
      prevTarget.distanceToSquared(controls.target) > 1e-10;
    unclippedCamPos.copy(camera.position);
    hasUnclipped = true;
    clampCameraWithColliders();
    return active || orbitMoving || isUserOrbiting;
  }

  let frame = 0;
  let lastNow = 0;
  let lost = false;

  function invalidate() {
    if (!frame && !lost && !container.hidden) {
      frame = requestAnimationFrame(tick);
    }
  }

  function tick(now) {
    frame = 0;
    if (lost || !world || container.hidden) return;
    const dt = lastNow ? clampDt((now - lastNow) / 1000) : 1 / 60;
    lastNow = now;

    // 让天空球随相机平移，永不穿出天空边界，并缓慢飘云
    skyDome.mesh.position.copy(camera.position);
    skyDome.uniforms.time.value = now / 1000;

    let keepGoing = false;

    if (explodeActive) {
      const stillMoving = stepSpring(
        explodeSpring,
        explodeTarget,
        { stiffness: 95, damping: 18.5, precision: 0.0004 },
        dt,
      );
      pose.set(explodeSpring.value, { stagger: true });
      renderer.shadowMap.needsUpdate = true;
      if (!overview && !driveMode) {
        pose.getBoundingSphere(sphere);
        const angle = (camera.fov * Math.PI) / 360;
        const smallerAngle = Math.min(angle, Math.atan(Math.tan(angle) * camera.aspect));
        baseDistance = (Math.max(sphere.radius, 0.001) * 1.15) / Math.sin(smallerAngle);
        controls.minDistance = baseDistance * 0.34;
        controls.maxDistance = baseDistance * 4;
        framingGoal = {
          target: sphere.center.clone(),
          distance: baseDistance * lockedZoomFactor,
          maxPolarAngle: Math.PI / 2 - (world?.config.closeElevation ?? 0.075),
        };
      }
      if (!stillMoving) {
        explodeActive = false;
        hoverDirty = true;
      } else {
        keepGoing = true;
      }
    }

    if (stepPartFade(dt)) keepGoing = true;
    if (stepAtmosphere(dt)) keepGoing = true;
    if (stepWorldFade(dt)) keepGoing = true;

    if (festivalOn && world?.festival) {
      world.festival.update(dt, camera, renderer);
      if (festivalFollow && !driveMode) {
        world.festival.getFocus(festivalFocus);
        focusDelta.subVectors(festivalFocus, lastFestivalFocus);
        controls.target.add(focusDelta);
        camera.position.add(focusDelta);
        if (hasUnclipped) unclippedCamPos.add(focusDelta);
        if (cameraFlight) {
          cameraFlight.eye.add(focusDelta);
          cameraFlight.target.add(focusDelta);
        }
        lastFestivalFocus.copy(festivalFocus);
      }
      keepGoing = true;
    }

    if (driveMode === 'spa') {
      if (stepSpaDrive(dt)) keepGoing = true;
    } else if (driveMode === 'street') {
      if (stepStreetDrive(dt)) keepGoing = true;
    } else if (stepCamera(dt)) {
      keepGoing = true;
    }

    if (festivalOn && bloom) {
      bloom.render();
    } else {
      renderer.render(scene, camera);
    }

    if (!driveMode && hoverDirty && !isUserOrbiting) {
      hoverDirty = false;
      const hovered = externalHoverObject ?? (hoverPoint ? pick(hoverPoint.x, hoverPoint.y)?.object ?? null : null);
      fire.select(hovered);
      renderer.domElement.classList.toggle('is-hovering', hovered !== null);
    }
    fire.render(camera, now, dt);
    updateAnchor();

    if (keepGoing || fire.animated) {
      invalidate();
    } else {
      lastNow = 0;
    }
  }

  controls.addEventListener('start', () => {
    if (driveMode) return;
    isUserOrbiting = true;
    cameraFlight = null;
    framingGoal = null;
    invalidate();
  });
  controls.addEventListener('end', () => {
    if (driveMode) return;
    isUserOrbiting = false;
    if (!overview && baseDistance > 0) {
      const refEye = hasUnclipped ? unclippedCamPos : camera.position;
      lockedZoomFactor = refEye.distanceTo(controls.target) / baseDistance;
    }
    if (hoverPoint) hoverDirty = true;
    invalidate();
  });
  controls.addEventListener('change', () => {
    if (!driveMode && !isUserOrbiting && hoverPoint) hoverDirty = true;
    invalidate();
  });

  renderer.domElement.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    lost = true;
    audio.stopEngine();
    events.onContextLost();
  });
  container.append(renderer.domElement);
  controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    fire.resize(width, height);
    const wasPortrait = camera.aspect < 0.9;
    camera.aspect = width / height;
    if (!driveMode) {
      if (overview && wasPortrait !== camera.aspect < 0.9) {
        applyViewImmediate(computeOverviewView());
      } else if (overview) {
        camera.updateProjectionMatrix();
      } else {
        updateFraming(true, true);
      }
    } else {
      camera.updateProjectionMatrix();
    }
    hoverDirty = true;
    invalidate();
  }
  new ResizeObserver(resize).observe(container);
  updateFraming(false, true);
  resize();

  let press;
  function setHover(event) {
    if (driveMode) return;
    hoverPoint =
      event && event.pointerType === 'mouse' && !event.buttons
        ? { x: event.clientX, y: event.clientY }
        : null;
    hoverDirty = true;
    invalidate();
  }
  renderer.domElement.addEventListener('pointermove', setHover);
  renderer.domElement.addEventListener('pointerleave', () => setHover(null));
  renderer.domElement.addEventListener('pointerdown', (event) => {
    if (driveMode) return;
    setHover(null);
    press = event.isPrimary && event.button === 0 ? new THREE.Vector2(event.clientX, event.clientY) : null;
  });
  renderer.domElement.addEventListener('pointercancel', () => {
    press = null;
    setHover(null);
  });
  renderer.domElement.addEventListener('pointerup', (event) => {
    if (driveMode) return;
    setHover(event);
    if (!press || !event.isPrimary) return;
    const click = press.distanceTo(new THREE.Vector2(event.clientX, event.clientY)) < 5;
    press = null;
    if (!click) return;
    const hit = pick(event.clientX, event.clientY);
    if (!hit) {
      events.onSelect(null);
      return;
    }
    const { object, point } = hit;
    events.onSelect(ids.get(object), { object, point: object.worldToLocal(point.clone()) });
  });

  function resetCarRig() {
    surfaceState.initialized = false;
    driveShadowPrimed = false;
    carRig.position.set(0, 0, 0);
    carRig.rotation.set(0, 0, 0);
    applyWheelTransform(0, 0);
    tirePlume.reset();
    world?.startGantry?.setLights(0);
    syncHelmetVisibility();
    key.target.position.set(0, 0, 0);
    key.target.updateMatrixWorld();
    key.position.copy(targetLightPos);
    renderer.shadowMap.needsUpdate = true;
  }

  return {
    getWorldId() {
      return world?.id ?? null;
    },
    getDriveMode() {
      return driveMode;
    },
    async setWorld(id, { immediate = false, onWorldProgress } = {}) {
      const request = ++worldRequest;
      if (world?.id === id) return true;
      const estimated = getWorldEstimatedBytes(id);
      const isInitial = !world || immediate;
      const loaded = await loadWorld(id, (progress) => {
        const ratio = normalizeLoadProgress(progress.loaded, progress.total, estimated || 2_000_000);
        if (isInitial) {
          reportProgress(0.86 + ratio * 0.1, '构建默认三维场景');
        } else {
          onWorldProgress?.(ratio);
        }
      });
      if (request !== worldRequest || lost) return false;
      const nextWorld = { id, ...loaded };
      if (isInitial) {
        swapWorldGroup(nextWorld, true);
        reportProgress(0.98, '渲染首帧画面');
        renderer.render(scene, camera);
        reportProgress(1, '就绪');
        invalidate();
        return true;
      }
      worldFade.pending = nextWorld;
      worldFade.phase = 'in';
      invalidate();
      return true;
    },
    setOverview(next, { immediate = false } = {}) {
      if (!world || overview === next || driveMode) return;
      if (next) {
        const refEye = hasUnclipped ? unclippedCamPos : camera.position;
        lastClose = {
          eye: refEye.clone(),
          target: controls.target.clone(),
          zoomFactor: baseDistance > 0 ? refEye.distanceTo(controls.target) / baseDistance : 1,
        };
      } else {
        roamInput.x = 0;
        roamInput.y = 0;
        roamVel.set(0, 0, 0);
      }
      overview = next;
      if (overview) {
        const view = computeOverviewView();
        if (immediate) applyViewImmediate(view);
        else startCameraFlight(view);
      } else {
        lockedZoomFactor = lastClose?.zoomFactor ?? 1;
        const closeView = computeCloseView(false);
        if (lastClose) {
          const dir = lastClose.eye.clone().sub(lastClose.target);
          if (dir.lengthSq() > 1e-8) {
            closeView.eye.copy(closeView.target).addScaledVector(dir.normalize(), closeView.baseDistance * lockedZoomFactor);
          }
        }
        if (immediate) applyViewImmediate(closeView);
        else startCameraFlight(closeView);
      }
      hoverDirty = true;
      invalidate();
    },
    setRoamInput(x, y) {
      roamInput.x = Math.max(-1, Math.min(1, x));
      roamInput.y = Math.max(-1, Math.min(1, y));
      if (overview && !driveMode) invalidate();
    },
    explode(amount, { immediate = false } = {}) {
      const clamped = Math.min(1, Math.max(0, amount));
      explodeTarget = clamped;
      if (!overview && !driveMode && baseDistance > 0) {
        const refEye = hasUnclipped ? unclippedCamPos : camera.position;
        lockedZoomFactor = refEye.distanceTo(controls.target) / baseDistance;
      }
      if (immediate) {
        explodeSpring.value = clamped;
        explodeSpring.velocity = 0;
        explodeActive = false;
        pose.set(clamped, { stagger: true });
        if (!driveMode) updateFraming(true, true);
        renderer.shadowMap.needsUpdate = true;
        hoverDirty = true;
        invalidate();
        return;
      }
      explodeActive = true;
      invalidate();
    },
    highlightPart(id) {
      const idx = id ? indexById.get(id) : undefined;
      externalHoverObject = idx != null ? mappings[idx].object : null;
      hoverDirty = true;
      invalidate();
    },
    select(id, hit) {
      if (id && !hit) {
        const idx = indexById.get(id);
        anchor = idx != null ? { partIndex: idx } : null;
      } else {
        anchor = hit ?? null;
      }
      if (id !== selectedId) {
        selectedId = id;
        for (const part of partEntries) {
          part.target = !id || part.id === id ? 1 : FADED_OPACITY;
        }
      }
      invalidate();
    },
    startDrive(mode) {
      if (!world) return false;
      driveSavedOverview = overview;
      driveSavedExplode = explodeTarget;
      overview = false;
      roamInput.x = 0;
      roamInput.y = 0;
      roamVel.set(0, 0, 0);
      externalHoverObject = null;
      fire.select(null);
      hoverPoint = null;
      renderer.domElement.classList.remove('is-hovering');
      controls.enabled = false;
      cameraFlight = null;
      framingGoal = null;

      if (firstPerson) {
        explodeTarget = 0;
        explodeActive = false;
        pose.set(0);
      } else {
        explodeTarget = 0;
        explodeActive = true;
      }
      resetCarRig();
      prevLightsLit = 0;
      prevDrivePhase = '';

      if (mode === 'spa') {
        if (!world.track) return false;
        driveMode = 'spa';
        spaEngine = createRaceEngine(world.track);
        streetEngine = null;
        syncHelmetVisibility();
        // 驾驶期隐藏 88 个地图铭牌省 Draw Call，并限制 DPR<=1.5 保满帧丝滑
        if (world.legendGroup) world.legendGroup.visible = false;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        audio.startEngine();
        invalidate();
        return true;
      }

      if (mode === 'street') {
        if (!world.drive) return false;
        driveMode = 'street';
        spaEngine = null;
        streetEngine = createFreeDriveEngine(world.drive);
        syncHelmetVisibility();
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        audio.startEngine();
        invalidate();
        return true;
      }
      return false;
    },
    setDriveInput(input) {
      spaEngine?.setInput(input);
      streetEngine?.setInput(input);
    },
    restartDrive() {
      if (!driveMode) return;
      prevLightsLit = 0;
      prevDrivePhase = '';
      resetCarRig();
      if (driveMode === 'spa' && spaEngine) {
        spaEngine.reset();
        audio.startEngine();
      } else if (driveMode === 'street' && streetEngine) {
        streetEngine.reset();
        audio.startEngine();
      }
      invalidate();
    },
    stopDrive() {
      if (!driveMode) return;
      driveMode = null;
      spaEngine = null;
      streetEngine = null;
      syncHelmetVisibility();
      audio.stopEngine();
      camera.up.set(0, 1, 0);
      camera.near = 0.01;
      camera.updateProjectionMatrix();
      if (world?.legendGroup) world.legendGroup.visible = true;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      resetCarRig();
      controls.enabled = true;
      explodeTarget = driveSavedExplode;
      explodeActive = true;
      overview = driveSavedOverview;
      if (overview) {
        startCameraFlight(computeOverviewView());
      } else {
        startCameraFlight(computeCloseView(false));
      }
      hoverDirty = true;
      invalidate();
    },
    setFirstPerson(enabled) {
      firstPerson = Boolean(enabled);
      syncHelmetVisibility();
      if (firstPerson && driveMode) {
        explodeTarget = 0;
        explodeActive = false;
        pose.set(0);
      }
      if (!firstPerson) {
        camera.up.set(0, 1, 0);
        camera.near = 0.01;
        camera.updateProjectionMatrix();
      }
      invalidate();
      return firstPerson;
    },
    getFirstPerson() {
      return firstPerson;
    },
    setAudioMuted(muted) {
      audio.setMuted(muted);
      return audio.muted;
    },
    async setFestival(on) {
      const next = Boolean(on);
      if (next && worldFade.pending && worldFade.pending.id === 'tai-hang') {
        swapWorldGroup(worldFade.pending, false);
        worldFade.pending = null;
        worldFade.phase = 'out';
      }
      if (!world?.createFestival) return false;
      if (!next) {
        festivalOn = false;
        festivalFollow = false;
        world.festival?.setActive(false);
        applyWorldVisuals(world, false);
        invalidate();
        return false;
      }
      if (!world.festival) {
        world.festival = await world.createFestival();
      }
      if (!bloom) {
        const { createBloom } = await import('./festival-fx.js');
        bloom = createBloom(renderer, scene, camera);
      }
      if (world?.id !== 'tai-hang' || lost) return false;
      festivalOn = true;
      festivalFollow = true;
      world.festival.setActive(true);
      world.festival.update(0, camera, renderer);
      world.festival.getFocus(festivalFocus);
      lastFestivalFocus.copy(festivalFocus);
      if (!driveMode) {
        startCameraFlight({
          eye: festivalFocus.clone().add(new THREE.Vector3(-0.15, 0.44, 0.92)),
          target: festivalFocus.clone(),
          fov: 48,
          near: 0.01,
          minDistance: 0.12,
          maxDistance: 18,
          maxPolarAngle: Math.PI / 2 - 0.06,
        });
      }
      applyWorldVisuals(world, false);
      invalidate();
      return true;
    },
    getFestivalState() {
      if (!festivalOn || !world?.festival) return null;
      return { ...world.festival.getState(), follow: festivalFollow };
    },
    setFestivalFollow(on) {
      festivalFollow = Boolean(on);
      if (festivalFollow && festivalOn && world?.festival) {
        world.festival.getFocus(lastFestivalFocus);
      }
    },
    setFestivalMuted(m) {
      return world?.festival?.setMuted(m) ?? false;
    },
  };
}
