import { DatabaseSync } from 'node:sqlite';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

let connection: DatabaseSync | undefined;
export function db() {
  if (connection) return connection;
  const memory = process.env.Z2_MEMORY === '1';
  const file = resolve('.state', process.env.Z2_QA === '1' ? 'qa.sqlite' : 'preview.sqlite');
  if (!memory) {
    const dir = lstatSync('.state');
    const stat = lstatSync(file);
    if (!dir.isDirectory() || !stat.isFile() || (dir.mode & 0o077) || (stat.mode & 0o077)) {
      throw new Error('Private database permissions required.');
    }
  }
  const store = new DatabaseSync(memory ? ':memory:' : file);
  if (memory) store.exec(readFileSync('lib/schema.sql', 'utf8'));
  else if (!store.prepare("SELECT 1 FROM environment WHERE id='zingara-2-local'").get()) {
    store.close();
    throw new Error('Unknown environment');
  }
  store.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;');
  connection = store;
  return store;
}

export function atomic<T>(operation: () => T, checkAccess?: () => void): T {
  const store = db();
  store.exec('BEGIN IMMEDIATE');
  try {
    checkAccess?.();
    const result = operation();
    if (result instanceof Promise) throw new Error('Async work inside a write transaction');
    checkAccess?.();
    store.exec('COMMIT');
    return result;
  } catch (error) {
    if (store.isTransaction) store.exec('ROLLBACK');
    throw error;
  }
}

export function audit(actorId: string, action: string, target: string, data: unknown = {}) {
  db().prepare('INSERT INTO events(actor,action,target,data) VALUES(?,?,?,?)')
    .run(actorId, action, target, JSON.stringify(data));
}
