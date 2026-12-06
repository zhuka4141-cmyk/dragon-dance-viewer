import { createBrakeDrift } from './brake-drift.js';
import { clampDt, damp } from './motion.js';

export const SPA_SCALE = 24;
export const REF_HIGH_SPEED_KMH = 360;
export const REF_HIGH_SPEED_MPS = REF_HIGH_SPEED_KMH / 3.6 / SPA_SCALE;
export const ASPHALT_HALF_WIDTH = 0.255;
export const KERB_HALF_WIDTH = 0.34;
export const CORRIDOR_HALF_WIDTH = 0.56;

// 1:24 比例 F1 几何参数（轴距 0.145m ≈ 实车 3.48m）
const WHEELBASE = 0.145;
const LF = 0.070;
const LR = 0.075;
const GEAR_LIMITS_KMH = [0, 82, 132, 178, 222, 260, 294, 324, 360];
const COUNTDOWN_STEP_SEC = 0.55;
const COUNTDOWN_HOLD_SEC = 0.45;
const MAX_FRONT_WHEEL_ANGLE = 0.45;
const CORNER_STEER_BOOST = 1.9925;
const LOW_SPEED_TURN_GAIN = 0.7;
const LOW_SPEED_STEERING_SCALE = 0.66;
const HIGH_SPEED_STEERING_SCALE = 1.8;
const OFFTRACK_TARGET_MPS = 150 / (3.6 * SPA_SCALE);
const PACEJKA_STIFFNESS = 8.2;
const PACEJKA_SHAPE = 1.42;
const PEAK_LATERAL_SLIP = Math.tan(Math.PI / (2 * PACEJKA_SHAPE)) / PACEJKA_STIFFNESS;

function normalizeAngle(rad) {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** 简化 Pacejka 魔术公式：低侧滑角线性咬地，超极限柔和渐进饱和，手感真实可控。 */
function pacejkaLateral(slipRad, grip, load) {
  const D = grip * load;
  return D * Math.sin(PACEJKA_SHAPE * Math.atan(PACEJKA_STIFFNESS * slipRad));
}

/** 从有序闭环 3D 采样点构建斯帕赛道样条查找表（支持 O(1) 局部投影与弧长插值）。 */
export function buildSpaTrack(rawPoints) {
  const points = [];
  for (let i = 0; i < rawPoints.length; i++) {
    const p = rawPoints[i];
    const x = Array.isArray(p) ? p[0] : p.x;
    const y = Array.isArray(p) ? p[1] : p.y;
    const z = Array.isArray(p) ? p[2] : p.z;
    if (points.length > 0) {
      const prev = points[points.length - 1];
      if (Math.hypot(x - prev.x, y - prev.y, z - prev.z) < 1e-5) continue;
    }
    points.push({ x, y, z, s: 0, tx: 0, ty: 0, tz: 1, rx: -1, rz: 0, grade: 0, roadY: y, bankSlope: 0, halfWidth: ASPHALT_HALF_WIDTH });
  }
  if (points.length > 2) {
    const first = points[0];
    const last = points[points.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y, first.z - last.z) < 0.02) {
      points.pop();
    }
  }
  const n = points.length;
  let totalLength = 0;
  for (let i = 0; i < n; i++) {
    const cur = points[i];
    const next = points[(i + 1) % n];
    const prev = points[(i - 1 + n) % n];
    cur.s = totalLength;
    totalLength += Math.hypot(next.x - cur.x, next.y - cur.y, next.z - cur.z);

    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    cur.tx = dx / len;
    cur.ty = dy / len;
    cur.tz = dz / len;
    const horiz = Math.hypot(dx, dz) || 1;
    // 右手系 Y 向上：facing (tx, tz) 时右侧单位向量为 (-tz/horiz, tx/horiz)。
    cur.rx = -dz / horiz;
    cur.rz = dx / horiz;
    cur.grade = dy / horiz;
  }

  function sampleAt(sInput) {
    const s = ((sInput % totalLength) + totalLength) % totalLength;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (points[mid].s <= s) lo = mid;
      else hi = mid - 1;
    }
    const a = points[lo];
    const b = points[(lo + 1) % n];
    const segEnd = lo === n - 1 ? totalLength : b.s;
    const span = Math.max(segEnd - a.s, 1e-6);
    const t = Math.min(1, Math.max(0, (s - a.s) / span));
    const tx = a.tx + (b.tx - a.tx) * t;
    const ty = a.ty + (b.ty - a.ty) * t;
    const tz = a.tz + (b.tz - a.tz) * t;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    const horiz = Math.hypot(tx, tz) || 1;
    return {
      index: lo,
      s,
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
      tx: tx / tLen,
      ty: ty / tLen,
      tz: tz / tLen,
      rx: -tz / horiz,
      rz: tx / horiz,
      grade: ty / horiz,
      roadY: a.roadY + (b.roadY - a.roadY) * t,
      bankSlope: a.bankSlope + (b.bankSlope - a.bankSlope) * t,
      halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * t,
    };
  }

  /**
   * 一次性从真实 3D 柏油网格顶点预烘焙每段精确路面高度与横坡斜率（O(1) 实时查询，彻底取代昂贵 CPU Raycast）。
   */
  function attachRoadProfile(asphaltPoints) {
    if (!asphaltPoints?.length || n < 3) return;
    const sumY = new Float64Array(n);
    const cntY = new Uint32Array(n);
    const sumL = new Float64Array(n);
    const sumLY = new Float64Array(n);
    const sumLL = new Float64Array(n);
    const maxAbsLat = new Float64Array(n);

    // 2D 粗网格索引加速初始化（~10ms 完成全部 12,600 个顶点配准）
    const cellSize = 1.0;
    const buckets = new Map();
    for (let i = 0; i < n; i++) {
      const cx = Math.floor(points[i].x / cellSize);
      const cz = Math.floor(points[i].z / cellSize);
      const key = `${cx},${cz}`;
      let list = buckets.get(key);
      if (!list) {
        list = [];
        buckets.set(key, list);
      }
      list.push(i);
    }

    for (let k = 0; k < asphaltPoints.length; k++) {
      const pt = asphaltPoints[k];
      const px = pt[0];
      const py = pt[1];
      const pz = pt[2];
      const cx = Math.floor(px / cellSize);
      const cz = Math.floor(pz / cellSize);
      let bestIdx = -1;
      let bestDistSq = 0.64; // 0.8m 搜索半径
      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          const list = buckets.get(`${cx + ox},${cz + oz}`);
          if (!list) continue;
          for (let j = 0; j < list.length; j++) {
            const idx = list[j];
            const dx = px - points[idx].x;
            const dz = pz - points[idx].z;
            const dSq = dx * dx + dz * dz;
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestIdx = idx;
            }
          }
        }
      }
      if (bestIdx < 0) continue;
      const p = points[bestIdx];
      const lat = (px - p.x) * p.rx + (pz - p.z) * p.rz;
      if (Math.abs(lat) > 0.45) continue;
      sumY[bestIdx] += py;
      cntY[bestIdx]++;
      sumL[bestIdx] += lat;
      sumLY[bestIdx] += lat * py;
      sumLL[bestIdx] += lat * lat;
      if (Math.abs(lat) > maxAbsLat[bestIdx]) maxAbsLat[bestIdx] = Math.abs(lat);
    }

    for (let i = 0; i < n; i++) {
      if (cntY[i] >= 3) {
        const meanY = sumY[i] / cntY[i];
        const meanL = sumL[i] / cntY[i];
        const denom = sumLL[i] - cntY[i] * meanL * meanL;
        const slope = denom > 1e-4 ? (sumLY[i] - cntY[i] * meanL * meanY) / denom : 0;
        points[i].roadY = meanY;
        points[i].bankSlope = Math.max(-0.22, Math.min(0.22, slope));
        if (maxAbsLat[i] > 0.18) points[i].halfWidth = Math.min(0.36, maxAbsLat[i]);
      }
    }

    // 三点环形平滑，消除相邻切片接缝跳动
    const smoothY = new Float64Array(n);
    const smoothSlope = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const prev = points[(i - 1 + n) % n];
      const cur = points[i];
      const next = points[(i + 1) % n];
      smoothY[i] = prev.roadY * 0.25 + cur.roadY * 0.5 + next.roadY * 0.25;
      smoothSlope[i] = prev.bankSlope * 0.25 + cur.bankSlope * 0.5 + next.bankSlope * 0.25;
    }
    for (let i = 0; i < n; i++) {
      points[i].roadY = smoothY[i];
      points[i].bankSlope = smoothSlope[i];
    }
  }

  /** O(1) 实时查询任意 (x, z) 位置的精确路面接触高度与横坡角，零 Raycast 开销。 */
  function sampleSurface(x, z, hintIndex = 0) {
    const proj = project(x, z, hintIndex);
    const clampedLat = Math.max(-0.48, Math.min(0.48, proj.lateral));
    const surfaceY = proj.roadY + proj.bankSlope * clampedLat;
    // bankSlope = dy / dRight；绕车头 +Z 轴的 Three.js roll 正向会把左侧 (+X) 抬高、右侧 (-X) 压低，
    // 故右侧更高 (bankSlope > 0) 对应 roll < 0。
    const bankRoll = -Math.atan(proj.bankSlope);
    return { ...proj, surfaceY, bankRoll };
  }

  function project(x, z, hintIndex = 0) {
    const centerIdx = ((hintIndex % n) + n) % n;
    let bestIdx = centerIdx;
    let bestDistSq = Infinity;

    for (let offset = -30; offset <= 30; offset++) {
      const idx = (centerIdx + offset + n) % n;
      const p = points[idx];
      const dx = x - p.x;
      const dz = z - p.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = idx;
      }
    }
    if (bestDistSq > 1.2) {
      for (let i = 0; i < n; i++) {
        const p = points[i];
        const dx = x - p.x;
        const dz = z - p.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
    }

    const p = points[bestIdx];
    const dx = x - p.x;
    const dz = z - p.z;
    const along = dx * p.tx + dz * p.tz;
    const s = ((p.s + along) % totalLength + totalLength) % totalLength;
    const sample = sampleAt(s);
    const sdx = x - sample.x;
    const sdz = z - sample.z;
    const lateral = sdx * sample.rx + sdz * sample.rz;
    return { ...sample, index: bestIdx, lateral };
  }

  let leftKerbs = [];
  let rightKerbs = [];

  function attachKerbRuns(runs) {
    leftKerbs = runs.filter(([, , side]) => side < 0);
    rightKerbs = runs.filter(([, , side]) => side > 0);
  }

  function driveSurface(s, lateral) {
    const offset = Math.abs(lateral);
    if (offset <= ASPHALT_HALF_WIDTH) return 'asphalt';
    const kerbs = lateral < 0 ? leftKerbs : rightKerbs;
    if (offset <= KERB_HALF_WIDTH && kerbs.some(([start, end]) => s >= start && s <= end)) return 'kerb';
    return 'offtrack';
  }

  return { points, totalLength, sampleAt, project, attachRoadProfile, sampleSurface, attachKerbRuns, driveSurface };
}

function computeGearAndRpm(speedKmh, throttle, reversing) {
  if (reversing && speedKmh > 0.5) {
    return { gear: -1, rpm: Math.min(9500, 4200 + speedKmh * 130) };
  }
  if (speedKmh < 1.2 && throttle < 0.05) {
    return { gear: 0, rpm: 4200 };
  }
  let gear = 1;
  for (let g = 1; g <= 8; g++) {
    if (speedKmh <= GEAR_LIMITS_KMH[g] + 0.5) {
      gear = g;
      break;
    }
    gear = 8;
  }
  const low = GEAR_LIMITS_KMH[gear - 1];
  const high = GEAR_LIMITS_KMH[gear];
  // 8 挡无极速上限时采用渐近比例，使转速顺滑逼近 12900 而不提前锁死
  const ratio =
    gear === 8
      ? 1 - Math.exp(-Math.max(0, speedKmh - low) / 140)
      : Math.min(1, Math.max(0, (speedKmh - low) / Math.max(high - low, 1)));
  const minRpm = gear === 1 ? 4600 : 8100;
  const maxRpm = gear === 8 ? 12650 : 12450;
  const rpm = minRpm + (maxRpm - minRpm) * ratio + throttle * 350;
  return { gear, rpm: Math.min(12900, Math.max(4200, rpm)) };
}

/**
 * 斯帕 1:24 极致真实 F1 单圈赛车动力学引擎：
 * - 阿克曼几何 + 速度敏感转向角 + 前后轴 Pacejka 侧滑角抓地模型
 * - 空气动力学下压力（∝ v²）+ 前后载荷转移（刹车点头/加速抬头/弯道侧倾）
 * - 8 挡自动变速箱 + 换挡顿挫与降挡自动补油 + 350 km/h F1 极速调校
 */
export function createRaceEngine(track, { steeringBoost = 0 } = {}) {
  const input = { steer: 0, throttle: 0, brake: 0 };
  const brakeDrift = createBrakeDrift(90);
  const state = {
    phase: 'countdown',
    countdownTimer: 0,
    lightsLit: 0,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    heave: 0,
    vx: 0, // 车体局部纵向速度 (m/s)
    vy: 0, // 车体局部横向侧滑速度 (m/s，右正左负)
    yawRate: 0,
    speedMps: 0,
    speedKmh: 0,
    steerAngle: 0, // 方向盘归一化转角 [-1, 1]（右正左负）
    frontSteerRad: 0, // 前轮真实物理转向角 (rad，左正右负供 Three.js rotation.y 直接使用)
    wheelSpin: 0,
    slipIntensity: 0, // 0..1 轮胎侧滑/抱死强度（供烟雾与啸叫音效）
    latG: 0,
    longG: 0,
    gear: 1,
    rpm: 5200,
    surface: 'asphalt',
    lateral: 0,
    trackIndex: 0,
    trackS: 0,
    progress: 0,
    lapTime: 0,
    maxSpeedKmh: 0,
    distanceCovered: 0,
    sectorMask: 0,
    prevS: 0,
    shiftFlash: 0,
    downshiftBlip: 0,
    heavePhase: 0,
  };

  function reset() {
    brakeDrift.reset();
    const start = track.sampleAt(0);
    state.phase = 'countdown';
    state.countdownTimer = 0;
    state.lightsLit = 0;
    state.x = start.x;
    state.y = start.y;
    state.z = start.z;
    state.yaw = Math.atan2(start.tx, start.tz);
    state.pitch = -Math.asin(Math.max(-0.5, Math.min(0.5, start.ty)));
    state.roll = 0;
    state.heave = 0;
    state.vx = 0;
    state.vy = 0;
    state.yawRate = 0;
    state.speedMps = 0;
    state.speedKmh = 0;
    state.steerAngle = 0;
    state.frontSteerRad = 0;
    state.wheelSpin = 0;
    state.slipIntensity = 0;
    state.latG = 0;
    state.longG = 0;
    state.gear = 1;
    state.rpm = 5400;
    state.surface = 'asphalt';
    state.lateral = 0;
    state.trackIndex = start.index;
    state.trackS = 0;
    state.progress = 0;
    state.lapTime = 0;
    state.maxSpeedKmh = 0;
    state.distanceCovered = 0;
    state.sectorMask = 0;
    state.prevS = 0;
    state.shiftFlash = 0;
    state.downshiftBlip = 0;
    state.heavePhase = 0;
  }

  function setInput({ steer = 0, throttle = 0, brake = 0 }) {
    input.steer = Math.max(-1, Math.min(1, steer));
    input.throttle = Math.max(0, Math.min(1, throttle));
    input.brake = Math.max(0, Math.min(1, brake));
    brakeDrift.setBrake(input.brake, state.phase === 'racing' ? state.vx * (3.6 * SPA_SCALE) : 0);
  }

  function settleOnTrack(dt, searchIndex = state.trackIndex) {
    // 5. 贴合起伏斯帕海拔与柔性护栏边界
    const proj = track.project(state.x, state.z, searchIndex);
    state.trackIndex = proj.index;
    state.lateral = proj.lateral;

    if (Math.abs(state.lateral) > CORRIDOR_HALF_WIDTH) {
      const wallSign = Math.sign(state.lateral);
      // 推离护栏表面 2.5 cm 安全余量，彻底打破贴墙每帧重复触发粘滞
      const safeLat = wallSign * (CORRIDOR_HALF_WIDTH - 0.025);
      state.x = proj.x + proj.rx * safeLat;
      state.z = proj.z + proj.rz * safeLat;
      state.lateral = safeLat;

      const tHoriz = Math.hypot(proj.tx, proj.tz) || 1;
      const htx = proj.tx / tHoriz;
      const htz = proj.tz / tHoriz;
      const nx = wallSign * proj.rx;
      const nz = wallSign * proj.rz;

      const sinY = Math.sin(state.yaw);
      const cosY = Math.cos(state.yaw);
      const wvx = sinY * state.vx - cosY * state.vy;
      const wvz = cosY * state.vx + sinY * state.vy;

      const vTan = wvx * htx + wvz * htz;
      const vOut = wvx * nx + wvz * nz;
      const speed = Math.hypot(wvx, wvz);

      // 与帧率无关的切向刮擦阻尼 + 柔和向内弹性回弹，避免撞墙速度瞬间归零卡死
      let newVTan = vTan;
      let newVOut = vOut;
      let impact = 0;
      if (vOut > 0) {
        impact = speed > 1e-4 ? Math.min(1, vOut / speed) : 1;
        const scrapeKeep = Math.exp(-(1.2 + impact * 3.2) * dt);
        newVTan = vTan * scrapeKeep;
        newVOut = -Math.max(0.18, vOut * 0.35);
      } else {
        newVOut = Math.min(vOut, -0.1);
      }

      // 仅当车头指向墙外时顺护栏弹性偏转至略朝赛道内侧的切线方向，绝不阻碍玩家主动向内转向
      const noseOut = sinY * nx + cosY * nz;
      const headingAlong = sinY * htx + cosY * htz;
      if (noseOut > 0.02 && state.vx >= -0.02) {
        const trackYaw = Math.atan2(htx, htz);
        const guideYaw =
          headingAlong >= -0.25
            ? normalizeAngle(trackYaw + wallSign * 0.14)
            : normalizeAngle(trackYaw + Math.PI - wallSign * 0.14);
        const diff = normalizeAngle(guideYaw - state.yaw);
        const alignRate = Math.min(1, dt * 14 + (vOut > 0.05 ? impact * 0.42 : 0));
        state.yaw = normalizeAngle(state.yaw + diff * alignRate);
        // 仅削弱继续往墙外拐的角速度，保留向赛道内侧脱困的角速度
        if (state.yawRate * wallSign < 0) state.yawRate *= 0.2;
      }

      const newWvx = htx * newVTan + nx * newVOut;
      const newWvz = htz * newVTan + nz * newVOut;
      const nSin = Math.sin(state.yaw);
      const nCos = Math.cos(state.yaw);
      state.vx = newWvx * nSin + newWvz * nCos;
      state.vy = -newWvx * nCos + newWvz * nSin;
    }

    state.surface = track.driveSurface(proj.s, state.lateral);
    const totalSpeedMps = Math.hypot(state.vx, state.vy);
    state.speedMps = state.vx >= 0 ? totalSpeedMps : -totalSpeedMps;
    state.speedKmh = totalSpeedMps * 3.6 * SPA_SCALE;
    return proj;
  }

  function step(rawDt) {
    const dt = clampDt(rawDt);
    if (dt === 0) return state;

    if (state.phase === 'countdown') {
      state.countdownTimer += dt;
      const totalLightsTime = COUNTDOWN_STEP_SEC * 5;
      if (state.countdownTimer < totalLightsTime) {
        state.lightsLit = Math.min(5, Math.floor(state.countdownTimer / COUNTDOWN_STEP_SEC) + 1);
      } else if (state.countdownTimer < totalLightsTime + COUNTDOWN_HOLD_SEC) {
        state.lightsLit = 5;
      } else {
        state.lightsLit = 0;
        state.phase = 'racing';
      }
      const targetRpm = 5200 + input.throttle * 6200;
      state.rpm = damp(state.rpm, targetRpm, 11, dt);
      state.steerAngle = damp(state.steerAngle, input.steer, 14, dt);
      const turn = state.steerAngle * MAX_FRONT_WHEEL_ANGLE * (1 + CORNER_STEER_BOOST);
      state.frontSteerRad = -Math.atan(Math.tan(turn) * (1 + LOW_SPEED_TURN_GAIN)) * LOW_SPEED_STEERING_SCALE;
      return state;
    }

    const finished = state.phase === 'finished';
    const throttle = finished ? 0 : input.throttle;
    const brake = finished ? 0.55 : input.brake;
    const steerInput = finished ? 0 : input.steer;
    const drift = finished ? 0 : brakeDrift.step(dt, state.vx * (3.6 * SPA_SCALE), steerInput);

    // 方向盘平滑阻尼 + 速度自适应转向比（高速时渐进收紧前轮转角保持稳定性）
    const rawSpeedNorm = Math.abs(state.vx) / REF_HIGH_SPEED_MPS;
    const speedRatio = Math.min(1, rawSpeedNorm);
    const gripSteer = Math.max(0, 1 - drift * 4);
    const activeSteeringBoost = steeringBoost * gripSteer;
    const cornerBlend = Math.min(1, Math.max(0, (speedRatio - 0.30) / 0.43));
    const cornerResponse = (1 - cornerBlend ** 2 * (3 - 2 * cornerBlend)) * gripSteer;
    // Blend the steering ratio from 65 to 281 km/h, restoring normal response as the tires settle after a drift.
    const highSpeedBlend = Math.min(1, Math.max(0, (speedRatio - 0.18) / 0.60));
    const highSpeedResponse = highSpeedBlend ** 2 * (3 - 2 * highSpeedBlend);
    const steeringScale = LOW_SPEED_STEERING_SCALE
      + (HIGH_SPEED_STEERING_SCALE - LOW_SPEED_STEERING_SCALE) * highSpeedResponse;
    const buildingSteer = steerInput * state.steerAngle >= 0 && Math.abs(steerInput) > Math.abs(state.steerAngle);
    const steerSpeed = buildingSteer ? 13 - 5 * drift : 17;
    state.steerAngle = damp(state.steerAngle, steerInput, steerSpeed, dt);
    const maxWheelSteerRad = Math.max(0.055, MAX_FRONT_WHEEL_ANGLE * (1 - 0.8 * Math.pow(speedRatio, 0.72)));
    // 右转 steerAngle > 0 -> 轮胎顺时针转（Three.js Y 轴 rotation.y 为负值）
    const baseTurn = state.steerAngle * maxWheelSteerRad * (1 - 0.12 * drift) * (1 + CORNER_STEER_BOOST * cornerResponse);
    // Multiply curvature without asking the front wheels to turn beyond 90 degrees.
    const turnGain = LOW_SPEED_TURN_GAIN * cornerResponse;
    const cornerTurn = turnGain ? Math.atan(Math.tan(baseTurn) * (1 + turnGain)) : baseTurn;
    const deltaRight = cornerTurn * (1 + (steeringScale - 1) * gripSteer);
    const steeringCurvature = Math.tan(deltaRight) * (1 + activeSteeringBoost);
    state.frontSteerRad = -deltaRight;

    const projBefore = track.project(state.x, state.z, state.trackIndex);
    state.surface = track.driveSurface(projBefore.s, projBefore.lateral);

    const surfaceGrip = state.surface === 'asphalt' ? 1.0 : state.surface === 'kerb' ? 0.90 : 0.56;
    const surfaceDrag = state.surface === 'asphalt' ? 0.08 : state.surface === 'kerb' ? 0.22 : 1.1;

    // 1. 空气动力学下压力（随车速平方提升并设上限防高速数值震荡）
    const downforce = 1 + 1.95 * Math.min(6, rawSpeedNorm * rawSpeedNorm);
    const horizBefore = Math.hypot(projBefore.tx, projBefore.tz) || 1;
    const headingDot = (Math.sin(state.yaw) * projBefore.tx + Math.cos(state.yaw) * projBefore.tz) / horizBefore;
    const gravityAccel = -projBefore.grade * headingDot * 0.41;

    // 静止驻车 Auto-Hold：坡道不溜车、零俯仰/垂向微颤
    const isParkedIdle =
      Math.abs(state.vx) < 0.025 &&
      Math.abs(state.vy) < 0.02 &&
      ((throttle < 0.03 && brake < 0.03) || (finished && state.vx <= 0.015));

    // 2. 纵向动力学（无上限幂律渐减加速：时速越高加速度越低，松油滑行才触发完整气动/滚阻）
    const shiftCut = state.shiftFlash > 0.04 ? 0.68 : 1;
    const curKmh = Math.max(0, state.vx) * 3.6 * SPA_SCALE;
    const fullThrottleAcc = (1.62 * shiftCut * surfaceGrip) / (1 + Math.pow(curKmh / 210, 1.45));
    const driveAccel = throttle * fullThrottleAcc;
    const coastFactor = Math.max(0, 1 - throttle);
    const coastDrag = coastFactor * (0.017 * state.vx * Math.abs(state.vx) + surfaceDrag * state.vx);
    let ax = isParkedIdle ? 0 : driveAccel - coastDrag + gravityAccel;
    if (state.surface === 'offtrack') {
      const groundSpeed = Math.hypot(state.vx, state.vy);
      const excessFraction = groundSpeed > OFFTRACK_TARGET_MPS ? 1 - OFFTRACK_TARGET_MPS / groundSpeed : 0;
      // Increase drag above the off-track target for fast, continuous deceleration.
      ax -= (0.91 + 0.75 * excessFraction) * state.vx;
    }

    let brakeForce = 0;
    if (!isParkedIdle && brake > 0.02) {
      if (state.vx > 0.03) {
        brakeForce = brake * 2.15 * surfaceGrip * (0.85 + 0.45 * speedRatio);
        ax -= brakeForce;
      } else if (!finished) {
        ax -= brake * 0.36;
      }
    }

    // 3. 真实前后轴载荷分配
    const loadShift = Math.max(-0.22, Math.min(0.22, -ax * 0.14));
    const frontLoad = (0.48 + loadShift) * downforce;
    const rearLoad = (0.52 - loadShift) * downforce;

    // 4. 阿克曼运动学 + Pacejka 双轴轮胎侧滑角动力学
    const subSteps = 2;
    const h = dt / subSteps;
    let totalLatAccel = 0;
    let maxSlip = 0;

    if (isParkedIdle) {
      state.vx = 0;
      state.vy = 0;
      state.yawRate = 0;
    } else {
      for (let s = 0; s < subSteps; s++) {
        // 过弯侧滑引起的轮胎滚动诱导阻力
        const slipDrag = Math.min(0.45, Math.abs(state.vy) * 0.55) * Math.sign(state.vx);
        state.vx += (ax - slipDrag) * h;

        // 仅限制倒车速度 (-40 km/h)，前向最高车速无上限
        const minReverseMps = -(40 / 3.6 / SPA_SCALE);
        if (state.vx < minReverseMps) {
          state.vx = minReverseMps;
        }

        if (Math.abs(state.vx) < 0.008 && throttle < 0.02 && brake < 0.02) {
          state.vx = 0;
        }
        if (finished && state.vx < 0.015) state.vx = 0;

        const absVx = Math.abs(state.vx);
        if (absVx < 0.28) {
          // 低速真实阿克曼几何转向
          const ackermannYawRate = -(state.vx * steeringCurvature) / WHEELBASE;
          state.yawRate = damp(state.yawRate, ackermannYawRate, 18, h);
          state.vy = damp(state.vy, 0, 22, h);
        } else {
          // 中高速 Pacejka 双轴侧滑动力学
          const vSafe = Math.max(absVx, 0.28);
          const dirSign = Math.sign(state.vx);
          const alphaFront = deltaRight * dirSign - Math.atan2(state.vy - state.yawRate * LF, vSafe);
          const alphaRear = -Math.atan2(state.vy + state.yawRate * LR, vSafe);
          // Ordinary steering holds peak front grip at large angles so full lock can still tighten the turn.
          const peakFront = Math.max(-PEAK_LATERAL_SLIP, Math.min(PEAK_LATERAL_SLIP, alphaFront));
          const frontSlip = alphaFront + (peakFront - alphaFront) * cornerResponse;

          const latGripBase = 1.65 * surfaceGrip;
          // 点刹漂移时两轴抓地都下降，让后轴比前轴更容易滑开。
          const fyFront = pacejkaLateral(frontSlip, latGripBase * (1 - 0.69 * drift), frontLoad);
          const fyRear = pacejkaLateral(alphaRear, latGripBase * 1.04 * (1 - 0.72 * drift), rearLoad);

          const ay = fyFront + fyRear;
          const yawResponse = 1 + 1.45 * cornerResponse + 0.25 * highSpeedResponse * gripSteer;
          // Tire slip and yaw damping absorb part of the torque increase, especially at corner speeds.
          const steeringGain = 1 + activeSteeringBoost * (1.8 - 0.5 * highSpeedResponse);
          const yawTorque = -(fyFront * LF - fyRear * LR) * 32 * yawResponse * steeringGain;

          const yawDamp = -state.yawRate * (3.6 + 1.8 * speedRatio - 1.8 * cornerResponse);
          const driftYawTorque = -deltaRight * drift * 58;
          state.yawRate += (yawTorque + yawDamp + driftYawTorque) * h;
          state.vy += (ay + state.vx * state.yawRate - state.vy * 1.6) * h;

          const maxVy = absVx * 0.42;
          if (Math.abs(state.vy) > maxVy) state.vy = Math.sign(state.vy) * maxVy;

          totalLatAccel = ay;
          maxSlip = Math.max(maxSlip, Math.abs(alphaFront), Math.abs(alphaRear));
        }

        state.yaw = normalizeAngle(state.yaw + state.yawRate * h);
        const sinY = Math.sin(state.yaw);
        const cosY = Math.cos(state.yaw);
        const worldVx = sinY * state.vx - cosY * state.vy;
        const worldVz = cosY * state.vx + sinY * state.vy;
        state.x += worldVx * h;
        state.z += worldVz * h;
      }
    }

    // 侧滑与重刹烟雾/啸叫强度计算
    const slipRaw = Math.max(0, (maxSlip - 0.09) * 3.8) * Math.min(1, Math.abs(state.vx) / 0.8);
    const brakeLock = brake > 0.7 && state.vx > 1.2 && state.surface !== 'asphalt' ? 0.65 : 0;
    state.slipIntensity = damp(state.slipIntensity, Math.min(1, Math.max(slipRaw, brakeLock, drift * 0.62)), 12, dt);

    const proj = settleOnTrack(dt, projBefore.index);
    state.wheelSpin += (state.vx * dt) / 0.0165;

    if (!isParkedIdle) {
      state.y = damp(state.y, proj.y, 26, dt);
    } else {
      state.y = proj.y;
    }

    // 6. 真实悬挂俯仰（路面坡度 + 刹车点头 + 加速抬头 + 换挡顿挫）、离心侧倾与路肩颠簸
    const horizProj = Math.hypot(proj.tx, proj.tz) || 1;
    const forwardAlign = (Math.sin(state.yaw) * proj.tx + Math.cos(state.yaw) * proj.tz) / horizProj;
    const roadPitch = -Math.asin(Math.max(-0.5, Math.min(0.5, proj.ty * forwardAlign)));
    const accelPitch = isParkedIdle ? 0 : Math.max(-0.045, Math.min(0.055, -ax * 0.032));
    const targetPitch = roadPitch + accelPitch;
    const targetRoll = isParkedIdle
      ? 0
      : Math.max(-0.095, Math.min(0.095, totalLatAccel * 0.036 + state.steerAngle * speedRatio * 0.025));

    state.pitch = Math.abs(state.pitch - targetPitch) < 1e-4 ? targetPitch : damp(state.pitch, targetPitch, 14, dt);
    state.roll = Math.abs(state.roll - targetRoll) < 1e-4 ? targetRoll : damp(state.roll, targetRoll, 12, dt);
    state.latG = isParkedIdle ? 0 : totalLatAccel / 0.41;
    state.longG = isParkedIdle ? 0 : ax / 0.41;

    if (state.speedKmh > 5) {
      state.heavePhase += dt * (28 + state.speedKmh * 0.42);
    }
    const kerbAmp = state.surface === 'kerb' ? 0.0018 : state.surface === 'offtrack' ? 0.0028 : 0.00025;
    const targetHeave =
      state.speedKmh <= 5 ? 0 : Math.sin(state.heavePhase) * kerbAmp * Math.min(1, Math.abs(state.vx) / 0.4);
    state.heave = damp(state.heave, targetHeave, 22, dt);
    if (Math.abs(state.heave) < 1e-5) state.heave = 0;

    // 7. 变速箱与 RPM 换挡逻辑（含降挡补油 Blip）
    const prevGear = state.gear;
    const { gear, rpm } = computeGearAndRpm(state.speedKmh, throttle, state.vx < -0.02);
    state.gear = gear;
    if (gear > prevGear && prevGear >= 1) {
      state.shiftFlash = 0.09;
    } else {
      state.shiftFlash = Math.max(0, state.shiftFlash - dt);
    }
    if (gear < prevGear && gear >= 1 && state.speedKmh > 30) {
      state.downshiftBlip = 0.14;
    } else {
      state.downshiftBlip = Math.max(0, state.downshiftBlip - dt);
    }
    const blipBoost = state.downshiftBlip > 0.01 ? 1400 : 0;
    state.rpm = damp(state.rpm, Math.min(12900, rpm + blipBoost), 17, dt);

    // 8. 单圈计时与三段防作弊检查点
    if (state.phase === 'racing') {
      state.lapTime += dt;
      if (state.speedKmh > state.maxSpeedKmh) state.maxSpeedKmh = state.speedKmh;
      if (state.vx > 0) state.distanceCovered += state.vx * dt;

      const s = proj.s;
      const ratio = s / track.totalLength;
      if (ratio > 0.2 && ratio < 0.45) state.sectorMask |= 1;
      if (ratio > 0.5 && ratio < 0.75) state.sectorMask |= 2;
      if (ratio > 0.8 && ratio < 0.98) state.sectorMask |= 4;

      const crossedFinish = state.prevS > track.totalLength * 0.85 && s < track.totalLength * 0.15;
      if (crossedFinish && state.sectorMask === 7 && state.distanceCovered > track.totalLength * 0.75) {
        state.phase = 'finished';
        state.progress = 1;
        state.trackS = track.totalLength;
      } else {
        state.trackS = s;
        state.progress = state.sectorMask === 0 && ratio > 0.85 ? 0 : Math.min(0.999, ratio);
      }
      state.prevS = s;
    }

    return state;
  }

  reset();
  return { state, reset, setInput, step, settleOnTrack };
}
