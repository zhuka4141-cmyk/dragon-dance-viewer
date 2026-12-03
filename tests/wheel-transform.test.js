import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';

const X_AXIS = new Vector3(1, 0, 0);
const Y_AXIS = new Vector3(0, 1, 0);

/** 复现 viewer.js 中保留 glTF +90° 初始姿态的左乘轮子旋转与共享主销公式。 */
function applyWheelRigid(part, spinRad, steerRad) {
  const qSpin = new Quaternion().setFromAxisAngle(X_AXIS, spinRad);
  const delta = steerRad !== 0
    ? new Quaternion().setFromAxisAngle(Y_AXIS, steerRad).multiply(qSpin)
    : qSpin;
  const quat = delta.clone().multiply(part.homeQuat);
  const pos = part.home.clone().add(part.pivotRel).sub(part.pivotRel.clone().applyQuaternion(delta));
  return { quat, pos };
}

test('wheel left-multiplied quaternion preserves glTF +90deg orientation and keeps wheel+cap rigid', () => {
  // 模拟 dragon.glb 中 front-wheel-l 与 front-cap-l（均自带绕 Y 轴 +90° 四元数）
  const homeQuat = new Quaternion(0, Math.SQRT1_2, 0, Math.SQRT1_2);
  const wheelPivot = new Vector3(0.025, -0.01, 0.068);
  const wheel = {
    home: new Vector3(0.025, -0.01, 0.068),
    homeQuat,
    pivotRel: wheelPivot.clone().sub(new Vector3(0.025, -0.01, 0.068)),
  };
  const cap = {
    home: new Vector3(0.031, -0.01, 0.068),
    homeQuat,
    pivotRel: wheelPivot.clone().sub(new Vector3(0.031, -0.01, 0.068)),
  };

  // 1. 零转角与零滚动时，精确保持原始 +90° 姿态与原位置
  const w0 = applyWheelRigid(wheel, 0, 0);
  const c0 = applyWheelRigid(cap, 0, 0);
  assert.ok(w0.quat.angleTo(homeQuat) < 1e-6);
  assert.ok(w0.pos.distanceTo(wheel.home) < 1e-6);
  assert.ok(c0.pos.distanceTo(cap.home) < 1e-6);

  // 2. 向前滚动 +90°（spin = +PI/2）时，轮顶 (+Y) 必须精确转到车头 (+Z) 方向
  const wSpin = applyWheelRigid(wheel, Math.PI / 2, 0);
  // 用世界空间增量检验：原本指向 +Y 的轮顶在绕 +X 旋转 +90° 后指向 +Z
  const deltaSpin = wSpin.quat.clone().multiply(homeQuat.clone().invert());
  const topAfter = new Vector3(0, 1, 0).applyQuaternion(deltaSpin);
  assert.ok(topAfter.z > 0.999 && Math.abs(topAfter.x) < 1e-6, `top moved to ${topAfter.toArray()}`);

  // 3. 转向 +20° 且滚动 1.2rad 时，轮胎与外侧轮盖之间保持刚体距离不变
  const initialDist = wheel.home.distanceTo(cap.home);
  const wSteer = applyWheelRigid(wheel, 1.2, 0.35);
  const cSteer = applyWheelRigid(cap, 1.2, 0.35);
  assert.ok(Math.abs(wSteer.pos.distanceTo(cSteer.pos) - initialDist) < 1e-6);
  // 且轮盖相对轮胎的偏移方向随转向角向右/左精准旋转
  const relDir = cSteer.pos.clone().sub(wSteer.pos).normalize();
  assert.ok(Math.abs(relDir.z - (-Math.sin(0.35))) < 1e-5, `cap steer offset z=${relDir.z}`);
});
