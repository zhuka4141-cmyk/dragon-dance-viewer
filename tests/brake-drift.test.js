import assert from 'node:assert/strict';
import test from 'node:test';
import { createFreeDriveEngine } from '../src/free-drive.js';
import { buildSpaTrack, createRaceEngine, SPA_SCALE } from '../src/spa-drive.js';

const frame = 1 / 120;
const track = buildSpaTrack(Array.from({ length: 240 }, (_, index) => {
  const angle = index * 2 * Math.PI / 240;
  return [34 * (1 - Math.cos(angle)), 0, 34 * Math.sin(angle)];
}));

const scenes = [
  {
    name: 'Tai Hang',
    createEngine: () => createFreeDriveEngine({ streets: [{ name: 'Street', x0: -8, x1: 8, z0: -8, z1: 8 }] }),
    maxDriftYaw: 0.34,
    minSlipAngle: 0.01,
  },
  { name: 'Spa', createEngine: () => createRaceEngine(track), maxDriftYaw: 0.145, minSlipAngle: 0.004 },
];

for (const { name, createEngine, maxDriftYaw, minSlipAngle } of scenes) {
  function startAt(kmh) {
    const engine = createEngine();
    engine.reset();
    while (engine.state.phase === 'countdown') engine.step(0.05);
    engine.state.vx = kmh / (3.6 * SPA_SCALE);
    return engine;
  }

  function brakeTap(engine, steer) {
    engine.setInput({ brake: 1, steer });
    engine.setInput({ steer });
  }

  test(`${name}: a fast brake tap induces a short, controlled slide after release`, () => {
    const drifting = startAt(120);
    const regular = startAt(120);
    brakeTap(drifting, 0.55);
    regular.setInput({ steer: 0.55 });
    for (let n = 0; n < 35; n++) {
      regular.step(frame);
      drifting.step(frame);
    }
    const { x, z } = drifting.state;
    const moved = drifting.step(frame);
    const travelYaw = Math.atan2(moved.x - x, moved.z - z);
    const slip = travelYaw - moved.yaw;
    const regularBefore = { ...regular.state };
    const regularAfter = regular.step(frame);
    const regularSlip = Math.atan2(regularAfter.x - regularBefore.x, regularAfter.z - regularBefore.z) - regularAfter.yaw;
    assert.ok(slip > minSlipAngle && slip > regularSlip + 0.02, 'travel should lag behind the turn of the car');
    assert.ok(Math.abs(moved.yaw) < maxDriftYaw, `drift yaw was ${moved.yaw} rad`);
    assert.ok(drifting.state.slipIntensity > 0.22);
    drifting.setInput({});
    for (let n = 0; n < 120; n++) drifting.step(frame);
    assert.ok(drifting.state.slipIntensity < 0.02);
  });

  test(`${name}: slow and straight brake taps stay out of drift`, () => {
    for (const [speed, steer] of [[35, 0.55], [120, 0]]) {
      const engine = startAt(speed);
      const regular = startAt(speed);
      brakeTap(engine, steer);
      regular.setInput({ steer });
      for (let n = 0; n < 24; n++) {
        engine.step(frame);
        regular.step(frame);
      }
      assert.deepEqual(engine.state, regular.state);
    }
  });
}
