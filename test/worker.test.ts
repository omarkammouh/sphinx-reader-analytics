import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../src/worker/index';
import { addDays, aggregateDay, buildReport, insertEvents, runDailyJob, utcDay } from '../src/worker/store';
import type { Env, StoredEvent } from '../src/worker/types';
import { FakeD1 } from './d1-sqlite';

const BOOK = 'https://example.org';
let d1: FakeD1;
let env: Env;

beforeEach(() => {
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

function auth(password: string) {
  return { Authorization: `Basic ${btoa(`reader:${password}`)}` };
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

  it('refuses everything when BOOK_URL is not set', async () => {
    env.BOOK_URL = '';
    expect((await post([clientEvent()])).status).toBe(403);
  });

  it('answers the browser preflight', async () => {
    const response = await worker.fetch(new Request('https://w.example/api/v1/events', {
      method: 'OPTIONS', headers: { Origin: BOOK },
    }), env);
    expect(response.status).toBe(204);
  });
});

describe('dashboard sign-in', () => {
  it('stays locked without a password secret', async () => {
    env.DASHBOARD_PASSWORD = '';
    const response = await worker.fetch(new Request('https://w.example/dashboard', { headers: auth('') }), env);
    expect(response.status).toBe(503);
  });
  it('asks for the password and refuses a wrong one', async () => {
    expect((await worker.fetch(new Request('https://w.example/dashboard'), env)).status).toBe(401);
    const wrong = await worker.fetch(new Request('https://w.example/dashboard', { headers: auth('nope') }), env);
    expect(wrong.status).toBe(401);
  });
  it('serves the page and the report with the right password', async () => {
    const page = await worker.fetch(new Request('https://w.example/dashboard', { headers: auth('secret-password') }), env);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<title>Book analytics</title>');
    const report = await worker.fetch(new Request('https://w.example/api/v1/report', { headers: auth('secret-password') }), env);
    expect(report.status).toBe(200);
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

  it('brings today up to date at most every 15 minutes', async () => {
    await readVisit(now - 3_600_000);
    const filters = { from: today, to: today, country: '', device: '' };
    expect((await buildReport(d1.asD1(), filters, now)).totals).toMatchObject({ visits: 1 });
    await readVisit(now + 60_000);
    expect((await buildReport(d1.asD1(), filters, now + 5 * 60_000)).totals).toMatchObject({ visits: 1 });
    expect((await buildReport(d1.asD1(), filters, now + 16 * 60_000)).totals).toMatchObject({ visits: 2 });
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
