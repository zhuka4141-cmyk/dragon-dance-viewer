const STORAGE_KEY = 'dragon-dance-spa-ghost-v1';
const SAMPLE_INTERVAL = 0.1;
const MAX_LAP_SECONDS = 600;
const FIELD_COUNT = 7;

export function createLapRecorder() {
  const samples = [];
  return (state, y = state.y, roll = state.roll) => {
    const { lapTime, phase, maxSpeedKmh, x, z, yaw, pitch } = state;
    if (phase === 'countdown' || lapTime > MAX_LAP_SECONDS) return null;
    const previousTime = samples.at(-1)?.[0];
    if (previousTime !== undefined && phase !== 'finished' && lapTime < previousTime + SAMPLE_INTERVAL - 1e-6) return null;
    if (lapTime === previousTime) return null;
    samples.push([lapTime, ...[x, y, z, yaw, pitch, roll].map((value) => Number(value.toFixed(5)))]);
    return phase === 'finished' && samples.length > 1 ? { lapTime, maxSpeedKmh, samples } : null;
  };
}

export function createGhostStore(storage) {
  let best = null;
  try {
    storage ??= globalThis.localStorage;
    const replay = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null');
    if (replay && Number.isFinite(replay.lapTime) && replay.lapTime > 0 && replay.lapTime <= MAX_LAP_SECONDS
      && Number.isFinite(replay.maxSpeedKmh) && replay.maxSpeedKmh > 0
      && Array.isArray(replay.samples) && replay.samples.length > 1 && replay.samples.length <= 6002
      && replay.samples.every((sample, index) => Array.isArray(sample) && sample.length === FIELD_COUNT
        && sample.every(Number.isFinite) && sample[0] >= 0 && (!index || sample[0] > replay.samples[index - 1][0]))
      && replay.samples[0][0] === 0 && Math.abs(replay.samples.at(-1)[0] - replay.lapTime) <= 0.00001) {
      best = replay;
    }
  } catch {
    // A blocked or full storage area still allows a session replay.
  }

  return {
    getBest: () => best,
    save(replay) {
      if (best && (replay.maxSpeedKmh < best.maxSpeedKmh ||
        (replay.maxSpeedKmh === best.maxSpeedKmh && replay.lapTime >= best.lapTime))) return false;
      best = replay;
      try { storage?.setItem(STORAGE_KEY, JSON.stringify(best)); } catch { /* Keep the session replay. */ }
      return true;
    },
  };
}

export function createGhostPlayback(replay) {
  let index = 0;
  const last = replay.samples.length - 1;
  const pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  return (time) => {
    while (index < last - 1 && replay.samples[index + 1][0] < time) index++;
    while (index > 0 && replay.samples[index][0] > time) index--;
    const from = replay.samples[index];
    const to = replay.samples[index + 1];
    const amount = Math.max(0, Math.min(1, (time - from[0]) / (to[0] - from[0])));
    const mix = (field) => from[field] + (to[field] - from[field]) * amount;
    const heading = to[4] - from[4];
    pose.x = mix(1);
    pose.y = mix(2);
    pose.z = mix(3);
    pose.yaw = from[4] + Math.atan2(Math.sin(heading), Math.cos(heading)) * amount;
    pose.pitch = mix(5);
    pose.roll = mix(6);
    return pose;
  };
}
