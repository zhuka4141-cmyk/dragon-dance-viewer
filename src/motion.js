/** 17 个零件的拆装层级（0 为核心最先展开、最后合拢；1 为外围最晚展开、最先合拢）。 */
export const PART_EXPLODE_ORDER = Object.freeze({
  shell: 0.0,
  'front-axle': 0.2,
  'rear-axle': 0.2,
  tether: 0.25,
  nose: 0.42,
  tail: 0.45,
  halo: 0.5,
  'front-wheel-l': 0.62,
  'front-wheel-r': 0.62,
  'rear-wheel-l': 0.65,
  'rear-wheel-r': 0.65,
  'front-cap-l': 0.82,
  'front-cap-r': 0.82,
  'rear-cap-l': 0.85,
  'rear-cap-r': 0.85,
  helmet: 0.92,
  co2: 1.0,
});

const MAX_DT = 0.05;
const SPRING_SUBSTEP = 1 / 120;

/** 钳制帧间隔，防止切后台或卡顿导致单步跳帧。 */
export function clampDt(dt) {
  if (!Number.isFinite(dt) || dt <= 0) return 0;
  return Math.min(dt, MAX_DT);
}

/** 帧率无关的指数阻尼插值。 */
export function damp(current, target, lambda, dt) {
  const safeDt = clampDt(dt);
  if (safeDt === 0) return current;
  return current + (target - current) * (1 - Math.exp(-lambda * safeDt));
}

/**
 * 推进二阶阻尼弹簧一步，保持随时打断反向时速度连续。
 * 返回 true 表示尚未收敛，需要继续下一帧。
 */
export function stepSpring(
  state,
  target,
  { stiffness = 110, damping = 21, precision = 0.0004 } = {},
  dt = 1 / 60,
) {
  let remaining = clampDt(dt);
  if (remaining === 0) {
    return Math.abs(target - state.value) > precision || Math.abs(state.velocity) > precision;
  }

  while (remaining > 0) {
    const h = Math.min(remaining, SPRING_SUBSTEP);
    const acceleration = (target - state.value) * stiffness - state.velocity * damping;
    state.velocity += acceleration * h;
    state.value += state.velocity * h;
    remaining -= h;
  }

  if (Math.abs(target - state.value) <= precision && Math.abs(state.velocity) <= precision * 2) {
    state.value = target;
    state.velocity = 0;
    return false;
  }
  return true;
}

/** 计算单个零件在轻微错峰下的平滑局部进度（两端精确 0 / 1，C2 连续）。 */
export function partProgress(progress, order = 0.5, spread = 0.26) {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  const clampedOrder = Math.min(1, Math.max(0, order));
  const clampedSpread = Math.min(0.45, Math.max(0, spread));
  const start = clampedOrder * clampedSpread;
  const width = 1 - clampedSpread;
  const t = Math.min(1, Math.max(0, (progress - start) / width));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** 归一化模型下载进度，兼容无 Content-Length 或压缩溢出情况。 */
export function normalizeLoadProgress(loaded, total, fallbackBytes = 18_000_000) {
  if (!Number.isFinite(loaded) || loaded <= 0) return 0;
  if (Number.isFinite(total) && total > 0) {
    return Math.min(1, Math.max(0, loaded / total));
  }
  const scale = Math.max(fallbackBytes * 0.55, 1);
  return Math.min(0.95, 1 - Math.exp(-loaded / scale));
}
