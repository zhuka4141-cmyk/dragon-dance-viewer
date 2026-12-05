import { clampDt } from './motion.js';
import { resolveRaceContact } from './race-contact.js';
import { createRaceEngine, SPA_SCALE } from './spa-drive.js';

const SPEED_SCALE = 3.6 * SPA_SCALE;
const MAX_DUEL_STEP = 1 / 120;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function buildSpeedProfile(track) {
  const count = Math.ceil(track.totalLength / 0.5);
  const spacing = track.totalLength / count;
  const speeds = Array.from({ length: count }, (_, index) => {
    const s = index * spacing;
    const before = track.sampleAt(s - 0.75);
    const after = track.sampleAt(s + 0.75);
    const headingChange = Math.atan2(after.tx, after.tz) - Math.atan2(before.tx, before.tz);
    const curvature = Math.abs(Math.atan2(Math.sin(headingChange), Math.cos(headingChange))) / 1.5;
    return clamp(Math.sqrt(1.17 / Math.max(curvature, 0.001)), 72 / SPEED_SCALE, 360 / SPEED_SCALE);
  });
  // Carry each corner's speed limit backward into its braking zone, including across the finish line.
  for (let i = count * 2 - 1; i >= 0; i--) {
    const index = i % count;
    const nextSpeed = speeds[(index + 1) % count];
    speeds[index] = Math.min(speeds[index], Math.sqrt(nextSpeed ** 2 + 2 * 0.88 * spacing));
  }
  return (s) => {
    const sample = s / spacing;
    const index = Math.floor(sample) % count;
    return (speeds[index] + (speeds[(index + 1) % count] - speeds[index]) * (sample % 1)) * SPEED_SCALE;
  };
}

export function createComputerRacer(track) {
  const targetSpeedAt = buildSpeedProfile(track);
  const engine = createRaceEngine(track);
  const { state } = engine;

  function reset() {
    engine.reset();
    engine.setInput({});
    const start = track.sampleAt(0);
    state.x += start.rx * 0.12;
    state.z += start.rz * 0.12;
    state.lateral = 0.12;
  }

  function step(dt) {
    if (state.phase === 'racing') {
      const position = track.project(state.x, state.z, state.trackIndex);
      const speed = Math.max(0, state.vx);
      const aim = track.sampleAt(position.s + 0.28 + speed * 0.35);
      const error = Math.atan2(aim.x - state.x, aim.z - state.z) - state.yaw;
      const speedError = targetSpeedAt(position.s) - state.speedKmh;
      engine.setInput({
        steer: -Math.atan2(Math.sin(error), Math.cos(error)) * 3.35,
        throttle: clamp(speedError * 0.035, 0, 1),
        brake: clamp(-speedError * 0.028, 0, 0.48),
      });
    }
    return engine.step(dt);
  }

  reset();
  return { state, reset, step, settleOnTrack: engine.settleOnTrack };
}

export function stepAiDuel(player, computer, rawDt) {
  const dt = clampDt(rawDt);
  const steps = Math.ceil(dt / MAX_DUEL_STEP);
  const h = dt / Math.max(1, steps);
  for (let i = 0; i < steps; i++) {
    player.step(h);
    if (computer.state.phase === 'finished') continue;
    computer.step(h);
    if (player.state.phase !== 'racing' || computer.state.phase !== 'racing') continue;
    if (resolveRaceContact(player.state, computer.state)) {
      player.settleOnTrack(h);
      computer.settleOnTrack(h);
    }
  }
  return player.state;
}

export function generateReferenceLap(track, record) {
  const computer = createComputerRacer(track);
  const dt = 1 / 60;
  for (let frame = 0; frame < 60 * 600; frame++) {
    const replay = record(computer.step(dt));
    if (replay) return replay;
  }
  throw new Error('The reference lap did not finish');
}
