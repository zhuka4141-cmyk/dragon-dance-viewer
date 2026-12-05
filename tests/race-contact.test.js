import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveRaceContact } from '../src/race-contact.js';
import { createComputerRacer, stepAiDuel } from '../src/race-rival.js';
import { buildSpaTrack, createRaceEngine } from '../src/spa-drive.js';

test('catching the AI from behind slows the player and pushes the AI forward', () => {
  const points = Array.from({ length: 101 }, (_, i) => [0, 0, i * 0.5]);
  const track = buildSpaTrack([...points, [10, 0, 50], [10, 0, 0]]);
  const player = createRaceEngine(track);
  const computer = createComputerRacer(track);
  Object.assign(player.state, { phase: 'racing', z: 6, yaw: 0, vx: 4.5 });
  Object.assign(computer.state, { phase: 'racing', x: 0, z: 6.24, yaw: 0, vx: 2 });
  player.setInput({ throttle: 1 });

  stepAiDuel(player, computer, 1 / 30);

  assert.ok(player.state.vx < 3.5, `player speed: ${player.state.vx}`);
  assert.ok(computer.state.vx > 3, `AI speed: ${computer.state.vx}`);
  assert.ok(computer.state.z - player.state.z >= 0.209);
});

test('a perpendicular impact transfers speed between longitudinal and lateral motion', () => {
  const player = { x: -0.12, z: 0, yaw: Math.PI / 2, vx: 2, vy: 0 };
  const computer = { x: 0, z: 0, yaw: 0, vx: 0, vy: 0 };
  assert.equal(resolveRaceContact(player, computer), true);
  assert.ok(player.vx < 1);
  assert.ok(computer.vy < -1);
  assert.equal(computer.vx, 0);
  assert.ok(computer.x > 0);
});

test('separating cars are moved apart without a second impulse', () => {
  const player = { x: 0, z: 0, yaw: 0, vx: 1, vy: 0 };
  const computer = { x: 0, z: 0.19, yaw: 0, vx: 2, vy: 0 };
  assert.equal(resolveRaceContact(player, computer), true);
  assert.equal(player.vx, 1);
  assert.equal(computer.vx, 2);
  assert.ok(computer.z - player.z >= 0.209);
});

test('side-by-side cars with clearance do not collide', () => {
  const player = { x: 0, z: 0, yaw: 0, vx: 2, vy: 0 };
  const computer = { x: -0.12, z: 0, yaw: 0, vx: 1, vy: 0 };
  assert.equal(resolveRaceContact(player, computer), false);
});
