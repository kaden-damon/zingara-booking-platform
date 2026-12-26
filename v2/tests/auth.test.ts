import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { authStore, authenticator, installAuth } from '../lib/auth-store';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE events(actor TEXT,action TEXT,target TEXT)');
  installAuth(db);
  const key=randomBytes(32);
  let now=Date.UTC(2027,0,1);
  const store=authStore({
    db:()=>db,key:()=>key,clock:()=>now,
    atomic<T>(fn:()=>T) {
      db.exec('BEGIN IMMEDIATE');
      try {const result=fn(); db.exec('COMMIT');return result}
      catch(error) {db.exec('ROLLBACK');throw error}
    },
    audit:(actor,action,target)=>{db.prepare('INSERT INTO events VALUES(?,?,?)').run(actor,action,target)}
  });
  const advance=(seconds:number)=>{now+=seconds*1000};
  const otp=(id:string,secret:string)=>authenticator(id,secret).generate({timestamp:now});
  async function enroll(id='owner') {
    const temporary=await store.provision(id);
    const pending=await store.start(id,temporary.password);
    assert.ok(pending.secret);
    const password=randomBytes(24).toString('hex');
    const verified=await store.verify(pending.ticket,otp(id,pending.secret),password);
    assert.equal(verified.recoveryCodes?.length,8);
    return {...verified,id,password,secret:pending.secret,temporary};
  }
  return {db,store,advance,otp,enroll};
}

test('bootstrap requires a second factor and a new password. Only opaque tickets and sealed secrets persist',async()=>{
  const {db,store,otp,advance}=fixture();
  const {password:temporary}=await store.provision('owner');
  await assert.rejects(store.start('owner','incorrect'),{status:401});
  const pending=await store.start('owner',temporary);
  assert.ok(pending.secret);
  const code=otp('owner',pending.secret);
  assert.equal(store.resolve(pending.ticket),null);
  await assert.rejects(store.verify(pending.ticket,code,'short'),{status:400});
  await assert.rejects(store.verify(pending.ticket,code,temporary),{status:400});
  const password=randomBytes(24).toString('hex');
  const result=await store.verify(pending.ticket,code,password);
  assert.equal(store.resolve(result.session)?.role,'owner');
  await assert.rejects(store.verify(pending.ticket,code,password),{status:410});
  await assert.rejects(store.start('owner',temporary),{status:401});
  const next=await store.start('owner',password);
  assert.equal(next.secret,null);
  await assert.rejects(store.verify(next.ticket,code,''),{status:401});
  advance(31);
  const session=await store.verify(next.ticket,otp('owner',pending.secret),'');
  assert.equal(store.resolve(session.session)?.id,'owner');
  for (const table of ['auth_accounts','auth_sessions','auth_challenges','auth_recovery','events']) {
    const values=JSON.stringify(db.prepare('SELECT * FROM '+table).all());
    for (const value of [pending.secret,pending.ticket,password,temporary,result.session,...result.recoveryCodes!])
      assert.equal(values.includes(value),false);
  }
  store.logout(session.session,'');
  assert.equal(store.resolve(session.session),null);
  assert.ok(store.resolve(result.session));
  assert.throws(()=>store.disable('owner'),{status:403});
  db.close();
});

test('a future challenge, session or last-active time does not establish current assurance after a clock change',async()=>{
  const {db,store,advance,enroll,otp}=fixture();
  const account=await enroll();
  const pending=await store.start(account.id,account.password);
  advance(-1);
  assert.equal(store.resolve(account.session),null);
  assert.equal(store.fresh(account.session),false);
  await assert.rejects(store.verify(pending.ticket,otp(account.id,account.secret),''),{status:410});
  advance(90);
  const verified=store.access(account.session);
  assert.ok(verified);
  advance(-10);
  assert.equal(store.access(account.session,false),null);
  assert.throws(verified.checkFresh,{status:401});
  db.close();
});

test('only the provisioned local owner can assume owner authority and credential changes revoke existing login evidence',async()=>{
  const {db,store,advance,enroll,otp}=fixture();
  const account=await enroll('reviewer');
  const pending=await store.start(account.id,account.password);
  const previous=store.access(account.session)!;
  db.exec("UPDATE auth_accounts SET version=version+1 WHERE id='reviewer'");
  advance(31);
  assert.throws(previous.check,{status:401});
  await assert.rejects(store.verify(pending.ticket,otp(account.id,account.secret),''),{status:410});
  const next=await store.start(account.id,account.password);
  const active=await store.verify(next.ticket,otp(account.id,account.secret),'');
  assert.equal(store.resolve(active.session)?.role,'reviewer');
  db.exec("UPDATE auth_accounts SET role='owner' WHERE id='reviewer'");
  assert.equal(store.resolve(active.session),null);
  await assert.rejects(store.start(account.id,account.password),{status:401});
  assert.equal(db.prepare('SELECT count(*) n FROM auth_challenges').get()?.n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM auth_sessions').get()?.n,0);
  db.close();
});

test('passive status requests and their rechecks never extend idle time or fresh authentication',async()=>{
  const {store,db,advance,enroll}=fixture();
  const {session}=await enroll();
  const original=db.prepare('SELECT seen FROM auth_sessions').get()!.seen;
  for(let i=1;i<30;i++){
    advance(60);
    const passive=store.access(session,false);
    assert.ok(passive);
    passive.check();
    if(i>=5)assert.throws(()=>passive.checkFresh(),{status:403});
  }
  assert.equal(db.prepare('SELECT seen FROM auth_sessions').get()!.seen,original);
  advance(60);
  assert.equal(store.access(session,false),null);
  assert.equal(store.access(session),null);
  db.close();
});

test('password-based recovery burns a single code, revokes sessions and requires re-enrolment',async()=>{
  const {db,store,otp,advance,enroll}=fixture();
  const first=await enroll('reader');
  assert.equal(store.resolve(first.session)?.role,'reviewer');
  advance(70);
  const code=first.recoveryCodes![0];
  assert.throws(()=>store.recover('',code),{status:410});
  const attempt=await store.start('reader',first.password);
  assert.throws(()=>store.recover(attempt.ticket,'incorrect'),{status:401});
  const renewal=store.recover(attempt.ticket,code);
  assert.equal(store.resolve(first.session),null);
  assert.ok(renewal.secret);
  assert.notEqual(renewal.secret,first.secret);
  assert.throws(()=>store.recover(attempt.ticket,code),{status:410});
  const password=randomBytes(24).toString('hex');
  const renewed=await store.verify(renewal.ticket,otp('reader',renewal.secret),password);
  const login=await store.start('reader',password);
  for (const oldCode of first.recoveryCodes!.slice(0,2))
    assert.throws(()=>store.recover(login.ticket,oldCode),{status:401});
  store.disable('reader');
  assert.equal(store.resolve(renewed.session),null);
  await assert.rejects(store.start('reader',password),{status:401});
  db.close();
});

test('an interrupted recovery burns the spent code, expires without changing the factor and permits a fresh recovery',async()=>{
  const {db,store,otp,advance,enroll}=fixture();
  const first=await enroll('reader');
  const version=()=>Number(db.prepare('SELECT version FROM auth_accounts WHERE id=?').get(first.id)?.version);
  const initial=version();
  const challenge=await store.start(first.id,first.password);
  const interrupted=store.recover(challenge.ticket,first.recoveryCodes![0]);
  assert.ok(interrupted.secret);
  assert.equal(store.resolve(first.session),null);
  const password=randomBytes(24).toString('hex');
  advance(300);
  await assert.rejects(store.verify(interrupted.ticket,otp(first.id,interrupted.secret),password),{status:410});
  assert.equal(version(),initial);
  assert.equal(db.prepare('SELECT count(*) n FROM auth_sessions').get()?.n,0);
  const fallback=await store.start(first.id,first.password);
  const retained=await store.verify(fallback.ticket,otp(first.id,first.secret),'');
  assert.equal(store.resolve(retained.session)?.id,first.id);
  const retry=await store.start(first.id,first.password);
  assert.equal(retry.secret,null);
  assert.throws(()=>store.recover(retry.ticket,first.recoveryCodes![0]),{status:401});
  const replacement=store.recover(retry.ticket,first.recoveryCodes![1]);
  assert.equal(store.resolve(retained.session),null);
  assert.ok(replacement.secret&&replacement.secret!==interrupted.secret);
  const signed=await store.verify(replacement.ticket,otp(first.id,replacement.secret),password);
  assert.equal(version(),initial+1);
  assert.equal(store.resolve(signed.session)?.id,first.id);
  assert.equal(signed.recoveryCodes?.length,8);
  await assert.rejects(store.start(first.id,first.password),{status:401});
  const current=await store.start(first.id,password);
  assert.throws(()=>store.recover(current.ticket,first.recoveryCodes![2]),{status:401});
  db.close();
});

test('challenge expiry, failed attempts, idle sessions and local recovery cannot cause permanent lockout',async()=>{
  const {db,store,enroll,advance,otp}=fixture();
  const first=await enroll();
  const challenge=await store.start('owner',first.password);
  for(let i=0;i<5;i++) await assert.rejects(store.verify(challenge.ticket,'bad',''),{status:401});
  await assert.rejects(store.verify(challenge.ticket,'bad',''),{status:429});
  advance(300);
  await assert.rejects(store.verify(challenge.ticket,otp('owner',first.secret),''),{status:410});
  advance(1500);
  assert.equal(store.resolve(first.session),null);
  const outstanding=await store.start('owner',first.password);
  const renewed=await store.provision('owner',true);
  await assert.rejects(store.verify(outstanding.ticket,otp('owner',first.secret),''),{status:410});
  assert.ok((await store.start('owner',renewed.password)).secret);
  db.close();
});

test('challenge races issue at most one session, and sustained activity cannot extend absolute lifetime',async()=>{
  const {db,store,enroll,advance,otp}=fixture();
  const first=await enroll();
  advance(40);
  const challenge=await store.start('owner',first.password);
  const attempts=await Promise.allSettled([1,2].map(()=>store.verify(challenge.ticket,otp('owner',first.secret),'')));
  assert.equal(attempts.filter(row=>row.status==='fulfilled').length,1);
  for(let i=1;i<24;i++) {
    advance(1200);
    assert.ok(store.resolve(first.session));
  }
  advance(1200);
  assert.equal(store.resolve(first.session),null);
  db.close();
});

test('passkey assertions still require TOTP, step-up expires independently of activity, recovery invalidates old device versions',async()=>{
  const {db,store,advance,enroll,otp}=fixture();
  const account=await enroll();
  const version=Number(db.prepare("SELECT version FROM auth_accounts WHERE id='owner'").get()?.version);
  assert.equal(store.fresh(account.session),true);
  advance(301);
  assert.ok(store.resolve(account.session));
  assert.equal(store.fresh(account.session),false);
  assert.throws(()=>store.revokeOthers(account.session),{status:403});
  db.exec('CREATE TABLE auth_passkeys(id TEXT PRIMARY KEY,actor TEXT,version INTEGER)');
  db.prepare('INSERT INTO auth_passkeys VALUES(?,?,?)').run('active',account.id,version);
  assert.throws(()=>store.passkeyChallenge(account.id,version,'removed'),{status:401});
  const attempt=store.passkeyChallenge(account.id,version,'active');
  assert.equal(store.resolve(attempt.ticket),null);
  const signed=await store.verify(attempt.ticket,otp(account.id,account.secret),'');
  store.revokeOthers(signed.session);
  assert.equal(store.resolve(account.session),null);
  assert.ok(store.resolve(signed.session));
  const recovery=store.passkeyChallenge(account.id,version,'active');
  const replacement=store.recover(recovery.ticket,account.recoveryCodes![0]);
  assert.equal(store.resolve(signed.session),null);
  assert.ok(replacement.secret);
  await store.verify(replacement.ticket,otp(account.id,replacement.secret),randomBytes(24).toString('hex'));
  assert.throws(()=>store.passkeyChallenge(account.id,version,'active'),{status:401});
  assert.equal(store.fresh(signed.session),false);
  db.prepare('UPDATE auth_passkeys SET version=?').run(version+1);
  assert.ok(store.passkeyChallenge(account.id,version+1,'active').ticket);
  await store.provision(account.id,true);
  assert.throws(()=>store.passkeyChallenge(account.id,version+1,'active'),{status:401});
  db.close();
});
