import { clampDt, damp } from './motion.js';

const WHEELBASE = 0.145;
const HALF_LEN = 0.105;
const HALF_WIDTH = 0.04;
const WHEEL_RADIUS = 0.0135;
const SUBSTEP_SEC = 1 / 120;
const GEAR_LIMITS_KMH = [0, 40, 62, 84, 104, 122, 138, 150, 160];

function pointInStreets(x, z, streets) {
  for (let i = 0; i < streets.length; i++) {
    const s = streets[i];
    if (x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1) return s;
  }
  return null;
}

/** 校验车体 4 个角点及车头中点是否全部落在可行驶街道矩形并集内。 */
function carPoseValid(x, z, yaw, streets) {
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const checks = [
    [HALF_WIDTH, HALF_LEN],
    [-HALF_WIDTH, HALF_LEN],
    [HALF_WIDTH, -HALF_LEN],
    [-HALF_WIDTH, -HALF_LEN],
    [0, HALF_LEN],
  ];
  for (let i = 0; i < checks.length; i++) {
    const [lx, lz] = checks[i];
    const wx = x + lx * cosY + lz * sinY;
    const wz = z - lx * sinY + lz * cosY;
    if (!pointInStreets(wx, wz, streets)) return false;
  }
  return true;
}

function computeStreetGearAndRpm(speedKmh, throttle, reversing) {
  if (reversing && speedKmh > 0.4) {
    return { gear: -1, rpm: Math.min(9500, 4200 + speedKmh * 160) };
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
 * 大坑 1:24 街区自由驾驶物理引擎（纯 JS）。
 * 支持多矩形交叉口通行、人行道/建筑贴墙滑动、倒车与动态火龙避让碰撞。
 */
export function createFreeDriveEngine({
  streets,
  spawn = { x: 0, z: 0, yaw: 0 },
  maxSpeedKmh = 160,
}) {
  const vmax = maxSpeedKmh / 3.6 / 24;
  const vRevMax = 25 / 3.6 / 24;
  const input = { steer: 0, throttle: 0, brake: 0 };
  let obstacles = [];

  const state = {
    phase: 'driving',
    x: spawn.x,
    y: 0,
    z: spawn.z,
    yaw: spawn.yaw,
    pitch: 0,
    roll: 0,
    heave: 0,
    vx: 0,
    speedMps: 0,
    speedKmh: 0,
    maxSpeedKmh: 0,
    steerAngle: 0,
    frontSteerRad: 0,
    wheelSpin: 0,
    slipIntensity: 0,
    gear: 0,
    rpm: 4200,
    surface: 'asphalt',
    shiftFlash: 0,
    downshiftBlip: 0,
    elapsed: 0,
    bump: 0,
    blockedByDragon: false,
    streetName: streets[0]?.name ?? '書館街 School Street',
  };

  function reset() {
    state.phase = 'driving';
    state.x = spawn.x;
    state.y = 0;
    state.z = spawn.z;
    state.yaw = spawn.yaw;
    state.pitch = 0;
    state.roll = 0;
    state.heave = 0;
    state.vx = 0;
    state.speedMps = 0;
    state.speedKmh = 0;
    state.maxSpeedKmh = 0;
    state.steerAngle = 0;
    state.frontSteerRad = 0;
    state.wheelSpin = 0;
    state.slipIntensity = 0;
    state.gear = 0;
    state.rpm = 4200;
    state.surface = 'asphalt';
    state.shiftFlash = 0;
    state.downshiftBlip = 0;
    state.elapsed = 0;
    state.bump = 0;
    state.blockedByDragon = false;
    state.streetName = pointInStreets(spawn.x, spawn.z, streets)?.name ?? streets[0]?.name ?? '';
  }

  reset();

  function setInput({ steer = 0, throttle = 0, brake = 0 }) {
    input.steer = Math.max(-1, Math.min(1, steer));
    input.throttle = Math.max(0, Math.min(1, throttle));
    input.brake = Math.max(0, Math.min(1, brake));
  }

  function setObstacles(list) {
    obstacles = Array.isArray(list) ? list : [];
  }

  function step(rawDt) {
    const dt = clampDt(rawDt);
    if (dt === 0) return state;

    state.elapsed += dt;
    state.bump = Math.max(0, state.bump - dt * 2.8);
    state.shiftFlash = Math.max(0, state.shiftFlash - dt * 5);
    state.downshiftBlip = Math.max(0, state.downshiftBlip - dt * 4);
    state.blockedByDragon = false;

    const prevGear = state.gear;
    let remaining = dt;
    let totalLongAcc = 0;
    let steps = 0;

    while (remaining > 1e-6) {
      const h = Math.min(remaining, SUBSTEP_SEC);
      remaining -= h;
      steps++;

      // 1. 纵向加速、制动、滑行阻力与静止倒车
      const v0 = state.vx;
      let v = v0;
      if (input.throttle > 0.04) {
        if (v < -0.01) {
          v = Math.min(0, v + 1.6 * h);
        } else {
          const ratio = Math.min(1, v / vmax);
          const acc = input.throttle * 0.75 * (1 - ratio * ratio);
          v = Math.min(vmax, v + acc * h);
        }
      } else if (input.brake > 0.04) {
        if (v > 0.02) {
          const drag = 0.05 + 0.25 * v;
          v = Math.max(0, v - (input.brake * 1.6 + drag) * h);
        } else {
          const revRatio = Math.min(1, Math.abs(v) / vRevMax);
          v = Math.max(-vRevMax, v - input.brake * 0.35 * (1 - revRatio) * h);
        }
      } else if (Math.abs(v) > 1e-5) {
        const drag = (0.05 + 0.25 * Math.abs(v)) * h;
        v = Math.abs(v) <= drag ? 0 : v - Math.sign(v) * drag;
      } else {
        v = 0;
      }
      totalLongAcc += (v - v0) / h;

      // 2. 速度敏感转向与转向后越界校验
      state.steerAngle = damp(state.steerAngle, input.steer, 10, h);
      const speedRatio = Math.min(1, Math.abs(v) / vmax);
      const maxWheel = 0.5 * (1 - 0.75 * Math.pow(speedRatio, 0.8));
      const deltaRight = state.steerAngle * maxWheel;
      state.frontSteerRad = -deltaRight;

      const dyaw = -(v / WHEELBASE) * Math.tan(deltaRight) * h;
      const candYaw = state.yaw + dyaw;
      if (carPoseValid(state.x, state.z, candYaw, streets)) {
        state.yaw = candYaw;
      }

      // 3. 推进位置并在碰撞人行道/墙体时贴墙滑动或温和回弹
      const dx = Math.sin(state.yaw) * v * h;
      const dz = Math.cos(state.yaw) * v * h;
      if (carPoseValid(state.x + dx, state.z + dz, state.yaw, streets)) {
        state.x += dx;
        state.z += dz;
      } else if (Math.abs(dx) > 1e-7 && carPoseValid(state.x + dx, state.z, state.yaw, streets)) {
        state.x += dx;
        v *= 0.85;
        state.bump = Math.max(state.bump, 0.4);
      } else if (Math.abs(dz) > 1e-7 && carPoseValid(state.x, state.z + dz, state.yaw, streets)) {
        state.z += dz;
        v *= 0.85;
        state.bump = Math.max(state.bump, 0.4);
      } else {
        v = -0.25 * v;
        state.bump = 1;
      }

      // 4. 动态障碍物（舞火龍龙头/龙身/表演者）碰撞推离
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        const minDist = obs.r + 0.045;
        const ox = state.x - obs.x;
        const oz = state.z - obs.z;
        const dist = Math.hypot(ox, oz);
        if (dist < minDist) {
          const nx = dist > 1e-6 ? ox / dist : -Math.sin(state.yaw);
          const nz = dist > 1e-6 ? oz / dist : -Math.cos(state.yaw);
          const pushX = obs.x + nx * minDist;
          const pushZ = obs.z + nz * minDist;
          if (carPoseValid(pushX, pushZ, state.yaw, streets)) {
            state.x = pushX;
            state.z = pushZ;
          }
          v *= 0.3;
          state.bump = Math.max(state.bump, 0.55);
          state.blockedByDragon = true;
        }
      }

      if (Math.abs(v) < 0.006 && input.throttle < 0.03 && input.brake < 0.03) {
        v = 0;
      }
      state.vx = v;
      state.wheelSpin += (v / WHEEL_RADIUS) * h;
    }

    state.speedMps = Math.abs(state.vx);
    state.speedKmh = Math.min(maxSpeedKmh, state.speedMps * 3.6 * 24);
    if (state.speedKmh > state.maxSpeedKmh) state.maxSpeedKmh = state.speedKmh;

    const avgLongAcc = totalLongAcc / Math.max(1, steps);
    const yawRate = -(state.vx / WHEELBASE) * Math.tan(-state.frontSteerRad);
    const latAcc = state.vx * yawRate;
    state.pitch = damp(state.pitch, Math.max(-0.045, Math.min(0.045, -avgLongAcc * 0.012)), 12, dt);
    state.roll = damp(state.roll, Math.max(-0.06, Math.min(0.06, latAcc * 0.01)), 12, dt);
    if (Math.abs(state.pitch) < 1e-4) state.pitch = 0;
    if (Math.abs(state.roll) < 1e-4) state.roll = 0;
    if (state.vx === 0 && input.throttle < 0.03 && input.brake < 0.03) {
      state.bump = 0;
      state.heave = 0;
    }
    state.slipIntensity = Math.min(1, Math.max(0, (Math.abs(latAcc) - 1.8) * 0.28));

    const { gear, rpm } = computeStreetGearAndRpm(state.speedKmh, input.throttle, state.vx < -0.005);
    if (gear > prevGear && prevGear > 0) state.shiftFlash = 1;
    if (gear < prevGear && gear > 0) state.downshiftBlip = 1;
    state.gear = gear;
    state.rpm = damp(state.rpm, rpm, 16, dt);

    const hitStreet = pointInStreets(state.x, state.z, streets);
    if (hitStreet) state.streetName = hitStreet.name;

    return state;
  }

  return { state, setInput, setObstacles, step, reset };
}
