import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPath, chaikin, doubleSpiral } from '../src/festival-path.js';

test('closed square path length and wraparound sampling are exact', () => {
  const square = [
    { x: 0, z: 0 },
    { x: 10, z: 0 },
    { x: 10, z: 10 },
    { x: 0, z: 10 },
  ];
  const path = buildPath(square, { closed: true });
  assert.ok(Math.abs(path.length - 40) < 1e-6, `expected 40, got ${path.length}`);

  const a = path.sample(5);
  const b = path.sample(45);
  const c = path.sample(-35);
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 1e-6);
  assert.ok(Math.hypot(a.x - c.x, a.z - c.z) < 1e-6);
  assert.ok(Math.abs(a.x - 5) < 1e-6 && Math.abs(a.z) < 1e-6);
});

test('doubleSpiral keeps non-adjacent points separated by at least pitch/2 - 0.15', () => {
  const pitch = 2.2;
  const { points, holdIndex } = doubleSpiral({
    cx: 30,
    cz: 54,
    R: 6.5,
    r0: 1.1,
    pitch,
    theta0: -Math.PI / 2,
    clockwise: true,
    step: 0.5,
  });
  assert.ok(holdIndex > 10 && holdIndex < points.length - 10);

  let minSep = Infinity;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 7; j < points.length; j++) {
      const d = Math.hypot(points[i].x - points[j].x, points[i].z - points[j].z);
      if (d < minSep) minSep = d;
    }
  }
  assert.ok(
    minSep >= pitch / 2 - 0.15,
    `doubleSpiral self-intersection risk: min separation ${minSep.toFixed(3)} < ${(pitch / 2 - 0.15).toFixed(3)}`,
  );
});

test('chaikin open path preserves start and end points', () => {
  const raw = [
    { x: 1, z: 2 },
    { x: 5, z: 8 },
    { x: 12, z: 4 },
  ];
  const smooth = chaikin(raw, 2, false);
  assert.equal(smooth[0].x, 1);
  assert.equal(smooth[0].z, 2);
  assert.equal(smooth.at(-1).x, 12);
  assert.equal(smooth.at(-1).z, 4);
  assert.ok(smooth.length > raw.length);
});
