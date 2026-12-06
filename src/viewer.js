import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createFireOutline } from './fire-outline.js';
import { createCarPose } from './car-pose.js';
import { loadSpaWorld, SPA_ESTIMATED_BYTES } from './worlds.js';
import { clampDt, damp, normalizeLoadProgress, stepSpring } from './motion.js';
import { REF_HIGH_SPEED_KMH, createRaceEngine } from './spa-drive.js';
import { createComputerRacer, generateReferenceLap, stepAiDuel } from './race-rival.js';
import { createGhostPlayback, createLapRecorder } from './ghost-lap.js';
import { clampTargetOutsideBuildings, resolveCameraPosition } from './camera-guard.js';
import { createEngineAudio } from './engine-audio.js';
import { createOutdoorEnvironment, createSkyDome } from './spa-enhance.js';

const DRAGON_ESTIMATED_BYTES = 18_350_000;
const ANDROID_HIGH_QUALITY = import.meta.env.MODE === 'android';
const ANDROID_PIXEL_LIMIT = 3840 * 2160;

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
  reportProgress(0.05, 'Starting the 3D engine');

  const coarsePointer = window.matchMedia('(any-pointer: coarse)').matches;
  const renderer = new THREE.WebGLRenderer({
    antialias: ANDROID_HIGH_QUALITY || !coarsePointer,
    powerPreference: 'high-performance',
  });
  const gl = renderer.getContext();
  const maxRenderSize = ANDROID_HIGH_QUALITY ? gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) : 0;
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
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D model of the Dragon Dance race car');

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  let model;
  let mappings;
  let helmetNode = null;
  try {
    reportProgress(0.08, 'Loading the race car');
    ({ scene: model } = await loader.loadAsync('./assets/dragon.glb', (progress) => {
      const p = normalizeLoadProgress(progress.loaded, progress.total, DRAGON_ESTIMATED_BYTES);
      reportProgress(0.08 + p * 0.7, 'Loading the race car');
    }));
    reportProgress(0.8, 'Preparing car parts');
    const nodes = new Map(model.children.map((node) => [node.name, node]));
    helmetNode = nodes.get('helmet') ?? null;
    mappings = parts.map(({ id, offset }) => {
      const object = nodes.get(id);
      if (!object) throw new Error(`Missing glTF part: ${id}`);
      return { id, object, home: object.position.clone(), travel: new THREE.Vector3(...offset) };
    });
    reportProgress(0.86, 'Building the 3D scene');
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
  const rivalRig = new THREE.Group();
  const rivalModel = model.clone();
  const rivalMaterial = new THREE.MeshStandardMaterial({ color: 0x55bfff, roughness: 0.45, metalness: 0.2 });
  const ghostMaterial = new THREE.MeshBasicMaterial({ color: 0x82d8ff, transparent: true, opacity: 0.32, depthWrite: false });
  const rivalMeshes = [];
  rivalModel.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = false;
    node.receiveShadow = false;
    rivalMeshes.push(node);
  });
  rivalRig.add(rivalModel);
  rivalRig.rotation.order = 'YXZ';
  rivalRig.visible = false;
  scene.add(rivalRig);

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
  const skyDome = createSkyDome({ fastClouds: coarsePointer && !ANDROID_HIGH_QUALITY });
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

  const targetLightPos = new THREE.Vector3();
  scene.background = new THREE.Color();
  scene.fog = new THREE.Fog();

  const tirePlume = createPlumeSystem(scene, { color: 0xd8dce0, size: 0.026, count: 60 });
  const audio = createEngineAudio();

  let world;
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
  let computer = null;
  let ghost = null;
  let referenceLap = null;
  let recordLap = null;
  let rivalElapsed = 0;
  let rivalName = '';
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

  function applySpaLighting(cfg) {
    const { uniforms } = skyDome;
    scene.background.set(cfg.sky);
    scene.fog.color.set(cfg.skyHorizon);
    [scene.fog.near, scene.fog.far] = cfg.fog;
    uniforms.topColor.value.set(cfg.skyTop);
    uniforms.horizonColor.value.set(cfg.skyHorizon);
    uniforms.groundColor.value.set(cfg.skyGround);
    uniforms.sunColor.value.set(cfg.sunlight);
    targetLightPos.fromArray(cfg.light);
    uniforms.sunDir.value.copy(targetLightPos).normalize();
    uniforms.cloudIntensity.value = cfg.clouds;
    scene.environment = createOutdoorEnvironment(cfg, ANDROID_HIGH_QUALITY ? 512 : 128);
    scene.environmentIntensity = ANDROID_HIGH_QUALITY ? 0.92 : 0.78;

    hemi.color.set(cfg.hemiSky);
    hemi.groundColor.set(cfg.hemiGround);
    hemi.intensity = cfg.ambientStrength;
    key.color.set(cfg.sunlight);
    key.position.copy(targetLightPos);
    key.intensity = cfg.sunlightStrength;
    rim.intensity = cfg.rimStrength;
    renderer.toneMappingExposure = cfg.exposure;
    const shadowSize = ANDROID_HIGH_QUALITY ? 2048 : coarsePointer ? 768 : 1536;
    key.shadow.mapSize.set(shadowSize, shadowSize);
    const distance = cfg.shadowDistance;
    Object.assign(key.shadow.camera, { left: -distance, right: distance, bottom: -distance, top: distance });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.normalBias = ANDROID_HIGH_QUALITY ? 0.0012 : 0.002;
    key.shadow.radius = ANDROID_HIGH_QUALITY ? 3.5 : 2.5;
    renderer.shadowMap.needsUpdate = true;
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
      if (ANDROID_HIGH_QUALITY) node.receiveShadow = true;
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
  let shadowElapsed = 0;

  function resetRival(savedReplay) {
    recordLap = createLapRecorder();
    rivalElapsed = 0;
    computer = null;
    ghost = null;
    rivalRig.visible = driveMode !== 'solo';
    if (driveMode === 'ai') {
      computer = createComputerRacer(world.track);
      rivalName = 'AI';
    } else if (driveMode === 'ghost') {
      const replay = savedReplay ?? (referenceLap ??= generateReferenceLap(world.track, createLapRecorder()));
      ghost = { time: replay.lapTime, play: createGhostPlayback(replay) };
      rivalName = savedReplay ? 'Top-Speed Ghost' : 'Reference Ghost';
    }
    const material = driveMode === 'ghost' ? ghostMaterial : rivalMaterial;
    for (const mesh of rivalMeshes) {
      mesh.material = material;
      mesh.castShadow = mesh.receiveShadow = ANDROID_HIGH_QUALITY && driveMode === 'ai';
    }
  }

  function stepRival(dt, player) {
    if (!computer && !ghost) return null;
    rivalElapsed = prevDrivePhase === 'finished' ? rivalElapsed + dt : player.lapTime;
    let pose;
    let finishTime = null;
    if (computer) {
      pose = computer.state;
      const surface = world.track.sampleSurface(pose.x, pose.z, pose.trackIndex);
      rivalRig.position.set(pose.x, surface.surfaceY + pose.heave + 0.002, pose.z);
      rivalRig.rotation.set(pose.pitch, pose.yaw, surface.bankRoll + pose.roll);
      if (pose.phase === 'finished') finishTime = pose.lapTime;
    } else {
      pose = ghost.play(rivalElapsed);
      rivalRig.position.set(pose.x, pose.y, pose.z);
      rivalRig.rotation.set(pose.pitch, pose.yaw, pose.roll);
      if (rivalElapsed >= ghost.time) finishTime = ghost.time;
    }
    // Leave the finish line open once the rival has finished its lap.
    const visible = finishTime === null;
    if (ANDROID_HIGH_QUALITY && computer && rivalRig.visible !== visible) renderer.shadowMap.needsUpdate = true;
    rivalRig.visible = visible;
    return { x: pose.x, z: pose.z, yaw: pose.yaw, name: rivalName, finishTime, targetTime: ghost?.time ?? finishTime };
  }

  function stepSpaDrive(dt) {
    if (!spaEngine) return false;
    const st = computer ? stepAiDuel(spaEngine, computer, dt) : spaEngine.step(dt);
    const rival = stepRival(dt, st);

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
    const replay = recordLap(st, carRig.position.y, carRig.rotation.z);
    if (replay) events.onLapRecorded?.(replay);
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

    // Update shadows on their own cadence so a faster display doesn't add more shadow passes.
    const shadowInterval = coarsePointer && !ANDROID_HIGH_QUALITY ? 1 / 24 : 1 / 30;
    const rivalMoving = ANDROID_HIGH_QUALITY && rivalRig.visible && computer?.state.speedKmh > 0.2;
    shadowElapsed += dt;
    if (!driveShadowPrimed || ((st.speedKmh > 0.2 || rivalMoving) && shadowElapsed >= shadowInterval)) {
      shadowElapsed = shadowElapsed % shadowInterval;
      driveShadowPrimed = true;
      // Keep the preview and several metres of road under the moving shadow camera.
      const shadowX = st.x + sinY * 1.4;
      const shadowZ = st.z + cosY * 1.4;
      key.target.position.set(shadowX, carY, shadowZ);
      key.target.updateMatrixWorld();
      key.position.set(shadowX + targetLightPos.x, carY + targetLightPos.y, shadowZ + targetLightPos.z);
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
      phase: st.phase,
      lightsLit: st.lightsLit,
      speedKmh: st.speedKmh,
      gear: st.gear,
      rpm: st.rpm,
      lapTime: st.lapTime,
      progress: st.progress,
      maxSpeedKmh: st.maxSpeedKmh,
      steerAngle: st.steerAngle,
      x: st.x,
      z: st.z,
      yaw: st.yaw,
      rival,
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
    const frameMs = lastNow ? now - lastNow : 0;
    const dt = frameMs ? clampDt(frameMs / 1000) : 1 / 60;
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

    if (driveMode) {
      if (!ANDROID_HIGH_QUALITY) adaptRenderBudget(frameMs);
      if (stepSpaDrive(dt)) keepGoing = true;
    } else if (stepCamera(dt)) {
      keepGoing = true;
    }

    renderer.render(scene, camera);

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

  let driveRenderScale = 1;
  let measuredFrameTime = 0;
  let measuredFrameCount = 0;
  let highRefreshFrames = 0;

  function updateRenderResolution() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    const nativeRatio = window.devicePixelRatio || 1;
    if (ANDROID_HIGH_QUALITY) {
      const ratio = Math.min(
        nativeRatio,
        Math.sqrt(ANDROID_PIXEL_LIMIT / (width * height)),
        maxRenderSize / Math.max(width, height),
      );
      if (ratio !== renderer.getPixelRatio()) renderer.setPixelRatio(ratio);
      return;
    }
    const maxDrivingPixels = coarsePointer ? 950_000 : 2_100_000;
    const driveRatio = Math.min(nativeRatio, coarsePointer ? 1 : 1.5, Math.sqrt(maxDrivingPixels / (width * height)));
    const ratio = driveMode ? driveRatio * driveRenderScale : Math.min(nativeRatio, coarsePointer ? 1.25 : 2);
    if (ratio !== renderer.getPixelRatio()) renderer.setPixelRatio(ratio);
  }

  function resetRenderBudget() {
    driveRenderScale = 1;
    measuredFrameTime = 0;
    measuredFrameCount = 0;
    highRefreshFrames = 0;
    updateRenderResolution();
  }

  function adaptRenderBudget(frameMs) {
    if (driveRenderScale <= 0.60 || frameMs < 4 || document.hidden) return;
    measuredFrameTime += Math.min(frameMs, 250);
    measuredFrameCount++;
    if (frameMs < 12) highRefreshFrames++;
    if (measuredFrameTime < 800) return;
    const budgetMs = highRefreshFrames >= 8 ? 10.5 : 19.5;
    if (measuredFrameTime / measuredFrameCount > budgetMs) {
      driveRenderScale = Math.max(0.60, driveRenderScale - 0.12);
      updateRenderResolution();
    }
    measuredFrameTime = 0;
    measuredFrameCount = 0;
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    updateRenderResolution();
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
    shadowElapsed = 0;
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
    getDriveMode() {
      return driveMode;
    },
    async loadCircuit() {
      world = await loadSpaWorld((progress) => {
        const ratio = normalizeLoadProgress(progress.loaded, progress.total, SPA_ESTIMATED_BYTES);
        reportProgress(0.86 + ratio * 0.1, 'Loading Spa-Francorchamps');
      }, { highDetail: ANDROID_HIGH_QUALITY });
      if (lost) throw new Error('WebGL context lost while loading Spa');
      if (ANDROID_HIGH_QUALITY) {
        const anisotropy = renderer.capabilities.getMaxAnisotropy();
        for (const group of [model, world.group]) {
          group.traverse(({ material }) => {
            if (!material) return;
            for (const surface of Array.isArray(material) ? material : [material]) {
              for (const texture of [surface.map, surface.bumpMap, surface.normalMap]) {
                if (texture && texture.minFilter !== THREE.LinearFilter && texture.minFilter !== THREE.NearestFilter) {
                  texture.anisotropy = Math.max(1, anisotropy);
                }
              }
            }
          });
        }
      }
      scene.add(world.group);
      applySpaLighting(world.config);
      updateFraming(false, true);
      hoverDirty = true;
      reportProgress(0.98, 'Rendering Spa-Francorchamps');
      renderer.render(scene, camera);
      invalidate();
      return world.track;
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
    startDrive(mode = 'solo', savedReplay) {
      if (!world?.track || driveMode) return false;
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

      driveMode = mode;
      spaEngine = createRaceEngine(world.track, { steeringBoost: ANDROID_HIGH_QUALITY ? 0.5 : 0 });
      resetRival(savedReplay);
      syncHelmetVisibility();
      resetRenderBudget();
      audio.startEngine();
      invalidate();
      return true;
    },
    setDriveInput(input) {
      spaEngine?.setInput(input);
    },
    restartDrive(savedReplay) {
      if (!spaEngine) return;
      prevLightsLit = 0;
      prevDrivePhase = '';
      resetCarRig();
      spaEngine.reset();
      resetRival(savedReplay);
      audio.startEngine();
      invalidate();
    },
    stopDrive() {
      if (!driveMode) return;
      driveMode = null;
      spaEngine = null;
      computer = null;
      ghost = null;
      recordLap = null;
      rivalRig.visible = false;
      syncHelmetVisibility();
      audio.stopEngine();
      camera.up.set(0, 1, 0);
      camera.near = 0.01;
      camera.updateProjectionMatrix();
      updateRenderResolution();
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
  };
}
