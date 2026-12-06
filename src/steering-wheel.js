export const MAX_WHEEL_ROTATION = 125;
export const ANDROID_MAX_WHEEL_ROTATION = 180;
const PROGRESSIVE_ANGLE = 0.45 * Math.PI;
const PROGRESSIVE_LIMIT = Math.sin(PROGRESSIVE_ANGLE);

export function rotateSteeringWheel(wheelDegrees, previousFingerAngle, fingerAngle, maxRotation = MAX_WHEEL_ROTATION) {
  const delta = fingerAngle - previousFingerAngle;
  const shortestArc = Math.atan2(Math.sin(delta), Math.cos(delta));
  const nextDegrees = wheelDegrees + shortestArc * 180 / Math.PI;
  return Math.max(-maxRotation, Math.min(maxRotation, nextDegrees));
}

// Keep the response near center while giving the extra Android travel room to reach full lock.
export function wheelAngleToSteer(angle, maxRotation) {
  const fraction = angle / maxRotation;
  return maxRotation === ANDROID_MAX_WHEEL_ROTATION
    ? Math.sin(fraction * PROGRESSIVE_ANGLE) / PROGRESSIVE_LIMIT
    : fraction;
}

export function steerToWheelAngle(steer, maxRotation) {
  const fraction = maxRotation === ANDROID_MAX_WHEEL_ROTATION
    ? Math.asin(steer * PROGRESSIVE_LIMIT) / PROGRESSIVE_ANGLE
    : steer;
  return fraction * maxRotation;
}
