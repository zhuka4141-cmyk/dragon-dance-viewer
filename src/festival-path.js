/**
 * 舞火龍巡游与「打龍餅」双螺旋曲线生成与弧长采样工具（纯 JS，无渲染依赖）。
 */

function toPoint(p) {
  if (Array.isArray(p)) return { x: p[0], z: p[1], calm: p[2] ?? 0 };
  return { x: p.x, z: p.z, calm: p.calm ?? 0 };
}

/** Chaikin 折线平滑；开放路径保持首尾端点不变，闭合路径首尾相连。 */
export function chaikin(points, iterations = 2, closed = false) {
  let pts = points.map(toPoint);
  if (pts.length < 2 || iterations <= 0) return pts;

  for (let iter = 0; iter < iterations; iter++) {
    const next = [];
    if (!closed) {
      next.push({ ...pts[0] });
    }
    const count = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < count; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      next.push({
        x: a.x * 0.75 + b.x * 0.25,
        z: a.z * 0.75 + b.z * 0.25,
        calm: a.calm * 0.75 + b.calm * 0.25,
      });
      next.push({
        x: a.x * 0.25 + b.x * 0.75,
        z: a.z * 0.25 + b.z * 0.75,
        calm: a.calm * 0.25 + b.calm * 0.75,
      });
    }
    if (!closed) {
      next.push({ ...pts[pts.length - 1] });
    }
    pts = next;
  }
  return pts;
}

/**
 * 生成无自交的「打龍餅」阿基米德双螺旋路径点集。
 * 内旋臂从外圈向内收至 r0，经中心平滑 S 弯接至旋转 180° 后反向延展的外旋臂。
 */
export function doubleSpiral({
  cx,
  cz,
  R,
  r0,
  pitch,
  theta0 = -Math.PI / 2,
  clockwise = true,
  step = 0.5,
}) {
  const dir = clockwise ? -1 : 1;
  const totalAngle = (2 * Math.PI * (R - r0)) / Math.max(0.05, pitch);
  const approxLength = totalAngle * (R + r0) * 0.5;
  const armSteps = Math.max(24, Math.ceil(approxLength / Math.max(0.05, step)));

  const inArm = [];
  for (let i = 0; i <= armSteps; i++) {
    const u = i / armSteps;
    const r = R - (R - r0) * u;
    const theta = theta0 + dir * totalAngle * u;
    inArm.push({
      x: cx + Math.cos(theta) * r,
      z: cz + Math.sin(theta) * r,
      calm: 1,
    });
  }

  const outArm = [];
  for (let i = inArm.length - 1; i >= 0; i--) {
    const p = inArm[i];
    outArm.push({
      x: 2 * cx - p.x,
      z: 2 * cz - p.z,
      calm: 1,
    });
  }

  const p0 = inArm[inArm.length - 1];
  const pPrev = inArm[inArm.length - 2];
  const p1 = outArm[0];
  let tx = p0.x - pPrev.x;
  let tz = p0.z - pPrev.z;
  const tLen = Math.hypot(tx, tz) || 1;
  tx /= tLen;
  tz /= tLen;

  // 三次 Hermite S 弯：起终点切线相同且指向内旋方向，t=0.5 精确过圆心且不碰外环
  const mScale = r0 * 1.45;
  const mx = tx * mScale;
  const mz = tz * mScale;
  const sSteps = Math.max(8, Math.ceil((2.4 * r0) / Math.max(0.05, step)));
  const sCurve = [];
  for (let i = 1; i < sSteps; i++) {
    const t = i / sSteps;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    sCurve.push({
      x: h00 * p0.x + h10 * mx + h01 * p1.x + h11 * mx,
      z: h00 * p0.z + h10 * mz + h01 * p1.z + h11 * mz,
      calm: 1,
    });
  }

  const points = [...inArm, ...sCurve, ...outArm];
  const holdIndex = inArm.length + Math.floor(sCurve.length / 2);
  return { points, holdIndex };
}

/** 构建支持 O(log N) 弧长采样的路径查询对象。 */
export function buildPath(rawPoints, { closed = true, holdIndex = -1 } = {}) {
  const pts = [];
  for (let i = 0; i < rawPoints.length; i++) {
    const cur = toPoint(rawPoints[i]);
    if (pts.length > 0) {
      const prev = pts[pts.length - 1];
      if (Math.hypot(cur.x - prev.x, cur.z - prev.z) < 1e-6) continue;
    }
    pts.push(cur);
  }
  if (closed && pts.length > 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first.x - last.x, first.z - last.z) < 1e-5) {
      pts.pop();
    }
  }

  const n = pts.length;
  const cumLen = new Float64Array(n + (closed ? 1 : 0));
  let totalLength = 0;
  const segCount = closed ? n : Math.max(0, n - 1);
  for (let i = 0; i < segCount; i++) {
    cumLen[i] = totalLength;
    const a = pts[i];
    const b = pts[(i + 1) % n];
    totalLength += Math.hypot(b.x - a.x, b.z - a.z);
  }
  if (closed) {
    cumLen[n] = totalLength;
  } else if (n > 0) {
    cumLen[n - 1] = totalLength;
  }

  // 预计算每个节点的平滑切线向量，供段内插值保持顺滑朝向
  const tangents = new Array(n);
  for (let i = 0; i < n; i++) {
    const prev = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)];
    const next = closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    tangents[i] = { tx: dx / len, tz: dz / len };
  }

  let holdDistance = null;
  if (holdIndex >= 0 && holdIndex < rawPoints.length && totalLength > 0) {
    const target = toPoint(rawPoints[holdIndex]);
    let bestD = 0;
    let bestDist = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(pts[i].x - target.x, pts[i].z - target.z);
      if (d < bestDist) {
        bestDist = d;
        bestD = cumLen[i];
      }
    }
    holdDistance = bestD;
  }

  function sample(rawD) {
    if (n === 0) return { x: 0, z: 0, tx: 0, tz: 1, calm: 0 };
    if (n === 1 || totalLength <= 1e-8) {
      return { x: pts[0].x, z: pts[0].z, tx: 0, tz: 1, calm: pts[0].calm };
    }

    const d = closed
      ? ((rawD % totalLength) + totalLength) % totalLength
      : Math.max(0, Math.min(totalLength, rawD));

    let lo = 0;
    let hi = segCount - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cumLen[mid] <= d) lo = mid;
      else hi = mid - 1;
    }

    const a = pts[lo];
    const b = pts[(lo + 1) % n];
    const s0 = cumLen[lo];
    const s1 = closed ? cumLen[lo + 1] : cumLen[Math.min(n - 1, lo + 1)];
    const segLen = Math.max(1e-8, s1 - s0);
    const t = Math.max(0, Math.min(1, (d - s0) / segLen));

    const ta = tangents[lo];
    const tb = tangents[(lo + 1) % n];
    let tx = ta.tx + (tb.tx - ta.tx) * t;
    let tz = ta.tz + (tb.tz - ta.tz) * t;
    const tLen = Math.hypot(tx, tz);
    if (tLen > 1e-6) {
      tx /= tLen;
      tz /= tLen;
    } else {
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dl = Math.hypot(dx, dz) || 1;
      tx = dx / dl;
      tz = dz / dl;
    }

    return {
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      tx,
      tz,
      calm: a.calm + (b.calm - a.calm) * t,
    };
  }

  return { length: totalLength, holdDistance, sample };
}
