import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(
  new URL('../src/tracker/reader-analytics.txt', import.meta.url), 'utf8',
);
let counter = 1;

interface Options {
  endpoint?: string;
  scriptSrc?: string;
  bookUrls?: string[];
  respectDoNotTrack?: boolean;
  href?: string;
  doNotTrack?: string;
  globalPrivacyControl?: boolean;
}

/** Runs the tracker in a fake browser and returns its fetch calls. */
function run(options: Options = {}) {
  const href = new URL(options.href ?? 'https://example.org/my-book/chapter/page.html');
  const fetch = vi.fn(() => Promise.resolve(new Response('{}', { status: 202 })));
  const shared = new Map<string, string>();
  const window = {
    sphinxReaderAnalytics: {
      endpoint: options.endpoint ?? '',
      bookUrls: options.bookUrls ?? ['https://example.org/my-book/'],
      respectDoNotTrack: options.respectDoNotTrack ?? true,
    },
    crypto: {
      randomUUID: () => `00000000-0000-4000-8000-${String(counter++).padStart(12, '0')}`,
      getRandomValues: (bytes: Uint8Array) => bytes,
    },
    location: {
      href: href.href, origin: href.origin, pathname: href.pathname,
      hostname: href.hostname, protocol: href.protocol,
    },
    addEventListener: () => undefined,
    setInterval: () => 1,
  };
  const context = {
    window,
    document: {
      currentScript: { src: options.scriptSrc ?? 'https://book-analytics.example.workers.dev/tracker.js' },
      title: 'Page', referrer: '', visibilityState: 'visible', hasFocus: () => true,
      addEventListener: () => undefined,
    },
    navigator: {
      sendBeacon: vi.fn(() => true),
      doNotTrack: options.doNotTrack ?? null,
      globalPrivacyControl: options.globalPrivacyControl ?? false,
    },
    sessionStorage: {
      getItem: (key: string) => shared.get(key) ?? null,
      setItem: (key: string, value: string) => { shared.set(key, value); },
    },
    localStorage: new Proxy({}, { get() { throw new Error('tracker read localStorage'); } }),
    fetch, URL, Blob, Uint8Array, JSON, Date, Number, String, Array, Math, console,
  };
  vm.runInNewContext(source, context);
  return fetch;
}

function sentPath(fetch: ReturnType<typeof vi.fn>) {
  const call = fetch.mock.calls[0] as unknown as [string, RequestInit];
  return { url: call[0], body: JSON.parse(String(call[1].body)) };
}

describe('tracker', () => {
  it('sends a page view for a page of the book', () => {
    const fetch = run();
    expect(fetch).toHaveBeenCalledTimes(1);
    const { url, body } = sentPath(fetch);
    expect(url).toBe('https://book-analytics.example.workers.dev/api/v1/events');
    expect(body.events[0]).toMatchObject({ type: 'page_view', page_path: '/my-book/chapter/page.html' });
  });

  it('sends to the Worker that served it, with the book address', () => {
    const { url, body } = sentPath(run());
    expect(url).toBe('https://book-analytics.example.workers.dev/api/v1/events');
    expect(body.book_url).toBe('https://example.org/my-book/');
    const { body: rootBody } = sentPath(run({ bookUrls: [], href: 'https://name.github.io/book/x.html' }));
    expect(rootBody.book_url).toBe('https://name.github.io/');
  });

  it('sends nothing without an https endpoint', () => {
    expect(run({ scriptSrc: 'http://insecure.example/tracker.js' })).not.toHaveBeenCalled();
    expect(run({ scriptSrc: '', endpoint: 'http://insecure.example' })).not.toHaveBeenCalled();
  });

  it('sends nothing outside the book address', () => {
    expect(run({ href: 'https://example.org/other-book/page.html' })).not.toHaveBeenCalled();
    expect(run({ href: 'https://copy.example.net/my-book/page.html' })).not.toHaveBeenCalled();
    expect(run({ href: 'https://example.org/my-book-two/page.html' })).not.toHaveBeenCalled();
  });

  it('treats a book address without a slash as a folder', () => {
    expect(run({ bookUrls: ['https://example.org/my-book'] })).toHaveBeenCalledTimes(1);
    expect(run({ bookUrls: ['https://example.org/my-book'], href: 'https://example.org/my-book-two/x.html' }))
      .not.toHaveBeenCalled();
    expect(run({ bookUrls: ['https://example.org/my-book/index.html'] })).toHaveBeenCalledTimes(1);
  });

  it('accepts a book at the root of a site, and only that site', () => {
    const root = ['https://name.github.io'];
    expect(run({ bookUrls: root, href: 'https://name.github.io/intro.html' })).toHaveBeenCalledTimes(1);
    expect(run({ bookUrls: root, href: 'https://other.github.io/intro.html' })).not.toHaveBeenCalled();
  });

  it('without book addresses, counts every site except local previews', () => {
    expect(run({ bookUrls: [] })).toHaveBeenCalledTimes(1);
    expect(run({ bookUrls: [], href: 'http://localhost:8000/my-book/page.html' })).not.toHaveBeenCalled();
    expect(run({ bookUrls: [], href: 'http://127.0.0.1:8000/page.html' })).not.toHaveBeenCalled();
  });

  it('respects Do Not Track and Global Privacy Control', () => {
    expect(run({ doNotTrack: '1' })).not.toHaveBeenCalled();
    expect(run({ globalPrivacyControl: true })).not.toHaveBeenCalled();
    expect(run({ doNotTrack: '1', respectDoNotTrack: false })).toHaveBeenCalledTimes(1);
  });
});
