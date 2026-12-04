import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createLeaderboardClient,
  formatSpaTimeMs,
  sanitizeDriverName,
  validateScorePayload,
} from '../src/leaderboard.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

test('formatSpaTimeMs formats milliseconds cleanly', () => {
  assert.equal(formatSpaTimeMs(72345), '01:12.345');
  assert.equal(formatSpaTimeMs(60000), '01:00.000');
});

test('sanitizeDriverName trims, collapses spaces, removes control chars, and caps at 20 chars', () => {
  assert.equal(sanitizeDriverName('  Max   Verstappen\n1234567890  '), 'Max Verstappen123456');
  assert.equal(sanitizeDriverName('   '), '');
});

test('validateScorePayload validates Spa circuit scores including uncapped high speed', () => {
  assert.deepEqual(validateScorePayload({ timeMs: 72345.4, maxSpeedKmh: 468.246, avgSpeedKmh: 348.5 }), {
    timeMs: 72345,
    maxSpeedKmh: 468.25,
    avgSpeedKmh: 348.5,
  });
  assert.throws(() => validateScorePayload({ timeMs: 12000, maxSpeedKmh: 200 }));
  assert.throws(() => validateScorePayload({ timeMs: 650000, maxSpeedKmh: 200 }));
  assert.throws(() => validateScorePayload({ timeMs: 72000, maxSpeedKmh: 2600 }));
});

test('leaderboard client submits and fetches Spa cloud leaderboard via Supabase RPC', async () => {
  const calls = [];
  const client = createLeaderboardClient({
    storage: createMemoryStorage(),
    fetchImpl: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      if (url.endsWith('/rpc/submit_race_score')) {
        return {
          ok: true,
          json: async () => [{ driver_name: 'Alice', time_ms: 68420, max_speed_kmh: 445.2, avg_speed_kmh: 368.1, rank: 2, improved: true }],
        };
      }
      if (url.endsWith('/rpc/get_race_leaderboard')) {
        return {
          ok: true,
          json: async () => [{ rank: 1, driver_name: 'Bob', time_ms: 66100, max_speed_kmh: 472.0, avg_speed_kmh: 381.4 }],
        };
      }
      throw new Error(`unexpected URL ${url}`);
    },
  });

  const res = await client.submitScore({
    driverName: 'Alice',
    timeMs: 68420,
    maxSpeedKmh: 445.2,
    avgSpeedKmh: 368.1,
  });
  assert.equal(res.source, 'cloud');
  assert.equal(res.rank, 2);
  assert.equal(calls[0].body.p_time_ms, 68420);
  assert.equal(calls[0].body.p_max_speed, 445.2);

  const listRes = await client.fetchLeaderboard(20);
  assert.equal(listRes.source, 'cloud');
  assert.equal(listRes.entries.length, 1);
  assert.equal(listRes.entries[0].driver_name, 'Bob');
});

test('leaderboard client falls back locally keeping personal best per driver case-insensitively', async () => {
  const client = createLeaderboardClient({
    storage: createMemoryStorage(),
    fetchImpl: async () => ({
      ok: false,
      status: 404,
      text: async () => 'Could not find the function public.submit_race_score',
    }),
  });

  const r1 = await client.submitScore({ driverName: 'Leo', timeMs: 88000, maxSpeedKmh: 332 });
  assert.equal(r1.source, 'local_setup_pending');
  assert.equal(r1.improved, true);

  const r2 = await client.submitScore({ driverName: 'leo', timeMs: 92000, maxSpeedKmh: 310 });
  assert.equal(r2.improved, false);
  assert.equal(r2.best_time_ms, 88000);

  const r3 = await client.submitScore({ driverName: 'Leo', timeMs: 81500, maxSpeedKmh: 412 });
  assert.equal(r3.improved, true);
  assert.equal(r3.best_time_ms, 81500);

  const board = await client.fetchLeaderboard();
  assert.equal(board.source, 'local_setup_pending');
  assert.equal(board.entries.length, 1);
  assert.equal(board.entries[0].time_ms, 81500);
  assert.equal(board.entries[0].max_speed_kmh, 412);
});
