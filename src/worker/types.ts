export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Database;
  RATE_LIMITER?: RateLimiter;
  /** One or more book addresses, separated by commas. */
  BOOK_URL?: string;
  DASHBOARD_PASSWORD?: string;
  /** "1": the dashboard is open to everyone (used for the public demo book). */
  PUBLIC_DASHBOARD?: string;
  /** A password shown on the sign-in page, for a public demo; it opens the dashboard but never the settings. */
  DEMO_PASSWORD?: string;
  /** A note shown at the top of the dashboard, for example that a demo holds sample data. */
  DASHBOARD_NOTICE?: string;
}

export type EventType = 'page_view' | 'engagement';
export type DeviceCategory = 'desktop' | 'tablet' | 'mobile' | 'unknown';

export interface StoredEvent {
  event_id: string;
  type: EventType;
  session_id: string;
  page_view_id: string;
  page_path: string;
  page_title: string;
  referrer_host: string;
  active_seconds: number;
  dwell_seconds: number;
  country: string;
  device_category: DeviceCategory;
}

/** A book address split into the origin and the path prefix that are allowed. */
export interface BookSite {
  origin: string;
  pathPrefix: string;
}
