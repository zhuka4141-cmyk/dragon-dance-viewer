import { damp } from './motion.js';

export const STOPPED_SPEED = 0.016;

export function brakingSlip(brake, forwardSpeed) {
  const demand = Math.max(0, (brake - 0.32) / 0.68);
  return demand * Math.min(1, Math.max(0, (forwardSpeed - 0.12) / 0.55));
}

// A held brake stops the car. A fresh press at a standstill selects reverse.
export function createPedals() {
  const applied = { throttle: 0, brake: 0, reverse: false };
  let brakeMode = null;
  return {
    reset() {
      applied.throttle = applied.brake = 0;
      applied.reverse = false;
      brakeMode = null;
    },
    step(throttle, brake, speed, dt) {
      const braking = brake > 0.03;
      if (!braking) brakeMode = null;
      else if (throttle > 0.04) brakeMode = 'stop';
      else brakeMode ??= speed <= STOPPED_SPEED ? 'reverse' : 'stop';

      applied.throttle = braking ? 0 : damp(applied.throttle, throttle, throttle > applied.throttle ? 7 : 17, dt);
      applied.brake = brakeMode === 'reverse' ? 0 : damp(applied.brake, brake, 18, dt);
      if (applied.throttle < 0.004) applied.throttle = 0;
      if (applied.brake < 0.004) applied.brake = 0;
      applied.reverse = brakeMode === 'reverse';
      return applied;
    },
  };
}

export function dragSteering(travel, range) {
  const fraction = Math.min(1, Math.max(0, (Math.abs(travel) - 2.5) / Math.max(1, range - 2.5)));
  return Math.sign(travel) * fraction ** 1.25;
}
