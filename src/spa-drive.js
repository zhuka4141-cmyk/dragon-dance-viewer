import { clampDt, damp } from './motion.js';

export const SPA_SCALE = 24;
export const MAX_SPEED_KMH = 350;
export const MAX_SPEED_MPS = MAX_SPEED_KMH / 3.6 / SPA_SCALE; // 4.0509 m/s (1:24 等效 F1 350 km/h)
export const ASPHALT_HALF_WIDTH = 0.255;
export const KERB_HALF_WIDTH = 0.345;
export const CORRIDOR_HALF_WIDTH = 0.56;

// 1:24 比例 F1 几何参数（轴距 0.145m ≈ 实车 3.48m）
const WHEELBASE = 0.145;
const LF = 0.070;
const LR = 0.075;
const GEAR_LIMITS_KMH = [0, 82, 132, 178, 222, 260, 294, 324, 350];
const COUNTDOWN_STEP_SEC = 0.55;
const COUNTDOWN_HOLD_SEC = 0.45;

function normalizeAngle(rad) {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** 简化 Pacejka 魔术公式：低侧滑角线性咬地，超极限柔和渐进饱和，手感真实可控。 */
function pacejkaLateral(slipRad, grip, load) {
  const B = 8.2;
  const C = 1.42;
  const D = grip * load;
  return D * Math.sin(C * Math.atan(B * slipRad));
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
    let bestIdx = ((hintIndex % n) + n) % n;
    let bestDistSq = Infinity;

    for (let offset = -30; offset <= 30; offset++) {
      const idx = (bestIdx + offset + n) % n;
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

  return { points, totalLength, sampleAt, project, attachRoadProfile, sampleSurface };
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
  const ratio = Math.min(1, Math.max(0, (speedKmh - low) / Math.max(high - low, 1)));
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
export function createRaceEngine(track) {
  const input = { steer: 0, throttle: 0, brake: 0 };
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
      state.frontSteerRad = -state.steerAngle * 0.42;
      return state;
    }

    const finished = state.phase === 'finished';
    const throttle = finished ? 0 : input.throttle;
    const brake = finished ? 0.55 : input.brake;
    const steerInput = finished ? 0 : input.steer;

    // 方向盘平滑阻尼 + 速度自适应转向比（低速满舵 ±24° 过发卡弯，350 km/h 收紧至 ±4.8° 稳健劈高速弯）
    const speedRatio = Math.min(1, Math.abs(state.vx) / MAX_SPEED_MPS);
    const steerSpeed = Math.abs(steerInput) > Math.abs(state.steerAngle) ? 13 : 17;
    state.steerAngle = damp(state.steerAngle, steerInput, steerSpeed, dt);
    const maxWheelSteerRad = 0.42 * (1 - 0.8 * Math.pow(speedRatio, 0.72));
    // 右转 steerAngle > 0 -> 轮胎顺时针转（Three.js Y 轴 rotation.y 为负值）
    const deltaRight = state.steerAngle * maxWheelSteerRad;
    state.frontSteerRad = -deltaRight;

    const absLat = Math.abs(state.lateral);
    state.surface =
      absLat <= ASPHALT_HALF_WIDTH ? 'asphalt' : absLat <= KERB_HALF_WIDTH ? 'kerb' : 'offtrack';

    const surfaceGrip = state.surface === 'asphalt' ? 1.0 : state.surface === 'kerb' ? 0.90 : 0.56;
    const surfaceDrag = state.surface === 'asphalt' ? 0.08 : state.surface === 'kerb' ? 0.22 : 1.1;

    // 1. 空气动力学下压力（随车速平方剧增，300+ km/h 高速弯牢牢咬地）与前后载荷转移
    const downforce = 1 + 1.95 * speedRatio * speedRatio;
    const projBefore = track.project(state.x, state.z, state.trackIndex);
    const headingDot = Math.sin(state.yaw) * projBefore.tx + Math.cos(state.yaw) * projBefore.tz;
    const gravityAccel = -projBefore.grade * headingDot * 0.41;

    // 2. 纵向动力学（F1 级爆发加速、升挡瞬间微收油、强力碳陶重刹、气动风阻）
    const shiftCut = state.shiftFlash > 0.04 ? 0.68 : 1;
    const peakAccel = 1.52;
    const driveAccel = throttle * peakAccel * shiftCut * (1 - 0.36 * speedRatio * speedRatio) * surfaceGrip;
    const aeroDrag = 0.017 * state.vx * Math.abs(state.vx);
    const rollDrag = surfaceDrag * state.vx;
    let ax = driveAccel - aeroDrag - rollDrag + gravityAccel;

    let brakeForce = 0;
    if (brake > 0.02) {
      if (state.vx > 0.03) {
        brakeForce = brake * 2.15 * surfaceGrip * (0.85 + 0.45 * speedRatio);
        ax -= brakeForce;
      } else if (!finished) {
        ax -= brake * 0.36;
      }
    }

    // 3. 真实前后轴载荷分配（刹车前压增加前轮咬地、加速后压增强后轮牵引）
    const loadShift = Math.max(-0.22, Math.min(0.22, -ax * 0.14));
    const frontLoad = (0.48 + loadShift) * downforce;
    const rearLoad = (0.52 - loadShift) * downforce;

    // 4. 阿克曼运动学 + Pacejka 双轴轮胎侧滑角动力学（按 2 个子步确保高速绝对稳定）
    const subSteps = 2;
    const h = dt / subSteps;
    let totalLatAccel = 0;
    let maxSlip = 0;

    for (let s = 0; s < subSteps; s++) {
      // 过弯侧滑引起的轮胎滚动诱导阻力
      const slipDrag = Math.min(0.45, Math.abs(state.vy) * 0.55) * Math.sign(state.vx);
      state.vx += (ax - slipDrag) * h;

      // 最高速度 350 km/h（出草地限速 ~168 km/h），倒车限速 40 km/h
      const maxAllowedMps = state.surface === 'offtrack' ? MAX_SPEED_MPS * 0.48 : MAX_SPEED_MPS;
      const minReverseMps = -(40 / 3.6 / SPA_SCALE);
      if (state.vx > maxAllowedMps) {
        state.vx = damp(state.vx, maxAllowedMps, 7, h);
        if (state.vx > MAX_SPEED_MPS) state.vx = MAX_SPEED_MPS;
      } else if (state.vx < minReverseMps) {
        state.vx = minReverseMps;
      }

      if (Math.abs(state.vx) < 0.008 && throttle < 0.02 && brake < 0.02) {
        state.vx = 0;
      }
      if (finished && state.vx < 0.015) state.vx = 0;

      const absVx = Math.abs(state.vx);
      if (absVx < 0.28) {
        // 低速真实阿克曼几何转向：完全按轴距 R = L / tan(delta) 绕后轴中心精准转弯
        const ackermannYawRate = -(state.vx * Math.tan(deltaRight)) / WHEELBASE;
        state.yawRate = damp(state.yawRate, ackermannYawRate, 18, h);
        state.vy = damp(state.vy, 0, 22, h);
      } else {
        // 中高速 Pacejka 双轴侧滑动力学（右侧为 +vy，顺时针为 -yawRate）
        const vSafe = Math.max(absVx, 0.28);
        const dirSign = Math.sign(state.vx);
        // 前/后轮侧滑角（右为正）
        const alphaFront = deltaRight * dirSign - Math.atan2(state.vy - state.yawRate * LF, vSafe);
        const alphaRear = -Math.atan2(state.vy + state.yawRate * LR, vSafe);

        const latGripBase = 1.65 * surfaceGrip;
        const fyFront = pacejkaLateral(alphaFront, latGripBase, frontLoad);
        const fyRear = pacejkaLateral(alphaRear, latGripBase * 1.04, rearLoad);

        // 车体质量归一后的横向加速度与偏航角加速度
        const ay = fyFront + fyRear - state.vx * (-state.yawRate) * 0.0; // 向心项在局部速度中单独扣除
        const yawTorque = -(fyFront * LF - fyRear * LR) * 32.0; // 1/Iz 转动惯量比例

        // 温和 F1 电子差速阻尼，保留真实侧滑手感同时杜绝无限打转失控
        const yawDamp = -state.yawRate * (3.6 + 1.8 * speedRatio);
        state.yawRate += (yawTorque + yawDamp) * h;
        state.vy += (ay + state.vx * state.yawRate - state.vy * 1.6) * h;

        // 合理限制最大侧滑角避免极端失控
        const maxVy = absVx * 0.42;
        if (Math.abs(state.vy) > maxVy) state.vy = Math.sign(state.vy) * maxVy;

        totalLatAccel = ay;
        maxSlip = Math.max(maxSlip, Math.abs(alphaFront), Math.abs(alphaRear));
      }

      state.yaw = normalizeAngle(state.yaw + state.yawRate * h);
      // 将局部 (vx 朝前, vy 朝右) 转换到世界坐标（前=(sin yaw, cos yaw), 右=(-cos yaw, sin yaw)）
      const sinY = Math.sin(state.yaw);
      const cosY = Math.cos(state.yaw);
      const worldVx = sinY * state.vx - cosY * state.vy;
      const worldVz = cosY * state.vx + sinY * state.vy;
      state.x += worldVx * h;
      state.z += worldVz * h;
    }

    const totalSpeedMps = Math.hypot(state.vx, state.vy);
    state.speedMps = state.vx >= 0 ? totalSpeedMps : -totalSpeedMps;
    state.wheelSpin += (state.vx * dt) / 0.0165;

    // 侧滑与重刹烟雾/啸叫强度计算
    const slipRaw = Math.max(0, (maxSlip - 0.09) * 3.8) * Math.min(1, Math.abs(state.vx) / 0.8);
    const brakeLock = brake > 0.7 && state.vx > 1.2 && state.surface !== 'asphalt' ? 0.65 : 0;
    state.slipIntensity = damp(state.slipIntensity, Math.min(1, Math.max(slipRaw, brakeLock)), 12, dt);

    // 5. 贴合起伏斯帕海拔与柔性护栏边界
    const proj = track.project(state.x, state.z, projBefore.index);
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

    state.y = damp(state.y, proj.y, 26, dt);

    // 6. 真实悬挂俯仰（路面坡度 + 刹车点头 + 加速抬头 + 换挡顿挫）、离心侧倾与路肩颠簸
    const forwardAlign = Math.sin(state.yaw) * proj.tx + Math.cos(state.yaw) * proj.tz;
    const roadPitch = -Math.asin(Math.max(-0.45, Math.min(0.45, proj.ty * forwardAlign)));
    const accelPitch = Math.max(-0.045, Math.min(0.055, -ax * 0.032)); // 加速抬头(-pitch)、刹车点头(+pitch)
    const targetPitch = roadPitch + accelPitch;
    const targetRoll = Math.max(-0.095, Math.min(0.095, totalLatAccel * 0.036 + state.steerAngle * speedRatio * 0.025));

    state.pitch = damp(state.pitch, targetPitch, 14, dt);
    state.roll = damp(state.roll, targetRoll, 12, dt);
    state.latG = totalLatAccel / 0.41;
    state.longG = ax / 0.41;

    state.heavePhase += dt * (28 + state.speedKmh * 0.42);
    const kerbAmp = state.surface === 'kerb' ? 0.0018 : state.surface === 'offtrack' ? 0.0028 : 0.00025;
    const targetHeave = Math.sin(state.heavePhase) * kerbAmp * Math.min(1, Math.abs(state.vx) / 0.4);
    state.heave = damp(state.heave, targetHeave, 22, dt);

    // 7. 变速箱与 RPM 换挡逻辑（含降挡补油 Blip）
    state.speedKmh = Math.min(MAX_SPEED_KMH, Math.abs(state.speedMps) * 3.6 * SPA_SCALE);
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
  return { state, reset, setInput, step };
}

/**
 * 2022 世界总决赛 20 米 STEM Racing CO₂ 直线竞速物理引擎。
 * 还原真实 5 红灯反应起跑 + ~19 m/s 平均速度（约 1.05s 完赛）+ 冲线后平滑减速。
 */
export function createDragRaceEngine({
  finishDistance = 20.0,
  runoutDistance = 21.35,
  holdMin = 0.45,
  holdMax = 1.45,
  randomFn = Math.random,
} = {}) {
  const state = {
    phase: 'armed',
    timer: 0,
    lightsLit: 0,
    holdDuration: 0.9,
    reactionTime: null,
    raceTime: 0,
    totalTime: null,
    z: 0,
    speedMps: 0,
    peakSpeedMps: 0,
    avgSpeedMps: 0,
    wheelSpin: 0,
    co2Plume: 0,
    jumpStart: false,
    finishLights: false,
  };

  function reset() {
    state.phase = 'armed';
    state.timer = 0;
    state.lightsLit = 0;
    state.holdDuration = holdMin + randomFn() * (holdMax - holdMin);
    state.reactionTime = null;
    state.raceTime = 0;
    state.totalTime = null;
    state.z = 0;
    state.speedMps = 0;
    state.peakSpeedMps = 0;
    state.avgSpeedMps = 0;
    state.wheelSpin = 0;
    state.co2Plume = 0;
    state.jumpStart = false;
    state.finishLights = false;
  }

  function triggerLaunch() {
    if (state.phase === 'armed') {
      state.phase = 'jump_start';
      state.jumpStart = true;
      state.lightsLit = 5;
      return 'jump_start';
    }
    if (state.phase === 'lights_out') {
      state.reactionTime = Math.max(0.001, state.timer);
      state.phase = 'running';
      state.raceTime = 0;
      state.co2Plume = 1;
      return 'launched';
    }
    return state.phase;
  }

  function step(rawDt) {
    const dt = clampDt(rawDt);
    if (dt === 0) return state;

    if (state.phase === 'armed') {
      state.timer += dt;
      const rampTime = 5 * 0.55;
      if (state.timer < rampTime) {
        state.lightsLit = Math.min(5, Math.floor(state.timer / 0.55) + 1);
      } else if (state.timer < rampTime + state.holdDuration) {
        state.lightsLit = 5;
      } else {
        state.lightsLit = 0;
        state.timer = 0;
        state.phase = 'lights_out';
      }
      return state;
    }

    if (state.phase === 'lights_out') {
      state.timer += dt;
      return state;
    }

    if (state.phase === 'running') {
      const prevZ = state.z;
      const prevT = state.raceTime;
      state.raceTime += dt;

      // 真实 CO₂ 气瓶击穿推进曲线：前 0.38s 高压绝热膨胀爆发，随后空气阻力滑行，20m 平均速度 ~19.0 m/s。
      const thrust = state.raceTime < 0.38 ? 89.5 * Math.pow(1 - state.raceTime / 0.4, 0.33) : 0;
      const drag = 0.006 * state.speedMps * state.speedMps + 0.14 * state.speedMps;
      state.speedMps = Math.max(0, state.speedMps + (thrust - drag) * dt);
      if (state.speedMps > state.peakSpeedMps) state.peakSpeedMps = state.speedMps;

      state.z += state.speedMps * dt;
      state.wheelSpin += (state.speedMps * dt) / 0.0165;
      state.co2Plume = state.raceTime < 0.44 ? Math.max(0, 1 - state.raceTime / 0.44) : 0;

      if (state.z >= finishDistance) {
        const frac = (finishDistance - prevZ) / Math.max(state.z - prevZ, 1e-6);
        state.raceTime = prevT + dt * Math.min(1, Math.max(0, frac));
        state.totalTime = (state.reactionTime ?? 0) + state.raceTime;
        state.avgSpeedMps = finishDistance / Math.max(state.raceTime, 0.001);
        state.finishLights = true;
        state.phase = 'braking';
      }
      return state;
    }

    if (state.phase === 'braking') {
      state.co2Plume = damp(state.co2Plume, 0, 14, dt);
      const remain = Math.max(0.02, runoutDistance - state.z);
      const decel = Math.max(40, (state.speedMps * state.speedMps) / (2 * remain));
      state.speedMps = Math.max(0, state.speedMps - decel * dt);
      state.z = Math.min(runoutDistance, state.z + state.speedMps * dt);
      state.wheelSpin += (state.speedMps * dt) / 0.0165;
      if (state.speedMps <= 0.08 || state.z >= runoutDistance - 0.005) {
        state.speedMps = 0;
        state.phase = 'finished';
      }
      return state;
    }

    return state;
  }

  reset();
  return { state, reset, triggerLaunch, step };
}
