import { Box3, Vector3 } from 'three';
import { PART_EXPLODE_ORDER, partProgress } from './motion.js';

export function createCarPose(model, parts) {
  model.updateWorldMatrix(true, true);
  const initialModelY = model.position.y;
  const partBoxes = parts.map(({ object }) => new Box3().setFromObject(object));
  const partBaseCenters = partBoxes.map((box) => box.getCenter(new Vector3()));
  const minY = partBoxes.map((box) => box.min.y);
  const orders = parts.map(({ id }) => PART_EXPLODE_ORDER[id] ?? 0.5);
  const tires = minY.filter((_, i) => /^(front|rear)-wheel-/.test(parts[i].id));
  const wheelY = Math.min(...(tires.length ? tires : minY));
  const restY = initialModelY - wheelY;

  const currentLocal = new Float64Array(parts.length);
  const mergedBox = new Box3();
  const shiftedBox = new Box3();
  const offset = new Vector3();

  return {
    set(amount, { stagger = false, spread = 0.26 } = {}) {
      const clamped = Math.min(1, Math.max(0, amount));
      let lowest = Infinity;
      for (let i = 0; i < parts.length; i++) {
        const { object, home, travel } = parts[i];
        const local = stagger ? partProgress(clamped, orders[i], spread) : clamped;
        currentLocal[i] = local;
        object.position.copy(home).addScaledVector(travel, local);
        lowest = Math.min(lowest, minY[i] + travel.y * local);
      }
      // 整体抬升装配体，确保任意中间帧与完全展开态均不穿入 Y=0 平面。
      const clearance = 0.034 * clamped;
      model.position.y = restY + (clamped > 0 ? Math.max(0, wheelY - lowest + clearance) : 0);
      model.updateWorldMatrix(true, true);
    },
    getBoundingSphere(target) {
      mergedBox.makeEmpty();
      const liftY = model.position.y - initialModelY;
      for (let i = 0; i < parts.length; i++) {
        const { travel } = parts[i];
        const local = currentLocal[i];
        offset.set(travel.x * local, travel.y * local + liftY, travel.z * local);
        shiftedBox.copy(partBoxes[i]).translate(offset);
        mergedBox.union(shiftedBox);
      }
      return mergedBox.getBoundingSphere(target);
    },
    /** 返回第 i 个零件在当前展开态下的精确世界几何中心（O(1) 零漂移）。 */
    getPartWorldCenter(index, target) {
      const { travel } = parts[index];
      const local = currentLocal[index];
      const liftY = model.position.y - initialModelY;
      target.copy(partBaseCenters[index]);
      target.x += travel.x * local;
      target.y += travel.y * local + liftY;
      target.z += travel.z * local;
      if (model.parent) {
        model.parent.updateWorldMatrix(true, false);
        target.applyMatrix4(model.parent.matrixWorld);
      }
      return target;
    },
  };
}
