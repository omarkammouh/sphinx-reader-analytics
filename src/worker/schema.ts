/**
 * The database tables, created on first use. This keeps the Worker working
 * when Cloudflare deploys it with plain `npx wrangler deploy`, which does not
 * apply the files in migrations/. Keep both in step.
 */
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS events (
  day TEXT NOT NULL,
  event_id TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('page_view', 'engagement')),
  session_id TEXT NOT NULL,
  page_view_id TEXT NOT NULL,
  page_path TEXT NOT NULL,
  page_title TEXT NOT NULL DEFAULT '',
  referrer_host TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL,
  device_category TEXT NOT NULL,
  active_seconds INTEGER NOT NULL DEFAULT 0,
  dwell_seconds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, event_id)
) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS daily_dimensions (
  day TEXT NOT NULL,
  country TEXT NOT NULL,
  device_category TEXT NOT NULL,
  referrer_host TEXT NOT NULL,
  visits INTEGER NOT NULL,
  page_views INTEGER NOT NULL,
  active_seconds INTEGER NOT NULL,
  dwell_seconds INTEGER NOT NULL,
  engaged_sessions INTEGER NOT NULL,
  PRIMARY KEY (day, country, device_category, referrer_host)
) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS daily_page_dimensions (
  day TEXT NOT NULL,
  page_path TEXT NOT NULL,
  page_title TEXT NOT NULL,
  country TEXT NOT NULL,
  device_category TEXT NOT NULL,
  referrer_host TEXT NOT NULL,
  visits INTEGER NOT NULL,
  page_views INTEGER NOT NULL,
  active_seconds INTEGER NOT NULL,
  dwell_seconds INTEGER NOT NULL,
  engaged_sessions INTEGER NOT NULL,
  entries INTEGER NOT NULL,
  exits INTEGER NOT NULL,
  PRIMARY KEY (day, page_path, country, device_category, referrer_host)
) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS aggregated_days (
  day TEXT PRIMARY KEY,
  aggregated_at INTEGER NOT NULL,
  event_count INTEGER NOT NULL
) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID`,
];

let ready: Promise<void> | null = null;

export function ensureSchema(db: D1Database): Promise<void> {
  if (!ready) {
    ready = db.batch(STATEMENTS.map((sql) => db.prepare(sql))).then(() => undefined);
    ready.catch(() => { ready = null; });
  }
  return ready;
}

export function resetSchemaCache(): void {
  ready = null;
}
