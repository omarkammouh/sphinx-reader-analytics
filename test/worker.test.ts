import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../src/worker/index';
import { addDays, aggregateDay, buildReport, insertEvents, runDailyJob, utcDay } from '../src/worker/store';
import type { Env, StoredEvent } from '../src/worker/types';
import { clearSettingsCache } from '../src/worker/settings';
import { ensureSchema, resetSchemaCache } from '../src/worker/schema';
import { DatabaseSync } from 'node:sqlite';
import { FakeD1 } from './d1-sqlite';

const BOOK = 'https://example.org';
let d1: FakeD1;
let env: Env;

beforeEach(() => {
  clearSettingsCache();
  d1 = new FakeD1();
  env = { DB: d1.asD1(), BOOK_URL: `${BOOK}/my-book/`, DASHBOARD_PASSWORD: 'secret-password' };
});

function clientEvent(overrides: Record<string, unknown> = {}) {
  return {
    event_id: randomUUID(), type: 'page_view', session_id: randomUUID(), page_view_id: randomUUID(),
    page_path: '/my-book/intro.html', page_title: 'Intro', referrer_host: null,
    active_seconds: 0, dwell_seconds: 0, ...overrides,
  };
}

function post(events: unknown[], origin = BOOK, userAgent = 'Mozilla/5.0 (Macintosh)') {
  return worker.fetch(new Request('https://w.example/api/v1/events', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'User-Agent': userAgent },
    body: JSON.stringify({ schema_version: 1, events }),
  }), env);
}

function stored(overrides: Partial<StoredEvent>): StoredEvent {
  return {
    event_id: randomUUID(), type: 'page_view', session_id: randomUUID(), page_view_id: randomUUID(),
    page_path: '/my-book/intro.html', page_title: 'Intro', referrer_host: '',
    active_seconds: 0, dwell_seconds: 0, country: 'NL', device_category: 'desktop', ...overrides,
  };
}

function form(path: string, fields: Record<string, string>, cookie = '') {
  const body = new URLSearchParams(fields);
  return worker.fetch(new Request(`https://w.example${path}`, {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://w.example', ...(cookie ? { Cookie: cookie } : {}) },
  }), env);
}

function get(path: string, cookie = '') {
  return worker.fetch(new Request(`https://w.example${path}`, { headers: cookie ? { Cookie: cookie } : {} }), env);
}

function cookieOf(response: Response): string {
  return (response.headers.get('Set-Cookie') || '').split(';')[0];
}

describe('collecting events', () => {
  it('stores events from the book', async () => {
    const response = await post([clientEvent(), clientEvent()]);
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ accepted: 2 });
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(BOOK);
    const count = await d1.asD1().prepare('SELECT COUNT(*) AS n FROM events').first<{ n: number }>();
    expect(count?.n).toBe(2);
  });

  it('ignores a repeated event id', async () => {
    const event = clientEvent();
    await post([event]);
    await post([event]);
    const count = await d1.asD1().prepare('SELECT COUNT(*) AS n FROM events').first<{ n: number }>();
    expect(count?.n).toBe(1);
  });

  it('refuses other sites, other folders and bots', async () => {
    expect((await post([clientEvent()], 'https://evil.example')).status).toBe(403);
    expect((await post([clientEvent({ page_path: '/other/page.html' })])).status).toBe(400);
    const bot = await post([clientEvent()], BOOK, 'Googlebot/2.1');
    expect(await bot.json()).toEqual({ accepted: 0 });
  });

  it('without BOOK_URL, connects to the first book that visits', async () => {
    env.BOOK_URL = '';
    expect((await post([clientEvent()])).status).toBe(202);
    clearSettingsCache();
    expect((await post([clientEvent()], 'https://evil.example')).status).toBe(403);
  });

  it('refuses everything before the Worker is set up', async () => {
    env = { DB: d1.asD1() };
    expect((await post([clientEvent()])).status).toBe(403);
  });

  it('answers the browser preflight', async () => {
    const response = await worker.fetch(new Request('https://w.example/api/v1/events', {
      method: 'OPTIONS', headers: { Origin: BOOK },
    }), env);
    expect(response.status).toBe(204);
  });
});

describe('tables', () => {
  it('creates its own tables on an empty database', async () => {
    resetSchemaCache();
    const empty = new FakeD1();
    empty.db = new DatabaseSync(':memory:');
    await ensureSchema(empty.asD1());
    const names = empty.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => (row as { name: string }).name);
    expect(names).toEqual(['aggregated_days', 'daily_dimensions', 'daily_page_dimensions', 'events', 'settings']);
    resetSchemaCache();
  });
});

describe('first-visit setup', () => {
  beforeEach(() => {
    clearSettingsCache();
    env = { DB: d1.asD1() };
  });

  function postWithBook(events: unknown[], bookUrl: string, origin = BOOK) {
    return worker.fetch(new Request('https://w.example/api/v1/events', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Macintosh)' },
      body: JSON.stringify({ schema_version: 1, book_url: bookUrl, events }),
    }), env);
  }

  it('shows the setup screen on a fresh Worker and refuses events', async () => {
    const home = await get('/');
    expect(home.status).toBe(200);
    expect(await home.text()).toContain('Choose a password');
    expect((await get('/dashboard')).status).toBe(303);
    expect((await postWithBook([clientEvent()], `${BOOK}/my-book/`)).status).toBe(403);
  });

  it('asks only for a password and shows the one setting to paste', async () => {
    const done = await form('/setup', { password: 'a-long-password', password2: 'a-long-password' });
    expect(done.status).toBe(200);
    const text = await done.text();
    expect(text).toContain('reader_analytics_endpoint: https://w.example');
    expect(text).not.toContain('reader_analytics_book_urls');
    const cookie = cookieOf(done);
    expect((await get('/dashboard', cookie)).status).toBe(200);
    expect((await get('/')).status).toBe(303);
  });

  it('connects to the first book that sends a visit, then refuses other sites', async () => {
    await form('/setup', { password: 'a-long-password', password2: 'a-long-password' });
    expect((await postWithBook([clientEvent()], `${BOOK}/my-book/`)).status).toBe(202);
    const row = await d1.asD1().prepare("SELECT value FROM settings WHERE key = 'book_urls'").first<{ value: string }>();
    expect(row?.value).toBe(`${BOOK}/my-book/`);
    clearSettingsCache();
    expect((await postWithBook([clientEvent()], 'https://evil.example/', 'https://evil.example')).status).toBe(403);
    expect((await postWithBook([clientEvent({ page_path: '/other/x.html' })], `${BOOK}/`)).status).toBe(400);
  });

  it('refuses a claimed address on another site', async () => {
    await form('/setup', { password: 'a-long-password', password2: 'a-long-password' });
    expect((await postWithBook([clientEvent()], 'https://other.example/my-book/')).status).toBe(400);
    const row = await d1.asD1().prepare("SELECT value FROM settings WHERE key = 'book_urls'").first();
    expect(row).toBeNull();
  });

  it('only lets the first setup count', async () => {
    const { saveSetup } = await import('../src/worker/settings');
    expect(await saveSetup(env, 'first-password')).toBe(true);
    expect(await saveSetup(env, 'second-password')).toBe(false);
  });

  it('explains mistakes in the form', async () => {
    const short = await form('/setup', { password: 'short', password2: 'short' });
    expect(await short.text()).toContain('at least 10 characters');
    const differ = await form('/setup', { password: 'a-long-password', password2: 'b-long-password' });
    expect(await differ.text()).toContain('not the same');
    expect((await get('/')).status).toBe(200);
  });

  it('signs in, shows the connected book and changes settings', async () => {
    await form('/setup', { password: 'a-long-password', password2: 'a-long-password' });
    await postWithBook([clientEvent()], `${BOOK}/my-book/`);
    expect((await form('/login', { password: 'wrong-password' })).status).toBe(401);
    const ok = await form('/login', { password: 'a-long-password' });
    const cookie = cookieOf(ok);
    expect(await (await get('/settings', cookie)).text()).toContain(`${BOOK}/my-book/`);
    const saved = await form('/settings', { book_url: `${BOOK}/new-book/`, password: 'a-new-password' }, cookie);
    expect(await saved.text()).toContain('Your settings are saved');
    expect((await get('/dashboard', cookie)).status).toBe(303);
    expect((await form('/login', { password: 'a-new-password' })).status).toBe(303);
  });

  it('opens the dashboard to everyone when the author makes it public', async () => {
    await form('/setup', { password: 'a-long-password', password2: 'a-long-password' });
    expect((await get('/dashboard')).status).toBe(303);
    const cookie = cookieOf(await form('/login', { password: 'a-long-password' }));
    await form('/settings', { book_url: '', public_dashboard: '1' }, cookie);
    clearSettingsCache();
    expect((await get('/dashboard')).status).toBe(200);
    const visitor = await (await get('/api/v1/report')).json() as { signed_in: boolean };
    expect(visitor.signed_in).toBe(false);
    // Settings still need the password.
    expect((await get('/settings')).status).toBe(303);
    expect((await form('/settings', { book_url: '' })).status).toBe(303);
    const author = await (await get('/api/v1/report', cookie)).json() as { signed_in: boolean };
    expect(author.signed_in).toBe(true);
    // Switching it off closes the dashboard again.
    await form('/settings', { book_url: '' }, cookie);
    clearSettingsCache();
    expect((await get('/dashboard')).status).toBe(303);
  });

  it('serves the tracker and an open health check', async () => {
    const tracker = await get('/tracker.js');
    expect(tracker.headers.get('Content-Type')).toContain('javascript');
    expect(await tracker.text()).toContain('reader_analytics_session_v1');
    const health = await get('/api/v1/health');
    expect(health.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await health.json()).toEqual({ ok: true, set_up: false, connected: false });
  });

  it('refuses a forged or expired cookie', async () => {
    await form('/setup', { password: 'a-long-password', password2: 'a-long-password' });
    expect((await get('/dashboard', `ra_session=99999999999999.${'0'.repeat(64)}`)).status).toBe(303);
    expect((await get('/dashboard', `ra_session=1.${'0'.repeat(64)}`)).status).toBe(303);
  });
});

describe('set up by Cloudflare variables', () => {
  it('with DEMO_PASSWORD, shows it on the sign-in page and opens only the dashboard', async () => {
    env = { DB: d1.asD1(), DEMO_PASSWORD: 'demo-1234', BOOK_URL: `${BOOK}/my-book/` };
    expect((await get('/dashboard')).status).toBe(303);
    expect(await (await get('/login')).text()).toContain('demo-1234');
    expect((await form('/login', { password: 'wrong-wrong' })).status).toBe(401);
    const ok = await form('/login', { password: 'demo-1234' });
    expect(ok.status).toBe(303);
    const cookie = cookieOf(ok);
    expect(cookie).toMatch(/^ra_session=\d+\.demo\.[0-9a-f]{64}$/);
    expect((await get('/dashboard', cookie)).status).toBe(200);
    const report = await (await get('/api/v1/report', cookie)).json() as { demo: boolean; signed_in: boolean };
    expect(report).toMatchObject({ demo: true, signed_in: false });
    env.DASHBOARD_NOTICE = 'Sample data';
    expect(await (await get('/api/v1/report', cookie)).json()).toMatchObject({ notice: 'Sample data' });
    expect((await get('/settings', cookie)).status).toBe(303);
    expect((await form('/settings', { book_url: '', public_dashboard: '1' }, cookie)).status).toBe(303);
    // A forged role does not pass.
    expect((await get('/settings', cookie.replace('.demo.', '.author.'))).status).toBe(303);
  });

  it('with PUBLIC_DASHBOARD only, shows the dashboard to everyone and connects to the book', async () => {
    env = { DB: d1.asD1(), PUBLIC_DASHBOARD: '1' };
    expect((await get('/')).status).toBe(303);
    expect((await get('/dashboard')).status).toBe(200);
    expect((await get('/settings')).status).toBe(303);
    expect(await (await get('/login')).text()).toContain('open to everyone');
    expect((await post([clientEvent()])).status).toBe(202);
  });

  it('signs in with DASHBOARD_PASSWORD and serves the dashboard', async () => {
    expect((await get('/dashboard')).status).toBe(303);
    expect((await form('/login', { password: 'nope-nope-nope' })).status).toBe(401);
    const ok = await form('/login', { password: 'secret-password' });
    expect(ok.status).toBe(303);
    const page = await get('/dashboard', cookieOf(ok));
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<title>Book analytics</title>');
    const report = await get('/api/v1/report', cookieOf(ok));
    expect((await report.json() as { totals: { visits: number } }).totals.visits).toBe(0);
  });
});

describe('adding up and reporting', () => {
  const now = Date.parse('2026-12-17T12:00:00Z');
  const today = utcDay(now);
  const yesterday = addDays(today, -1);
  const atYesterday = Date.parse(`${yesterday}T10:00:00Z`);

  async function readVisit(time: number, country = 'NL') {
    const session = randomUUID();
    const first = randomUUID();
    const second = randomUUID();
    await insertEvents(d1.asD1(), [
      stored({ session_id: session, page_view_id: first, referrer_host: 'search.example', country }),
      stored({ session_id: session, page_view_id: first, type: 'engagement', active_seconds: 30, dwell_seconds: 40, country }),
    ], time);
    await insertEvents(d1.asD1(), [
      stored({ session_id: session, page_view_id: second, page_path: '/my-book/ch1.html', page_title: 'Chapter 1', country }),
      stored({ session_id: session, page_view_id: second, page_path: '/my-book/ch1.html', type: 'engagement', active_seconds: 20, dwell_seconds: 25, country }),
    ], time + 60_000);
  }

  it('gives the same figures live and after the nightly job', async () => {
    await readVisit(atYesterday);
    await readVisit(atYesterday, 'DE');
    const filters = { from: yesterday, to: yesterday, country: '', device: '' };
    // Before the nightly job the report adds yesterday up itself.
    const before = await buildReport(d1.asD1(), filters, now);
    expect(before.totals).toMatchObject({ visits: 2, page_views: 4, engaged_sessions: 2, active_seconds: 100 });
    const days = await runDailyJob(d1.asD1(), now);
    expect(days).toEqual([yesterday]);
    const after = await buildReport(d1.asD1(), filters, now);
    expect(after.totals).toEqual(before.totals);
    expect(after.pages).toEqual([
      { page_path: '/my-book/ch1.html', page_title: 'Chapter 1', page_views: 2, visits: 2, entries: 0, active_seconds: 40 },
      { page_path: '/my-book/intro.html', page_title: 'Intro', page_views: 2, visits: 2, entries: 2, active_seconds: 60 },
    ]);
    // The visit keeps the referrer of its first page.
    expect(after.referrers).toEqual([{ name: 'search.example', visits: 2, page_views: 4 }]);
  });

  it('counts today live and filters by country', async () => {
    await readVisit(now - 3_600_000, 'NL');
    await readVisit(now - 3_600_000, 'BE');
    const report = await buildReport(d1.asD1(), { from: today, to: today, country: 'BE', device: '' }, now);
    expect(report.totals).toMatchObject({ visits: 1, page_views: 2 });
    expect(report.options.countries).toEqual(['BE', 'NL']);
    expect(report.by_day).toEqual([{ day: today, visits: 1, page_views: 2, active_seconds: 50 }]);
  });

  it('adds finished days and today together', async () => {
    await readVisit(atYesterday);
    await aggregateDay(d1.asD1(), yesterday, now);
    await readVisit(now - 3_600_000);
    const report = await buildReport(d1.asD1(), { from: yesterday, to: today, country: '', device: '' }, now);
    expect(report.totals).toMatchObject({ visits: 2, page_views: 4 });
    expect(report.by_day.map((row) => row.day)).toEqual([yesterday, today]);
  });

  it('brings a small day up to date a minute after new visits', async () => {
    await readVisit(now - 3_600_000);
    const filters = { from: today, to: today, country: '', device: '' };
    expect((await buildReport(d1.asD1(), filters, now)).totals).toMatchObject({ visits: 1 });
    await readVisit(now + 60_000);
    // Within a minute the earlier figures are kept; after a minute a small day is added up again.
    expect((await buildReport(d1.asD1(), filters, now + 30_000)).totals).toMatchObject({ visits: 1 });
    expect((await buildReport(d1.asD1(), filters, now + 2 * 60_000)).totals).toMatchObject({ visits: 2 });
  });

  it('redoes a day that was added up while it was still running', async () => {
    await readVisit(atYesterday);
    // The dashboard added yesterday up during the day; more readers came later.
    await aggregateDay(d1.asD1(), yesterday, atYesterday + 3_600_000);
    await readVisit(atYesterday + 7_200_000);
    await runDailyJob(d1.asD1(), now);
    const report = await buildReport(d1.asD1(), { from: yesterday, to: yesterday, country: '', device: '' }, now);
    expect(report.totals).toMatchObject({ visits: 2, page_views: 4 });
  });

  it('deletes old raw events only after their day was added up', async () => {
    const old = Date.parse('2026-08-01T10:00:00Z');
    await readVisit(old);
    // The job catches up on the missed day, then deletes its raw events.
    const days = await runDailyJob(d1.asD1(), now);
    expect(days).toContain('2026-08-01');
    const raw = await d1.asD1().prepare('SELECT COUNT(*) AS n FROM events').first<{ n: number }>();
    expect(raw?.n).toBe(0);
    const report = await buildReport(d1.asD1(), { from: '2026-08-01', to: '2026-08-01', country: '', device: '' }, now);
    expect(report.totals).toMatchObject({ visits: 1, page_views: 2 });
  });
});
