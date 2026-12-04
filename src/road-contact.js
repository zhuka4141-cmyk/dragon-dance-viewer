export const SCALE = 24;
export const GRAVITY = 9.81 / SCALE;

const DEFAULT_WHEELS = [
  { x: 0.036, z: 0.0725 }, { x: -0.036, z: 0.0725 },
  { x: 0.036, z: -0.0725 }, { x: -0.036, z: -0.0725 },
];
const CONTACT_EPSILON = 0.000025;
const TIRE_CONTACT_TOLERANCE = 0.003;
const LANDING_SETTLE_SECONDS = 0.28;

export function createRoadContacts(layout = DEFAULT_WHEELS) {
  const wheels = layout.map((wheel) => ({ ...wheel, worldX: 0, worldZ: 0, groundY: 0, grounded: true }));
  const front = Math.max(...wheels.map(({ z }) => z));
  const rear = Math.min(...wheels.map(({ z }) => z));
  const left = Math.max(...wheels.map(({ x }) => x));
  const right = Math.min(...wheels.map(({ x }) => x));
  let supportY = 0;
  let roadPitch = 0;
  let roadRoll = 0;
  let verticalSpeed = 0;
  let landingSettle = 0;

  function updateWheelPositions(state) {
    const sinYaw = Math.sin(state.yaw);
    const cosYaw = Math.cos(state.yaw);
    for (const wheel of wheels) {
      wheel.worldX = state.x + cosYaw * wheel.x + sinYaw * wheel.z;
      wheel.worldZ = state.z - sinYaw * wheel.x + cosYaw * wheel.z;
    }
  }

  function sampleRoad(state, heightAt) {
    updateWheelPositions(state);
    let frontY = 0;
    let rearY = 0;
    let leftY = 0;
    let rightY = 0;
    for (const wheel of wheels) {
      wheel.groundY = heightAt(wheel.worldX, wheel.worldZ);
      if (wheel.z > 0) frontY += wheel.groundY / 2;
      else rearY += wheel.groundY / 2;
      if (wheel.x > 0) leftY += wheel.groundY / 2;
      else rightY += wheel.groundY / 2;
    }

    const pitchSlope = Math.max(-0.6, Math.min(0.6, (frontY - rearY) / (front - rear)));
    const crossSlope = Math.max(-0.25, Math.min(0.25, (leftY - rightY) / (left - right)));
    roadPitch = -Math.asin(pitchSlope);
    roadRoll = Math.asin(crossSlope);
    supportY = -Infinity;
    for (const { x, z, groundY } of wheels) {
      supportY = Math.max(supportY, groundY - pitchSlope * z - crossSlope * x);
    }
  }

  function ground(state) {
    state.y = supportY;
    state.pitch = roadPitch;
    state.roll = roadRoll;
    state.airborne = false;
    const sinPitch = Math.sin(roadPitch);
    const sinRoll = Math.sin(roadRoll);
    for (const wheel of wheels) {
      const separation = state.y - sinPitch * wheel.z + sinRoll * wheel.x - wheel.groundY;
      wheel.grounded = separation <= TIRE_CONTACT_TOLERANCE;
    }
  }

  function reset(state, heightAt) {
    sampleRoad(state, heightAt);
    ground(state);
    verticalSpeed = 0;
    landingSettle = 0;
  }

  function step(state, heightAt, downwardAcceleration, canLaunch, dt) {
    const previousSupport = supportY;
    sampleRoad(state, heightAt);
    const changeInRoadHeight = supportY - previousSupport;
    landingSettle = Math.max(0, landingSettle - dt);
    const projectedY = state.y + verticalSpeed * dt - 0.5 * downwardAcceleration * dt * dt;
    if ((state.airborne || (canLaunch && landingSettle === 0)) && projectedY > supportY + CONTACT_EPSILON) {
      state.y = projectedY;
      state.airborne = true;
      verticalSpeed -= downwardAcceleration * dt;
      for (const wheel of wheels) wheel.grounded = false;
    } else {
      if (state.airborne) landingSettle = LANDING_SETTLE_SECONDS;
      ground(state);
      verticalSpeed = Math.max(-0.65, Math.min(0.65, changeInRoadHeight / dt));
    }
  }

  return { wheels, reset, step, updateWheelPositions };
}
