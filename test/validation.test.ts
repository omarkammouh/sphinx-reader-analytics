import { describe, expect, it } from 'vitest';
import { deriveDevice, parseBookUrls, validateEvent, ValidationError } from '../src/worker/validation';

const ID = '8f14e45f-ceea-467f-a0e6-8b5c2d3e1f20';

function event(overrides: Record<string, unknown> = {}) {
  return {
    event_id: ID, type: 'page_view', session_id: ID, page_view_id: ID,
    page_path: '/my-book/intro.html', page_title: 'Intro', referrer_host: null,
    active_seconds: 0, dwell_seconds: 0, ...overrides,
  };
}

describe('parseBookUrls', () => {
  it('splits origin and folder', () => {
    expect(parseBookUrls('https://example.org/my-book/')).toEqual([
      { origin: 'https://example.org', pathPrefix: '/my-book/' },
    ]);
  });
  it('adds the trailing slash to a folder and drops a file name', () => {
    expect(parseBookUrls('https://example.org/my-book, https://x.github.io/b/index.html')).toEqual([
      { origin: 'https://example.org', pathPrefix: '/my-book/' },
      { origin: 'https://x.github.io', pathPrefix: '/b/' },
    ]);
  });
  it('accepts a whole site', () => {
    expect(parseBookUrls('https://book.example.org')).toEqual([
      { origin: 'https://book.example.org', pathPrefix: '/' },
    ]);
  });
  it('skips empty and invalid addresses', () => {
    expect(parseBookUrls(undefined)).toEqual([]);
    expect(parseBookUrls(' , not a url, ftp://x.org/')).toEqual([]);
  });
});

describe('validateEvent', () => {
  it('accepts a page under the book folder', () => {
    const stored = validateEvent(event(), ['/my-book/'], 'NL', 'desktop');
    expect(stored).toMatchObject({ page_path: '/my-book/intro.html', referrer_host: '', country: 'NL' });
  });
  it('rejects a page outside the book folder', () => {
    expect(() => validateEvent(event({ page_path: '/other/x.html' }), ['/my-book/'], 'NL', 'desktop'))
      .toThrow(ValidationError);
  });
  it('rejects path traversal, bad ids and long active times', () => {
    expect(() => validateEvent(event({ page_path: '/my-book/../x' }), ['/my-book/'], 'NL', 'desktop')).toThrow();
    expect(() => validateEvent(event({ event_id: 'x' }), ['/'], 'NL', 'desktop')).toThrow();
    expect(() => validateEvent(event({ active_seconds: 121 }), ['/'], 'NL', 'desktop')).toThrow();
  });
  it('cuts long titles to 200 characters', () => {
    expect(validateEvent(event({ page_title: 'a'.repeat(500) }), ['/'], 'NL', 'desktop').page_title)
      .toHaveLength(200);
  });
});

describe('deriveDevice', () => {
  it('tells phones, tablets and computers apart', () => {
    expect(deriveDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile')).toBe('mobile');
    expect(deriveDevice('Mozilla/5.0 (iPad; CPU OS 17_0)')).toBe('tablet');
    expect(deriveDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe('desktop');
    expect(deriveDevice('')).toBe('unknown');
  });
});
