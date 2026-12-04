import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createSpaCircuit } from '../src/worlds/spa-circuit.js';
import { createRaceEngine, SPA_SCALE } from '../src/spa-drive.js';

const testDir = dirname(fileURLToPath(import.meta.url));
const dataPath = resolve(testDir, '../public/assets/spa-circuit.json');
const spaData = JSON.parse(readFileSync(dataPath, 'utf8'));
const built = createSpaCircuit(spaData);

function markArcLength(track, markName) {
  const idx = spaData.marks[markName];
  assert.notEqual(idx, undefined, `Missing mark: ${markName}`);
  const x = spaData.centerline[idx * 3];
  const z = spaData.centerline[idx * 3 + 2];
  return track.project(x, z, Math.round((idx / (spaData.centerline.length / 3)) * track.points.length)).s;
}

function steerAlongTrack(track, state) {
  const p = track.project(state.x, state.z, state.trackIndex);
  const goal = track.sampleAt(p.s + 0.29 + 0.21 * Math.abs(state.vx));
  const yawError = Math.atan2(goal.x - state.x, goal.z - state.z) - state.yaw;
  return -Math.atan2(Math.sin(yawError), Math.cos(yawError)) * 6;
}

function intervalsOverlap(a0, a1, b0, b1, lapLen) {
  for (const shift of [0, -lapLen, lapLen]) {
    if (a1 + shift >= b0 && a0 + shift <= b1) return true;
  }
  return false;
}

test('spa circuit keeps exact 1:24 scale, origin start pose, and map footprint size', () => {
  const { track } = built;
  assert.ok(Math.abs(track.totalLength - 291.83) <= 0.6, `Unexpected lap length: ${track.totalLength}`);

  const s0 = track.sampleAt(0);
  assert.ok(Math.hypot(s0.x, s0.y, s0.z) < 1e-4, `Start point offset from origin: (${s0.x}, ${s0.y}, ${s0.z})`);
  assert.ok(s0.tz > 0.999, `Start tangent tz=${s0.tz} does not face +Z`);

  const [w, h] = spaData.meta.rectSize;
  assert.ok(Math.abs(w - 60.1) <= 0.3, `rectSize width ${w} deviates from 60.10`);
  assert.ok(Math.abs(h - 93.03) <= 0.3, `rectSize height ${h} deviates from 93.03`);
});

test('spa forest respects tree count range and clearance from centerline', () => {
  const { group, track } = built;
  const { treeCount } = group.userData.layout;
  assert.ok(treeCount >= 9000 && treeCount <= 13000, `treeCount=${treeCount} out of 9000..13000`);

  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  let sampledIndex = 0;
  let totalInstances = 0;

  group.traverse((node) => {
    if (!node.isInstancedMesh) return;
    if (!/spruce forest|broadleaf woodland/i.test(node.name)) return;
    totalInstances += node.count;
    for (let i = 0; i < node.count; i++) {
      if (sampledIndex++ % 10 !== 0) continue;
      node.getMatrixAt(i, matrix);
      pos.setFromMatrixPosition(matrix);
      const proj = track.project(pos.x, pos.z);
      assert.ok(
        Math.abs(proj.lateral) >= 1.0,
        `Sampled tree at (${pos.x.toFixed(2)}, ${pos.z.toFixed(2)}) too close to track: |lat|=${Math.abs(proj.lateral).toFixed(3)}`,
      );
    }
  });
  assert.equal(totalInstances, treeCount);
});

test('kerbs cover all 9 corner marks within +-2m and leave Kemmel straight clear', () => {
  const { group, track } = built;
  const { kerbs } = group.userData.layout;
  const lapLen = track.totalLength;

  const cornerMarks = [
    'la_source',
    'eau_rouge',
    'raidillon',
    'les_combes',
    'bruxelles',
    'pouhon',
    'fagnes',
    'stavelot',
    'bus_stop',
  ];

  for (const name of cornerMarks) {
    const ms = markArcLength(track, name);
    const hasKerb = kerbs.some(([s0, s1]) => intervalsOverlap(s0, s1, ms - 2.0, ms + 2.0, lapLen));
    assert.ok(hasKerb, `Expected kerb within +-2m of ${name} (s=${ms.toFixed(2)})`);
  }

  const kemmelS = markArcLength(track, 'kemmel');
  const kemmelHasKerb = kerbs.some(([s0, s1]) => intervalsOverlap(s0, s1, kemmelS - 1.5, kemmelS + 1.5, lapLen));
  assert.equal(kemmelHasKerb, false, `Unexpected kerb near kemmel straight (s=${kemmelS.toFixed(2)})`);
});

test('building and grandstand footprints clear track centerline and scene stays within triangle budget', () => {
  const { group, track } = built;
  const { footprints } = group.userData.layout;
  assert.ok(footprints.length > 0);

  for (const [fx, fz] of footprints) {
    const proj = track.project(fx, fz);
    assert.ok(
      Math.abs(proj.lateral) >= 0.65,
      `Footprint point (${fx.toFixed(2)}, ${fz.toFixed(2)}) overlaps track: |lat|=${Math.abs(proj.lateral).toFixed(3)}`,
    );
  }

  let totalTriangles = 0;
  group.traverse((node) => {
    if (!node.isMesh) return;
    const geo = node.geometry;
    const tris = geo.index ? geo.index.count / 3 : geo.getAttribute('position').count / 3;
    const count = node.isInstancedMesh ? node.count : 1;
    totalTriangles += tris * count;
  });

  assert.ok(totalTriangles < 1_600_000, `Triangle budget exceeded: ${totalTriangles}`);
});

test('Kemmel crest stays grounded at low speed and produces a brief controlled jump at racing speed', () => {
  const { track } = built;
  const crest = markArcLength(track, 'les_combes') - 11;
  function crossCrest(kmh) {
    const engine = createRaceEngine({
      ...track,
      sampleAt: (s) => track.sampleAt(s || crest - 6),
    });
    const { state } = engine;
    while (state.phase === 'countdown') engine.step(1 / 60);
    state.vx = kmh / (3.6 * SPA_SCALE);
    let flightTime = 0;
    let height = 0;
    let landings = 0;
    let wasAirborne = false;
    const dt = 1 / 120;
    for (let i = 0; i < 3000 && state.trackS < crest + 5; i++) {
      engine.setInput({ steer: steerAlongTrack(track, state), throttle: (kmh - state.speedKmh) * 0.22 + 0.30 });
      engine.step(dt);
      if (state.trackS < crest - 1.5) continue;
      if (state.airborne) {
        assert.equal(state.wheels.every((wheel) => !wheel.grounded), true);
        flightTime += dt;
        height = Math.max(height, state.y - track.sampleSurface(state.x, state.z, state.trackIndex).surfaceY);
      } else if (wasAirborne) {
        assert.ok(state.wheels.some((wheel) => wheel.grounded));
        landings++;
      }
      wasAirborne = state.airborne;
    }
    assert.ok(state.trackS >= crest + 5);
    return { flightTime, height, landings };
  }

  assert.equal(crossCrest(70).flightTime, 0);
  const fast = crossCrest(250);
  assert.ok(fast.flightTime > 0.2 && fast.flightTime < 1.15, JSON.stringify(fast));
  assert.ok(fast.height > 0.02 && fast.height < 0.09, JSON.stringify(fast));
  assert.equal(fast.landings, 1);
});

test('Spa can reach 400 km/h on the Kemmel straight', () => {
  const { track } = built;
  const start = markArcLength(track, 'kemmel') - 6.3;
  const engine = createRaceEngine({ ...track, sampleAt: (s) => track.sampleAt(s || start) });
  const { state } = engine;
  while (state.phase === 'countdown') engine.step(1 / 60);
  state.vx = 240 / (3.6 * SPA_SCALE);

  for (let i = 0; i < 720 && state.trackS < start + 29 && state.maxSpeedKmh < 400; i++) {
    engine.setInput({ steer: steerAlongTrack(track, state), throttle: 1 });
    engine.step(1 / 60);
  }
  assert.equal(state.maxSpeedKmh, 400);
});
