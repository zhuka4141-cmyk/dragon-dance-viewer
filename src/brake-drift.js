const STEER_WINDOW = 0.12;
const DRIFT_DURATION = 0.5;

export function createBrakeDrift(minSpeedKmh) {
  let brakeDown = false;
  let steerWindow = 0;
  let remaining = 0;

  function setBrake(brake, forwardKmh) {
    const pressed = brake >= 0.5;
    // Keep the press even if the player releases the pedal before the next frame.
    if (pressed && !brakeDown && remaining === 0 && forwardKmh >= minSpeedKmh) {
      steerWindow = STEER_WINDOW;
    }
    brakeDown = pressed;
  }

  function step(dt, forwardKmh, steer) {
    if (forwardKmh < minSpeedKmh * 0.7) remaining = 0;
    if (steerWindow > 0 && forwardKmh >= minSpeedKmh * 0.9 && Math.abs(steer) >= 0.14) {
      remaining = DRIFT_DURATION;
      steerWindow = 0;
    }
    steerWindow = Math.max(0, steerWindow - dt);
    const strength = remaining / DRIFT_DURATION;
    remaining = Math.max(0, remaining - dt);
    return strength;
  }

  function reset() {
    steerWindow = 0;
    remaining = 0;
  }

  return { setBrake, step, reset };
}
