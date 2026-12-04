import assert from 'node:assert/strict';
import test from 'node:test';
import { createFreeDriveEngine } from '../src/free-drive.js';
import { toSceneStreets } from '../src/worlds/tai-hang-layout.js';

const streets = toSceneStreets();

test('accelerates forward from spawn on throttle', () => {
  const engine = createFreeDriveEngine({ streets });
  engine.setInput({ throttle: 1, brake: 0, steer: 0 });
  for (let i = 0; i < 120; i++) engine.step(1 / 60);
  assert.ok(engine.state.z > 0.5, `expected z > 0.5, got ${engine.state.z}`);
  assert.ok(engine.state.speedKmh > 50, `expected speedKmh > 50, got ${engine.state.speedKmh}`);
});

test('steering right turns car toward -X', () => {
  const engine = createFreeDriveEngine({ streets });
  engine.setInput({ throttle: 1, steer: 1 });
  for (let i = 0; i < 60; i++) engine.step(1 / 60);
  assert.ok(engine.state.x < -0.01, `expected x < -0.01 when steering right, got ${engine.state.x}`);
});

test('prevents driving onto sidewalk and preserves corner bounds with deceleration', () => {
  const engine = createFreeDriveEngine({
    streets,
    spawn: { x: 0, z: 0.5, yaw: -Math.PI / 2 },
  });
  engine.setInput({ throttle: 1, steer: 0 });
  let hitEdge = false;
  for (let i = 0; i < 90; i++) {
    const prevSpeed = engine.state.speedMps;
    engine.step(1 / 60);
    if (engine.state.bump > 0 || engine.state.speedMps < prevSpeed) {
      hitEdge = true;
    }
    const sinY = Math.sin(engine.state.yaw);
    const cosY = Math.cos(engine.state.yaw);
    for (const [lx, lz] of [[0.04, 0.105], [-0.04, 0.105], [0.04, -0.105], [-0.04, -0.105]]) {
      const wx = engine.state.x + lx * cosY + lz * sinY;
      const wz = engine.state.z - lx * sinY + lz * cosY;
      const inside = streets.some((s) => wx >= s.x0 - 1e-6 && wx <= s.x1 + 1e-6 && wz >= s.z0 - 1e-6 && wz <= s.z1 + 1e-6);
      assert.ok(inside, `corner (${wx}, ${wz}) escaped street boundary`);
    }
  }
  assert.ok(hitEdge, 'expected collision deceleration at sidewalk edge');
});

test('dynamic dragon obstacle blocks car progress', () => {
  const engine = createFreeDriveEngine({ streets });
  engine.setObstacles([{ x: 0, z: 0.4, r: 0.05 }]);
  engine.setInput({ throttle: 1, steer: 0 });
  let blocked = false;
  for (let i = 0; i < 120; i++) {
    engine.step(1 / 60);
    if (engine.state.blockedByDragon) blocked = true;
    assert.ok(engine.state.z <= 0.4 - 0.095 + 0.005, `penetrated obstacle at z=${engine.state.z}`);
  }
  assert.ok(blocked, 'expected blockedByDragon flag to trigger');
});

test('holding brake from standstill engages reverse gear', () => {
  const engine = createFreeDriveEngine({ streets });
  engine.setInput({ throttle: 0, brake: 1, steer: 0 });
  for (let i = 0; i < 90; i++) engine.step(1 / 60);
  assert.ok(engine.state.z < 0, `expected z < 0 in reverse, got ${engine.state.z}`);
  assert.equal(engine.state.gear, -1);
});
