/**
 * A small stand-in for Cloudflare D1, backed by Node's built-in SQLite.
 * D1 is SQLite, so the SQL of the Worker runs unchanged. Only the parts of the
 * D1 API that the Worker uses are provided.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

type Value = string | number | null;

class Statement {
  constructor(private db: DatabaseSync, public sql: string, public params: Value[] = []) {}
  bind(...params: Value[]) { return new Statement(this.db, this.sql, params); }
  private run_(kind: 'all' | 'run') {
    const statement = this.db.prepare(this.sql);
    // ?1, ?2 ... are bound by position, as in D1.
    const args = this.params;
    if (kind === 'all') return { results: statement.all(...args) as Record<string, Value>[] };
    const info = statement.run(...args);
    return { results: [], meta: { changes: Number(info.changes) } };
  }
  async all<T = Record<string, Value>>() { return this.run_('all') as unknown as { results: T[] }; }
  async run() { return this.run_('run'); }
  async first<T = Record<string, Value>>() {
    const rows = this.run_('all').results as unknown as T[];
    return rows[0] ?? null;
  }
  isQuery() { return /^\s*(WITH|SELECT)/i.test(this.sql); }
}

export class FakeD1 {
  db: DatabaseSync;
  constructor() {
    this.db = new DatabaseSync(':memory:');
    const folder = new URL('../migrations/', import.meta.url);
    for (const name of readdirSync(folder).filter((file) => file.endsWith('.sql')).sort()) {
      this.db.exec(readFileSync(new URL(name, folder), 'utf8'));
    }
  }
  prepare(sql: string) { return new Statement(this.db, sql); }
  async batch(statements: Statement[]) {
    this.db.exec('BEGIN');
    try {
      const results = [];
      for (const s of statements) results.push(s.isQuery() ? await s.all() : await s.run());
      this.db.exec('COMMIT');
      return results;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  asD1() { return this as unknown as D1Database; }
}
