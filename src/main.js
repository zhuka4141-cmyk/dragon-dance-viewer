import './style.css';
import { descriptions } from './parts.js';
import { initScenePicker } from './backgrounds.js';
import { clampDt, damp } from './motion.js';
import overviewIcon from 'lucide/icons/scan-line.svg?raw';
import closeViewIcon from 'lucide/icons/focus.svg?raw';
import tagsIcon from 'lucide/icons/tags.svg?raw';
import tagsOffIcon from 'lucide/icons/x.svg?raw';
import driveIcon from 'lucide/icons/flag.svg?raw';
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
const allAnnotationsEl = document.getElementById('all-annotations');
const allLeadersSvg = document.getElementById('all-leaders');
const allCardsContainer = document.getElementById('all-cards');

const driveToggle = document.getElementById('drive-toggle');
const assemblyToggle = document.getElementById('assembly-toggle');
const annotationsToggle = document.getElementById('annotations-toggle');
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
const driveMuteBtn = document.getElementById('drive-mute');
const driveRestartBtn = document.getElementById('drive-restart');
const driveExitBtn = document.getElementById('drive-exit');

const wheelPad = document.getElementById('wheel-pad');
const steeringWheelEl = document.getElementById('steering-wheel');
const wheelGearEl = document.getElementById('wheel-gear');
const pedalBrake = document.getElementById('pedal-brake');
const pedalGas = document.getElementById('pedal-gas');

const dragStatusText = document.getElementById('drag-status-text');
const dragLaunchBtn = document.getElementById('drag-launch-btn');
const dragBtnTitle = document.getElementById('drag-btn-title');
const dragBtnSub = document.getElementById('drag-btn-sub');

const driveFinishEl = document.getElementById('drive-finish');
const finishLapTime = document.getElementById('finish-lap-time');
const finishAvgSpeed = document.getElementById('finish-avg-speed');
const finishMaxSpeed = document.getElementById('finish-max-speed');
const finishRetryBtn = document.getElementById('finish-retry');
const finishExitBtn = document.getElementById('finish-exit');

const roamJoystick = document.getElementById('roam-joystick');
const roamKnob = document.getElementById('roam-knob');

// 按钮图标注入
driveToggle.querySelector('.btn-icon').innerHTML = driveIcon;
overviewToggle.querySelector('.icon-a').innerHTML = overviewIcon;
overviewToggle.querySelector('.icon-b').innerHTML = closeViewIcon;
annotationsToggle.querySelector('.icon-a').innerHTML = tagsIcon;
annotationsToggle.querySelector('.icon-b').innerHTML = tagsOffIcon;
driveMuteBtn.innerHTML = volumeOnIcon;
driveRestartBtn.innerHTML = rotateIcon;

let exploded = true;
let overview = false;
let showAll = false;
let viewer = null;
let scenePickerApi = null;
let parts = [];
let activeStill = stillA;
let standbyStill = stillB;
let isAudioMuted = false;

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
setLoadProgress(0.06, '正在初始化三维渲染引擎');

// ===== 双层静态回退图平滑交叉淡变 =====
function switchStill(isExploded) {
  const nextSrc = `./assets/${isExploded ? 'exploded' : 'assembly'}-transparent.webp`;
  const nextAlt = isExploded ? '龙舞赛车 Blender 爆炸渲染图' : '龙舞赛车 Blender 总装渲染图';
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

// ===== 全 17 部件同屏功能标注（左右外围防遮挡 + 1D 防重叠求解器） =====
const allCardNodes = new Map();

function initAllAnnotationCards(partList) {
  allCardsContainer.replaceChildren();
  allLeadersSvg.replaceChildren();
  allCardNodes.clear();

  for (const part of partList) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'all-card';
    const title = document.createElement('strong');
    title.textContent = part.name;
    const fnText = document.createElement('span');
    fnText.textContent = descriptions[part.id]?.[2] ?? '';
    btn.append(title, fnText);
    btn.addEventListener('click', () => {
      // 点击任意全标注标签：平滑退出全标注并打开该零件完整 3D 详情。
      viewer?.highlightPart(null);
      setAllAnnotations(false);
      select(part.id, null);
    });
    btn.addEventListener('pointerenter', () => {
      viewer?.highlightPart(part.id);
      line.style.stroke = '#ffb366';
      line.style.strokeWidth = '2.2';
    });
    btn.addEventListener('pointerleave', () => {
      viewer?.highlightPart(null);
      line.style.stroke = '';
      line.style.strokeWidth = '';
    });
    allCardsContainer.append(btn);

    const ns = 'http://www.w3.org/2000/svg';
    const line = document.createElementNS(ns, 'polyline');
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('r', '3.2');
    allLeadersSvg.append(line, dot);

    allCardNodes.set(part.id, { btn, line, dot, curX: 0, curY: 0, init: false });
  }
}

function solveVerticalStack(items, topBound, bottomBound, gap) {
  if (!items.length) return;
  items.sort((a, b) => a.desiredY - b.desiredY);
  // 向下推开确保零重叠
  let cursor = topBound;
  for (const item of items) {
    item.y = Math.max(item.desiredY, cursor);
    cursor = item.y + item.h + gap;
  }
  // 若底部溢出则向上回压
  const overflow = items[items.length - 1].y + items[items.length - 1].h - bottomBound;
  if (overflow > 0) {
    items[items.length - 1].y -= overflow;
    for (let i = items.length - 2; i >= 0; i--) {
      const maxAllowed = items[i + 1].y - items[i].h - gap;
      if (items[i].y > maxAllowed) items[i].y = maxAllowed;
    }
    if (items[0].y < topBound) {
      const shift = topBound - items[0].y;
      for (const item of items) item.y += shift;
    }
  }
}

function updateAllAnnotations(items, carRect) {
  if (!showAll || !items.length) return;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const isCompact = w <= 720;
  const cardW = isCompact ? 132 : 214;
  const margin = isCompact ? 10 : 16;
  const topBound = isCompact ? 62 : 68;
  const bottomBound = h - margin;
  const gap = isCompact ? 5 : 7;
  const centerX = carRect ? carRect.cx : w * 0.5;

  const leftCol = [];
  const rightCol = [];

  for (const item of items) {
    const entry = allCardNodes.get(item.id);
    if (!entry) continue;
    const cardH = entry.btn.offsetHeight || (isCompact ? 28 : 48);
    const record = { ...item, entry, h: cardH, desiredY: item.y - cardH * 0.5, y: 0 };
    if (item.x < centerX) leftCol.push(record);
    else rightCol.push(record);
  }

  // 若某一侧过多（超过 10 个），将最靠近中线的项均衡挪到另一侧，视觉更舒展。
  while (leftCol.length > 9 && rightCol.length < 9) {
    leftCol.sort((a, b) => b.x - a.x);
    rightCol.push(leftCol.shift());
  }
  while (rightCol.length > 9 && leftCol.length < 9) {
    rightCol.sort((a, b) => a.x - b.x);
    leftCol.push(rightCol.shift());
  }

  solveVerticalStack(leftCol, topBound, bottomBound, gap);
  solveVerticalStack(rightCol, topBound, bottomBound, gap);

  const leftX = Math.max(margin, Math.min((carRect ? carRect.left : w * 0.3) - cardW - 22, w * 0.25 - cardW * 0.5));
  const rightX = Math.min(
    w - margin - cardW,
    Math.max((carRect ? carRect.right : w * 0.7) + 22, w * 0.75 - cardW * 0.5),
  );

  const placeColumn = (col, x, isLeft) => {
    for (const item of col) {
      const { entry } = item;
      if (!entry.init) {
        entry.curX = x;
        entry.curY = item.y;
        entry.init = true;
      } else {
        entry.curX += (x - entry.curX) * 0.24;
        entry.curY += (item.y - entry.curY) * 0.24;
      }
      entry.btn.style.transform = `translate3d(${entry.curX.toFixed(1)}px, ${entry.curY.toFixed(1)}px, 0)`;
      entry.btn.style.opacity = item.visible ? '1' : '0.25';

      const anchorEdgeX = isLeft ? entry.curX + cardW : entry.curX;
      const anchorEdgeY = entry.curY + item.h * 0.5;
      const elbowX = isLeft ? anchorEdgeX + 14 : anchorEdgeX - 14;
      entry.line.setAttribute(
        'points',
        `${item.x.toFixed(1)},${item.y.toFixed(1)} ${elbowX.toFixed(1)},${anchorEdgeY.toFixed(1)} ${anchorEdgeX.toFixed(1)},${anchorEdgeY.toFixed(1)}`,
      );
      entry.dot.setAttribute('cx', item.x.toFixed(1));
      entry.dot.setAttribute('cy', item.y.toFixed(1));
      entry.line.style.opacity = item.visible ? '1' : '0.2';
      entry.dot.style.opacity = item.visible ? '1' : '0.2';
    }
  };

  placeColumn(leftCol, Math.max(margin, leftX), true);
  placeColumn(rightCol, Math.min(w - margin - cardW, rightX), false);
}

function setAllAnnotations(next) {
  showAll = Boolean(next);
  if (showAll) select(null);
  annotationsToggle.setAttribute('aria-pressed', String(showAll));
  annotationsToggle.title = showAll ? '关闭全部部件功能' : '显示全部部件功能';
  allAnnotationsEl.classList.toggle('is-visible', showAll);
  allAnnotationsEl.setAttribute('aria-hidden', String(!showAll));
  viewer?.setShowAllAnnotations(showAll);
}

// ===== 选中单零件逻辑 =====
function select(id, hit) {
  const part = parts.find((entry) => entry.id === id);
  if (part && showAll) setAllAnnotations(false);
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
  const isDrag = sceneId === 'world-finals';
  driveToggle.classList.toggle('is-alt', isDrag);
  driveToggle.title = isDrag ? '开始 STEM Racing 20m CO₂ 发车' : '在斯帕赛道开始 F1 驾驶';
  driveToggle.setAttribute('aria-label', isDrag ? '开始发车' : '开始驾驶');
}

async function switchWorldWithFeedback(id) {
  if (!viewer) return false;
  if (viewer.getWorldId() === id) return true;
  const needsDownload = id === 'spa' || id === 'world-finals';
  let showedOverlay = false;
  const delayId = needsDownload
    ? setTimeout(() => {
        showedOverlay = true;
        showWorldLoadOverlay(id === 'spa' ? '正在加载斯帕 1:24 真实全赛道' : '正在加载 2022 世界总决赛赛道', 0.08);
      }, 140)
    : 0;
  try {
    const ok = await viewer.setWorld(id, {
      onWorldProgress(ratio) {
        clearTimeout(delayId);
        showedOverlay = true;
        showWorldLoadOverlay(
          id === 'spa' ? `加载斯帕全赛道 ${Math.round(ratio * 100)}%` : `加载世界总决赛赛道 ${Math.round(ratio * 100)}%`,
          ratio,
        );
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

annotationsToggle.addEventListener('click', () => {
  if (!viewer) return;
  setAllAnnotations(!showAll);
});

overviewToggle.addEventListener('click', () => {
  if (!viewer) return;
  overview = !overview;
  if (overview) {
    select(null);
    setAllAnnotations(false);
  }
  viewer.setOverview(overview);
  stage.classList.toggle('is-overview', overview);
  overviewToggle.setAttribute('aria-pressed', String(overview));
  overviewToggle.title = overview ? '返回赛车近景' : '场景全景';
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

function syncDriveControls() {
  if (!viewer || viewer.getDriveMode() !== 'spa') return;
  const keySteer = (driveInput.keyRight ? 1 : 0) - (driveInput.keyLeft ? 1 : 0);
  const steer = driveInput.wheelActive ? driveInput.wheelSteer : keySteer;
  const throttle = driveInput.keyGas || driveInput.touchGas ? 1 : 0;
  const brake = driveInput.keyBrake || driveInput.touchBrake ? 1 : 0;
  pedalGas.classList.toggle('is-pressed', throttle > 0);
  pedalBrake.classList.toggle('is-pressed', brake > 0);
  viewer.setDriveInput({ steer, throttle, brake });
}

// 交互式 F1 蝴蝶方向盘（同时支持手指左右滑与绕盘心旋拧，极度跟手）
wheelPad.addEventListener('pointerdown', (event) => {
  if (driveInput.wheelActive) return;
  driveInput.wheelActive = true;
  driveInput.wheelPointerId = event.pointerId;
  wheelPad.setPointerCapture(event.pointerId);
  const rect = steeringWheelEl.getBoundingClientRect();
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
  syncDriveControls();
}
wheelPad.addEventListener('pointerup', releaseWheel);
wheelPad.addEventListener('pointercancel', releaseWheel);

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

function updateDriveTelemetry(data) {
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

    // 方向盘与实际转向角高帧率同步旋转
    steeringWheelEl.style.transform = `rotate(${(data.steerAngle * 125).toFixed(1)}deg)`;

    if (data.phase === 'finished') {
      const avgKmh = data.lapTime > 0 ? Math.min(250, (7.004 / (data.lapTime / 3600))) : 0;
      finishLapTime.textContent = formatLapTime(data.lapTime);
      finishAvgSpeed.textContent = `${Math.round(avgKmh)} km/h`;
      finishMaxSpeed.textContent = `${Math.round(data.maxSpeedKmh)} km/h`;
      driveFinishEl.classList.add('is-visible');
      driveFinishEl.setAttribute('aria-hidden', 'false');
    } else {
      driveFinishEl.classList.remove('is-visible');
      driveFinishEl.setAttribute('aria-hidden', 'true');
    }
    return;
  }

  if (data.mode === 'drag') {
    const showLights = data.phase === 'armed' || data.phase === 'jump_start';
    startLightsEl.classList.toggle('is-visible', showLights);
    startLightLamps.forEach((lamp, i) => lamp.classList.toggle('is-lit', showLights && i < data.lightsLit));

    hudSpeed.textContent = data.speedMps.toFixed(1);
    hudSpeedUnit.textContent = 'm/s';
    hudGearBlock.hidden = true;
    hudRpmWrap.hidden = true;
    hudProgressWrap.hidden = false;
    hudTimeLabel.textContent = 'STEM RACING · 20m';
    hudTime.textContent = data.totalTime != null
      ? `${data.totalTime.toFixed(3)} s`
      : `${data.raceTime.toFixed(3)} s`;
    hudProgressFill.style.transform = `scaleX(${Math.max(0, Math.min(1, data.z / 20)).toFixed(4)})`;

    dragLaunchBtn.classList.toggle('is-go', data.phase === 'lights_out');
    dragLaunchBtn.classList.toggle('is-fault', data.phase === 'jump_start');

    if (data.phase === 'armed') {
      dragStatusText.textContent = '五红灯亮起中，请紧盯信号灯，切勿抢跑';
      dragBtnTitle.textContent = '等待灭灯';
      dragBtnSub.textContent = '全灭瞬间点击发射或按 Space';
    } else if (data.phase === 'lights_out') {
      dragStatusText.textContent = 'LIGHTS OUT! 立即击发 CO₂ 气瓶！';
      dragBtnTitle.textContent = '立即发射！';
      dragBtnSub.textContent = '点击或按 Space 触发';
    } else if (data.phase === 'jump_start') {
      dragStatusText.textContent = 'JUMP START 抢跑犯规！红灯未灭前提前触发';
      dragBtnTitle.textContent = '重新发车';
      dragBtnSub.textContent = '点击或按 Space 重来';
    } else if (data.phase === 'running' || data.phase === 'braking') {
      dragStatusText.textContent = `CO₂ 全力推进中 · 反应 ${data.reactionTime?.toFixed(3) ?? '0.000'} s`;
      dragBtnTitle.textContent = `${data.speedMps.toFixed(1)} m/s`;
      dragBtnSub.textContent = '冲向 20 米终点计时门';
    } else if (data.phase === 'finished') {
      dragStatusText.textContent = `反应 ${data.reactionTime.toFixed(3)}s · 赛程 ${data.raceTime.toFixed(3)}s · 总计 ${data.totalTime.toFixed(3)}s（均速 ${data.avgSpeedMps.toFixed(1)} m/s）`;
      dragBtnTitle.textContent = '再来一次';
      dragBtnSub.textContent = '起跑机大屏已显示本次成绩';
    }
  }
}

async function enterDriveMode() {
  if (!viewer) return;
  select(null);
  setAllAnnotations(false);
  driveFinishEl.classList.remove('is-visible');
  driveFinishEl.setAttribute('aria-hidden', 'true');

  const currentScene = viewer.getWorldId();
  const targetMode = currentScene === 'world-finals' ? 'drag' : 'spa';

  if (targetMode === 'spa' && currentScene !== 'spa') {
    const ok = await switchWorldWithFeedback('spa');
    if (!ok) return;
    scenePickerApi?.syncScene('spa');
  }

  const started = viewer.startDrive(targetMode);
  if (!started) return;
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
  driveInput.wheelSteer = 0;
  pedalGas.classList.remove('is-pressed');
  pedalBrake.classList.remove('is-pressed');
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
driveExitBtn.addEventListener('click', exitDriveMode);
finishExitBtn.addEventListener('click', exitDriveMode);
driveRestartBtn.addEventListener('click', () => {
  driveFinishEl.classList.remove('is-visible');
  viewer?.restartDrive();
});
finishRetryBtn.addEventListener('click', () => {
  driveFinishEl.classList.remove('is-visible');
  viewer?.restartDrive();
});
driveMuteBtn.addEventListener('click', () => {
  if (!viewer) return;
  isAudioMuted = viewer.setAudioMuted(!isAudioMuted);
  driveMuteBtn.innerHTML = isAudioMuted ? volumeOffIcon : volumeOnIcon;
});

dragLaunchBtn.addEventListener('click', () => {
  if (!viewer || viewer.getDriveMode() !== 'drag') return;
  if (dragLaunchBtn.classList.contains('is-fault') || dragBtnTitle.textContent === '再来一次') {
    viewer.restartDrive();
    return;
  }
  viewer.triggerDragLaunch();
});

// ===== 全局键盘监听（Esc、上帝视角 WASD、驾驶方向盘/油门/刹车/Space 发射） =====
window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (event.key === 'Escape') {
    if (viewer?.getDriveMode()) {
      exitDriveMode();
      return;
    }
    if (!document.getElementById('scene-picker').matches(':popover-open')) {
      select(null);
      if (showAll) setAllAnnotations(false);
    }
    return;
  }

  const mode = viewer?.getDriveMode();
  if (mode === 'spa') {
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
      viewer.restartDrive();
    }
    return;
  }

  if (mode === 'drag') {
    if (event.code === 'Space' || event.key === 'Enter') {
      event.preventDefault();
      if (event.repeat) return;
      if (dragLaunchBtn.classList.contains('is-fault') || dragBtnTitle.textContent === '再来一次') {
        viewer.restartDrive();
      } else {
        viewer.triggerDragLaunch();
      }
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
  setAllAnnotations(false);
  scenePickerApi?.disable();
  driveToggle.hidden = true;
  annotationsToggle.hidden = true;
  overviewToggle.hidden = true;
  assemblyToggle.hidden = false;
  stage.classList.remove('is-ready', 'is-overview', 'is-driving');
  stage.classList.add('is-fallback');
  status.textContent = '3D 暂不可用，当前为 Blender 渲染图';
  status.classList.add('is-visible');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.classList.remove('ready');
  loadState.done = true;
  loaderEl.classList.add('is-done');
}

// ===== 启动主流程 =====
async function start() {
  setLoadProgress(0.08, '加载部件数据与渲染引擎');
  const [{ createViewer }, response] = await Promise.all([
    import('./viewer.js'),
    fetch('./assets/parts.json'),
  ]);
  if (!response.ok) throw new Error(`Parts HTTP ${response.status}`);
  parts = await response.json();
  if (!parts.every(({ id }) => Object.hasOwn(descriptions, id))) throw new Error('部件介绍不完整');
  initAllAnnotationCards(parts);

  const liveViewer = await createViewer(canvas, parts, {
    onProgress: ({ ratio, stage: stageText }) => setLoadProgress(ratio, stageText),
    onSelect: select,
    onAnchorMove: positionAnnotation,
    onAllAnchorsMove: updateAllAnnotations,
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
  annotationsToggle.hidden = false;
  overviewToggle.hidden = false;
  scenePickerApi = initScenePicker(stage, switchWorldWithFeedback, (id) => {
    syncDriveButtonLabel(id);
  });

  setLoadProgress(1, '准备就绪');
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
