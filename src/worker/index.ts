import type { Env } from './types';
import {
  deriveDevice, isLikelyBot, normaliseCountry, parseBookUrls, validateEvent, ValidationError,
} from './validation';
import { addDays, buildReport, insertEvents, runDailyJob, utcDay } from './store';
import { DASHBOARD_HTML } from './dashboard';
import { ensureSchema } from './schema';
import { loginPage, page, settingsPage, setupDonePage, setupPage } from './pages';
import {
  checkPassword, createSession, ensureSessionKey, hasSession, loadSettings, saveSetup,
  sessionCookie, updateSettings,
} from './settings';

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
  const settings = await loadSettings(env);
  const sites = parseBookUrls(settings.bookUrls).filter((site) => site.origin === origin);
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

const HTML_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'",
  'Referrer-Policy': 'same-origin',
};

function html(body: string, status = 200, extraHeaders: HeadersInit = {}): Response {
  return new Response(body, { status, headers: { ...HTML_HEADERS, ...extraHeaders } });
}

function redirect(location: string, extraHeaders: HeadersInit = {}): Response {
  return new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store', ...extraHeaders } });
}

/** A book address is valid when it is an https address (http only for local tests). */
function checkBookUrls(value: string): string {
  const sites = parseBookUrls(value);
  const parts = value.split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0 || sites.length !== parts.length) {
    throw new ValidationError('Please give the full web address of your book, starting with https://');
  }
  for (const site of sites) {
    const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(site.origin);
    if (!site.origin.startsWith('https://') && !local) {
      throw new ValidationError('The address of your book must start with https://');
    }
  }
  return parts.join(', ');
}

async function tooManyAttempts(request: Request, env: Env): Promise<boolean> {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  return Boolean(env.RATE_LIMITER && !(await env.RATE_LIMITER.limit({ key: `sign-in:${ip}` })).success);
}

/** Same-origin check for form posts (the cookie is also SameSite=Strict). */
function sameOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get('Origin');
  return !origin || origin === url.origin;
}

async function setup(request: Request, env: Env, url: URL): Promise<Response> {
  const settings = await loadSettings(env);
  if (settings.setUp) return redirect('/dashboard');
  if (request.method !== 'POST') return html(setupPage());
  if (!sameOrigin(request, url)) return html(setupPage('Please use the form on this page.'), 403);
  const form = await request.formData();
  const bookUrl = String(form.get('book_url') || '').trim();
  const password = String(form.get('password') || '');
  if (password.length < 10) return html(setupPage('The password needs at least 10 characters.', bookUrl), 400);
  if (password !== String(form.get('password2') || '')) {
    return html(setupPage('The two passwords are not the same. Please type them again.', bookUrl), 400);
  }
  let bookUrls: string;
  try { bookUrls = checkBookUrls(bookUrl); } catch (error) {
    return html(setupPage((error as Error).message, bookUrl), 400);
  }
  if (!(await saveSetup(env, bookUrls, password))) {
    return html(page('Already set up', '<h1>Already set up</h1><p>This Worker was already set up. <a href="/dashboard">Sign in to the dashboard</a>.</p>'), 409);
  }
  const fresh = await loadSettings(env);
  const cookie = sessionCookie(await createSession(fresh), url.protocol === 'https:');
  const urls = bookUrls.split(',').map((item) => item.trim());
  return html(setupDonePage(url.origin, urls), 200, { 'Set-Cookie': cookie });
}

async function login(request: Request, env: Env, url: URL): Promise<Response> {
  let settings = await loadSettings(env);
  if (!settings.setUp) return redirect('/');
  if (request.method !== 'POST') return html(loginPage());
  if (!sameOrigin(request, url)) return html(loginPage('Please use the form on this page.'), 403);
  if (await tooManyAttempts(request, env)) {
    return html(loginPage('Too many attempts. Please wait a minute and try again.'), 429, { 'Retry-After': '60' });
  }
  const password = String((await request.formData()).get('password') || '');
  if (!(await checkPassword(env, settings, password))) return html(loginPage('That password is not right.'), 401);
  settings = await ensureSessionKey(env, settings);
  return redirect('/dashboard', { 'Set-Cookie': sessionCookie(await createSession(settings), url.protocol === 'https:') });
}

async function settingsRoute(request: Request, env: Env, url: URL): Promise<Response> {
  const settings = await loadSettings(env);
  if (request.method !== 'POST') return html(settingsPage(url.origin, settings.bookUrls));
  if (!sameOrigin(request, url)) return html(settingsPage(url.origin, settings.bookUrls, '', 'Please use the form on this page.'), 403);
  if (env.BOOK_URL) {
    return html(settingsPage(url.origin, settings.bookUrls, '', 'These settings are set in Cloudflare (BOOK_URL), so change them there.'), 400);
  }
  const form = await request.formData();
  const password = String(form.get('password') || '');
  if (password && password.length < 10) {
    return html(settingsPage(url.origin, settings.bookUrls, '', 'The new password needs at least 10 characters.'), 400);
  }
  let bookUrls: string;
  try { bookUrls = checkBookUrls(String(form.get('book_url') || '')); } catch (error) {
    return html(settingsPage(url.origin, settings.bookUrls, '', (error as Error).message), 400);
  }
  await updateSettings(env, bookUrls, password);
  const fresh = await loadSettings(env);
  const headers: HeadersInit = password
    ? { 'Set-Cookie': sessionCookie(await createSession(fresh), url.protocol === 'https:') } : {};
  return html(settingsPage(url.origin, fresh.bookUrls, 'Your settings are saved.'), 200, headers);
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
    await ensureSchema(env.DB);
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === '/api/v1/events') return events(request, env);
    if (path === '/api/v1/health' && request.method === 'GET') {
      const settings = await loadSettings(env);
      return json({ ok: true, set_up: settings.setUp, book_urls: parseBookUrls(settings.bookUrls).length > 0 });
    }
    if (path === '/' || path === '/setup') return setup(request, env, url);
    if (path === '/login') return login(request, env, url);
    if (path === '/logout' && request.method === 'POST') {
      return redirect('/login', { 'Set-Cookie': sessionCookie('', url.protocol === 'https:', 0) });
    }
    if (path === '/dashboard' || path === '/settings' || path === '/api/v1/report') {
      const settings = await loadSettings(env);
      if (!settings.setUp) return redirect('/');
      if (!(await hasSession(request, settings))) {
        return path === '/api/v1/report' ? json({ error: 'Sign in first' }, 401) : redirect('/login');
      }
      if (path === '/api/v1/report') return report(url, env);
      if (path === '/settings') return settingsRoute(request, env, url);
      return html(DASHBOARD_HTML);
    }
    return json({ error: 'Not found' }, 404);
  },

  // Daily Cron Trigger (wrangler.jsonc). A failure is rethrown so that it
  // shows as a failed invocation in the Worker's logs.
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    try {
      await ensureSchema(env.DB);
      await runDailyJob(env.DB);
    } catch (error) {
      console.error('daily analytics job failed', error instanceof Error ? error.message : 'unknown');
      throw error;
    }
  },
};
