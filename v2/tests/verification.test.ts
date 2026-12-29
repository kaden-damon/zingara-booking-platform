import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {unableToVerify} from '@/lib/bookingVerification';
import type {Access} from '../lib/access';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {canPreview,installPreviewAccess} from '../lib/scam-access';
import {clearExpiredVerification,verifyPreview} from '../lib/verification';
import {verificationFixtures,verificationResult} from '../lib/verification-records';
import type {GuestDraft} from '../lib/guest-types';
import {placeGuest,reviewGuest,ticketPass} from '../lib/guest';
import {installAdmissions,processAdmission} from '../lib/admission';
import {paymentRecord,recordEft} from '../lib/payments';
import {GET,POST} from '../app/api/verify/route';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
installPreviewAccess();
store.exec(`INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES
  ('owner','QA','owner','x','y','z'),('other','QA','reviewer','x','y','z');
  INSERT INTO verification_grants VALUES ('owner',1,1,1),('other',1,1,1);`);
const owner:Access={user:{name:'QA',role:'owner',id:'owner'},check(){},checkFresh(){}};
const other:Access={...owner,user:{...owner.user,id:'other',role:'reviewer'}};
const auth=randomBytes(32).toString('base64url'),otherAuth=randomBytes(32).toString('base64url');
const now=Date.parse('2026-12-26T10:00:00+02:00'),minute=60_000;
const invoke=(input:Record<string,unknown>,token='',time=now,access=owner,session=auth)=>verifyPreview(access,session,token,input,time);
const start=(reference:string,email='guest@example.invalid')=>({action:'request-code',requestId:randomUUID(),reference,email});
function request(reference:string,email?:string) {
  const input=start(reference,email);
  const {status,body}=invoke(input);
  assert.equal(status,200);
  assert.ok(typeof body.previewCode==='string' && /^\d{6}$/.test(body.previewCode));
  assert.equal(body.challengeId,input.requestId);
  assert.deepEqual(Object.keys(body).sort(),['challengeId','message','previewCode']);
  const confirm={action:'confirm-code',challengeId:body.challengeId,code:body.previewCode};
  const read={action:'verify',challengeId:body.challengeId};
  return {input,confirm,read};
}
function approve(confirm:ReturnType<typeof request>['confirm']) {
  const {body,status,cookie}=invoke(confirm);
  assert.equal(status,200);
  assert.ok(cookie && cookie.length===43);
  assert.deepEqual(body,{verified:true});
  return cookie;
}
const labels=(body:Record<string,unknown>)=>(body.badges as {label:string}[]).map(b=>b.label);
function reset() {
  if(store.prepare("SELECT 1 FROM sqlite_schema WHERE name='verification_limits'").get())
    store.exec('DELETE FROM verification_limits;DELETE FROM verification_sessions;DELETE FROM verification_challenges');
}
test.beforeEach(reset);

test('public verification defaults off, preview denies absent grants and live records',async()=>{
  for(const response of [GET(),await POST(new Request('http://localhost:4270/api/verify',{method:'POST'}))]){
    assert.equal(response.status,503);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
  }
  assert.throws(()=>invoke({...start('PREVIEW-PAID-CPT'),dataset:'live'}),{status:403});
  assert.throws(()=>invoke(start('PREVIEW-PAID-CPT'),'',now,owner,''),{status:401});
  store.exec("UPDATE auth_accounts SET version=version+1 WHERE id='other'");
  assert.equal(canPreview(other.user),false);
  assert.throws(()=>invoke(start('PREVIEW-PAID-CPT'),'',now,other),{status:403});
  store.exec("UPDATE verification_grants SET account_version=account_version+1 WHERE actor='other'");
  let checks=0;
  const expiring={...owner,check(){if(++checks===2)throw new Error('Sign in again.')}};
  const attempt=start('PREVIEW-PAID-CPT');
  assert.throws(()=>invoke(attempt,'',now,expiring),/Sign in again/);
  invoke(start('UNKNOWN'));
  assert.equal(store.prepare('SELECT 1 FROM verification_challenges WHERE id=?').get(attempt.requestId),undefined);
});

test('all 24 approved fixture scenarios use the exact 1.0 presentation and V06 deposit rule',()=>{
  const expected:Record<string,string>={
    paid:'eligible',deposit:'eligible',comp:'eligible',cancelled:'ineligible',used:'used',review:'box-office',
    corporate:'eligible',buyout:'eligible',dineplan:'eligible',unpaid:'box-office',refunded:'ineligible',expired:'ineligible',
  };
  assert.equal(new Set(verificationFixtures.map(f=>f.reference)).size,24);
  for(const {reference,ticket,scenario,venue} of verificationFixtures){
    const data=verificationResult(owner.user.id,reference,ticket,new Date(now));
    assert.ok(data);
    assert.equal(data.venue,venue);
    assert.equal(data.admission,expected[scenario],scenario);
    assert.equal(labels(data).includes('Payment Verified'),!['comp','unpaid','review','refunded'].includes(scenario),scenario);
    assert.equal(data.complimentary,scenario==='comp');
    assert.equal(data.recordedPaid,scenario==='deposit'?1100:['comp','unpaid'].includes(scenario)?0:3000);
    assert.equal(data.outstanding,scenario==='deposit'?1900:scenario==='unpaid'?3000:0);
    if(scenario==='cancelled')assert.equal(data.presentation.heading,'Ticket Cancelled');
    if(scenario==='used')assert.equal(data.presentation.heading,'Ticket Already Used');
  }
});

test('request retries, single use, session binding, grant revision, scoped ticket checks and Back',()=>{
  const {input,confirm,read}=request('PREVIEW-DEPOSIT-CPT');
  assert.ok(invoke(input).body.previewCode===confirm.code);
  const persisted=store.prepare('SELECT code FROM verification_challenges WHERE id=?').get(input.requestId);
  assert.ok(persisted && persisted.code!==confirm.code);
  for(const attempt of [invoke(read),invoke(confirm,'',now,other),invoke(confirm,'',now,owner,otherAuth)])
    assert.equal(attempt.body.error,unableToVerify);
  const cookie=approve(confirm);
  assert.equal(invoke(confirm).status,400);
  assert.equal(invoke(input).body.previewCode,undefined);
  assert.equal(invoke(read,cookie).status,401);
  const next=request('PREVIEW-DEPOSIT-JHB');
  const current=approve(next.confirm);
  assert.equal(invoke(next.read,current,now,other).status,401);
  assert.equal(invoke(next.read,current,now,owner,otherAuth).status,401);
  assert.equal(invoke(read,current).status,401);
  assert.ok(!labels(invoke(next.read,current).body).includes('Ticket Verified'));
  const result=invoke({...next.read,ticket:'PREVIEW-TICKET-DEPOSIT'},current);
  assert.deepEqual(labels(result.body),['Booking Verified','Ticket Verified','Payment Verified','Balance Outstanding']);
  assert.equal(result.body.admission,'eligible');
  const wrong=invoke({...next.read,ticket:'PREVIEW-TICKET-PAID'},current);
  assert.ok(!labels(wrong.body).includes('Ticket Verified'));
  assert.equal(wrong.body.state,'ineligible');
  assert.equal(invoke({action:'clear'},current).cookie,'');
  assert.equal(invoke(next.read,current).status,401);
  const pending=request('PREVIEW-PAID-JHB');
  invoke({action:'clear'});
  assert.equal(invoke(pending.confirm).status,400);
  const granted=request('PREVIEW-PAID-CPT');
  const scoped=approve(granted.confirm);
  store.exec("UPDATE verification_grants SET granted=0,revision=revision+1 WHERE actor='owner'");
  assert.throws(()=>invoke(granted.read,scoped),{status:403});
  store.exec("UPDATE verification_grants SET granted=1,revision=revision+1 WHERE actor='owner'");
  assert.equal(invoke(granted.read,scoped).status,401);
});

test('expiry, invalid attempts and per-reference and per-actor limits survive failures',()=>{
  const {confirm}=request('PREVIEW-PAID-CPT');
  const wrong={...confirm,code:confirm.code==='000000'?'111111':'000000'};
  for(let i=0;i<8;i++)assert.equal(invoke(wrong).status,400);
  assert.equal(invoke(confirm).status,400);
  const expiring=request('PREVIEW-USED-CPT');
  assert.equal(invoke(expiring.confirm,'',now+10*minute).status,400);
  assert.equal(invoke(expiring.input,'',now+10*minute).body.previewCode,undefined);
  reset();
  const verified=request('PREVIEW-COMP-CPT');
  const cookie=approve(verified.confirm);
  assert.equal(invoke(verified.read,cookie,now+30*minute-1).status,200);
  assert.equal(invoke(verified.read,cookie,now+30*minute).status,401);
  reset();
  const mismatch=invoke(start('UNKNOWN-REF')).body;
  assert.deepEqual(Object.keys(mismatch).sort(),['challengeId','message']);
  for(let i=0;i<3;i++){
    const response=invoke(start('PREVIEW-PAID-CPT','wrong@example.invalid'));
    assert.equal(response.body.message,mismatch.message);
    assert.equal(response.body.previewCode,undefined);
  }
  assert.equal(invoke(start('PREVIEW-PAID-CPT')).body.previewCode,undefined);
  assert.ok(invoke(start('PREVIEW-PAID-CPT'),'',now+5*minute).body.previewCode);
  reset();
  for(let i=0;i<120;i++)assert.equal(invoke({action:'verify'}).status,401);
  assert.equal(invoke(start('PREVIEW-COMP-JHB')).status,429);
  assert.equal(invoke(start('PREVIEW-COMP-JHB'),'',now+5*minute).status,200);
});

test('native owner-only ticket verification reads current contacts, receipt evidence and independent admissions without mutation',()=>{
  const settings=structuredClone(defaultVenueSettings);
  Object.assign(settings.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
  store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(settings));
  store.prepare("INSERT INTO shows VALUES(1,'cape-town','2099-01-01','19:30','active',0,?,'{}','{}')")
    .run(JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{'golden-circle':1250}}));
  installAdmissions();
  const draft:GuestDraft={kind:'booking',showId:1,venue:'cape-town',zone:'golden-circle',guests:3,first:'Avery',last:'Guest',
    email:'native@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',meals:{},consent:true,
    ageVersion:ageRestrictionPolicy.version};
  const {ref,tickets}=placeGuest('owner',draft,randomUUID(),reviewGuest(draft).version,true);
  const first=ticketPass('owner',ref,tickets[0].id).code;
  const second=ticketPass('owner',ref,tickets[1].id).code;
  assert.ok(first && second);
  const snapshot=()=>createHash('sha256').update(JSON.stringify(
    ['bookings','tickets','receipts','outbox','events','admissions'].map(table=>store.prepare('SELECT * FROM '+table).all())
  )).digest('hex');
  const before=snapshot();
  assert.equal(invoke(start(ref,draft.email),'',now,other,otherAuth).body.previewCode,undefined);
  assert.equal(verificationResult('other',ref,first,new Date(now)),null);
  const change=(email:string)=>store.prepare("UPDATE bookings SET details=json_set(details,'$.customer.email',?) WHERE ref=?").run(email,ref);
  const current=request(ref,draft.email);
  const cookie=approve(current.confirm);
  const read=(ticket:string)=>invoke({...current.read,ticket},cookie).body;
  const deposit=read(first);
  assert.equal(deposit.admission,'eligible');
  assert.equal(deposit.outstanding,2100);
  assert.deepEqual(labels(deposit),['Booking Verified','Ticket Verified','Payment Verified','Balance Outstanding']);
  for(const sensitive of [draft.email,draft.phone,draft.first,draft.last,first,second,cookie])
    assert.ok(!JSON.stringify(deposit).includes(sensitive));
  assert.equal(read(first.toLowerCase()).ticket,'invalid');
  assert.equal(snapshot(),before);
  const version=processAdmission(owner,{action:'inspect',entry:first,show:1}).record.version;
  processAdmission(owner,{action:'admit',entry:first,show:1,selection:tickets[0].id,version,request:randomUUID()});
  const afterAdmission=snapshot();
  assert.equal(read(first).admission,'used');
  assert.equal(read(second).admission,'eligible');
  assert.equal(snapshot(),afterAdmission);
  recordEft(owner,{confirmed:true,note:'Checked test receipt',ref,version:paymentRecord(owner.user,ref).version,amount:'2100',request:randomUUID(),
    bank:'SYNTHETIC-RECEIPT-1',received:'2026-12-01'});
  const afterSettlement=snapshot();
  const settled=read(second);
  assert.equal(settled.outstanding,0);
  assert.equal(settled.recordedPaid,3750);
  assert.deepEqual(labels(settled),['Booking Verified','Ticket Verified','Payment Verified']);
  assert.equal(settled.admission,'eligible');
  assert.ok(!JSON.stringify(settled).includes('SYNTHETIC-RECEIPT'));
  assert.equal(snapshot(),afterSettlement);
  store.exec("UPDATE receipts SET status='refunded'");
  const held=read(second);
  assert.equal(held.state,'review');
  assert.ok(!labels(held).includes('Payment Verified'));
  change('changed@example.invalid');
  assert.equal(invoke(current.read,cookie).status,401);
  change(draft.email);
  assert.equal(invoke(current.read,cookie).status,401);
  const pending=request(ref,draft.email);
  change('changed@example.invalid');
  assert.equal(invoke(pending.confirm).status,400);
  change(draft.email);
  assert.equal(invoke(pending.confirm).status,400);
  store.exec('UPDATE bookings SET archived=1');
  assert.equal(invoke(start(ref,draft.email)).body.previewCode,undefined);
});

test('only a recently authenticated owner may clear records expired for over 24 hours, with atomic audit',()=>{
  invoke({action:'clear'});
  const deadline=now-24*60*minute;
  for(const [key,time] of [['past',deadline-1],['just',deadline],['active',now+minute]]){
    store.prepare('INSERT INTO verification_challenges VALUES(?,?,?,?,NULL,?,0)').run(key,key,key,key,time);
    store.prepare('INSERT INTO verification_sessions VALUES(?,?,?,?,?,?)').run(key,key,key,key,key,time);
  }
  assert.throws(()=>clearExpiredVerification(other,now),{status:403});
  assert.throws(()=>clearExpiredVerification({...owner,checkFresh(){throw Error('expired')}},now));
  assert.deepEqual(clearExpiredVerification(owner,now),{sessions:1,challenges:1});
  for(const table of ['verification_sessions','verification_challenges'])
    assert.equal(store.prepare("SELECT count(*) n FROM "+table+" WHERE scope IN ('just','active')").get()?.n,2);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='verification.expired-security-records-cleared'").get()?.n,1);
});
