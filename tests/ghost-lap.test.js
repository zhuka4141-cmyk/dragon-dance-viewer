import assert from 'node:assert/strict';
import test from 'node:test';
import { createGhostPlayback, createGhostStore, createLapRecorder } from '../src/ghost-lap.js';

function replay(maxSpeedKmh, lapTime) {
  const record = createLapRecorder();
  const fields = { x: 0, y: 0, z: 0, yaw: 3.1, pitch: 0, roll: 0, maxSpeedKmh };
  assert.equal(record({ ...fields, phase: 'countdown', lapTime: 0 }), null);
  assert.equal(record({ ...fields, phase: 'racing', lapTime: 0 }), null);
  assert.equal(record({ ...fields, phase: 'racing', lapTime: 0.01 }), null);
  return record({ ...fields, x: 10, yaw: -3.1, phase: 'finished', lapTime });
}

test('ghost selection uses the highest recorded top speed, then the lowest lap time', () => {
  let stored;
  const storage = { getItem: () => stored, setItem: (_key, value) => { stored = value; } };
  const ghosts = createGhostStore(storage);
  assert.equal(ghosts.getBest(), null);
  assert.equal(ghosts.save(replay(238, 105)), true);
  assert.equal(ghosts.save(replay(240, 120)), true);
  assert.equal(ghosts.save(replay(239, 100)), false);
  assert.equal(ghosts.save(replay(240, 116)), true);
  assert.equal(ghosts.save(replay(240, 117)), false);
  assert.deepEqual(createGhostStore(storage).getBest(), replay(240, 116));
});

test('replay interpolates between samples without jumping across the heading boundary', () => {
  const play = createGhostPlayback(replay(240, 96));
  const mid = play(48);
  assert.equal(mid.x, 5);
  assert.ok(Math.abs(mid.yaw - Math.PI) < 1e-6);
  assert.equal(play(0).x, 0);
  assert.equal(play(110).x, 10);
});
