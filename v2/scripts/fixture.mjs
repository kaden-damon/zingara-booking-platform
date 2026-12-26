// Capture a pristine, anonymous business fixture before first use, then seed an
// independent QA database offline. Never copy a preview identity or mutable user data.
import {DatabaseSync} from 'node:sqlite';
import {lstatSync,existsSync,linkSync,readFileSync,unlinkSync,readdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

process.umask(0o077);
const capture=process.argv[2]==='capture';
assert.ok(process.argv.length===3 && (capture || process.argv[2]==='create-qa'));
const source=capture?'.state/preview.sqlite':'.state/fixture.sqlite';
const destination=capture?'.state/fixture.sqlite':'.state/qa.sqlite';
const directory=lstatSync('.state');
assert.ok(directory.isDirectory() && !(directory.mode&0o077));
assert.ok(lstatSync(source).isFile() && !(lstatSync(source).mode&0o077));
assert.ok(!existsSync(destination),'A database already exists. It will not be replaced.');
if(!capture)assert.ok(!readdirSync('.state').some(name=>name.startsWith('qa-')||name.startsWith('qa.sqlite')),
  'Use a fresh QA namespace.');
const temp='.state/fixture-'+randomUUID();
const data=new DatabaseSync(temp);
try{
  data.exec(readFileSync('lib/schema.sql','utf8'));
  data.exec(readFileSync('lib/indexes.sql','utf8'));
  data.prepare('ATTACH DATABASE ? AS original').run('file:'+source+'?mode=ro');
  data.exec('BEGIN; PRAGMA defer_foreign_keys=ON');
  assert.equal(data.prepare('SELECT id FROM original.environment').get().id,'zingara-2-local');
  assert.equal(data.prepare('SELECT 1 FROM original.bookings WHERE imported<>1 LIMIT 1').get(),undefined);
  assert.equal(data.prepare("SELECT 1 FROM original.events WHERE action<>'auth.provision' LIMIT 1").get(),undefined);
  assert.equal(data.prepare('SELECT 1 FROM original.feedback LIMIT 1').get(),undefined);
  const tables=['environment','customers','shows','bookings','receipts','tickets','tables'];
  for(const table of tables){
    const result=data.prepare('INSERT INTO main.'+table+' SELECT * FROM original.'+table).run();
    assert.equal(result.changes,data.prepare('SELECT count(*) n FROM original.'+table).get().n);
  }
  data.exec('COMMIT; DETACH DATABASE original');
  assert.equal(data.prepare('PRAGMA foreign_key_check').all().length,0);
  assert.equal(data.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.equal(data.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'auth_%'").get().n,0);
  data.close();
  linkSync(temp,destination);
  console.log('Verified private, offline dataset without identities at '+destination);
} finally {
  if(data.isOpen)data.close();
  unlinkSync(temp);
}
