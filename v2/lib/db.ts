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
  // A second process can meet WAL recovery on the very first environment read.
  store.exec('PRAGMA busy_timeout=2000');
  if (memory) store.exec(readFileSync('lib/schema.sql', 'utf8'));
  else if (!store.prepare("SELECT 1 FROM environment WHERE id='zingara-2-local'").get()) {
    store.close();
    throw new Error('Unknown environment');
  }
  store.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;');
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
  const store=db();
  // Preserve the location at the instant of the event. A later transfer must
  // never confer access to activity from the previous performance.
  let venue;
  if(/^(booking|attendance|checkout|balance|ticket|comp)\./.test(action))
    venue=store.prepare('SELECT s.venue FROM bookings b JOIN shows s ON s.id=b.show_id WHERE b.ref=?').get(target)?.venue;
  else if(/^(show|floor)\./.test(action)&&/^\d+$/.test(target))
    venue=store.prepare('SELECT venue FROM shows WHERE id=?').get(Number(target))?.venue;
  else if(action==='venue.sales')venue=target;
  const recorded=venue&&data&&typeof data==='object'&&!Array.isArray(data)?{...data,atVenue:venue}:data;
  store.prepare('INSERT INTO events(actor,action,target,data) VALUES(?,?,?,?)')
    .run(actorId, action, target, JSON.stringify(recorded));
}
