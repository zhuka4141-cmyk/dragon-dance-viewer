import './style.css';
import './tai-hang-play.css';
import { descriptions } from './parts.js';
import { initScenePicker } from './backgrounds.js';
import { clampDt, damp } from './motion.js';
import { createLeaderboardClient, formatSpaTimeMs, sanitizeDriverName } from './leaderboard.js';
import { MAX_WHEEL_ROTATION, rotateSteeringWheel } from './steering-wheel.js';
import overviewIcon from 'lucide/icons/scan-line.svg?raw';
import closeViewIcon from 'lucide/icons/focus.svg?raw';
import driveIcon from 'lucide/icons/flag.svg?raw';
import trophyIcon from 'lucide/icons/trophy.svg?raw';
import volumeOnIcon from 'lucide/icons/volume-2.svg?raw';
import volumeOffIcon from 'lucide/icons/volume-x.svg?raw';
import rotateIcon from 'lucide/icons/rotate-ccw.svg?raw';

const stage = document.getElementById('stage');
const canvas = document.getElementById('canvas');
const loaderEl = document.getElementById('loader');
const loaderFill = document.getElementById('loader-fill');
const loaderPercent = document.getElementById('loader-percent');
const loaderStage = document.getElementById('loader-stage');
const sceneTransition = document.getElementById('scene-transition');
const sceneLoadPill = document.getElementById('scene-load-pill');
const sceneLoadLabel = document.getElementById('scene-load-label');
const sceneLoadFill = document.getElementById('scene-load-fill');

const detail = document.getElementById('detail');
const leader = document.getElementById('part-leader');

const driveToggle = document.getElementById('drive-toggle');
const assemblyToggle = document.getElementById('assembly-toggle');
const leaderboardToggle = document.getElementById('leaderboard-toggle');
const overviewToggle = document.getElementById('overview-toggle');
const status = document.getElementById('viewer-status');

const stillA = document.getElementById('still');
const stillB = document.getElementById('still-next');

// 驾驶 HUD 与操控元素
const startLightsEl = document.getElementById('start-lights');
const startLightLamps = [...startLightsEl.querySelectorAll('.light-lamp')];
const hudSpeed = document.getElementById('hud-speed');
const hudSpeedUnit = document.getElementById('hud-speed-unit');
const hudGearBlock = document.getElementById('hud-gear-block');
const hudGear = document.getElementById('hud-gear');
const hudRpmWrap = document.getElementById('hud-rpm-wrap');
const hudRpmFill = document.getElementById('hud-rpm-fill');
const hudTimeLabel = document.getElementById('hud-time-label');
const hudTime = document.getElementById('hud-time');
const hudProgressWrap = document.getElementById('hud-progress-wrap');
const hudProgressFill = document.getElementById('hud-progress-fill');
const driveCameraBtn = document.getElementById('drive-camera');
const driveMuteBtn = document.getElementById('drive-mute');
const driveRestartBtn = document.getElementById('drive-restart');
const driveExitBtn = document.getElementById('drive-exit');

const wheelPad = document.getElementById('wheel-pad');
const steeringWheelEl = document.getElementById('steering-wheel');
const wheelGearEl = document.getElementById('wheel-gear');
const pedalBrake = document.getElementById('pedal-brake');
const pedalGas = document.getElementById('pedal-gas');

const driveFinishEl = document.getElementById('drive-finish');
const finishLapTime = document.getElementById('finish-lap-time');
const finishAvgSpeed = document.getElementById('finish-avg-speed');
const finishMaxSpeed = document.getElementById('finish-max-speed');
const spaScoreForm = document.getElementById('spa-score-form');
const spaDriverInput = document.getElementById('spa-driver-input');
const spaSubmitScoreBtn = document.getElementById('spa-submit-score');
const spaSubmitStatus = document.getElementById('spa-submit-status');
const finishRetryBtn = document.getElementById('finish-retry');
const finishLeaderboardBtn = document.getElementById('finish-leaderboard');
const finishExitBtn = document.getElementById('finish-exit');

const leaderboardModal = document.getElementById('leaderboard-modal');
const lbRefreshBtn = document.getElementById('lb-refresh');
const lbCloseBtn = document.getElementById('lb-close');
const lbListEl = document.getElementById('lb-list');
const lbFootnoteEl = document.getElementById('lb-footnote');

const roamJoystick = document.getElementById('roam-joystick');
const roamKnob = document.getElementById('roam-knob');

// 按钮图标注入
driveToggle.querySelector('.btn-icon').innerHTML = driveIcon;
leaderboardToggle.innerHTML = trophyIcon;
overviewToggle.querySelector('.icon-a').innerHTML = overviewIcon;
overviewToggle.querySelector('.icon-b').innerHTML = closeViewIcon;
driveMuteBtn.innerHTML = volumeOnIcon;
driveRestartBtn.innerHTML = rotateIcon;
lbRefreshBtn.innerHTML = rotateIcon;

const leaderboard = createLeaderboardClient();

let exploded = true;
let overview = false;
let viewer = null;
let scenePickerApi = null;
let parts = [];
let activeStill = stillA;
let standbyStill = stillB;
let isAudioMuted = false;
let spaFinishHandled = false;
let latestSpaMetrics = null;
let leaderboardOpen = false;

// ===== 平滑加载进度条驱动 =====
const loadState = { target: 0.06, displayed: 0, done: false, raf: 0, lastNow: 0 };
function setLoadProgress(ratio, stageText) {
  loadState.target = Math.max(loadState.target, Math.min(1, ratio));
  if (stageText) loaderStage.textContent = stageText;
  if (!loadState.raf && !loadState.done) {
    loadState.raf = requestAnimationFrame(tickLoader);
  }
}
function tickLoader(now) {
  loadState.raf = 0;
  const dt = loadState.lastNow ? clampDt((now - loadState.lastNow) / 1000) : 1 / 60;
  loadState.lastNow = now;
  const speed = loadState.target >= 0.99 ? 11 : 6.5;
  loadState.displayed = damp(loadState.displayed, loadState.target, speed, dt);
  if (Math.abs(loadState.target - loadState.displayed) < 0.002) {
    loadState.displayed = loadState.target;
  }
  loaderFill.style.transform = `scaleX(${loadState.displayed.toFixed(4)})`;
  loaderPercent.textContent = `${Math.round(loadState.displayed * 100)}%`;

  if (loadState.done && loadState.displayed >= 0.995) {
    loaderFill.style.transform = 'scaleX(1)';
    loaderPercent.textContent = '100%';
    loaderEl.classList.add('is-done');
    return;
  }
  if (!loadState.done || loadState.displayed < 0.995) {
    loadState.raf = requestAnimationFrame(tickLoader);
  }
}
setLoadProgress(0.06, 'Starting the 3D engine');

// ===== 双层静态回退图平滑交叉淡变 =====
function switchStill(isExploded) {
  const nextSrc = `./assets/${isExploded ? 'exploded' : 'assembly'}-transparent.webp`;
  const nextAlt = isExploded ? 'Exploded render of the Dragon Dance race car' : 'Assembled render of the Dragon Dance race car';
  if (activeStill.getAttribute('src') === nextSrc) return;
  standbyStill.src = nextSrc;
  standbyStill.alt = nextAlt;
  const reveal = () => {
    standbyStill.classList.add('is-active');
    activeStill.classList.remove('is-active');
    [activeStill, standbyStill] = [standbyStill, activeStill];
  };
  if (standbyStill.complete) reveal();
  else standbyStill.addEventListener('load', reveal, { once: true });
}

// ===== 单零件 3D 标注：避让整车轮廓 + 高刷阻尼滑移 =====
const cardMotion = {
  open: false,
  visible: false,
  initialized: false,
  anchorX: 0,
  anchorY: 0,
  curX: 0,
  curY: 0,
  targetX: 0,
  targetY: 0,
  raf: 0,
  lastNow: 0,
};

function computeDetourPosition(point, carRect) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const cardW = detail.offsetWidth || 300;
  const cardH = detail.offsetHeight || 220;
  const margin = 16;
  const topSafe = 72;
  const clamp = (v, min, max) => Math.min(Math.max(v, min), Math.max(min, max));

  if (width < 760) {
    // 手机与窄屏：优先放在屏幕下方或上方安全区，彻底避开中间赛车。
    const putBottom = !carRect || height - carRect.bottom >= cardH * 0.65 || point.y < height * 0.56;
    const x = clamp((width - cardW) * 0.5, margin, width - margin - cardW);
    const y = putBottom
      ? clamp(height - cardH - margin, topSafe, height - margin - cardH)
      : clamp(topSafe, margin, height - margin - cardH);
    return { x, y };
  }

  // 桌面与宽屏：优先放在整车包围框左外侧或右外侧空白处，绝不压在车身上。
  const gap = 28;
  const boxLeft = carRect ? carRect.left : point.x - 140;
  const boxRight = carRect ? carRect.right : point.x + 140;
  const spaceLeft = boxLeft - margin - gap;
  const spaceRight = width - margin - gap - boxRight;

  let cardX;
  if (spaceRight >= cardW && (spaceRight >= spaceLeft || point.x >= (carRect?.cx ?? width * 0.5))) {
    cardX = boxRight + gap;
  } else if (spaceLeft >= cardW) {
    cardX = boxLeft - gap - cardW;
  } else if (spaceRight >= spaceLeft) {
    cardX = width - margin - cardW;
  } else {
    cardX = margin;
  }

  const cardY = clamp(point.y - cardH * 0.5, topSafe, height - margin - cardH);
  return { x: clamp(cardX, margin, width - margin - cardW), y: cardY };
}

function renderCardAndLeader() {
  const cardW = detail.offsetWidth || 300;
  const cardH = detail.offsetHeight || 220;
  detail.style.transform = `translate3d(${cardMotion.curX.toFixed(1)}px, ${cardMotion.curY.toFixed(1)}px, 0)`;

  const clamp = (v, min, max) => Math.min(Math.max(v, min), Math.max(min, max));
  const edgeX = clamp(cardMotion.anchorX, cardMotion.curX, cardMotion.curX + cardW);
  const edgeY = clamp(cardMotion.anchorY, cardMotion.curY, cardMotion.curY + cardH);
  const dx = edgeX - cardMotion.anchorX;
  const dy = edgeY - cardMotion.anchorY;
  leader.style.width = `${Math.hypot(dx, dy).toFixed(1)}px`;
  leader.style.transform = `translate3d(${cardMotion.anchorX.toFixed(1)}px, ${cardMotion.anchorY.toFixed(1)}px, 0) rotate(${Math.atan2(dy, dx).toFixed(4)}rad)`;
}

function tickCardMotion(now) {
  cardMotion.raf = 0;
  if (!cardMotion.open || !cardMotion.visible) return;
  const dt = cardMotion.lastNow ? clampDt((now - cardMotion.lastNow) / 1000) : 1 / 60;
  cardMotion.lastNow = now;
  cardMotion.curX = damp(cardMotion.curX, cardMotion.targetX, 16, dt);
  cardMotion.curY = damp(cardMotion.curY, cardMotion.targetY, 16, dt);
  renderCardAndLeader();
  if (Math.hypot(cardMotion.targetX - cardMotion.curX, cardMotion.targetY - cardMotion.curY) > 0.35) {
    cardMotion.raf = requestAnimationFrame(tickCardMotion);
  } else {
    cardMotion.curX = cardMotion.targetX;
    cardMotion.curY = cardMotion.targetY;
    renderCardAndLeader();
    cardMotion.lastNow = 0;
  }
}

function positionAnnotation(point, carRect) {
  if (!point || !cardMotion.open) {
    cardMotion.visible = false;
    detail.classList.remove('is-visible');
    detail.setAttribute('aria-hidden', 'true');
    leader.classList.remove('is-visible');
    return;
  }
  cardMotion.visible = true;
  cardMotion.anchorX = point.x;
  cardMotion.anchorY = point.y;
  const next = computeDetourPosition(point, carRect);
  cardMotion.targetX = next.x;
  cardMotion.targetY = next.y;
  if (!cardMotion.initialized) {
    cardMotion.initialized = true;
    cardMotion.curX = next.x;
    cardMotion.curY = next.y;
  }
  renderCardAndLeader();
  detail.classList.add('is-visible');
  detail.setAttribute('aria-hidden', 'false');
  leader.classList.add('is-visible');
  if (!cardMotion.raf) {
    cardMotion.lastNow = 0;
    cardMotion.raf = requestAnimationFrame(tickCardMotion);
  }
}

// ===== 选中单零件逻辑 =====
function select(id, hit) {
  const part = parts.find((entry) => entry.id === id);
  if (!part) {
    cardMotion.open = false;
    cardMotion.initialized = false;
    positionAnnotation(null, null);
    viewer?.select(null, null);
    return;
  }
  const wasOpen = cardMotion.open;
  cardMotion.open = true;
  if (!wasOpen) cardMotion.initialized = false;
  document.getElementById('part-name').textContent = part.name;
  const fields = ['description', 'process', 'purpose'];
  fields.forEach((field, index) => {
    document.getElementById(`part-${field}`).textContent = descriptions[id][index];
  });
  viewer?.select(part.id, hit);
}

// ===== 场景切换柔和雾化过渡与大文件加载提示 =====
let worldTransitionTimer = 0;
function showWorldLoadOverlay(text, ratio = 0) {
  sceneLoadLabel.textContent = text;
  sceneLoadFill.style.transform = `scaleX(${Math.max(0.05, Math.min(1, ratio)).toFixed(3)})`;
  sceneTransition.style.opacity = '0.92';
  sceneLoadPill.classList.add('is-visible');
}
function hideWorldLoadOverlay() {
  sceneLoadPill.classList.remove('is-visible');
  clearTimeout(worldTransitionTimer);
  worldTransitionTimer = setTimeout(() => {
    if (!sceneLoadPill.classList.contains('is-visible')) {
      sceneTransition.style.opacity = '0';
    }
  }, 220);
}

function syncDriveButtonLabel(sceneId) {
  if (sceneId === 'tai-hang') {
    driveToggle.title = 'Free drive in Tai Hang';
    driveToggle.setAttribute('aria-label', 'Drive');
  } else {
    driveToggle.title = 'Race at Spa-Francorchamps';
    driveToggle.setAttribute('aria-label', 'Drive');
  }
}

async function switchWorldWithFeedback(id) {
  if (!viewer) return false;
  if (viewer.getWorldId() === id) return true;
  const needsDownload = id === 'spa';
  let showedOverlay = false;
  const delayId = needsDownload
    ? setTimeout(() => {
        showedOverlay = true;
        showWorldLoadOverlay('Loading Spa-Francorchamps', 0.08);
      }, 140)
    : 0;
  try {
    const ok = await viewer.setWorld(id, {
      onWorldProgress(ratio) {
        clearTimeout(delayId);
        showedOverlay = true;
        showWorldLoadOverlay(`Loading Spa-Francorchamps ${Math.round(ratio * 100)}%`, ratio);
      },
    });
    clearTimeout(delayId);
    if (showedOverlay) hideWorldLoadOverlay();
    if (ok) syncDriveButtonLabel(id);
    return ok;
  } catch (err) {
    clearTimeout(delayId);
    if (showedOverlay) hideWorldLoadOverlay();
    throw err;
  }
}

// ===== 顶部主工具按钮事件 =====
assemblyToggle.addEventListener('click', () => {
  select(null);
  exploded = !exploded;
  viewer?.explode(exploded ? 1 : 0);
  switchStill(exploded);
  assemblyToggle.classList.toggle('is-alt', !exploded);
  assemblyToggle.setAttribute('aria-pressed', String(exploded));
});

overviewToggle.addEventListener('click', () => {
  if (!viewer) return;
  overview = !overview;
  if (overview) {
    select(null);
  }
  viewer.setOverview(overview);
  stage.classList.toggle('is-overview', overview);
  overviewToggle.setAttribute('aria-pressed', String(overview));
  overviewToggle.title = overview ? 'Back to the car' : 'Explore scene';
});

document.getElementById('close').addEventListener('click', () => select(null));

// ===== 上帝视角全景漫游（桌面 WASD + 手机虚拟摇杆） =====
const roamKeys = { w: false, a: false, s: false, d: false };
const roamStick = { active: false, pointerId: null, x: 0, y: 0 };

function pushRoamInput() {
  if (!viewer || !overview || viewer.getDriveMode()) return;
  const kx = (roamKeys.d ? 1 : 0) - (roamKeys.a ? 1 : 0);
  const ky = (roamKeys.w ? 1 : 0) - (roamKeys.s ? 1 : 0);
  const rx = roamStick.active ? roamStick.x : kx;
  const ry = roamStick.active ? roamStick.y : ky;
  const len = Math.hypot(rx, ry);
  const nx = len > 1 ? rx / len : rx;
  const ny = len > 1 ? ry / len : ry;
  viewer.setRoamInput(nx, ny);
  roamKnob.style.transform = `translate3d(${(nx * 30).toFixed(1)}px, ${(-ny * 30).toFixed(1)}px, 0)`;
}

function updateRoamFromPointer(clientX, clientY) {
  const rect = roamJoystick.getBoundingClientRect();
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  const maxR = rect.width * 0.34;
  const dx = clientX - cx;
  const dy = clientY - cy;
  const dist = Math.hypot(dx, dy);
  const clamped = Math.min(dist, maxR);
  const angle = Math.atan2(dy, dx);
  roamStick.x = dist > 2 ? (Math.cos(angle) * clamped) / maxR : 0;
  roamStick.y = dist > 2 ? (-Math.sin(angle) * clamped) / maxR : 0;
  pushRoamInput();
}

roamJoystick.addEventListener('pointerdown', (event) => {
  roamStick.active = true;
  roamStick.pointerId = event.pointerId;
  roamJoystick.setPointerCapture(event.pointerId);
  updateRoamFromPointer(event.clientX, event.clientY);
});
roamJoystick.addEventListener('pointermove', (event) => {
  if (!roamStick.active || event.pointerId !== roamStick.pointerId) return;
  updateRoamFromPointer(event.clientX, event.clientY);
});
function releaseRoamStick(event) {
  if (!roamStick.active || event.pointerId !== roamStick.pointerId) return;
  roamStick.active = false;
  roamStick.pointerId = null;
  roamStick.x = 0;
  roamStick.y = 0;
  pushRoamInput();
}
roamJoystick.addEventListener('pointerup', releaseRoamStick);
roamJoystick.addEventListener('pointercancel', releaseRoamStick);

// ===== 斯帕 F1 驾驶 & 世界总决赛 STEM Racing CO₂ 发射模式 =====
const driveInput = {
  keyLeft: false,
  keyRight: false,
  keyGas: false,
  keyBrake: false,
  touchGas: false,
  touchBrake: false,
  wheelActive: false,
  wheelPointerId: null,
  wheelStartX: 0,
  wheelStartAngle: 0,
  wheelSteer: 0,
  gasPointerId: null,
  brakePointerId: null,
};
let touchWheel = null;
let displayedWheelAngle = 0;
let wheelReturnTime = null;

function syncDriveControls() {
  const mode = viewer?.getDriveMode();
  if (!viewer || (mode !== 'spa' && mode !== 'street')) return;
  const keySteer = (driveInput.keyRight ? 1 : 0) - (driveInput.keyLeft ? 1 : 0);
  const steer = driveInput.wheelActive ? driveInput.wheelSteer : keySteer;
  const throttle = driveInput.keyGas || driveInput.touchGas ? 1 : 0;
  const brake = driveInput.keyBrake || driveInput.touchBrake ? 1 : 0;
  pedalGas.classList.toggle('is-pressed', throttle > 0);
  pedalBrake.classList.toggle('is-pressed', brake > 0);
  viewer.setDriveInput({ steer, throttle, brake });
}

function renderSteeringWheel(angle) {
  displayedWheelAngle = angle;
  steeringWheelEl.style.transform = `rotate(${angle.toFixed(2)}deg)`;
}

function updateSteeringWheel(steer) {
  // The held wheel follows the finger while the car applies its own steering damping.
  if (touchWheel) return;
  const target = steer * MAX_WHEEL_ROTATION;
  if (wheelReturnTime === null) {
    renderSteeringWheel(target);
    return;
  }
  const now = performance.now();
  const angle = damp(displayedWheelAngle, target, 20, (now - wheelReturnTime) / 1000);
  wheelReturnTime = Math.abs(angle - target) < 0.2 ? null : now;
  renderSteeringWheel(wheelReturnTime === null ? target : angle);
}

function touchAngle(event, wheel) {
  const dx = event.clientX - wheel.x;
  const dy = event.clientY - wheel.y;
  return Math.hypot(dx, dy) < wheel.deadZone ? null : Math.atan2(dy, dx);
}

// Touch steers by the angle swept around the wheel center. Mouse keeps its drag controls.
wheelPad.addEventListener('pointerdown', (event) => {
  if (driveInput.wheelActive || !viewer?.getDriveMode()) return;
  driveInput.wheelActive = true;
  driveInput.wheelPointerId = event.pointerId;
  wheelReturnTime = null;
  wheelPad.setPointerCapture(event.pointerId);
  const rect = steeringWheelEl.getBoundingClientRect();
  if (event.pointerType === 'touch') {
    touchWheel = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      deadZone: Math.max(8, steeringWheelEl.offsetWidth * 0.04),
      fingerAngle: null,
    };
    touchWheel.fingerAngle = touchAngle(event, touchWheel);
    driveInput.wheelSteer = displayedWheelAngle / MAX_WHEEL_ROTATION;
    syncDriveControls();
    return;
  }
  driveInput.wheelStartX = event.clientX;
  driveInput.wheelStartAngle = Math.atan2(
    event.clientY - (rect.top + rect.height * 0.5),
    event.clientX - (rect.left + rect.width * 0.5),
  );
  // 点击左右边缘时立即给轻微响应
  const relX = (event.clientX - (rect.left + rect.width * 0.5)) / (rect.width * 0.5);
  if (Math.abs(relX) > 0.25) {
    driveInput.wheelSteer = Math.max(-1, Math.min(1, relX * 0.7));
    syncDriveControls();
  }
});
wheelPad.addEventListener('pointermove', (event) => {
  if (!driveInput.wheelActive || event.pointerId !== driveInput.wheelPointerId) return;
  if (touchWheel) {
    const angle = touchAngle(event, touchWheel);
    if (angle !== null && touchWheel.fingerAngle !== null) {
      const rotation = rotateSteeringWheel(displayedWheelAngle, touchWheel.fingerAngle, angle);
      renderSteeringWheel(rotation);
      driveInput.wheelSteer = rotation / MAX_WHEEL_ROTATION;
      syncDriveControls();
    }
    touchWheel.fingerAngle = angle;
    return;
  }
  const rect = steeringWheelEl.getBoundingClientRect();
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  const dx = event.clientX - driveInput.wheelStartX;
  const distFromCenter = Math.hypot(event.clientX - cx, event.clientY - cy);
  let steer = dx / (rect.width * 0.45);
  if (distFromCenter > 22) {
    const curAngle = Math.atan2(event.clientY - cy, event.clientX - cx);
    let delta = curAngle - driveInput.wheelStartAngle;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    // 融合圆周旋转与水平滑动，顺手自然
    steer = steer * 0.55 + (delta / 1.45) * 0.65;
  }
  driveInput.wheelSteer = Math.max(-1, Math.min(1, steer));
  syncDriveControls();
});
function releaseWheel(event) {
  if (!driveInput.wheelActive || event.pointerId !== driveInput.wheelPointerId) return;
  driveInput.wheelActive = false;
  driveInput.wheelPointerId = null;
  driveInput.wheelSteer = 0;
  if (touchWheel) wheelReturnTime = performance.now();
  touchWheel = null;
  syncDriveControls();
}
wheelPad.addEventListener('pointerup', releaseWheel);
wheelPad.addEventListener('pointercancel', releaseWheel);
wheelPad.addEventListener('lostpointercapture', releaseWheel);

// 独立多点触控踏板
function bindPedal(el, keyName, pointerKey) {
  el.addEventListener('pointerdown', (event) => {
    driveInput[keyName] = true;
    driveInput[pointerKey] = event.pointerId;
    el.setPointerCapture(event.pointerId);
    syncDriveControls();
  });
  const end = (event) => {
    if (event.pointerId !== driveInput[pointerKey]) return;
    driveInput[keyName] = false;
    driveInput[pointerKey] = null;
    syncDriveControls();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}
bindPedal(pedalGas, 'touchGas', 'gasPointerId');
bindPedal(pedalBrake, 'touchBrake', 'brakePointerId');

function formatLapTime(sec) {
  const safe = Math.max(0, sec || 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const ms = Math.floor((rem - whole) * 1000);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

// ===== 斯帕赛道云端排行榜与第一人称视角控制 =====
function syncCameraButton() {
  const isFpv = Boolean(viewer?.getFirstPerson?.());
  driveCameraBtn.setAttribute('aria-pressed', String(isFpv));
  driveCameraBtn.textContent = isFpv ? 'Chase' : 'Cockpit';
}

function toggleFirstPersonView() {
  if (!viewer) return;
  viewer.setFirstPerson(!viewer.getFirstPerson());
  syncCameraButton();
}

function setStatusMsg(el, text, tone = '') {
  el.textContent = text;
  el.classList.toggle('is-ok', tone === 'ok');
  el.classList.toggle('is-err', tone === 'err');
}

function renderLeaderboardRows(entries, source) {
  lbListEl.replaceChildren();
  const header = document.createElement('div');
  header.className = 'lb-row lb-row-head';
  for (const title of ['Rank', 'Driver', 'Lap time', 'Top speed']) {
    const cell = document.createElement('span');
    cell.textContent = title;
    header.append(cell);
  }
  lbListEl.append(header);

  if (!entries.length) {
    const empty = document.createElement('p');
    empty.className = 'lb-empty';
    empty.textContent = 'No times yet. Set the first lap record at Spa!';
    lbListEl.append(empty);
  } else {
    const currentKey = sanitizeDriverName(leaderboard.getSavedDriverName()).toLowerCase();
    for (const item of entries) {
      const row = document.createElement('div');
      row.className = 'lb-row';
      if (currentKey && String(item.driver_name || '').toLowerCase() === currentKey) {
        row.classList.add('is-me');
      }
      const rankEl = document.createElement('span');
      rankEl.className = 'lb-rank';
      if (item.rank <= 3) rankEl.classList.add(`is-top-${item.rank}`);
      rankEl.textContent = String(item.rank);

      const nameEl = document.createElement('span');
      nameEl.className = 'lb-name';
      nameEl.textContent = item.driver_name;

      const timeEl = document.createElement('span');
      timeEl.className = 'lb-time';
      timeEl.textContent = formatSpaTimeMs(item.time_ms);

      const secEl = document.createElement('span');
      secEl.className = 'lb-sec';
      secEl.textContent = `${Math.round(Number(item.max_speed_kmh))} km/h`;

      row.append(rankEl, nameEl, timeEl, secEl);
      lbListEl.append(row);
    }
  }

  if (source === 'cloud') {
    lbFootnoteEl.textContent = 'Your fastest lap under each nickname syncs across devices.';
  } else if (source === 'local_setup_pending') {
    lbFootnoteEl.textContent = 'Cloud leaderboard unavailable. Showing times saved on this device.';
  } else {
    lbFootnoteEl.textContent = 'Offline. Showing times saved on this device.';
  }
}

async function refreshLeaderboard() {
  lbListEl.replaceChildren();
  const loadingEl = document.createElement('p');
  loadingEl.className = 'lb-empty';
  loadingEl.textContent = 'Loading leaderboard…';
  lbListEl.append(loadingEl);

  const { entries, source } = await leaderboard.fetchLeaderboard(20);
  if (!leaderboardOpen) return;
  renderLeaderboardRows(entries, source);
}

function openLeaderboard() {
  leaderboardOpen = true;
  leaderboardModal.classList.add('is-visible');
  leaderboardModal.setAttribute('aria-hidden', 'false');
  void refreshLeaderboard();
}

function closeLeaderboard() {
  leaderboardOpen = false;
  leaderboardModal.classList.remove('is-visible');
  leaderboardModal.setAttribute('aria-hidden', 'true');
}

function resetFinishSubmitStates() {
  spaFinishHandled = false;
  latestSpaMetrics = null;
  spaSubmitScoreBtn.disabled = false;
  spaSubmitScoreBtn.textContent = 'Submit time';
  setStatusMsg(spaSubmitStatus, '');
}

async function handleScoreSubmit({ inputEl, buttonEl, statusEl, metrics }) {
  if (!metrics) return;
  const rawName = sanitizeDriverName(inputEl.value);
  if (!rawName) {
    setStatusMsg(statusEl, 'Enter a nickname of 1–20 characters.', 'err');
    inputEl.focus();
    return;
  }
  inputEl.value = rawName;
  buttonEl.disabled = true;
  const prevLabel = buttonEl.textContent;
  buttonEl.textContent = 'Submitting…';
  setStatusMsg(statusEl, '');
  try {
    const res = await leaderboard.submitScore({
      driverName: rawName,
      timeMs: metrics.timeMs,
      maxSpeedKmh: metrics.maxSpeedKmh,
      avgSpeedKmh: metrics.avgSpeedKmh,
    });
    const scopeLabel = res.source === 'cloud' ? 'global' : 'local';
    const bestText = formatSpaTimeMs(res.best_time_ms);
    if (res.improved) {
      setStatusMsg(statusEl, `Rank ${res.rank} on the ${scopeLabel} Spa leaderboard!`, 'ok');
    } else {
      setStatusMsg(statusEl, `Personal best: ${bestText} (rank ${res.rank})`, 'ok');
    }
    buttonEl.textContent = 'Submitted';
  } catch (err) {
    setStatusMsg(statusEl, err?.message || 'Could not submit your time. Try again.', 'err');
    buttonEl.disabled = false;
    buttonEl.textContent = prevLabel;
  }
}

function updateDriveTelemetry(data) {
  updateSteeringWheel(data.steerAngle);
  if (data.mode === 'spa') {
    const showLights = data.phase === 'countdown';
    startLightsEl.classList.toggle('is-visible', showLights);
    startLightLamps.forEach((lamp, i) => lamp.classList.toggle('is-lit', showLights && i < data.lightsLit));

    hudSpeed.textContent = String(Math.round(data.speedKmh));
    hudSpeedUnit.textContent = 'km/h';
    hudGearBlock.hidden = false;
    hudRpmWrap.hidden = false;
    hudProgressWrap.hidden = false;
    const gearText = data.gear === -1 ? 'R' : data.gear === 0 ? 'N' : String(data.gear);
    hudGear.textContent = gearText;
    wheelGearEl.textContent = gearText;
    hudRpmFill.style.transform = `scaleX(${Math.max(0.08, Math.min(1, (data.rpm - 3800) / 9100)).toFixed(3)})`;
    hudTimeLabel.textContent = 'SPA · 1 LAP';
    hudTime.textContent = formatLapTime(data.lapTime);
    hudProgressFill.style.transform = `scaleX(${Math.max(0, Math.min(1, data.progress)).toFixed(4)})`;

    if (data.phase === 'finished') {
      const avgKmh = data.lapTime > 0 ? 7.004 / (data.lapTime / 3600) : 0;
      if (!spaFinishHandled) {
        spaFinishHandled = true;
        latestSpaMetrics = {
          timeMs: Math.round(data.lapTime * 1000),
          maxSpeedKmh: Number(data.maxSpeedKmh.toFixed(2)),
          avgSpeedKmh: Math.round(avgKmh),
        };
        finishLapTime.textContent = formatLapTime(data.lapTime);
        finishAvgSpeed.textContent = `${Math.round(avgKmh)} km/h`;
        finishMaxSpeed.textContent = `${Math.round(data.maxSpeedKmh)} km/h`;
        if (!spaDriverInput.value) spaDriverInput.value = leaderboard.getSavedDriverName();
        spaSubmitScoreBtn.disabled = false;
        spaSubmitScoreBtn.textContent = 'Submit time';
        setStatusMsg(spaSubmitStatus, '');
      }
      driveFinishEl.classList.add('is-visible');
      driveFinishEl.setAttribute('aria-hidden', 'false');
    } else {
      spaFinishHandled = false;
      driveFinishEl.classList.remove('is-visible');
      driveFinishEl.setAttribute('aria-hidden', 'true');
    }
    return;
  }

  if (data.mode === 'street') {
    startLightsEl.classList.remove('is-visible');
    hudSpeed.textContent = String(Math.round(data.speedKmh));
    hudSpeedUnit.textContent = 'km/h';
    hudGearBlock.hidden = false;
    hudRpmWrap.hidden = false;
    hudProgressWrap.hidden = true;
    const gearText = data.gear === -1 ? 'R' : data.gear === 0 ? 'N' : String(data.gear);
    hudGear.textContent = gearText;
    wheelGearEl.textContent = gearText;
    hudRpmFill.style.transform = `scaleX(${Math.max(0.08, Math.min(1, (data.rpm - 3800) / 9100)).toFixed(3)})`;
    hudTimeLabel.textContent = data.streetName || 'TAI HANG';
    hudTime.textContent = formatLapTime(data.elapsed);
    driveFinishEl.classList.remove('is-visible');
    driveFinishEl.setAttribute('aria-hidden', 'true');
    return;
  }
}

async function enterDriveMode() {
  if (!viewer) return;
  select(null);
  closeLeaderboard();
  resetFinishSubmitStates();
  driveFinishEl.classList.remove('is-visible');
  driveFinishEl.setAttribute('aria-hidden', 'true');

  const currentScene = viewer.getWorldId();
  const targetMode = currentScene === 'tai-hang' ? 'street' : 'spa';

  if (targetMode === 'spa' && currentScene !== 'spa') {
    const ok = await switchWorldWithFeedback('spa');
    if (!ok) return;
    scenePickerApi?.syncScene('spa');
  }

  const started = viewer.startDrive(targetMode);
  if (!started) return;
  syncCameraButton();
  stage.dataset.drive = targetMode;
  stage.classList.add('is-driving');
  stage.classList.remove('is-overview');
  overview = false;
  overviewToggle.setAttribute('aria-pressed', 'false');
  document.getElementById('drive-hud').setAttribute('aria-hidden', 'false');
}

function exitDriveMode() {
  if (!viewer || !viewer.getDriveMode()) return;
  driveInput.keyLeft = driveInput.keyRight = driveInput.keyGas = driveInput.keyBrake = false;
  driveInput.touchGas = driveInput.touchBrake = driveInput.wheelActive = false;
  driveInput.wheelPointerId = null;
  driveInput.wheelSteer = 0;
  touchWheel = null;
  wheelReturnTime = null;
  renderSteeringWheel(0);
  pedalGas.classList.remove('is-pressed');
  pedalBrake.classList.remove('is-pressed');
  resetFinishSubmitStates();
  driveFinishEl.classList.remove('is-visible');
  driveFinishEl.setAttribute('aria-hidden', 'true');
  stage.classList.remove('is-driving');
  delete stage.dataset.drive;
  document.getElementById('drive-hud').setAttribute('aria-hidden', 'true');
  viewer.stopDrive();
}

driveToggle.addEventListener('click', () => {
  enterDriveMode().catch(console.error);
});
leaderboardToggle.addEventListener('click', () => openLeaderboard());
lbCloseBtn.addEventListener('click', closeLeaderboard);
lbRefreshBtn.addEventListener('click', () => {
  void refreshLeaderboard();
});
leaderboardModal.addEventListener('click', (event) => {
  if (event.target === leaderboardModal) closeLeaderboard();
});
spaScoreForm.addEventListener('submit', (event) => {
  event.preventDefault();
  void handleScoreSubmit({
    inputEl: spaDriverInput,
    buttonEl: spaSubmitScoreBtn,
    statusEl: spaSubmitStatus,
    metrics: latestSpaMetrics,
  });
});
finishLeaderboardBtn.addEventListener('click', () => openLeaderboard());
driveCameraBtn.addEventListener('click', toggleFirstPersonView);
driveExitBtn.addEventListener('click', exitDriveMode);
finishExitBtn.addEventListener('click', exitDriveMode);
driveRestartBtn.addEventListener('click', () => {
  resetFinishSubmitStates();
  driveFinishEl.classList.remove('is-visible');
  viewer?.restartDrive();
});
finishRetryBtn.addEventListener('click', () => {
  resetFinishSubmitStates();
  driveFinishEl.classList.remove('is-visible');
  viewer?.restartDrive();
});
driveMuteBtn.addEventListener('click', () => {
  if (!viewer) return;
  isAudioMuted = viewer.setAudioMuted(!isAudioMuted);
  driveMuteBtn.innerHTML = isAudioMuted ? volumeOffIcon : volumeOnIcon;
});

// ===== 全局键盘监听（Esc、上帝视角 WASD、驾驶方向盘/油门/刹车） =====
window.addEventListener('keydown', (event) => {
  const isEditing = event.target instanceof HTMLElement && Boolean(event.target.closest('input, textarea'));
  if (isEditing) {
    if (event.key === 'Escape') {
      if (leaderboardOpen) closeLeaderboard();
      else event.target.blur();
    }
    return;
  }

  const key = event.key.toLowerCase();
  if (event.key === 'Escape') {
    if (leaderboardOpen) {
      closeLeaderboard();
      return;
    }
    if (viewer?.getDriveMode()) {
      exitDriveMode();
      return;
    }
    if (!document.getElementById('scene-picker').matches(':popover-open')) {
      select(null);
    }
    return;
  }

  const mode = viewer?.getDriveMode();
  if (mode && (key === 'v' || key === 'c')) {
    if (!event.repeat) toggleFirstPersonView();
    return;
  }
  if (mode === 'spa' || mode === 'street') {
    if (key === 'a' || event.key === 'ArrowLeft') {
      driveInput.keyLeft = true;
      syncDriveControls();
    } else if (key === 'd' || event.key === 'ArrowRight') {
      driveInput.keyRight = true;
      syncDriveControls();
    } else if (key === 'w' || event.key === 'ArrowUp') {
      driveInput.keyGas = true;
      syncDriveControls();
    } else if (key === 's' || event.key === 'ArrowDown' || event.code === 'Space') {
      event.preventDefault();
      driveInput.keyBrake = true;
      syncDriveControls();
    } else if (key === 'r') {
      resetFinishSubmitStates();
      driveFinishEl.classList.remove('is-visible');
      viewer.restartDrive();
    }
    return;
  }

  if (overview) {
    if (key === 'w' || event.key === 'ArrowUp') roamKeys.w = true;
    else if (key === 's' || event.key === 'ArrowDown') roamKeys.s = true;
    else if (key === 'a' || event.key === 'ArrowLeft') roamKeys.a = true;
    else if (key === 'd' || event.key === 'ArrowRight') roamKeys.d = true;
    else return;
    pushRoamInput();
  }
});

window.addEventListener('keyup', (event) => {
  if (event.target instanceof HTMLElement && event.target.closest('input, textarea')) return;
  const key = event.key.toLowerCase();
  if (key === 'w' || event.key === 'ArrowUp') {
    roamKeys.w = false;
    driveInput.keyGas = false;
  } else if (key === 's' || event.key === 'ArrowDown') {
    roamKeys.s = false;
    driveInput.keyBrake = false;
  } else if (key === 'a' || event.key === 'ArrowLeft') {
    roamKeys.a = false;
    driveInput.keyLeft = false;
  } else if (key === 'd' || event.key === 'ArrowRight') {
    roamKeys.d = false;
    driveInput.keyRight = false;
  } else if (event.code === 'Space') {
    driveInput.keyBrake = false;
  }
  pushRoamInput();
  syncDriveControls();
});

window.addEventListener('blur', () => {
  roamKeys.w = roamKeys.a = roamKeys.s = roamKeys.d = false;
  driveInput.keyLeft = driveInput.keyRight = driveInput.keyGas = driveInput.keyBrake = false;
  pushRoamInput();
  syncDriveControls();
});

// ===== 无 WebGL 回退（保留静帧交叉淡变与拆装切换） =====
function fallback(error) {
  console.error(error);
  viewer = null;
  select(null);
  scenePickerApi?.disable();
  driveToggle.hidden = true;
  leaderboardToggle.hidden = true;
  overviewToggle.hidden = true;
  assemblyToggle.hidden = false;
  stage.classList.remove('is-ready', 'is-overview', 'is-driving');
  stage.classList.add('is-fallback');
  status.textContent = '3D is unavailable. Showing a rendered image.';
  status.classList.add('is-visible');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.classList.remove('ready');
  loadState.done = true;
  loaderEl.classList.add('is-done');
}

// ===== 启动主流程 =====
async function start() {
  setLoadProgress(0.08, 'Loading car parts and the 3D engine');
  const [{ createViewer }, response] = await Promise.all([
    import('./viewer.js'),
    fetch('./assets/parts.json'),
  ]);
  if (!response.ok) throw new Error(`Parts HTTP ${response.status}`);
  parts = await response.json();
  if (!parts.every(({ id }) => Object.hasOwn(descriptions, id))) throw new Error('Part descriptions are incomplete');

  const liveViewer = await createViewer(canvas, parts, {
    onProgress: ({ ratio, stage: stageText }) => setLoadProgress(ratio, stageText),
    onSelect: select,
    onAnchorMove: positionAnnotation,
    onWorldTransition: (alpha) => {
      if (!sceneLoadPill.classList.contains('is-visible')) {
        sceneTransition.style.opacity = String(alpha);
      }
    },
    onDriveTelemetry: updateDriveTelemetry,
    onContextLost: () => fallback(new Error('WebGL context lost')),
  });

  if (!(await liveViewer.setWorld(stage.dataset.scene, { immediate: true }))) return;
  viewer = liveViewer;

  // 先以 0.82 展开态就位，在淡入瞬间柔和舒展到 1.0，首屏即呈现丝滑活感。
  liveViewer.explode(exploded ? 0.82 : 0, { immediate: true });
  syncDriveButtonLabel(stage.dataset.scene);

  assemblyToggle.hidden = false;
  driveToggle.hidden = false;
  leaderboardToggle.hidden = false;
  overviewToggle.hidden = false;
  scenePickerApi = initScenePicker(stage, switchWorldWithFeedback, (id) => {
    syncDriveButtonLabel(id);
  });

  setLoadProgress(1, 'Ready');
  loadState.done = true;
  if (!loadState.raf) loadState.raf = requestAnimationFrame(tickLoader);

  requestAnimationFrame(() => {
    canvas.classList.add('ready');
    canvas.removeAttribute('aria-hidden');
    stage.classList.add('is-ready');
    if (exploded) liveViewer.explode(1);
  });
}

start().catch(fallback);
