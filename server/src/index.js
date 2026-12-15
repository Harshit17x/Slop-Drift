// Slop Drift backend: one Worker.
//   /parties/room/<modeId>   WebSocket upgrade into the Room Durable Object for that event (Room.js);
//                            modeId is a track key (src/meta/trackKey.js), e.g. 'sprint' or 'mussoorie.sprint',
//                            or a private party room 'party.<CODE>' (src/net/party.js)
//   /api/*                   REST (Hono): register, score, top, ghost, online
//
// Free-tier budget (100k requests/day for Workers + Durable Objects together) drives the design:
// leaderboard and presence reads are cached (edge Cache API + per-isolate memory), realtime traffic
// is WebSocket messages into a hibernating DO (billed 20:1), and nothing here polls.

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { routePartykitRequest } from 'partyserver';
import { Room } from './Room.js';
import { validateLoaner } from './loaner.js';
import { weeklyEvent, WEEK } from '../../src/net/loanerRules.js';
import {
  PRIMARY_ROOMS, RANKED_MODES, ROOM_MODES, SUBMIT_INTERVAL_MS, isPartyRoom, isValidPlayerId, limitsFor, originAllowed,
  displayName, parseEventBatch, parseJoinParams, plausibleLevel, signToken, validateSubmission, verifyToken, weekKey,
} from './validate.js';

export { Room };

const TOP_TTL = 30;
const ONLINE_TTL = 60;
const GHOST_TTL = 60;
const MAX_BODY = 100_000;

/** Ephemeral set of rooms with recent connection activity, avoiding waking up empty rooms. */
const activeRooms = new Set(PRIMARY_ROOMS);

const app = new Hono();

app.use('/api/*', cors({
  origin: (origin, c) => (originAllowed(origin, c.env.ALLOWED_ORIGINS) ? origin : null),
  allowMethods: ['GET', 'POST', 'OPTIONS'],
  allowHeaders: ['Content-Type'],
  maxAge: 86400,
}));

// Browsers always send Origin on cross-site POSTs: refuse ones from elsewhere outright.
app.use('/api/*', async (c, next) => {
  const origin = c.req.header('Origin');
  if (c.req.method === 'POST' && origin && !originAllowed(origin, c.env.ALLOWED_ORIGINS)) {
    return c.json({ accepted: false, reason: 'origin-not-allowed' }, 403);
  }
  return next();
});

// ------------------------------------------------------------------ caching helpers

/** Per-isolate memory cache; the Cache API is a no-op on *.workers.dev, so this does most of the work there. */
const memory = new Map();

async function cached(c, key, ttl, produce) {
  const now = Date.now();
  const hit = memory.get(key);
  if (hit && hit.expires > now) return respondJson(hit.body, ttl);

  const cacheKey = new Request(`https://cache.slop-drift.internal/${key}`);
  const edge = typeof caches !== 'undefined' ? caches.default : null;
  if (edge) {
    const response = await edge.match(cacheKey).catch(() => null);
    if (response) {
      const body = await response.text();
      memory.set(key, { body, expires: now + ttl * 1000 });
      return respondJson(body, ttl);
    }
  }
  const data = await produce();
  const body = JSON.stringify(data);
  memory.set(key, { body, expires: now + ttl * 1000 });
  if (memory.size > 500) memory.delete(memory.keys().next().value);
  if (edge) {
    const store = new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${ttl}` } });
    c.executionCtx?.waitUntil?.(edge.put(cacheKey, store).catch(() => {}));
  }
  return respondJson(body, ttl);
}

async function invalidate(c, keys) {
  const edge = typeof caches !== 'undefined' ? caches.default : null;
  for (const key of keys) {
    memory.delete(key);
    if (edge) c.executionCtx?.waitUntil?.(edge.delete(new Request(`https://cache.slop-drift.internal/${key}`)).catch(() => {}));
  }
}

function respondJson(body, ttl) {
  return new Response(body, {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${ttl}` },
  });
}

async function readJson(c) {
  const length = Number(c.req.header('Content-Length') || 0);
  if (length > MAX_BODY) return null;
  const text = await c.req.text();
  if (text.length > MAX_BODY) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function secretOf(c) {
  const secret = c.env.TOKEN_SECRET;
  if (!secret || secret.length < 16) throw new Error('TOKEN_SECRET missing or shorter than 16 characters');
  return secret;
}

// ------------------------------------------------------------------ routes

app.get('/api/health', (c) => c.json({ ok: true, modes: ROOM_MODES }));

/**
 * POST {playerId, name} -> {token}. The first registration of a player id claims it; afterwards only
 * the holder of the token can submit under that id (409 for a second claim).
 */
app.post('/api/register', async (c) => {
  // 5 registrations a minute per IP: enough for a household, too few to farm player ids.
  const ip = c.req.header('CF-Connecting-IP') || 'unknown';
  if (c.env.REGISTER_LIMITER && !(await c.env.REGISTER_LIMITER.limit({ key: ip })).success) {
    return c.json({ reason: 'rate-limited' }, 429);
  }
  const body = await readJson(c);
  if (!body || !isValidPlayerId(body.playerId)) return c.json({ reason: 'bad-player' }, 400);
  const name = displayName(body.name, body.playerId) || 'Driver';
  const result = await c.env.DB.prepare('INSERT INTO players (id, name, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO NOTHING')
    .bind(body.playerId, name, Date.now()).run();
  if (!result.meta?.changes) return c.json({ reason: 'already-registered' }, 409);
  return c.json({ token: await signToken(secretOf(c), body.playerId) });
});

// The server clock owns the rotation. Loaner submissions never update ordinary records.
app.get('/api/loaner', async c => {
  const event = weeklyEvent();
  if (c.req.query('key') !== event.key) return c.json({ reason: 'wrong-event' }, 409);
  const player = c.req.query('player');
  const live = 'event = ?1 AND player_id NOT IN (SELECT player_id FROM bans)';
  if (player != null) {
    if (!isValidPlayerId(player)) return c.json({ reason: 'bad-player' }, 400);
    const row = await c.env.DB.prepare(`SELECT ghost FROM loaner_scores WHERE ${live} AND player_id = ?2`)
      .bind(event.key, player).first();
    return row ? c.json({ key: event.key, ghost: row.ghost }) : c.json({ reason: 'missing-replay' }, 404);
  }
  const { results } = await c.env.DB.prepare(`SELECT player_id AS playerId, name, level, value, at
    FROM loaner_scores WHERE ${live} ORDER BY value, at, player_id LIMIT 50`).bind(event.key).all();
  return c.json({ key: event.key, entries: results.map(({value, ...row}) =>
    ({ ...row, [event.kind]: Math.abs(value), hasGhost: true })) });
});

app.post('/api/loaner', async c => {
  const body = await readJson(c);
  if (!isValidPlayerId(body?.playerId) || !await verifyToken(secretOf(c), body.playerId, body.token)) {
    return c.json({ accepted: false, reason: 'bad-token' }, 401);
  }
  if (c.env.EVENT_LIMITER && !(await c.env.EVENT_LIMITER.limit({ key: 'loaner:' + body.playerId })).success) {
    return c.json({ accepted: false, reason: 'rate-limited' }, 429);
  }
  const now = Date.now();
  const checked = validateLoaner(body, now);
  if (!checked.ok) return c.json({ accepted: false, reason: checked.reason }, 400);
  const { event, entry, sort } = checked;
  const db = c.env.DB;
  const player = await db.prepare('SELECT created_at FROM players WHERE id = ?1').bind(entry.playerId).first();
  if (!player) return c.json({ accepted: false, reason: 'unregistered' }, 401);
  const level = plausibleLevel(entry.level, player.created_at, now);
  const [saved, position] = await db.batch([
    db.prepare(`INSERT INTO loaner_scores (event, player_id, name, level, value, at, ghost)
      VALUES (?1,?2,?3,?4,?5,?6,?7)
      ON CONFLICT(event, player_id) DO UPDATE SET name=excluded.name, level=excluded.level,
        value=excluded.value, at=excluded.at, ghost=excluded.ghost
      WHERE excluded.value < loaner_scores.value`)
      .bind(event.key, entry.playerId, entry.name, level, sort, now, entry.ghost),
    db.prepare(`SELECT 1 + COUNT(*) AS rank FROM loaner_scores x JOIN loaner_scores me ON x.event = me.event
      WHERE me.event = ?1 AND me.player_id = ?2 AND x.player_id NOT IN (SELECT player_id FROM bans)
      AND (x.value,x.at,x.player_id) < (me.value,me.at,me.player_id)`).bind(event.key, entry.playerId),
    db.prepare('DELETE FROM loaner_scores WHERE at < ?1').bind(now - 2 * WEEK),
  ]);
  return c.json({ accepted: true, key: event.key, improved: !!saved.meta.changes, rank: position.results[0].rank });
});

/** POST {modeId, playerId, token, name, level, time|score, ghost} -> {accepted, improved, rank, reason}. */
app.post('/api/score', async (c) => {
  const body = await readJson(c);
  const checked = validateSubmission(body);
  if (!checked.ok) return c.json({ accepted: false, rank: null, reason: checked.reason }, 400);
  const entry = checked.entry;
  if (!(await verifyToken(secretOf(c), entry.playerId, body.token))) {
    return c.json({ accepted: false, rank: null, reason: 'bad-token' }, 401);
  }

  const now = Date.now();
  // Read the stored name first (one row by key) so the board-wide rename below runs only on an actual rename.
  const previous = await c.env.DB.prepare('SELECT name FROM players WHERE id = ?1').bind(entry.playerId).first();
  const gate = await c.env.DB.prepare('UPDATE players SET last_submit_at = ?1, name = ?2 WHERE id = ?3 AND last_submit_at <= ?4 RETURNING created_at')
    .bind(now, entry.name, entry.playerId, now - SUBMIT_INTERVAL_MS).all();
  const player = gate.results?.[0];
  if (!player) {
    const known = await c.env.DB.prepare('SELECT 1 FROM players WHERE id = ?1').bind(entry.playerId).first();
    return known
      ? c.json({ accepted: false, rank: null, reason: 'rate-limited' }, 429)
      : c.json({ accepted: false, rank: null, reason: 'unregistered' }, 401);
  }

  // Levels come from the client: show no more than an account this old could have earned.
  entry.level = plausibleLevel(entry.level, player.created_at, now);
  const timed = limitsFor(entry.modeId).kind === 'time';
  const upsert = timed
    ? `INSERT INTO scores (mode, player_id, name, level, time, score, ghost, at) VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6, ?7)
       ON CONFLICT(mode, player_id) DO UPDATE SET name = excluded.name, level = excluded.level, time = excluded.time,
         ghost = excluded.ghost, at = excluded.at WHERE excluded.time < scores.time`
    : `INSERT INTO scores (mode, player_id, name, level, time, score, ghost, at) VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6, ?7)
       ON CONFLICT(mode, player_id) DO UPDATE SET name = excluded.name, level = excluded.level, score = excluded.score,
         ghost = COALESCE(excluded.ghost, scores.ghost), at = excluded.at WHERE excluded.score > scores.score`;
  const rank = timed
    ? 'SELECT COUNT(*) + 1 AS rank, (SELECT time FROM scores WHERE mode = ?1 AND player_id = ?2) AS best FROM scores WHERE mode = ?1 AND time < (SELECT time FROM scores WHERE mode = ?1 AND player_id = ?2)'
    : 'SELECT COUNT(*) + 1 AS rank, (SELECT score FROM scores WHERE mode = ?1 AND player_id = ?2) AS best FROM scores WHERE mode = ?1 AND score > (SELECT score FROM scores WHERE mode = ?1 AND player_id = ?2)';
  // The weekly board keeps this week's best per player, so a run that is not an all-time best can still count.
  const week = weekKey(now);
  const weekly = timed
    ? `INSERT INTO weekly_scores (week, mode, player_id, name, level, time, score, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7)
       ON CONFLICT(week, mode, player_id) DO UPDATE SET name = excluded.name, level = excluded.level, time = excluded.time,
         at = excluded.at WHERE excluded.time < weekly_scores.time`
    : `INSERT INTO weekly_scores (week, mode, player_id, name, level, time, score, at) VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6, ?7)
       ON CONFLICT(week, mode, player_id) DO UPDATE SET name = excluded.name, level = excluded.level, score = excluded.score,
         at = excluded.at WHERE excluded.score > weekly_scores.score`;
  const statements = [
    c.env.DB.prepare(upsert).bind(entry.modeId, entry.playerId, entry.name, entry.level, timed ? entry.time : entry.score, entry.ghost, now),
    c.env.DB.prepare(rank).bind(entry.modeId, entry.playerId),
    c.env.DB.prepare(weekly).bind(week, entry.modeId, entry.playerId, entry.name, entry.level, timed ? entry.time : entry.score, now),
  ];
  // A renamed driver shows the new name on every board at once, not only after beating a best.
  if (previous && previous.name !== entry.name) {
    statements.push(
      c.env.DB.prepare('UPDATE scores SET name = ?1 WHERE player_id = ?2').bind(entry.name, entry.playerId),
      c.env.DB.prepare('UPDATE weekly_scores SET name = ?1 WHERE player_id = ?2').bind(entry.name, entry.playerId),
    );
  }
  // ~1 submission in 100 drops weeks older than eight; the primary key's week prefix makes it an index walk.
  if (Math.random() < 0.01) statements.push(c.env.DB.prepare('DELETE FROM weekly_scores WHERE week < ?1').bind(weekKey(now - 56 * 86_400_000)));
  const [written, ranked, weeklyWritten] = await c.env.DB.batch(statements);
  const improved = Boolean(written.meta?.changes);
  const row = ranked.results?.[0] || {};
  const keys = [];
  if (improved) keys.push(...topKeys(entry.modeId), `ghost/${entry.modeId}/${entry.playerId}`);
  if (weeklyWritten.meta?.changes) keys.push(...topKeys(entry.modeId, week));
  if (keys.length) await invalidate(c, keys);
  return c.json({ accepted: true, improved, rank: row.rank ?? null, best: row.best ?? null, reason: improved ? null : 'not-a-personal-best' });
});

const TOP_LIMITS = [10, 25, 50, 100];
function topKeys(modeId, week = null) {
  return TOP_LIMITS.map((limit) => (week ? `top/${modeId}/${limit}/week/${week}` : `top/${modeId}/${limit}`));
}

/**
 * GET ?mode=X&limit=50[&window=week] -> {mode, kind, window, entries:[{rank, playerId, name, level, time, score, hasGhost, at}]}.
 * window=week: this week's bests (resets Monday 00:00 UTC); those entries carry no ghost.
 */
app.get('/api/top', async (c) => {
  const modeId = c.req.query('mode');
  const limits = limitsFor(modeId);
  if (!limits) return c.json({ reason: 'unknown-mode' }, 400);
  const asked = Number(c.req.query('limit')) || 50;
  const limit = TOP_LIMITS.find((value) => value >= asked) || 100;
  if (c.req.query('window') === 'week') {
    const week = weekKey();
    return cached(c, `top/${modeId}/${limit}/week/${week}`, TOP_TTL, async () => {
      const order = limits.kind === 'time' ? 'time ASC' : 'score DESC';
      const { results } = await c.env.DB.prepare(
        `SELECT player_id, name, level, time, score, at FROM weekly_scores
         WHERE week = ?1 AND mode = ?2 AND ${limits.kind === 'time' ? 'time' : 'score'} IS NOT NULL
           AND player_id NOT IN (SELECT player_id FROM bans) ORDER BY ${order}, at ASC LIMIT ?3`,
      ).bind(week, modeId, limit).all();
      return {
        mode: modeId,
        kind: limits.kind,
        window: 'week',
        week,
        entries: (results || []).map((row, index) => ({
          rank: index + 1, playerId: row.player_id, name: row.name, level: row.level, time: row.time, score: row.score, hasGhost: false, at: row.at,
        })),
      };
    });
  }
  return cached(c, `top/${modeId}/${limit}`, TOP_TTL, async () => {
    const order = limits.kind === 'time' ? 'time ASC' : 'score DESC';
    const { results } = await c.env.DB.prepare(
      `SELECT player_id, name, level, time, score, ghost IS NOT NULL AS has_ghost, at FROM scores
       WHERE mode = ?1 AND ${limits.kind === 'time' ? 'time' : 'score'} IS NOT NULL
         AND player_id NOT IN (SELECT player_id FROM bans) ORDER BY ${order}, at ASC LIMIT ?2`,
    ).bind(modeId, limit).all();
    return {
      mode: modeId,
      kind: limits.kind,
      entries: (results || []).map((row, index) => ({
        rank: index + 1,
        playerId: row.player_id,
        name: row.name,
        level: row.level,
        time: row.time,
        score: row.score,
        hasGhost: Boolean(row.has_ghost),
        at: row.at,
      })),
    };
  });
});

/** GET ?mode=X&player=Y -> {ghost} (null when there is none). */
app.get('/api/ghost', async (c) => {
  const modeId = c.req.query('mode');
  const playerId = c.req.query('player');
  if (!RANKED_MODES.includes(modeId) || !isValidPlayerId(playerId)) return c.json({ reason: 'bad-request' }, 400);
  return cached(c, `ghost/${modeId}/${playerId}`, GHOST_TTL, async () => {
    const row = await c.env.DB.prepare('SELECT ghost FROM scores WHERE mode = ?1 AND player_id = ?2 AND player_id NOT IN (SELECT player_id FROM bans)').bind(modeId, playerId).first();
    return { ghost: row?.ghost ?? null };
  });
});

const EVENT_RETENTION_MS = 90 * 86_400_000;

/**
 * POST {client, session, build, dropped, events:[{name, ts, t, run?, ...props}]} -> 204.
 * Sent as text/plain by navigator.sendBeacon (src/net/telemetry.js); stored in the D1 events table.
 */
app.post('/api/event', async (c) => {
  // Beacons carry no token, so the per-IP limit is what stops a script flooding the table.
  const ip = c.req.header('CF-Connecting-IP') || 'unknown';
  if (c.env.EVENT_LIMITER && !(await c.env.EVENT_LIMITER.limit({ key: ip })).success) {
    return c.json({ reason: 'rate-limited' }, 429);
  }
  const batch = parseEventBatch(await readJson(c));
  if (!batch) return c.json({ reason: 'bad-event' }, 400);
  if (!batch.rows.length) return c.body(null, 204);

  const country = typeof c.req.raw.cf?.country === 'string' ? c.req.raw.cf.country.slice(0, 2) : null;
  const ua = (c.req.header('User-Agent') || '').slice(0, 200);
  const insert = c.env.DB.prepare(
    'INSERT INTO events (at, name, client, session, run, build, country, ua, props) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)',
  );
  const statements = batch.rows.map((r) => insert.bind(r.at, r.name, r.client, r.session, r.run, r.build, country, r.name === 'session' ? ua : null, r.props));
  // ~1 in 200 batches prunes old rows: no cron needed, and the delete walks the events_by_at index.
  if (Math.random() < 0.005) statements.push(c.env.DB.prepare('DELETE FROM events WHERE at < ?1').bind(Date.now() - EVENT_RETENTION_MS));
  c.executionCtx.waitUntil(c.env.DB.batch(statements).catch((error) => console.error('event insert failed', error)));

  // Crashes also go to Workers Logs, so `npx wrangler tail` shows them live.
  for (const r of batch.rows) if (r.name === 'error' || r.name === 'boot_failed') console.warn(JSON.stringify({ clientError: true, build: r.build, country, props: r.props }));
  return c.body(null, 204);
});

/** GET -> {total, rooms:{modeId:count}}; asks active lobby rooms, cached 60 s. */
app.get('/api/online', (c) => cached(c, 'online', ONLINE_TTL, async () => {
  const rooms = Object.fromEntries(ROOM_MODES.map((modeId) => [modeId, 0]));
  const targets = new Set(PRIMARY_ROOMS);
  for (const name of activeRooms) {
    if (ROOM_MODES.includes(name)) targets.add(name);
  }

  const counts = await Promise.all([...targets].map(async (modeId) => {
    try {
      const stub = c.env.Room.get(c.env.Room.idFromName(modeId));
      const response = await stub.fetch(new Request(`https://room.internal/parties/room/${modeId}`, { headers: { 'x-partykit-room': modeId } }));
      const data = await response.json();
      const count = Number(data.count) || 0;
      if (count === 0 && !PRIMARY_ROOMS.includes(modeId)) {
        activeRooms.delete(modeId);
      }
      return [modeId, count];
    } catch {
      return [modeId, 0];
    }
  }));

  for (const [modeId, count] of counts) {
    rooms[modeId] = count;
  }
  const total = counts.reduce((sum, [, count]) => sum + count, 0);
  return { total, rooms };
}));

app.onError((error, c) => {
  console.error(error);
  return c.json({ accepted: false, reason: 'server-error' }, 500);
});

app.notFound((c) => c.json({ reason: 'not-found' }, 404));

// ------------------------------------------------------------------ entry

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/parties/')) {
      const routed = await routePartykitRequest(request, env, {
        onBeforeConnect: async (req, lobby) => {
          const origin = req.headers.get('Origin');
          if (!originAllowed(origin, env.ALLOWED_ORIGINS)) return new Response('origin not allowed', { status: 403 });
          if (lobby.className !== 'Room' || !(ROOM_MODES.includes(lobby.name) || isPartyRoom(lobby.name))) return new Response('unknown room', { status: 404 });
          const params = parseJoinParams(new URL(req.url).searchParams);
          if (!params) return new Response('bad join parameters', { status: 400 });
          if (!(await verifyToken(env.TOKEN_SECRET, params.playerId, params.token))) return new Response('bad token', { status: 401 });
          if (ROOM_MODES.includes(lobby.name)) activeRooms.add(lobby.name);
          return undefined;
        },
        // Plain HTTP into rooms is internal only (presence counts go through /api/online).
        onBeforeRequest: () => new Response('not found', { status: 404 }),
      });
      return routed || new Response('not found', { status: 404 });
    }
    return app.fetch(request, env, ctx);
  },
};
