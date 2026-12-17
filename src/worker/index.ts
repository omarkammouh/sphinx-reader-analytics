import type { Env } from './types';
import {
  deriveDevice, isLikelyBot, normaliseCountry, parseBookUrls, validateEvent, ValidationError,
} from './validation';
import { addDays, buildReport, insertEvents, runDailyJob, utcDay } from './store';
import { DASHBOARD_HTML } from './dashboard';

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function json(value: unknown, status = 200, extraHeaders: HeadersInit = {}): Response {
  return Response.json(value, { status, headers: { ...JSON_HEADERS, ...extraHeaders } });
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

async function events(request: Request, env: Env): Promise<Response> {
  const origin = request.headers.get('Origin') || '';
  const sites = parseBookUrls(env.BOOK_URL).filter((site) => site.origin === origin);
  if (sites.length === 0) return json({ error: 'Origin not allowed' }, 403);
  const cors = corsHeaders(origin);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, cors);

  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > 32_768) return json({ error: 'Payload too large' }, 413, cors);

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (env.RATE_LIMITER && !(await env.RATE_LIMITER.limit({ key: ip })).success) {
    return json({ error: 'Rate limit exceeded' }, 429, { ...cors, 'Retry-After': '60' });
  }

  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > 32_768) {
      return json({ error: 'Payload too large' }, 413, cors);
    }
    const input = JSON.parse(rawBody) as Record<string, unknown>;
    if (input.schema_version !== 1 || !Array.isArray(input.events) ||
        input.events.length < 1 || input.events.length > 10) {
      throw new ValidationError('Invalid event batch');
    }
    const userAgent = request.headers.get('User-Agent') || '';
    if (isLikelyBot(userAgent)) return json({ accepted: 0 }, 202, cors);
    const prefixes = sites.map((site) => site.pathPrefix);
    const country = normaliseCountry((request as { cf?: { country?: unknown } }).cf?.country);
    const device = deriveDevice(userAgent);
    const normalised = input.events.map((event) => validateEvent(event, prefixes, country, device));
    await insertEvents(env.DB, normalised);
    return json({ accepted: normalised.length }, 202, cors);
  } catch (error) {
    if (error instanceof ValidationError || error instanceof SyntaxError) {
      return json({ error: error.message || 'Invalid JSON' }, 400, cors);
    }
    console.error('analytics ingestion error', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Collection temporarily unavailable' }, 503, cors);
  }
}

async function digest(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/** HTTP Basic sign-in: any user name, the password from DASHBOARD_PASSWORD. */
export async function isAuthorised(request: Request, password: string | undefined): Promise<boolean> {
  if (!password) return false;
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Basic ')) return false;
  let given = '';
  try {
    const decoded = atob(header.slice(6));
    given = decoded.slice(decoded.indexOf(':') + 1);
  } catch { return false; }
  // Compare hashes of equal length in constant time.
  const [a, b] = await Promise.all([digest(given), digest(password)]);
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
}

function signInRequired(env: Env): Response {
  if (!env.DASHBOARD_PASSWORD) {
    return new Response('The dashboard is locked: set the DASHBOARD_PASSWORD secret of this Worker.', {
      status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  return new Response('Sign in with the dashboard password.', {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="Book analytics", charset="UTF-8"',
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function report(url: URL, env: Env): Promise<Response> {
  const today = utcDay(Date.now());
  const from = url.searchParams.get('from') || addDays(today, -29);
  const to = url.searchParams.get('to') || today;
  if (!DAY_RE.test(from) || !DAY_RE.test(to) || from > to) {
    return json({ error: 'Invalid period' }, 400);
  }
  const country = (url.searchParams.get('country') || '').toUpperCase().slice(0, 2);
  const device = (url.searchParams.get('device') || '').slice(0, 10);
  return json(await buildReport(env.DB, { from, to, country, device }));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/v1/events') return events(request, env);
    if (url.pathname === '/api/v1/health' && request.method === 'GET') {
      return json({ ok: true, book_urls: parseBookUrls(env.BOOK_URL).length > 0 });
    }
    if (url.pathname === '/' || url.pathname === '/dashboard' || url.pathname === '/api/v1/report') {
      if (url.pathname === '/') return Response.redirect(`${url.origin}/dashboard`, 302);
      if (!(await isAuthorised(request, env.DASHBOARD_PASSWORD))) {
        // Slow down password guessing: a wrong or missing password counts
        // against the same per-address limit as incoming events.
        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
        if (request.headers.has('Authorization') && env.RATE_LIMITER &&
            !(await env.RATE_LIMITER.limit({ key: `sign-in:${ip}` })).success) {
          return json({ error: 'Too many attempts, try again in a minute' }, 429, { 'Retry-After': '60' });
        }
        return signInRequired(env);
      }
      if (url.pathname === '/api/v1/report') return report(url, env);
      return new Response(DASHBOARD_HTML, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
          'Referrer-Policy': 'no-referrer',
        },
      });
    }
    return json({ error: 'Not found' }, 404);
  },

  // Daily Cron Trigger (wrangler.jsonc). A failure is rethrown so that it
  // shows as a failed invocation in the Worker's logs.
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    try {
      await runDailyJob(env.DB);
    } catch (error) {
      console.error('daily analytics job failed', error instanceof Error ? error.message : 'unknown');
      throw error;
    }
  },
};
