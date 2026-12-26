import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {beginPasskey,registerPasskey,verifyPasskey} from '../lib/passkeys';

test('passkey registration requires a current session, discovery discloses no IDs, stale or rejected challenges are consumed once',async()=>{
  process.env.Z2_MEMORY='1';
  const data=db();
  assert.equal(data.prepare('PRAGMA database_list').get()?.file,'');
  installAuth(data);
  await assert.rejects(beginPasskey('register-options',''),{status:403});
  const attempt=await beginPasskey('sign-in-options','');
  assert.deepEqual(attempt.options.allowCredentials??[],[]);
  assert.equal(attempt.options.userVerification,'required');
  const row=data.prepare('SELECT * FROM auth_passkey_requests').get()!;
  assert.notEqual(row.ticket,attempt.token);
  assert.equal(row.actor,null);
  await assert.rejects(verifyPasskey(attempt.token,{id:'unknown'} as never));
  assert.equal(data.prepare('SELECT count(*) n FROM auth_passkey_requests').get()!.n,0);
  await assert.rejects(registerPasskey(attempt.token,randomBytes(32).toString('base64url'),{} as never));
  const expired=await beginPasskey('sign-in-options','');
  data.exec('UPDATE auth_passkey_requests SET expires=0');
  await assert.rejects(verifyPasskey(expired.token,{} as never));
  assert.equal(data.prepare('SELECT count(*) n FROM auth_sessions').get()!.n,0);
  assert.equal(data.prepare('SELECT count(*) n FROM auth_challenges').get()!.n,0);
});
