import { randomBytes } from 'node:crypto';
import { closeSync, fstatSync, openSync, readFileSync, writeFileSync, constants } from 'node:fs';
import { join } from 'node:path';
import { authStore } from './auth-store';
import { db, atomic, audit } from './db';

const prefix = process.env.Z2_QA === '1' ? 'qa-' : '';
export const authPath = (name:string) => join(process.cwd(), '.state', prefix+'auth-'+name);
export const sessionCookie = 'z2-'+prefix+'session';
export const challengeCookie = 'z2-'+prefix+'challenge';

function localKey() {
  const fd = openSync(authPath('key'), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || (info.mode & 0o077) || info.size!==32) throw new Error('Invalid local authentication key.');
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function initializeKey() {
  try {
    writeFileSync(authPath('key'),randomBytes(32),{flag:'wx',mode:0o600});
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code!=='EEXIST') throw error;
  }
  localKey();
}

export const localAuth = authStore({db,atomic,audit,key:localKey});
