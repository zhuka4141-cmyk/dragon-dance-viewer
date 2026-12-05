export const MAX_WHEEL_ROTATION = 125;

export function rotateSteeringWheel(wheelDegrees, previousFingerAngle, fingerAngle) {
  const delta = fingerAngle - previousFingerAngle;
  const shortestArc = Math.atan2(Math.sin(delta), Math.cos(delta));
  const nextDegrees = wheelDegrees + shortestArc * 180 / Math.PI;
  return Math.max(-MAX_WHEEL_ROTATION, Math.min(MAX_WHEEL_ROTATION, nextDegrees));
}
