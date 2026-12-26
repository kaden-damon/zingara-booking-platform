import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { authStore, authenticator, installAuth } from '../lib/auth-store';
import { atomic, audit, db } from '../lib/db';
import { saveFloor } from '../lib/floor-store';
import { placeGuest, renameTicket } from '../lib/guest';

test('a pending write stays bound to the original ticket, account and role through commit',async()=>{
  process.env.Z2_MEMORY='1';
  const database=db();
  assert.equal(database.prepare('PRAGMA database_list').get()?.file,'');
  installAuth(database);
  const key=randomBytes(32);
  let now=Date.UTC(2027,0,1);
  const auth=authStore({db,atomic,audit,key:()=>key,clock:()=>now});
  const temp=await auth.provision('owner');
  const setup=await auth.start('owner',temp.password);
  const password=randomBytes(24).toString('hex');
  const otp=()=>authenticator('owner',setup.secret!).generate({timestamp:now});
  const first=await auth.verify(setup.ticket,otp(),password);
  const pending=auth.access(first.session)!;
  now+=31_000;
  const login=await auth.start('owner',password);
  const next=await auth.verify(login.ticket,otp(),'');
  auth.logout(first.session,'');
  const current=auth.access(next.session)!;
  assert.ok(current);
  assert.throws(pending.check,{status:401});
  assert.throws(()=>placeGuest('owner',{} as never,randomUUID(),'',true,pending.check),{status:401});
  assert.throws(()=>renameTicket('owner','ref',1,1,'Guest',pending.check),{status:401});
  assert.throws(()=>saveFloor(pending.user,{
    key:randomUUID(),show:1,revision:0,edits:[{id:1,x:0,y:0,r:0,note:'',assignment:null}],
  },pending.check),{status:401});

  database.exec("UPDATE auth_accounts SET role='reviewer'");
  assert.throws(()=>atomic(()=>assert.fail('revoked role reached the write'),current.check),{status:403});
  const reviewer=auth.access(next.session)!;
  atomic(()=>database.exec("INSERT INTO preferences VALUES('owner','light')"),reviewer.check);
  assert.throws(()=>atomic(()=>{
    database.exec("UPDATE preferences SET theme='dark'");
    audit('owner','test.changed','theme');
    now+=30*60_000;
  },reviewer.check),{status:401});
  assert.equal(database.isTransaction,false);
  assert.equal(database.prepare('SELECT theme FROM preferences').get()?.theme,'light');
  assert.equal(database.prepare("SELECT id FROM events WHERE action='test.changed'").get(),undefined);
  database.close();
});
