import type { Env } from './types';

/**
 * The Worker's settings. The book author chooses the book address and the
 * dashboard password on the first-visit setup screen; they are stored in the
 * `settings` table. The BOOK_URL and DASHBOARD_PASSWORD variables, when set in
 * Cloudflare, take precedence (for authors who prefer to set them there).
 */
export interface Settings {
  bookUrls: string;
  passwordHash: string;
  sessionKey: string;
  setUp: boolean;
  /** Anyone may open the dashboard; changing settings still needs the password. */
  publicDashboard: boolean;
}

const CACHE_MS = 60_000;
const PBKDF2_ITERATIONS = 50_000;
const SESSION_DAYS = 30;
let cache: { at: number; db: D1Database; settings: Settings } | null = null;

export function clearSettingsCache(): void {
  cache = null;
}

/** Reads the settings, cached for a minute per Worker instance. */
export async function loadSettings(env: Env, now = Date.now()): Promise<Settings> {
  if (cache && cache.db === env.DB && now - cache.at < CACHE_MS) return cache.settings;
  const rows = await env.DB.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  const stored = Object.fromEntries(rows.results.map((row) => [row.key, row.value]));
  const settings: Settings = {
    bookUrls: env.BOOK_URL || stored.book_urls || '',
    passwordHash: stored.password_hash || '',
    sessionKey: stored.session_key || '',
    setUp: Boolean(stored.set_up_at) || Boolean(env.DASHBOARD_PASSWORD) || env.PUBLIC_DASHBOARD === '1' || Boolean(env.DEMO_PASSWORD),
    publicDashboard: env.PUBLIC_DASHBOARD === '1' || stored.public_dashboard === '1',
  };
  cache = { at: now, db: env.DB, settings };
  return settings;
}

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function randomHex(length: number): string {
  return toHex(crypto.getRandomValues(new Uint8Array(length)));
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

/** Stored as "pbkdf2$<iterations>$<salt hex>$<hash hex>". */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(hash)}`;
}

/** Checks a password against DASHBOARD_PASSWORD or the stored hash. */
export async function checkPassword(env: Env, settings: Settings, password: string): Promise<boolean> {
  if (!password) return false;
  if (env.DASHBOARD_PASSWORD) {
    const digest = async (text: string) =>
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
    return equalBytes(await digest(password), await digest(env.DASHBOARD_PASSWORD));
  }
  const [scheme, iterations, salt, hash] = settings.passwordHash.split('$');
  if (scheme !== 'pbkdf2' || !salt || !hash) return false;
  return equalBytes(await pbkdf2(password, fromHex(salt), Number(iterations)), fromHex(hash));
}

async function hmac(keyHex: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', fromHex(keyHex), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  return toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
}

export const SESSION_COOKIE = 'ra_session';

/** Who is signed in: the author, or a demo visitor (dashboard only). */
export type Role = 'author' | 'demo';

/** A signed cookie value "<expiry ms>.<role>.<signature>". */
export async function createSession(settings: Settings, role: Role = 'author', now = Date.now()): Promise<string> {
  const expires = now + SESSION_DAYS * 86_400_000;
  return `${expires}.${role}.${await hmac(settings.sessionKey, `${expires}.${role}`)}`;
}

/** The role of a valid sign-in cookie, or null. */
export async function sessionRole(request: Request, settings: Settings, now = Date.now()): Promise<Role | null> {
  if (!settings.sessionKey) return null;
  const cookie = request.headers.get('Cookie') || '';
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([0-9]+)\\.(author|demo)\\.([0-9a-f]{64})`));
  if (!match || Number(match[1]) < now) return null;
  const valid = equalBytes(fromHex(await hmac(settings.sessionKey, `${match[1]}.${match[2]}`)), fromHex(match[3]));
  return valid ? (match[2] as Role) : null;
}

export async function hasSession(request: Request, settings: Settings, now = Date.now()): Promise<boolean> {
  return (await sessionRole(request, settings, now)) === 'author';
}

export function sessionCookie(value: string, secure: boolean, maxAgeDays = SESSION_DAYS): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeDays * 86_400}${secure ? '; Secure' : ''}`;
}

/**
 * Saves the first-visit setup. Returns false when the Worker was already set
 * up: only the first setup counts.
 */
export async function saveSetup(env: Env, password: string, now = Date.now()): Promise<boolean> {
  const passwordHash = await hashPassword(password);
  // The key is the lock: only one setup can insert 'set_up_at'.
  const claim = await env.DB.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES ('set_up_at', ?1)`)
    .bind(String(now)).run();
  const claimed = (claim.meta?.changes ?? 0) > 0;
  if (claimed) {
    await env.DB.batch([
      env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('password_hash', ?1)`).bind(passwordHash),
      env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('session_key', ?1)`).bind(randomHex(32)),
    ]);
  }
  clearSettingsCache();
  return claimed;
}

/** Connects the Worker to a book on its first visit; later calls change nothing. */
export async function connectBook(env: Env, bookUrl: string): Promise<void> {
  await env.DB.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES ('book_urls', ?1)`).bind(bookUrl).run();
  clearSettingsCache();
}

/** Makes sure a cookie-signing key exists (needed when set up by variables). */
export async function ensureSessionKey(env: Env, settings: Settings): Promise<Settings> {
  if (settings.sessionKey) return settings;
  await env.DB.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES ('session_key', ?1)`)
    .bind(randomHex(32)).run();
  clearSettingsCache();
  return loadSettings(env);
}

/** Changes the book address and, when given, the password (settings page). */
export async function updateSettings(env: Env, bookUrls: string, password: string, publicDashboard = false): Promise<void> {
  // An empty address disconnects the book; its next visit connects it again.
  const statements = [bookUrls
    ? env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('book_urls', ?1)`).bind(bookUrls)
    : env.DB.prepare(`DELETE FROM settings WHERE key = 'book_urls'`)];
  statements.push(env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('public_dashboard', ?1)`)
    .bind(publicDashboard ? '1' : '0'));
  if (password) {
    statements.push(
      env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('password_hash', ?1)`)
        .bind(await hashPassword(password)),
      // A new key signs out every other browser.
      env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('session_key', ?1)`).bind(randomHex(32)),
    );
  }
  await env.DB.batch(statements);
  clearSettingsCache();
}
