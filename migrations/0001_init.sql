-- Raw events. Kept for 90 days, then deleted by the daily job.
-- WITHOUT ROWID with (day, event_id) as the key: each insert writes one row,
-- and the rows of one day sit together, so reading one day is cheap.
CREATE TABLE IF NOT EXISTS events (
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
) WITHOUT ROWID;

-- Daily totals per visit (session). Kept for good.
CREATE TABLE IF NOT EXISTS daily_dimensions (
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
) WITHOUT ROWID;

-- Daily totals per page. Kept for good.
CREATE TABLE IF NOT EXISTS daily_page_dimensions (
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
) WITHOUT ROWID;

-- One row per day that has been added up.
CREATE TABLE IF NOT EXISTS aggregated_days (
  day TEXT PRIMARY KEY,
  aggregated_at INTEGER NOT NULL,
  event_count INTEGER NOT NULL
) WITHOUT ROWID;
