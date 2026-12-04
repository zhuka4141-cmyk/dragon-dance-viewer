import { clampDt, damp } from './motion.js';
import { createPedals, STOPPED_SPEED } from './drive-controls.js';
import { brakingSlip, createSuspension, flatRoad, SCALE } from './suspension.js';

export const STREET_MAX_SPEED_KMH = 78;

const WHEELBASE = 0.145;
const HALF_LEN = 0.105;
const HALF_WIDTH = 0.04;
const WHEEL_RADIUS = 0.0135;
const SUBSTEP_SEC = 1 / 120;
const GEAR_LIMITS_KMH = [0, 21, 32, 41, 50, 59, 66, 73, 80];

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
 * 支持多矩形交叉口通行、人行道/建筑贴墙滑动与倒车。
 */
export function createFreeDriveEngine({
  streets,
  spawn = { x: 0, z: 0, yaw: 0 },
  maxSpeedKmh = STREET_MAX_SPEED_KMH,
}, wheelLayout) {
  const vmax = maxSpeedKmh / 3.6 / SCALE;
  const vRevMax = 25 / 3.6 / SCALE;
  const input = { steer: 0, throttle: 0, brake: 0 };
  const pedals = createPedals();
  const suspension = createSuspension(wheelLayout);

  const state = {
    phase: 'driving',
    x: spawn.x,
    y: 0,
    z: spawn.z,
    yaw: spawn.yaw,
    pitch: 0,
    roll: 0,
    wheels: suspension.wheels,
    vx: 0,
    speedMps: 0,
    speedKmh: 0,
    throttle: 0,
    maxSpeedKmh: 0,
    steerAngle: 0,
    frontSteerRad: 0,
    wheelSpin: 0,
    slipIntensity: 0,
    brakeSlip: 0,
    gear: 0,
    rpm: 4200,
    surface: 'asphalt',
    shiftFlash: 0,
    downshiftBlip: 0,
    elapsed: 0,
    bump: 0,
    streetName: streets[0]?.name ?? '書館街 School Street',
  };

  function reset() {
    state.phase = 'driving';
    state.x = spawn.x;
    state.z = spawn.z;
    state.yaw = spawn.yaw;
    state.vx = 0;
    state.speedMps = 0;
    state.speedKmh = 0;
    state.throttle = 0;
    state.maxSpeedKmh = 0;
    state.steerAngle = 0;
    state.frontSteerRad = 0;
    state.wheelSpin = 0;
    state.slipIntensity = 0;
    state.brakeSlip = 0;
    state.gear = 0;
    state.rpm = 4200;
    state.surface = 'asphalt';
    state.shiftFlash = 0;
    state.downshiftBlip = 0;
    state.elapsed = 0;
    state.bump = 0;
    state.streetName = pointInStreets(spawn.x, spawn.z, streets)?.name ?? streets[0]?.name ?? '';
    pedals.reset();
    suspension.reset(state, flatRoad);
  }

  reset();

  function setInput({ steer = 0, throttle = 0, brake = 0 }) {
    input.steer = Math.max(-1, Math.min(1, steer));
    input.throttle = Math.max(0, Math.min(1, throttle));
    input.brake = Math.max(0, Math.min(1, brake));
  }

  function step(rawDt) {
    const dt = clampDt(rawDt);
    if (dt === 0) return state;

    state.elapsed += dt;
    state.bump = Math.max(0, state.bump - dt * 2.8);
    state.shiftFlash = Math.max(0, state.shiftFlash - dt * 5);
    state.downshiftBlip = Math.max(0, state.downshiftBlip - dt * 4);

    const prevGear = state.gear;
    let remaining = dt;
    let latAcc = 0;

    while (remaining > 1e-6) {
      const h = Math.min(remaining, SUBSTEP_SEC);
      remaining -= h;

      // 1. 纵向加速、制动、滑行阻力与静止倒车
      const v0 = state.vx;
      let v = v0;
      const { throttle, brake, reverse } = pedals.step(input.throttle, input.brake, v, h);
      state.throttle = throttle;
      if (brake > 0.025) {
        const deceleration = brake * 1.38 + 0.05 + 0.25 * Math.abs(v);
        v = Math.sign(v) * Math.max(0, Math.abs(v) - deceleration * h);
        if (Math.abs(v) < STOPPED_SPEED) v = 0;
      } else if (reverse) {
        const ratio = Math.min(1, Math.abs(v) / vRevMax);
        v = Math.max(-vRevMax, v - input.brake * 0.32 * (1 - ratio) * h);
      } else if (throttle > 0.025) {
        const ratio = Math.min(1, Math.abs(v) / vmax);
        const accel = v < 0 ? 1.15 : 0.67 * (1 - ratio * ratio);
        v = Math.min(vmax, v + throttle * accel * h);
      } else if (Math.abs(v) > 1e-5) {
        const drag = (0.05 + 0.25 * Math.abs(v)) * h;
        v = Math.abs(v) <= drag ? 0 : v - Math.sign(v) * drag;
      } else {
        v = 0;
      }
      const longAcc = (v - v0) / h;

      // 2. 速度敏感转向与转向后越界校验
      state.steerAngle = damp(state.steerAngle, input.steer, input.steer ? 8 : 12, h);
      const speedRatio = Math.min(1, Math.abs(v) / vmax);
      const maxWheel = 0.47 * (1 - 0.77 * Math.pow(speedRatio, 0.85));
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
        v = 0;
        state.bump = 1;
      }

      if (Math.abs(v) < 0.006 && input.throttle < 0.03 && input.brake < 0.03) {
        v = 0;
      }
      state.vx = v;
      latAcc = -v * dyaw / h;
      suspension.step(state, flatRoad, longAcc, latAcc, 0, h);
      state.brakeSlip = brakingSlip(Math.min(brake, input.brake), v);
      state.wheelSpin += (v * (1 - 0.7 * state.brakeSlip) / WHEEL_RADIUS) * h;
    }

    state.speedMps = Math.abs(state.vx);
    state.speedKmh = Math.min(maxSpeedKmh, state.speedMps * 3.6 * SCALE);
    if (state.speedKmh > state.maxSpeedKmh) state.maxSpeedKmh = state.speedKmh;

    if (state.vx === 0 && input.throttle < 0.03 && input.brake < 0.03) {
      state.bump = 0;
    }
    state.slipIntensity = Math.min(1, Math.max(state.brakeSlip, (Math.abs(latAcc) - 1.8) * 0.28));

    const { gear, rpm } = computeStreetGearAndRpm(state.speedKmh, state.throttle, state.vx < -0.005);
    if (gear > prevGear && prevGear > 0) state.shiftFlash = 1;
    if (gear < prevGear && gear > 0) state.downshiftBlip = 1;
    state.gear = gear;
    state.rpm = damp(state.rpm, rpm, 16, dt);

    const hitStreet = pointInStreets(state.x, state.z, streets);
    if (hitStreet) state.streetName = hitStreet.name;

    return state;
  }

  return { state, setInput, step, reset };
}
