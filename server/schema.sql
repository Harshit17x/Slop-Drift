-- Slop Drift D1 schema. Idempotent: safe to run again.
--   local:  npx wrangler d1 execute slop-drift --local  --file=schema.sql
--   remote: npx wrangler d1 execute slop-drift --remote --file=schema.sql

-- One row per player id that has claimed a token. last_submit_at enforces 1 submission / 10 s.
CREATE TABLE IF NOT EXISTS players (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  created_at     INTEGER NOT NULL,
  last_submit_at INTEGER NOT NULL DEFAULT 0
);

-- Each player's best run per event. time for timed events (seconds, lower is better), score for drift.
-- ghost is the base64 replay from src/ghost/ghostCodec.js (<= 64 KiB), only for the best run.
CREATE TABLE IF NOT EXISTS scores (
  mode      TEXT NOT NULL,
  player_id TEXT NOT NULL,
  name      TEXT NOT NULL,
  level     INTEGER NOT NULL DEFAULT 1,
  time      REAL,
  score     REAL,
  ghost     TEXT,
  at        INTEGER NOT NULL,
  PRIMARY KEY (mode, player_id)
);

-- Leaderboard reads walk these indexes, so a top-50 read costs ~50 rows, not the whole table.
CREATE INDEX IF NOT EXISTS scores_by_time  ON scores (mode, time);
CREATE INDEX IF NOT EXISTS scores_by_score ON scores (mode, score DESC);

-- This week's best run per player and event (week = the Monday it started, UTC, 'YYYY-MM-DD'). No ghosts here:
-- the all-time table keeps those. Weeks older than eight are pruned by the Worker.
CREATE TABLE IF NOT EXISTS weekly_scores (
  week      TEXT NOT NULL,
  mode      TEXT NOT NULL,
  player_id TEXT NOT NULL,
  name      TEXT NOT NULL,
  level     INTEGER NOT NULL DEFAULT 1,
  time      REAL,
  score     REAL,
  at        INTEGER NOT NULL,
  PRIMARY KEY (week, mode, player_id)
);
CREATE INDEX IF NOT EXISTS weekly_by_time  ON weekly_scores (week, mode, time);
CREATE INDEX IF NOT EXISTS weekly_by_score ON weekly_scores (week, mode, score DESC);

-- Weekly stock events are independent of both normal boards. Lower sort key wins.
CREATE TABLE IF NOT EXISTS loaner_scores (
  event TEXT NOT NULL,
  player_id TEXT NOT NULL,
  name TEXT NOT NULL,
  level INTEGER NOT NULL,
  value REAL NOT NULL,
  at INTEGER NOT NULL,
  ghost TEXT NOT NULL,
  PRIMARY KEY (event, player_id)
);
CREATE INDEX IF NOT EXISTS loaner_rank ON loaner_scores (event, value, at, player_id);
CREATE INDEX IF NOT EXISTS loaner_expiry ON loaner_scores (at);

-- Shadow bans: a banned player's runs still save and rank for them, but never show on /api/top or as a
-- downloadable ghost, so a cheater gets no signal to start over under a new id. Managed by scripts/admin.mjs.
CREATE TABLE IF NOT EXISTS bans (
  player_id TEXT PRIMARY KEY,
  reason    TEXT,
  at        INTEGER NOT NULL
);

-- Funnel telemetry from src/net/telemetry.js (POST /api/event). at = client wall clock (ms, sanity-checked).
-- client = per-browser random id, session = per-tab random id, run = per-race random id. No IPs are stored;
-- country comes from Cloudflare, ua is kept on 'session' rows only. Rows older than 90 days are pruned by the Worker.
-- Query it with: npm run funnel (queries/funnel.sql).
CREATE TABLE IF NOT EXISTS events (
  at      INTEGER NOT NULL,
  name    TEXT NOT NULL,
  client  TEXT,
  session TEXT NOT NULL,
  run     TEXT,
  build   TEXT NOT NULL,
  country TEXT,
  ua      TEXT,
  props   TEXT
);
-- One index only: D1 bills every index write as a row written.
CREATE INDEX IF NOT EXISTS events_by_at ON events (at);
