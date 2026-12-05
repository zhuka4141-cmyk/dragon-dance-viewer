import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { ASPHALT_HALF_WIDTH, createRaceEngine, SPA_SCALE } from '../src/spa-drive.js';
import { createComputerRacer, stepAiDuel } from '../src/race-rival.js';
import { createSpaCircuit } from '../src/worlds/spa-circuit.js';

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

function intervalsOverlap(a0, a1, b0, b1, lapLen) {
  for (const shift of [0, -lapLen, lapLen]) {
    if (a1 + shift >= b0 && a0 + shift <= b1) return true;
  }
  return false;
}

test('the computer starts alongside the player and completes a full Spa lap in about 1:45', () => {
  const computer = createComputerRacer(built.track);
  const start = built.track.sampleAt(0);
  assert.ok(Math.abs(Math.hypot(computer.state.x - start.x, computer.state.z - start.z) - 0.12) < 1e-6);
  const player = createRaceEngine(built.track);
  let wentOfftrack = false;
  for (let frame = 0; frame < 60 * 180 && computer.state.phase !== 'finished'; frame++) {
    stepAiDuel(player, computer, 1 / 60);
    wentOfftrack ||= computer.state.surface === 'offtrack';
  }
  assert.equal(computer.state.phase, 'finished');
  assert.equal(computer.state.sectorMask, 7);
  assert.ok(computer.state.maxSpeedKmh > 200);
  assert.ok(Math.abs(computer.state.lapTime - 105) < 2, `unexpected AI lap time: ${computer.state.lapTime}`);
  assert.equal(wentOfftrack, false);
  computer.reset();
  assert.equal(computer.state.phase, 'countdown');
  assert.equal(computer.state.lapTime, 0);
});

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

test('ordinary steering keeps the car on the asphalt through La Source, Les Combes, and Bus Stop', () => {
  const { track } = built;
  const corners = [
    { name: 'la_source', speed: 75, approach: 2.5, exit: 3.8 },
    { name: 'les_combes', speed: 111, approach: 3, exit: 4.8 },
    { name: 'bus_stop', speed: 75, approach: 2.6, exit: 4.8 },
  ];
  for (const { name, speed, approach, exit } of corners) {
    const start = track.sampleAt(markArcLength(track, name) - approach);
    const race = createRaceEngine(track);
    while (race.state.phase === 'countdown') race.step(0.05);
    const state = race.state;
    Object.assign(state, {
      x: start.x, y: start.y, z: start.z, trackIndex: start.index, trackS: start.s,
      yaw: Math.atan2(start.tx, start.tz), vx: speed / (3.6 * SPA_SCALE), speedKmh: speed,
    });
    const segmentLength = approach + exit;
    let progressed = 0;
    let maxOffset = 0;
    for (let step = 0; step < 1400; step++) {
      const near = track.project(state.x, state.z, state.trackIndex);
      const aim = track.sampleAt(near.s + 0.28 + Math.max(0, state.vx) * 0.29);
      const headingError = Math.atan2(aim.x - state.x, aim.z - state.z) - state.yaw;
      const steer = -Math.atan2(Math.sin(headingError), Math.cos(headingError)) * 3.35;
      const speedError = speed - state.speedKmh;
      race.setInput({
        steer,
        throttle: Math.max(0, Math.min(0.60, speedError * 0.032)),
        brake: Math.max(0, Math.min(0.34, -speedError * 0.027)),
      });
      race.step(1 / 120);
      maxOffset = Math.max(maxOffset, Math.abs(state.lateral));
      progressed = (state.trackS - start.s + track.totalLength) % track.totalLength;
      if (progressed > segmentLength && progressed < segmentLength * 2) break;
    }
    assert.ok(progressed > segmentLength && progressed < segmentLength * 2, `${name} did not reach the corner exit`);
    assert.ok(maxOffset < ASPHALT_HALF_WIDTH, `${name} left the asphalt at a ${maxOffset.toFixed(3)} offset`);
  }
});
