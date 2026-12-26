// Idempotent local schema update. The connection enforces the private path and environment.
import {readFileSync} from 'node:fs';
import {atomic,db} from '../lib/db.ts';
atomic(()=>db().exec(readFileSync('lib/indexes.sql','utf8')));
db().close();
