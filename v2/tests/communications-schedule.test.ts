import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import type {Venue} from '../lib/common';
import type {Access} from '../lib/access';
import {db} from '../lib/db';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {reminderDue} from '../lib/guest-copy';
import {changeRule,dispatch,dispatchScheduled,dryRunSchedule,rules,scheduleTicks} from '../lib/communications';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const){
  Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
  config.operationalSettings.customerExperienceTimes[venue].showStarts='19:31';
}
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
const owner:Access={user:{id:'owner',name:'Owner',role:'owner'},check(){},checkFresh(){}};
const reviewer:Access={...owner,user:{id:'guest',name:'Fictional guest',role:'reviewer'}};
let show=0;
function buy(date:string,venue:Venue='cape-town',actor='guest'){
  const showId=++show;
  store.prepare("INSERT INTO shows VALUES(?,?,?,'19:31','active',0,'{}','{}','{}')").run(showId,venue,date);
  const input:GuestDraft={kind:'booking',venue,showId,zone:'golden-circle',guests:2,first:'Dawn',last:'Guest',
    phone:'0821234567',email:'test@example.invalid',callback:false,attending:'',requests:'',company:'',
    meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  return placeGuest(actor,input,randomUUID(),reviewGuest(input).version,true);
}
const minute=60000,day=86400000;
const pre='pre-show',review='post-show-review';
const slot=(date:string)=>Date.parse(date+'T19:31:00+02:00');
const state=(ref:string,topic:string)=>store.prepare('SELECT state,attempts,outbox_id,reason FROM message_deliveries WHERE ref=? AND topic=?').get(ref,topic);
const count=(table:string)=>store.prepare('SELECT count(*) n FROM '+table).get()?.n;
const changes=()=>store.prepare('SELECT total_changes() AS n').get()?.n;
function toggle(topic:string,enabled:boolean){
  const current=rules().find(r=>r.topic===topic)!;
  changeRule(owner,{topic,enabled,revision:current.revision});
}

test('read-only dry run requires a fresh owner and respects both release schedules including midnight rollover',()=>{
  const cron=JSON.parse(readFileSync('../vercel.json','utf8')).crons;
  assert.equal(cron.find((r:{path:string})=>r.path.includes('pre_show_reminder')).schedule,'*/15 * * * *');
  assert.equal(cron.find((r:{path:string})=>r.path.includes('/reviews/run')).schedule,'7,22,37,52 * * * *');
  const midnight=Date.parse('2099-01-01T00:00:00+02:00');
  for(let m=0;m<60;m++){
    const {pre,review}=scheduleTicks(midnight+m*minute+59_999);
    assert.equal(pre,midnight+15*minute*Math.floor(m/15));
    assert.equal(review,midnight+7*minute+15*minute*Math.floor((m-7)/15));
  }
  const before=changes();
  assert.throws(()=>dryRunSchedule(reviewer),{status:403});
  let checks=0;
  assert.throws(()=>dryRunSchedule({...owner,checkFresh(){if(++checks===2)throw Error('expired')}}),/expired/);
  const preview=dryRunSchedule(owner);
  assert.ok(preview.workflows.every(row=>!row.enabled&&!row.total));
  assert.equal(changes(),before);
  assert.equal(store.prepare("SELECT 1 FROM sqlite_schema WHERE name='message_deliveries'").get(),undefined);
});

test('quarter-hour polls start at the correct boundary and delayed workers finish only still-eligible work',()=>{
  toggle(pre,true);toggle(review,true);
  const before=buy('2099-01-03'),invited=buy('2099-01-01','johannesburg'),declined=buy('2099-01-01','cape-town','declined');
  const now=slot('2099-01-02');
  assert.equal(reminderDue(before.date,before.venue),now);
  store.exec("INSERT INTO review_preferences VALUES('declined',0,1)");
  assert.equal(dispatchScheduled(now).delivered,6); // Three booking confirmations and three receipts.
  assert.equal(dispatchScheduled(now+6*minute-1).delivered,0);
  const previous=changes();
  const report=dryRunSchedule(owner,now+6*minute);
  assert.deepEqual(report.workflows.map(r=>[r.total,r.eligible,r.suppressed]),[[0,0,0],[2,1,1]]);
  assert.equal(changes(),previous);
  assert.doesNotMatch(JSON.stringify(report),/Guest|@|ZNG-|invitation=/);
  assert.deepEqual(dispatchScheduled(now+8*minute),{delivered:1,suppressed:1,failed:0});
  assert.equal(state(invited.ref,review)?.state,'delivered');
  assert.equal(state(declined.ref,review)?.state,'suppressed');
  assert.equal(count('review_invitations'),1);
  assert.equal(dispatchScheduled(now+14*minute-1).delivered,0);
  assert.equal(state(before.ref,pre),undefined);
  assert.equal(dryRunSchedule(owner,now+14*minute).workflows[0].eligible,1);
  assert.equal(dispatchScheduled(now+20*minute-1).delivered,1);
  assert.equal(state(before.ref,pre)?.state,'delivered');
  assert.deepEqual(dispatchScheduled(now+20*minute-1),{delivered:0,suppressed:0,failed:0});
  assert.equal(count('review_invitations'),1);
  toggle(review,false);
});

test('a missed window cannot re-open on restart, and a cancelled show never receives a reminder',()=>{
  const expired=buy('2099-01-05'),cancelled=buy('2099-01-06');
  store.prepare("UPDATE shows SET status='cancelled' WHERE id=?").run(cancelled.showId);
  const late=slot('2099-01-04')+20*minute;
  dispatchScheduled(late);dispatchScheduled(late+day-minute);
  assert.equal(state(expired.ref,pre),undefined);
  assert.equal(state(cancelled.ref,pre),undefined);
});

test('a bounded cohort resumes after rollback and later polls without duplicate claims, historical replay or discarded overflow',()=>{
  const refs=Array.from({length:53},(_,i)=>buy('2099-01-08',i%2?'cape-town':'johannesburg').ref);
  const now=slot('2099-01-07')+14*minute;
  // Each of the 53 orders has one immediate confirmation and one receipt.
  for(const amount of [50,50,6,0])assert.equal(dispatchScheduled(now-minute).delivered,amount);
  const previous=changes();
  const cohort=dryRunSchedule(owner,now).workflows[0];
  assert.deepEqual([cohort.total,cohort.eligible,cohort.pending],[53,50,3]);
  assert.equal(changes(),previous);
  store.exec(`CREATE TRIGGER fail_round BEFORE INSERT ON events WHEN new.action='notification.scheduled'
    BEGIN SELECT RAISE(ABORT,'interrupted'); END;`);
  assert.throws(()=>dispatchScheduled(now),/interrupted/);
  store.exec('DROP TRIGGER fail_round');
  assert.equal(dryRunSchedule(owner,now+1).workflows[0].eligible,50);
  assert.equal(refs.filter(ref=>state(ref,pre)).length,0);
  assert.equal(dispatchScheduled(now+30_000).delivered,50);
  assert.equal(dryRunSchedule(owner,now+minute).workflows[0].total,3);
  // Reopen an independent in-memory copy in a new Node process. The complete
  // fixture stays in private pipes and no preview or persistent files are used.
  const tables=['environment','shows','customers','bookings','guest_orders','outbox','message_rules','message_deliveries'];
  const rows=tables.map(table=>store.prepare('SELECT * FROM '+table).all().map(row=>Object.values(row)));
  const fresh=execFileSync(process.execPath,['--import','tsx','tests/communications-restart.mjs'],{
    input:JSON.stringify({rows,now:now+minute}),encoding:'utf8',env:{...process.env,Z2_MEMORY:'1'}});
  assert.deepEqual(JSON.parse(fresh),[3,0]);
  assert.equal(dispatchScheduled(now+minute).delivered,3);
  assert.equal(dispatchScheduled(now+minute).delivered,0);
  assert.ok(refs.every(ref=>state(ref,pre)?.attempts===1));
  assert.equal(store.prepare("SELECT json_extract(data,'$.carry') n FROM events WHERE action='notification.scheduled' ORDER BY id DESC LIMIT 1 OFFSET 1").get()?.n,3);
});

test('invalid contacts are forecast without claims and failed reminders must satisfy the current schedule on retry',()=>{
  const first=buy('2099-01-10'),second=buy('2099-01-10','johannesburg');
  const now=slot('2099-01-09')+14*minute;
  dispatchScheduled(now-minute);
  store.prepare("UPDATE bookings SET details=json_remove(details,'$.customer.email') WHERE ref IN (?,?)").run(first.ref,second.ref);
  const before=changes();
  assert.equal(dryRunSchedule(owner,now).workflows[0].failed,2);
  assert.equal(changes(),before);
  assert.equal(dispatchScheduled(now).failed,2);
  store.prepare("UPDATE bookings SET details=json_set(details,'$.customer.email','example@example.invalid') WHERE ref IN (?,?)").run(first.ref,second.ref);
  const successful=Number(state(first.ref,pre)?.outbox_id),stale=Number(state(second.ref,pre)?.outbox_id);
  assert.equal(dispatchScheduled(now+1).delivered,0);
  assert.throws(()=>dispatch(now+2,reviewer,successful),{status:403});
  assert.equal(dispatch(now+3,owner,successful).delivered,1);
  assert.throws(()=>dispatch(now+4,owner,successful),{status:409});
  config.operationalSettings.customerExperienceTimes.johannesburg.showStarts='19:30';
  store.prepare('UPDATE environment SET settings=?').run(JSON.stringify(config));
  assert.equal(dispatch(now+5,owner,stale).suppressed,1);
  assert.match(String(state(second.ref,pre)?.reason),/schedule/);
  assert.equal(state(second.ref,pre)?.attempts,2);
  assert.deepEqual(store.prepare('PRAGMA foreign_key_check').all(),[]);
});
