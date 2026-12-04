export const SCALE = 24;
export const GRAVITY = 9.81 / SCALE;

const SPRING = 37;
const DAMPER = 0.74;
const MAX_DROOP = 0.008;
const MAX_BUMP = 0.0075;
const PITCH_INERTIA = 0.0025;
const ROLL_INERTIA = 0.00075;
const CG_HEIGHT = 0.020;

const DEFAULT_WHEELS = [
  { x: 0.036, z: 0.0725 }, { x: -0.036, z: 0.0725 },
  { x: 0.036, z: -0.0725 }, { x: -0.036, z: -0.0725 },
];

export const flatRoad = () => 0;

export function brakingSlip(brake, forwardSpeed) {
  const demand = Math.max(0, (brake - 0.32) / 0.68);
  return demand * Math.min(1, Math.max(0, (forwardSpeed - 0.12) / 0.55));
}

// Upward forces per unit chassis mass. Tires can push against the road, but cannot pull it.
export function createSuspension(layout = DEFAULT_WHEELS) {
  const front = Math.max(...layout.map((wheel) => wheel.z));
  const rear = Math.min(...layout.map((wheel) => wheel.z));
  const left = Math.max(...layout.map((wheel) => wheel.x));
  const right = Math.min(...layout.map((wheel) => wheel.x));
  const wheels = layout.map((wheel) => ({
    ...wheel,
    staticLoad: GRAVITY * (wheel.z > 0 ? -rear : front) / (front - rear)
      * (wheel.x > 0 ? -right : left) / (left - right),
    worldX: 0,
    worldZ: 0,
    groundY: 0,
    travel: 0,
    load: 0,
  }));
  let verticalSpeed = 0;
  let pitchRate = 0;
  let rollRate = 0;
  let load = GRAVITY;

  function sampleWheel(wheel, state, heightAt, sinYaw, cosYaw) {
    wheel.worldX = state.x + cosYaw * wheel.x + sinYaw * wheel.z;
    wheel.worldZ = state.z - sinYaw * wheel.x + cosYaw * wheel.z;
    wheel.groundY = heightAt(wheel.worldX, wheel.worldZ);
  }

  function gap(wheel, state) {
    return state.y - Math.sin(state.pitch) * wheel.z + Math.sin(state.roll) * wheel.x - wheel.groundY;
  }

  function reset(state, heightAt) {
    const sinYaw = Math.sin(state.yaw);
    const cosYaw = Math.cos(state.yaw);
    let frontY = 0;
    let rearY = 0;
    let leftY = 0;
    let rightY = 0;
    for (const wheel of wheels) {
      sampleWheel(wheel, state, heightAt, sinYaw, cosYaw);
      if (wheel.z > 0) frontY += wheel.groundY / 2;
      else rearY += wheel.groundY / 2;
      if (wheel.x > 0) leftY += wheel.groundY / 2;
      else rightY += wheel.groundY / 2;
      wheel.load = wheel.staticLoad;
      wheel.grounded = true;
      wheel.travel = 0;
    }
    state.y = (rearY * front - frontY * rear) / (front - rear);
    state.pitch = -Math.asin(Math.max(-0.6, Math.min(0.6, (frontY - rearY) / (front - rear))));
    state.roll = Math.asin(Math.max(-0.25, Math.min(0.25, (leftY - rightY) / (left - right))));
    state.airborne = false;
    verticalSpeed = pitchRate = rollRate = 0;
    load = GRAVITY;
  }

  function step(state, heightAt, longAccel, latAccel, downforce, dt) {
    const sinYaw = Math.sin(state.yaw);
    const cosYaw = Math.cos(state.yaw);
    let pitchTorque = -longAccel * CG_HEIGHT;
    let rollTorque = -latAccel * CG_HEIGHT;
    load = 0;
    for (const wheel of wheels) {
      const previousY = wheel.groundY;
      sampleWheel(wheel, state, heightAt, sinYaw, cosYaw);
      const separation = gap(wheel, state);
      const gapRate = verticalSpeed - pitchRate * wheel.z + rollRate * wheel.x
        - (wheel.groundY - previousY) / dt;
      const dampingRate = Math.max(-0.48, Math.min(0.48, gapRate));
      wheel.load = separation < MAX_DROOP
        ? Math.max(0, wheel.staticLoad - SPRING * separation - DAMPER * dampingRate)
        : 0;
      load += wheel.load;
      pitchTorque -= wheel.z * wheel.load;
      rollTorque += wheel.x * wheel.load;
    }

    verticalSpeed += (load - GRAVITY - downforce) * dt;
    pitchRate += (pitchTorque / PITCH_INERTIA - pitchRate * 3.5) * dt;
    rollRate += (rollTorque / ROLL_INERTIA - rollRate * 4.5) * dt;
    state.y += verticalSpeed * dt;
    state.pitch += pitchRate * dt;
    state.roll += rollRate * dt;

    // The bump stops carry the impact once the springs run out of compression travel.
    let bumpStop = 0;
    for (const wheel of wheels) {
      bumpStop = Math.max(bumpStop, -MAX_BUMP - gap(wheel, state));
    }
    if (bumpStop > 0) {
      state.y += bumpStop;
      verticalSpeed = Math.max(0, verticalSpeed) * 0.5;
      pitchRate *= 0.6;
      rollRate *= 0.6;
    }
    state.airborne = true;
    for (const wheel of wheels) {
      const separation = gap(wheel, state);
      wheel.travel = Math.max(-MAX_DROOP, Math.min(MAX_BUMP, -separation));
      wheel.grounded = separation <= MAX_DROOP && (wheel.load > 0 || separation <= 0);
      if (wheel.grounded) state.airborne = false;
    }
  }

  return { wheels, reset, step, get load() { return load; } };
}
