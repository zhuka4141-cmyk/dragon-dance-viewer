/**
 * 3D 观察视角防穿模几何守护（纯 JS，无渲染依赖）。
 * 通过射线-AABB 弹簧臂截断与盒外推出，确保近景环绕、缩放及全景漫游时相机永不进入建筑物内部。
 */

function clampPointOutsideBox(x, y, z, b, pad) {
  const bx0 = b.x0 - pad;
  const bx1 = b.x1 + pad;
  const bz0 = b.z0 - pad;
  const bz1 = b.z1 + pad;
  const by1 = b.yMax + pad;
  if (x <= bx0 || x >= bx1 || z <= bz0 || z >= bz1 || y >= by1) {
    return null;
  }
  const dx0 = x - bx0;
  const dx1 = bx1 - x;
  const dz0 = z - bz0;
  const dz1 = bz1 - z;
  const dy = by1 - y;
  const minPen = Math.min(dx0, dx1, dz0, dz1, dy);
  if (minPen === dy) return { x, y: by1 + 0.002, z };
  if (minPen === dx0) return { x: bx0 - 0.002, y, z };
  if (minPen === dx1) return { x: bx1 + 0.002, y, z };
  if (minPen === dz0) return { x, y, z: bz0 - 0.002 };
  return { x, y, z: bz1 + 0.002 };
}

/**
 * 若目标点落入建筑外扩包络内，则向四侧或屋顶最近外沿推出，并钳制地面高度 >= 0。
 * 返回是否发生了修正。
 */
export function clampTargetOutsideBuildings(target, boxes, pad = 0.02) {
  let moved = false;
  if (target.y < 0) {
    target.y = 0;
    moved = true;
  }
  if (!boxes?.length) return moved;

  for (let pass = 0; pass < 2; pass++) {
    let any = false;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const bx0 = b.x0 - pad;
      const bx1 = b.x1 + pad;
      const bz0 = b.z0 - pad;
      const bz1 = b.z1 + pad;
      if (target.y < b.yMax + pad && target.x > bx0 && target.x < bx1 && target.z > bz0 && target.z < bz1) {
        const dx0 = target.x - bx0;
        const dx1 = bx1 - target.x;
        const dz0 = target.z - bz0;
        const dz1 = bz1 - target.z;
        const minHoriz = Math.min(dx0, dx1, dz0, dz1);
        if (minHoriz === dx0) target.x = bx0 - 0.002;
        else if (minHoriz === dx1) target.x = bx1 + 0.002;
        else if (minHoriz === dz0) target.z = bz0 - 0.002;
        else target.z = bz1 + 0.002;
        moved = true;
        any = true;
      }
    }
    if (!any) break;
  }
  return moved;
}

/** Slab Ray-AABB 求线段 target -> eye (t ∈ [0, 1]) 的正向入射参数 tHit。 */
function intersectSegmentBox(tx, ty, tz, dx, dy, dz, bx0, bx1, by0, by1, bz0, bz1) {
  let tMin = 0;
  let tMax = 1;
  const axes = [
    [tx, dx, bx0, bx1],
    [ty, dy, by0, by1],
    [tz, dz, bz0, bz1],
  ];
  for (let i = 0; i < 3; i++) {
    const [orig, dir, minB, maxB] = axes[i];
    if (Math.abs(dir) < 1e-9) {
      if (orig <= minB || orig >= maxB) return null;
    } else {
      const inv = 1 / dir;
      let t1 = (minB - orig) * inv;
      let t2 = (maxB - orig) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tMin) tMin = t1;
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) return null;
    }
  }
  return tMin > 0 && tMin <= 1 ? tMin : null;
}

/**
 * 弹簧臂相机防穿模求解：
 * 沿 target -> desiredEye 射线检测首个建筑碰撞点并安全拉近，再兜底将相机推出任何重叠包围盒并保证不低于地面。
 */
export function resolveCameraPosition(target, desiredEye, boxes, { pad = 0.024, minGroundY = 0.016 } = {}) {
  let x = desiredEye.x;
  let y = Math.max(minGroundY, desiredEye.y);
  let z = desiredEye.z;
  let clipped = y !== desiredEye.y;

  if (!boxes?.length) {
    return { x, y, z, clipped };
  }

  const dx = x - target.x;
  const dy = y - target.y;
  const dz = z - target.z;
  const segLen = Math.hypot(dx, dy, dz);

  if (segLen > 1e-6) {
    let bestT = Infinity;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const bx0 = b.x0 - pad;
      const bx1 = b.x1 + pad;
      const bz0 = b.z0 - pad;
      const bz1 = b.z1 + pad;
      const by1 = b.yMax + pad;
      // 若观察目标点自身在某包围盒内部，跳过对该盒的射线截断（避免缩死在原点）
      const targetInside =
        target.x > bx0 && target.x < bx1 && target.z > bz0 && target.z < bz1 && target.y < by1;
      if (targetInside) continue;

      const tHit = intersectSegmentBox(target.x, target.y, target.z, dx, dy, dz, bx0, bx1, -1, by1, bz0, bz1);
      if (tHit !== null && tHit < bestT) {
        bestT = tHit;
      }
    }

    if (bestT <= 1) {
      const tSafe = Math.max(0.05, bestT - Math.min(0.006 / segLen, bestT * 0.2));
      x = target.x + dx * tSafe;
      y = Math.max(minGroundY, target.y + dy * tSafe);
      z = target.z + dz * tSafe;
      clipped = true;
    }
  }

  // 兜底检查：防止多盒斜角切入或拉近终点仍位于另一建筑外扩区内
  for (let pass = 0; pass < 3; pass++) {
    let pushed = false;
    for (let i = 0; i < boxes.length; i++) {
      const res = clampPointOutsideBox(x, y, z, boxes[i], pad);
      if (res) {
        x = res.x;
        y = Math.max(minGroundY, res.y);
        z = res.z;
        clipped = true;
        pushed = true;
      }
    }
    if (!pushed) break;
  }

  return { x, y, z, clipped };
}
