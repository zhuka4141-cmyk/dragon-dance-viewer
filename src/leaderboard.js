const SUPABASE_URL = 'https://csnleawnckocalvggvdf.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_nsO3Sp3qZ1mxONkthTBCTA_byc0BCU_';
const DRIVER_NAME_KEY = 'dragon-dance-driver-name';
const VISITOR_ID_KEY = 'dragon-dance-visitor-v1';
const LOCAL_BOARD_KEY = 'dragon-dance-spa-leaderboard-v2';

export function sanitizeDriverName(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 20);
}

export function formatSpaTimeMs(ms) {
  const safe = Math.max(0, Math.round(Number(ms) || 0));
  const mins = Math.floor(safe / 60000);
  const secs = Math.floor((safe % 60000) / 1000);
  const remMs = safe % 1000;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(remMs).padStart(3, '0')}`;
}

export function validateScorePayload({ timeMs, maxSpeedKmh, avgSpeedKmh = 0 }) {
  const cleanTime = Math.round(Number(timeMs));
  const cleanMaxSpeed = Number(maxSpeedKmh);
  const cleanAvgSpeed = Number(avgSpeedKmh);
  if (!Number.isFinite(cleanTime) || cleanTime < 15000 || cleanTime > 600000) {
    throw new Error('Lap time must be between 15 seconds and 10 minutes.');
  }
  if (!Number.isFinite(cleanMaxSpeed) || cleanMaxSpeed < 10 || cleanMaxSpeed > 2500) {
    throw new Error('Top speed is out of range.');
  }
  return {
    timeMs: cleanTime,
    maxSpeedKmh: Number(cleanMaxSpeed.toFixed(2)),
    avgSpeedKmh: Number.isFinite(cleanAvgSpeed) && cleanAvgSpeed >= 0 ? Number(cleanAvgSpeed.toFixed(2)) : 0,
  };
}

function getStorageSafe(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
}

export function createLeaderboardClient({
  supabaseUrl = SUPABASE_URL,
  supabaseKey = SUPABASE_ANON_KEY,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  storage = null,
} = {}) {
  const backingStorage = getStorageSafe(storage) ?? createMemoryStorage();

  function getOrCreateVisitorId() {
    let id = backingStorage.getItem(VISITOR_ID_KEY);
    if (!id) {
      id = `v_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
      backingStorage.setItem(VISITOR_ID_KEY, id);
    }
    return id;
  }

  function getSavedDriverName() {
    return sanitizeDriverName(backingStorage.getItem(DRIVER_NAME_KEY) || '');
  }

  function saveDriverName(name) {
    const clean = sanitizeDriverName(name);
    if (clean) backingStorage.setItem(DRIVER_NAME_KEY, clean);
    return clean;
  }

  function readLocalBoard() {
    try {
      const parsed = JSON.parse(backingStorage.getItem(LOCAL_BOARD_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeLocalBoard(list) {
    backingStorage.setItem(LOCAL_BOARD_KEY, JSON.stringify(list));
  }

  function upsertLocalEntry(driverName, cleanPayload) {
    const list = readLocalBoard();
    const key = driverName.toLowerCase();
    const idx = list.findIndex((item) => item.driver_key === key);
    let improved = false;
    if (idx === -1) {
      list.push({
        driver_key: key,
        driver_name: driverName,
        time_ms: cleanPayload.timeMs,
        max_speed_kmh: cleanPayload.maxSpeedKmh,
        avg_speed_kmh: cleanPayload.avgSpeedKmh,
        updated_at: new Date().toISOString(),
      });
      improved = true;
    } else if (cleanPayload.timeMs < list[idx].time_ms) {
      list[idx] = {
        ...list[idx],
        driver_name: driverName,
        time_ms: cleanPayload.timeMs,
        max_speed_kmh: cleanPayload.maxSpeedKmh,
        avg_speed_kmh: cleanPayload.avgSpeedKmh,
        updated_at: new Date().toISOString(),
      };
      improved = true;
    }
    list.sort((a, b) => a.time_ms - b.time_ms || a.updated_at.localeCompare(b.updated_at));
    writeLocalBoard(list);
    const rank = list.findIndex((item) => item.driver_key === key) + 1;
    const saved = list[rank - 1];
    return {
      driver_name: saved.driver_name,
      time_ms: saved.time_ms,
      max_speed_kmh: saved.max_speed_kmh,
      avg_speed_kmh: saved.avg_speed_kmh,
      rank,
      improved,
    };
  }

  async function rpc(fnName, body) {
    if (!fetchImpl) throw new Error('network_unavailable');
    const res = await fetchImpl(`${supabaseUrl}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(text || `HTTP ${res.status}`);
      err.status = res.status;
      err.body = text;
      throw err;
    }
    return res.json();
  }

  async function fetchLeaderboard(limit = 20) {
    try {
      const rows = await rpc('get_race_leaderboard', { p_limit: limit });
      const entries = Array.isArray(rows) ? rows : [];
      return { entries, source: 'cloud' };
    } catch (err) {
      const localList = readLocalBoard()
        .slice(0, limit)
        .map((item, idx) => ({
          rank: idx + 1,
          driver_name: item.driver_name,
          time_ms: item.time_ms,
          max_speed_kmh: item.max_speed_kmh,
          avg_speed_kmh: item.avg_speed_kmh ?? 0,
          updated_at: item.updated_at,
        }));
      const missingRpc = err?.status === 404 || /42883|PGRST202|Could not find/i.test(String(err?.body || err?.message));
      return {
        entries: localList,
        source: missingRpc ? 'local_setup_pending' : 'local_offline',
        error: err,
      };
    }
  }

  async function submitScore({ driverName, timeMs, maxSpeedKmh, avgSpeedKmh = 0 }) {
    const cleanName = sanitizeDriverName(driverName);
    if (!cleanName) throw new Error('Enter a driver nickname of 1–20 characters.');
    saveDriverName(cleanName);
    const clean = validateScorePayload({ timeMs, maxSpeedKmh, avgSpeedKmh });

    const localEntry = upsertLocalEntry(cleanName, clean);
    try {
      const rows = await rpc('submit_race_score', {
        p_driver_name: cleanName,
        p_time_ms: clean.timeMs,
        p_max_speed: clean.maxSpeedKmh,
        p_avg_speed: clean.avgSpeedKmh,
        p_visitor_id: getOrCreateVisitorId(),
      });
      const row = Array.isArray(rows) ? rows[0] : rows;
      return {
        source: 'cloud',
        driver_name: row?.driver_name ?? cleanName,
        best_time_ms: Number(row?.time_ms ?? localEntry.time_ms),
        max_speed_kmh: Number(row?.max_speed_kmh ?? localEntry.max_speed_kmh),
        avg_speed_kmh: Number(row?.avg_speed_kmh ?? localEntry.avg_speed_kmh),
        rank: Number(row?.rank ?? localEntry.rank),
        improved: Boolean(row?.improved ?? localEntry.improved),
      };
    } catch (err) {
      const missingRpc = err?.status === 404 || /42883|PGRST202|Could not find/i.test(String(err?.body || err?.message));
      return {
        source: missingRpc ? 'local_setup_pending' : 'local_offline',
        driver_name: localEntry.driver_name,
        best_time_ms: localEntry.time_ms,
        max_speed_kmh: localEntry.max_speed_kmh,
        avg_speed_kmh: localEntry.avg_speed_kmh,
        rank: localEntry.rank,
        improved: localEntry.improved,
        error: err,
      };
    }
  }

  return {
    getSavedDriverName,
    saveDriverName,
    fetchLeaderboard,
    submitScore,
  };
}
