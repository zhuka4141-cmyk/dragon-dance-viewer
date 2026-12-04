import assert from 'node:assert/strict';
import test from 'node:test';
import { clampTargetOutsideBuildings, resolveCameraPosition } from '../src/camera-guard.js';
import { toSceneBuildingBoxes } from '../src/worlds/tai-hang-layout.js';

const boxes = toSceneBuildingBoxes();

function insideAnyBox(p, pad = 0.015) {
  return boxes.some(
    (b) => p.x > b.x0 - pad && p.x < b.x1 + pad && p.z > b.z0 - pad && p.z < b.z1 + pad && p.y < b.yMax + pad,
  );
}

test('360-degree close orbit never places camera inside any Tai Hang building', () => {
  const target = { x: 0, y: 0.03, z: 0 };
  for (let deg = 0; deg < 360; deg += 5) {
    const rad = (deg * Math.PI) / 180;
    for (const dist of [0.35, 0.55, 0.9, 1.4, 2.2]) {
      const desired = {
        x: Math.sin(rad) * dist,
        y: 0.14,
        z: Math.cos(rad) * dist,
      };
      const resolved = resolveCameraPosition(target, desired, boxes);
      assert.ok(
        !insideAnyBox(resolved, 0.015),
        `camera penetrated building at deg=${deg}, dist=${dist}: (${resolved.x.toFixed(3)}, ${resolved.y.toFixed(3)}, ${resolved.z.toFixed(3)})`,
      );
      assert.ok(resolved.y >= 0.016 - 1e-6);
    }
  }
});

test('looking down open School Street stays unclipped', () => {
  const target = { x: 0, y: 0.03, z: 0 };
  const desired = { x: 0.06, y: 0.12, z: 0.45 };
  const resolved = resolveCameraPosition(target, desired, boxes);
  assert.equal(resolved.clipped, false);
  assert.ok(Math.abs(resolved.x - desired.x) < 1e-6);
  assert.ok(Math.abs(resolved.y - desired.y) < 1e-6);
  assert.ok(Math.abs(resolved.z - desired.z) < 1e-6);
});

test('clampTargetOutsideBuildings pushes overview target out of building footprint', () => {
  // 文化馆与西侧街区 W2 内部某点（真实米制 (-10, 2, -15) 除以 24）
  const target = { x: -10 / 24, y: 2 / 24, z: -15 / 24 };
  const moved = clampTargetOutsideBuildings(target, boxes);
  assert.equal(moved, true);
  assert.equal(insideAnyBox(target, 0.01), false);
});
