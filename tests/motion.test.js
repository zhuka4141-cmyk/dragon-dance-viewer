import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PART_EXPLODE_ORDER,
  clampDt,
  damp,
  normalizeLoadProgress,
  partProgress,
  stepSpring,
} from '../src/motion.js';

test('clampDt caps background-tab frame spikes and rejects negative deltas', () => {
  assert.equal(clampDt(-0.2), 0);
  assert.equal(clampDt(Number.NaN), 0);
  assert.equal(clampDt(0.008), 0.008);
  assert.equal(clampDt(3.5), 0.05);
});

test('damp matches across 60Hz and 120Hz frame rates for identical elapsed time', () => {
  let v60 = 0;
  for (let i = 0; i < 30; i++) v60 = damp(v60, 1, 10, 1 / 60);
  let v120 = 0;
  for (let i = 0; i < 60; i++) v120 = damp(v120, 1, 10, 1 / 120);
  assert.ok(Math.abs(v60 - v120) < 1e-6, `${v60} vs ${v120}`);
});

test('stepSpring converges smoothly, handles mid-flight reversal, and never explodes on huge dt', () => {
  const state = { value: 0, velocity: 0 };
  for (let i = 0; i < 15; i++) stepSpring(state, 1, { stiffness: 120, damping: 22 }, 1 / 120);
  assert.ok(state.value > 0 && state.value < 1);
  // 模拟切后台回屏超大 dt 后立刻反向
  stepSpring(state, 0, { stiffness: 120, damping: 22 }, 4.0);
  assert.ok(Number.isFinite(state.value) && Math.abs(state.value) < 2);
  let active = true;
  for (let i = 0; i < 360 && active; i++) {
    active = stepSpring(state, 0, { stiffness: 120, damping: 22, precision: 0.0005 }, 1 / 120);
  }
  assert.equal(active, false);
  assert.equal(state.value, 0);
  assert.equal(state.velocity, 0);
});

test('partProgress keeps endpoints exact and staggers interior values monotonically', () => {
  assert.equal(partProgress(0, 0), 0);
  assert.equal(partProgress(0, 1), 0);
  assert.equal(partProgress(1, 0), 1);
  assert.equal(partProgress(1, 1), 1);
  const core = partProgress(0.45, PART_EXPLODE_ORDER.shell, 0.28);
  const outer = partProgress(0.45, PART_EXPLODE_ORDER.co2, 0.28);
  assert.ok(core > outer, `core ${core} should lead outer ${outer}`);
  let prev = 0;
  for (let p = 0; p <= 1; p += 0.05) {
    const cur = partProgress(p, 0.7, 0.28);
    assert.ok(cur >= prev - 1e-9);
    prev = cur;
  }
});

test('normalizeLoadProgress handles missing total and gzip overflow safely', () => {
  assert.equal(normalizeLoadProgress(0, 0, 18_000_000), 0);
  const mid = normalizeLoadProgress(9_000_000, 0, 18_000_000);
  assert.ok(mid > 0.3 && mid < 0.95);
  assert.equal(normalizeLoadProgress(25_000_000, 18_000_000, 18_000_000), 1);
  assert.equal(normalizeLoadProgress(9_000_000, 18_000_000, 18_000_000), 0.5);
});
