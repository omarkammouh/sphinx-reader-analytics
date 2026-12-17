import type { BookSite, DeviceCategory, StoredEvent } from './types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COUNTRY_RE = /^[A-Z]{2}$/;
const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export class ValidationError extends Error {}

/**
 * Reads BOOK_URL ("https://host/path/, https://other/") into origins and path
 * prefixes. Addresses that are not valid http(s) URLs are skipped.
 */
export function parseBookUrls(value: string | undefined): BookSite[] {
  const sites: BookSite[] = [];
  for (const raw of (value || '').split(',')) {
    const text = raw.trim();
    if (!text) continue;
    let url: URL;
    try { url = new URL(text); } catch { continue; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
    let pathPrefix = url.pathname || '/';
    // "/my-book" and "/my-book/" both mean the folder /my-book/.
    if (!pathPrefix.endsWith('/') && !/\.[a-z0-9]+$/i.test(pathPrefix)) pathPrefix += '/';
    if (/\.[a-z0-9]+$/i.test(pathPrefix)) pathPrefix = pathPrefix.replace(/[^/]*$/, '');
    sites.push({ origin: url.origin, pathPrefix });
  }
  return sites;
}

function stringValue(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > max) {
    throw new ValidationError('Invalid string field');
  }
  return value;
}

function boundedInteger(value: unknown, max: number): number {
  if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > max) {
    throw new ValidationError('Invalid duration');
  }
  return Number(value);
}

export function deriveDevice(userAgent: string): DeviceCategory {
  const ua = userAgent.toLowerCase();
  if (!ua) return 'unknown';
  if (/ipad|tablet|kindle|silk|playbook/.test(ua) || (/android/.test(ua) && !/mobile/.test(ua))) {
    return 'tablet';
  }
  if (/mobile|iphone|ipod|android|windows phone/.test(ua)) return 'mobile';
  return 'desktop';
}

export function isLikelyBot(userAgent: string): boolean {
  return /bot\b|crawler|spider|slurp|headless|lighthouse|facebookexternalhit|preview/i.test(userAgent);
}

export function normaliseCountry(value: unknown): string {
  const country = typeof value === 'string' ? value.toUpperCase() : '';
  return COUNTRY_RE.test(country) ? country : 'ZZ';
}

export function validateEvent(
  input: unknown,
  pathPrefixes: string[],
  country: string,
  device: DeviceCategory,
): StoredEvent {
  if (!input || typeof input !== 'object') throw new ValidationError('Event must be an object');
  const raw = input as Record<string, unknown>;
  const eventId = stringValue(raw.event_id, 36);
  const sessionId = stringValue(raw.session_id, 36);
  const pageViewId = stringValue(raw.page_view_id, 36);
  if (![eventId, sessionId, pageViewId].every((value) => UUID_RE.test(value))) {
    throw new ValidationError('Invalid identifier');
  }
  if (raw.type !== 'page_view' && raw.type !== 'engagement') {
    throw new ValidationError('Invalid event type');
  }

  const pagePath = stringValue(raw.page_path, 512);
  if (!pagePath.startsWith('/') || pagePath.includes('..') ||
      !pathPrefixes.some((prefix) => pagePath.startsWith(prefix))) {
    throw new ValidationError('Invalid page path');
  }

  let referrer = '';
  if (raw.referrer_host !== null && raw.referrer_host !== undefined && raw.referrer_host !== '') {
    referrer = stringValue(raw.referrer_host, 253).toLowerCase();
    if (!HOST_RE.test(referrer)) throw new ValidationError('Invalid referrer');
  }

  return {
    event_id: eventId.toLowerCase(),
    type: raw.type,
    session_id: sessionId.toLowerCase(),
    page_view_id: pageViewId.toLowerCase(),
    page_path: pagePath,
    page_title: typeof raw.page_title === 'string' ? raw.page_title.slice(0, 200) : '',
    referrer_host: referrer,
    active_seconds: boundedInteger(raw.active_seconds, 120),
    dwell_seconds: boundedInteger(raw.dwell_seconds, 86400),
    country,
    device_category: device,
  };
}
