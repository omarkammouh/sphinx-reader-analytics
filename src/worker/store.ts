import type { StoredEvent } from './types';

/** Raw events older than this many days are deleted by the daily job. */
export const RAW_RETENTION_DAYS = 90;
/** At most this many missed days are added up in one daily run. */
const MAX_CATCH_UP_DAYS = 5;

export function utcDay(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

export function addDays(day: string, delta: number): string {
  return utcDay(Date.parse(`${day}T00:00:00Z`) + delta * 86_400_000);
}

export async function insertEvents(db: D1Database, events: StoredEvent[], now = Date.now()): Promise<void> {
  const day = utcDay(now);
  const statement = db.prepare(
    `INSERT OR IGNORE INTO events (
       day, event_id, received_at, event_type, session_id, page_view_id, page_path,
       page_title, referrer_host, country, device_category, active_seconds, dwell_seconds
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
  );
  await db.batch(events.map((event, index) => statement.bind(
    day, event.event_id, now + index, event.type, event.session_id, event.page_view_id,
    event.page_path, event.page_title, event.referrer_host, event.country,
    event.device_category, event.active_seconds, event.dwell_seconds,
  )));
}

/**
 * Common table expressions that turn the raw events of the day in ?1 into one
 * row per page view (`pages`) and one row per visit (`sessions`).
 */
const DAY_CTES = `
  engagement AS (
    SELECT page_view_id, SUM(active_seconds) AS active_seconds, MAX(dwell_seconds) AS dwell_seconds
    FROM events WHERE day = ?1 AND event_type = 'engagement'
    GROUP BY page_view_id
  ),
  views AS (
    SELECT e.*,
      ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY received_at, event_id) AS first_rank,
      ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY received_at DESC, event_id DESC) AS last_rank
    FROM events e WHERE day = ?1 AND event_type = 'page_view'
  ),
  pages AS (
    SELECT v.session_id, v.page_path, v.page_title, v.country, v.device_category, v.referrer_host,
      COALESCE(g.active_seconds, 0) AS active_seconds,
      COALESCE(g.dwell_seconds, 0) AS dwell_seconds,
      v.first_rank, v.last_rank
    FROM views v LEFT JOIN engagement g ON g.page_view_id = v.page_view_id
  ),
  sessions AS (
    SELECT session_id,
      MIN(country) AS country,
      MIN(device_category) AS device_category,
      COALESCE(MIN(NULLIF(referrer_host, '')), '') AS referrer_host,
      COUNT(*) AS page_views,
      SUM(active_seconds) AS active_seconds,
      SUM(dwell_seconds) AS dwell_seconds,
      (COUNT(*) >= 2 OR SUM(active_seconds) >= 10) AS engaged
    FROM pages GROUP BY session_id
  )`;

/** Visit totals for the day in ?1, in the columns of daily_dimensions. */
const SESSION_DIMENSIONS = `
  SELECT ?1 AS day, country, device_category, referrer_host,
    COUNT(*) AS visits, SUM(page_views) AS page_views,
    SUM(active_seconds) AS active_seconds, SUM(dwell_seconds) AS dwell_seconds,
    SUM(engaged) AS engaged_sessions
  FROM sessions
  GROUP BY country, device_category, referrer_host`;

/** Page totals for the day in ?1, in the columns of daily_page_dimensions. */
const PAGE_DIMENSIONS = `
  SELECT ?1 AS day, p.page_path, MAX(p.page_title) AS page_title,
    p.country, p.device_category, p.referrer_host,
    COUNT(DISTINCT p.session_id) AS visits, COUNT(*) AS page_views,
    SUM(p.active_seconds) AS active_seconds, SUM(p.dwell_seconds) AS dwell_seconds,
    COUNT(DISTINCT CASE WHEN s.engaged THEN p.session_id END) AS engaged_sessions,
    SUM(p.first_rank = 1) AS entries, SUM(p.last_rank = 1) AS exits
  FROM pages p JOIN sessions s ON s.session_id = p.session_id
  GROUP BY p.page_path, p.country, p.device_category, p.referrer_host`;

/** Adds up one day of raw events into the daily tables (one transaction). */
export async function aggregateDay(db: D1Database, day: string, now = Date.now()): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM daily_dimensions WHERE day = ?1').bind(day),
    db.prepare(`INSERT INTO daily_dimensions (
        day, country, device_category, referrer_host, visits, page_views,
        active_seconds, dwell_seconds, engaged_sessions)
      WITH ${DAY_CTES} ${SESSION_DIMENSIONS}`).bind(day),
    db.prepare('DELETE FROM daily_page_dimensions WHERE day = ?1').bind(day),
    db.prepare(`INSERT INTO daily_page_dimensions (
        day, page_path, page_title, country, device_category, referrer_host, visits,
        page_views, active_seconds, dwell_seconds, engaged_sessions, entries, exits)
      WITH ${DAY_CTES} ${PAGE_DIMENSIONS}`).bind(day),
    db.prepare(`INSERT OR REPLACE INTO aggregated_days (day, aggregated_at, event_count)
      VALUES (?1, ?2, (SELECT COUNT(*) FROM events WHERE day = ?1))`).bind(day, now),
  ]);
}

/** Today's totals are added up again at most this often (dashboard loads). */
export const TODAY_REFRESH_MS = 15 * 60 * 1000;
/** A day with fewer events than this is brought up to date within a minute of new visits. */
export const SMALL_DAY_EVENTS = 2000;
const SMALL_REFRESH_MS = 60 * 1000;

/** End of a UTC day, in milliseconds. */
function dayEnd(day: string): number {
  return Date.parse(`${addDays(day, 1)}T00:00:00Z`);
}

/**
 * The daily job: add up yesterday, catch up on days that were missed or only
 * added up while still running, delete old raw events. Returns the days that
 * were added up.
 */
export async function runDailyJob(db: D1Database, now = Date.now()): Promise<string[]> {
  const today = utcDay(now);
  const yesterday = addDays(today, -1);
  const unfinished = await db.prepare(
    `SELECT DISTINCT e.day FROM events e
     LEFT JOIN aggregated_days a ON a.day = e.day
     WHERE e.day < ?1 AND (a.day IS NULL OR a.aggregated_at < unixepoch(e.day, '+1 day') * 1000)
     ORDER BY e.day LIMIT ?2`,
  ).bind(yesterday, MAX_CATCH_UP_DAYS).all<{ day: string }>();
  const days = [...unfinished.results.map((row) => row.day), yesterday];
  for (const day of days) await aggregateDay(db, day, now);
  // Never delete raw events of a day before its final totals are stored.
  await db.prepare(
    `DELETE FROM events WHERE day < ?1 AND day IN (
       SELECT day FROM aggregated_days WHERE aggregated_at >= unixepoch(day, '+1 day') * 1000)`,
  ).bind(addDays(today, -RAW_RETENTION_DAYS)).run();
  return days;
}

export interface ReportFilters {
  from: string;
  to: string;
  country: string;
  device: string;
}

interface Row { [key: string]: string | number | null }

/**
 * Builds the report for the dashboard from the daily tables only. Adding up
 * reads many rows, so it happens here at most once per 15 minutes for today,
 * and once for yesterday if the nightly job has not run yet. Reading the
 * daily tables is cheap.
 */
export async function buildReport(db: D1Database, filters: ReportFilters, now = Date.now()) {
  const today = utcDay(now);
  const yesterday = addDays(today, -1);
  const inRange = (day: string) => filters.from <= day && filters.to >= day;
  const lastRun = async (day: string) => {
    const row = await db.prepare('SELECT aggregated_at FROM aggregated_days WHERE day = ?1')
      .bind(day).first<{ aggregated_at: number }>();
    return row ? Number(row.aggregated_at) : 0;
  };
  if (inRange(yesterday) && (await lastRun(yesterday)) < dayEnd(yesterday)) {
    const any = await db.prepare('SELECT 1 FROM events WHERE day = ?1 LIMIT 1').bind(yesterday).first();
    if (any) await aggregateDay(db, yesterday, now);
  }
  if (inRange(today)) {
    const run = await db.prepare('SELECT aggregated_at, event_count FROM aggregated_days WHERE day = ?1')
      .bind(today).first<{ aggregated_at: number; event_count: number }>();
    const last = run ? Number(run.aggregated_at) : 0;
    let refresh = last < now - TODAY_REFRESH_MS;
    // Small books: add up again as soon as new events arrived (at most once a
    // minute). Counting today's events reads one row per event, which is cheap
    // while the day is small.
    if (!refresh && run && Number(run.event_count) < SMALL_DAY_EVENTS && last < now - SMALL_REFRESH_MS) {
      const count = await db.prepare('SELECT COUNT(*) AS n FROM events WHERE day = ?1').bind(today).first<{ n: number }>();
      refresh = Number(count?.n ?? 0) !== Number(run.event_count);
    }
    if (refresh) await aggregateDay(db, today, now);
  }
  const updated = inRange(today) ? await lastRun(today) : null;

  const withClause = `WITH
    sd AS (SELECT * FROM daily_dimensions WHERE day BETWEEN ?1 AND ?2),
    pd AS (SELECT * FROM daily_page_dimensions WHERE day BETWEEN ?1 AND ?2)`;
  const where = `WHERE (?3 = '' OR country = ?3) AND (?4 = '' OR device_category = ?4)`;
  const args = [filters.from, filters.to, filters.country, filters.device];
  // SQLite expects exactly as many values as the highest ?N in the statement.
  const query = (sql: string) => {
    const text = `${withClause} ${sql}`;
    const highest = Math.max(...[...text.matchAll(/\?(\d+)/g)].map((match) => Number(match[1])));
    return db.prepare(text).bind(...args.slice(0, highest));
  };

  const results = await db.batch<Row>([
    query(`SELECT COALESCE(SUM(visits), 0) AS visits, COALESCE(SUM(page_views), 0) AS page_views,
      COALESCE(SUM(engaged_sessions), 0) AS engaged_sessions,
      COALESCE(SUM(active_seconds), 0) AS active_seconds FROM sd ${where}`),
    query(`SELECT day, SUM(visits) AS visits, SUM(page_views) AS page_views,
      SUM(active_seconds) AS active_seconds FROM sd ${where} GROUP BY day ORDER BY day`),
    query(`SELECT page_path, MAX(page_title) AS page_title, SUM(page_views) AS page_views,
      SUM(visits) AS visits, SUM(entries) AS entries, SUM(active_seconds) AS active_seconds
      FROM pd ${where} GROUP BY page_path ORDER BY page_views DESC, page_path LIMIT 200`),
    query(`SELECT country AS name, SUM(visits) AS visits, SUM(page_views) AS page_views
      FROM sd ${where} GROUP BY country ORDER BY visits DESC, name`),
    query(`SELECT device_category AS name, SUM(visits) AS visits, SUM(page_views) AS page_views
      FROM sd ${where} GROUP BY device_category ORDER BY visits DESC, name`),
    query(`SELECT referrer_host AS name, SUM(visits) AS visits, SUM(page_views) AS page_views
      FROM sd ${where} GROUP BY referrer_host ORDER BY visits DESC, name LIMIT 50`),
    query(`SELECT DISTINCT country AS name FROM sd ORDER BY name`),
    query(`SELECT DISTINCT device_category AS name FROM sd ORDER BY name`),
  ]);
  const [totals, byDay, pages, countries, devices, referrers, countryOptions, deviceOptions] =
    results.map((result) => result.results);
  return {
    filters,
    today,
    today_updated_at: updated ? new Date(updated).toISOString() : null,
    totals: totals[0],
    by_day: byDay,
    pages,
    countries,
    devices,
    referrers,
    options: {
      countries: countryOptions.map((row) => row.name),
      devices: deviceOptions.map((row) => row.name),
    },
  };
}
