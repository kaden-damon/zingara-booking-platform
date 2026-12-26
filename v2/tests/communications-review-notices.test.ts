import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import type {Access} from '../lib/access';
import type {Venue} from '../lib/common';
import type {GuestDraft} from '../lib/guest-types';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {staffList} from '../lib/staff';
import {placeGuest,reviewGuest} from '../lib/guest';
import {actOnReview} from '../lib/communications-reviews';
import {reviewList} from '../lib/communications-report';
import {reviewNoticeDesk,saveReviewWorkflow} from '../lib/communications-review-notices';
import {saveNotice,staffNotices,type ReviewTopic} from '../lib/communications-staff';
import {dispatchScheduled,installCommunications} from '../lib/communications';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
const owner:Access={user:{id:'owner',name:'Owner',role:'owner'},check(){},checkFresh(){}};
const person=(id:string):Access=>({...owner,user:{id,name:id,role:'reviewer'}});
const guest=person('guest'),primary=person('primary'),copy=person('copy'),foreign=person('foreign'),other=person('other');
installAuth(store);installCommunications();staffList(owner.user);
for(const {user} of [owner,primary,copy,foreign,other]){
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'fixture','unused','paired')").run(user.id,user.name,user.role);
  if(user.role==='reviewer')store.prepare("INSERT INTO staff_grants VALUES(?,1,'marketing',?,1)")
    .run(user.id,JSON.stringify([user.id==='foreign'?'johannesburg':'cape-town']));
}
const immediate='review-alert',daily='daily-review';
const due=Date.parse('2100-01-02T08:00:00+02:00'),hour=3600000,day=24*hour;
const begin=due-hour;
const to={id:'primary',copy:'to',version:1},cc={id:'copy',copy:'cc',version:1};
const route=(topic:ReviewTopic)=>({action:'route',topic,venue:'cape-town',revision:0,recipients:[to,cc]});
const setting=(topic:ReviewTopic,revision=0,enabled=true)=>({action:'review-workflow',topic,revision,enabled,routes:[1,1],...(topic===daily?{time:'08:00'}:{})});
const history=(access:Access,topic:ReviewTopic)=>reviewNoticeDesk(access.user).history.filter(row=>row.topic===topic);
const runs=(topic:ReviewTopic)=>reviewNoticeDesk(owner.user).runs.filter(r=>r.topic===topic);
const preference=(enabled:boolean,revision:number)=>({action:'subscription',topic:daily,enabled,revision});
let n=0;
function submit(now:number,venue:Venue='cape-town',rating=2,privacyRequested=true){
  const showId=++n;
  store.prepare("INSERT INTO shows VALUES(?,?,'2100-01-01','19:30','active',0,'{}','{}','{}')").run(showId,venue);
  const draft:GuestDraft={kind:'booking',showId,venue,guests:2,zone:'golden-circle',first:'Lake',last:'Guest',
    email:'test@example.invalid',phone:'0821234567',company:'',callback:false,attending:'',requests:'',meals:{},
    consent:true,ageVersion:ageRestrictionPolicy.version};
  const {ref}=placeGuest(guest.user.id,draft,randomUUID(),reviewGuest(draft).version,true);
  const result=actOnReview(owner,{action:'link',ref},now-1);
  assert.ok('invitation' in result&&result.invitation);
  const input={action:'submit',id:result.invitation,rating,ambienceRating:5,foodRating:4,valueRating:5,serviceRating:3,
    privacyRequested,contactRequested:true,reviewText:'Fictional confidential guest feedback about service.'};
  actOnReview(guest,input,now);
  assert.throws(()=>actOnReview(guest,input,now),{status:409});
  return ref;
}
test('fresh owner enables scoped management notices separately from personal summary subscriptions',()=>{
  assert.ok(reviewNoticeDesk(owner.user).settings.every(row=>!row.enabled));
  assert.equal(reviewNoticeDesk(primary.user).settings.length,0);
  assert.equal(reviewNoticeDesk(primary.user).routes.length,0);
  assert.equal(reviewNoticeDesk(primary.user).subscriptions[0].topic,daily);
  assert.equal(reviewNoticeDesk(owner.user).subscriptions[0].enabled,false);
  assert.throws(()=>staffNotices(primary.user),{status:403});
  assert.throws(()=>reviewNoticeDesk(guest.user),{status:403});
  assert.throws(()=>saveReviewWorkflow(primary,setting(daily),begin),{status:403});
  assert.throws(()=>saveNotice(primary,route(immediate)),{status:403});
  assert.throws(()=>saveNotice(primary,{...preference(true,0),topic:immediate}),{status:403});
  assert.throws(()=>saveReviewWorkflow(owner,{...setting(daily),routes:[0,0]},begin),{status:400});
  assert.throws(()=>saveReviewWorkflow(owner,{...setting(daily),time:'24:05'},begin),{status:400});
  submit(begin-1000);
  for(const topic of [immediate,daily] as const){
    assert.throws(()=>saveNotice(owner,{...route(topic),recipients:[{...to,id:'foreign'}]}),{status:400});
    saveNotice(owner,route(topic));
    saveNotice(owner,{...route(topic),venue:'johannesburg',recipients:[{...to,id:'foreign'}]});
    assert.throws(()=>saveReviewWorkflow(owner,{...setting(topic),routes:[0,0]},begin),{status:409});
    let checks=0;
    assert.throws(()=>saveReviewWorkflow({...owner,checkFresh(){if(++checks===2)throw Error('revoked')}},setting(topic),begin),/revoked/);
    saveReviewWorkflow(owner,setting(topic),begin);
    assert.throws(()=>saveReviewWorkflow(owner,setting(topic),begin),{status:409});
  }
  dispatchScheduled(begin);
  assert.equal(history(primary,immediate).length,0);
});
test('real guest submissions file exactly one alert per active recipient, isolate venues and keep private text in the review record',()=>{
  const ref=submit(begin+1);
  submit(begin+2,'johannesburg',5,false);
  dispatchScheduled(begin+3);dispatchScheduled(begin+4);
  const [item]=history(primary,immediate);
  assert.equal(item.subject,'Anonymous just submitted a 2 star private review');
  assert.match(item.detail,/Needs attention/);
  assert.match(item.detail,/Guest requested contact/);
  assert.equal(item.copy,'to');
  assert.equal(history(copy,immediate)[0].copy,'cc');
  assert.equal(history(primary,immediate).length,1);
  assert.equal(history(foreign,immediate)[0].venue,'johannesburg');
  assert.equal(history(other,immediate).length,0);
  assert.equal(staffNotices(owner.user).history.length,0);
  assert.doesNotMatch(JSON.stringify(history(primary,immediate)),/Lake|test@|confidential|invitation=/);
  assert.equal(reviewList(primary.user,new URL(item.link,'http://localhost:4270').searchParams).item?.ref,ref);
  assert.equal(runs(immediate).length,2);
});
test('temporary filing failure preserves the guest submission, then the next worker files the pending alert once',()=>{
  store.exec(`CREATE TRIGGER pause_copy BEFORE INSERT ON staff_notice_copies WHEN new.topic='review-alert'
    BEGIN SELECT RAISE(ABORT,'temporary failure'); END;`);
  submit(begin+5,'cape-town',4);
  assert.equal(history(primary,immediate).length,1);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='notification.review-pending'").get()?.n,1);
  // A staff filing failure does not roll back the guest confirmation or receipt.
  assert.equal(dispatchScheduled(begin+6).delivered,2);
  assert.equal(dispatchScheduled(begin+7).delivered,0);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='notification.review-batch-pending'").get()?.n,1);
  store.exec('DROP TRIGGER pause_copy');
  dispatchScheduled(begin+8);dispatchScheduled(begin+9);
  assert.equal(history(primary,immediate).length,2);
  assert.equal(history(copy,immediate).length,2);
  assert.equal(runs(immediate).length,3);
});
test('daily summaries honour [start,end), release rating metrics, opt-out, one-hour cutoff, empty days and no automatic backfill',()=>{
  saveNotice(copy,preference(false,0));
  dispatchScheduled(due-1);
  assert.equal(runs(daily).length,0);
  submit(due,'cape-town',1);
  dispatchScheduled(due);dispatchScheduled(due+1);
  assert.equal(history(primary,daily).length,1);
  const [digest]=history(primary,daily);
  assert.equal(digest.subject,'Daily Review Summary - 2 new reviews');
  assert.match(digest.detail,/Average rating: 3\.0\nNeeds attention: 1\nPublished: 0\nAwaiting review: 2/);
  assert.doesNotMatch(digest.detail,/Lake|@|confidential|Johannesburg/);
  assert.equal(history(foreign,daily)[0].subject,'Daily Review Summary - 1 new review');
  assert.equal(history(copy,daily).length,0);
  assert.equal(history(other,daily).length,0);
  assert.equal(runs(daily).length,2);
  saveNotice(copy,preference(true,1));
  dispatchScheduled(due+day+hour);
  assert.equal(runs(daily).length,2);
  dispatchScheduled(due+day*2+hour-1);
  assert.equal(history(copy,daily).length,1);
  assert.equal(history(primary,daily)[0].subject,'Daily Review Summary - 1 new review');
  assert.equal(history(foreign,daily).length,1);
  assert.equal(runs(daily).filter(r=>r.state==='empty').length,1);
  saveReviewWorkflow(owner,setting(daily,1,false),due+day*3);
  submit(due+day*3+1);
  saveReviewWorkflow(owner,setting(daily,2),due+day*3+10);
  dispatchScheduled(due+day*3+20);
  dispatchScheduled(due+day*4);
  assert.equal(history(primary,daily).length,2);
  assert.equal(history(copy,daily).length,1);
  assert.throws(()=>store.exec('DELETE FROM review_notice_runs'),/Retain/);
  assert.throws(()=>store.exec("UPDATE review_notice_runs SET state='empty'"),/Immutable/);
});
test('route authority and paired-account version must still hold at delivery and readback',()=>{
  store.exec("UPDATE auth_accounts SET version=2 WHERE id='primary'; UPDATE staff_grants SET account_version=2 WHERE actor='primary'");
  assert.equal(history(primary,daily).length,0);
  const earlier=history(copy,immediate).length;
  submit(due+day*4+2);
  assert.equal(history(copy,immediate).length,earlier);
  assert.equal(runs(immediate)[0].state,'no-primary');
  dispatchScheduled(due+day*5);
  assert.ok(runs(daily).some(r=>r.state==='no-primary'));
  assert.equal(history(copy,daily).length,1);
  store.exec("UPDATE auth_accounts SET enabled=0 WHERE id='copy'");
  assert.throws(()=>reviewNoticeDesk(copy.user),{status:403});
  assert.deepEqual(store.prepare('PRAGMA foreign_key_check').all(),[]);
});
