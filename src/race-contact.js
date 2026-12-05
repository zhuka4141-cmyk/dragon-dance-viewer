const HALF_LENGTH = 0.105;
const HALF_WIDTH = 0.042;
const CONTACT_DISTANCE_SQUARED = 4 * (HALF_LENGTH ** 2 + HALF_WIDTH ** 2);
const RESTITUTION = 0.15;

function heading(yaw) {
  return { x: Math.sin(yaw), z: Math.cos(yaw) };
}

function projectedHalfExtent(axis, forward, right) {
  return HALF_LENGTH * Math.abs(axis.x * forward.x + axis.z * forward.z)
    + HALF_WIDTH * Math.abs(axis.x * right.x + axis.z * right.z);
}

export function resolveRaceContact(first, second) {
  const dx = second.x - first.x;
  const dz = second.z - first.z;
  if (dx * dx + dz * dz >= CONTACT_DISTANCE_SQUARED) return false;

  const firstForward = heading(first.yaw);
  const secondForward = heading(second.yaw);
  const firstRight = { x: -firstForward.z, z: firstForward.x };
  const secondRight = { x: -secondForward.z, z: secondForward.x };

  // The shallowest overlap of the two oriented car bodies gives the contact normal.
  let depth = Infinity;
  let nx = 0;
  let nz = 0;
  for (const axis of [firstForward, firstRight, secondForward, secondRight]) {
    const centerOffset = dx * axis.x + dz * axis.z;
    const overlap = projectedHalfExtent(axis, firstForward, firstRight)
      + projectedHalfExtent(axis, secondForward, secondRight) - Math.abs(centerOffset);
    if (overlap <= 0) return false;
    if (overlap < depth) {
      depth = overlap;
      nx = axis.x * Math.sign(centerOffset || 1);
      nz = axis.z * Math.sign(centerOffset || 1);
    }
  }

  first.x -= nx * depth / 2;
  first.z -= nz * depth / 2;
  second.x += nx * depth / 2;
  second.z += nz * depth / 2;

  const firstLong = nx * firstForward.x + nz * firstForward.z;
  const firstLat = nx * firstRight.x + nz * firstRight.z;
  const secondLong = nx * secondForward.x + nz * secondForward.z;
  const secondLat = nx * secondRight.x + nz * secondRight.z;
  const closingSpeed = first.vx * firstLong + first.vy * firstLat
    - second.vx * secondLong - second.vy * secondLat;
  if (closingSpeed > 0) {
    const impulse = closingSpeed * (1 + RESTITUTION) / 2;
    first.vx -= impulse * firstLong;
    first.vy -= impulse * firstLat;
    second.vx += impulse * secondLong;
    second.vy += impulse * secondLat;
  }

  return true;
}
