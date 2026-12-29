import {compose,composeOptions} from '../lib/communications-compose';
import {activePause,pausedFor,pauses,changePause} from '../lib/communications-pauses';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {physicalTableDefinitions} from '@/lib/physicalTables';
import {createMonthlyGuestReviewPdf} from '@/lib/reviews/monthlyGuestReviewReport';
import {db} from '../lib/db';
import {placeGuest,reviewGuest} from '../lib/guest';
import {transferBooking,transferOptions} from '../lib/register-transfer';
import {manageBooking} from '../lib/management';
import {installAuth} from '../lib/auth-store';
import {staffList} from '../lib/staff';
import {changeRule,dispatch,mailbox,rules,schedulePreview} from '../lib/communications';
import {actOnReview,guestInvitations,invitationText,reviewPreference} from '../lib/communications-reviews';
import {monthlyReviews,publishedReviews,reviewList} from '../lib/communications-report';
import type {GuestDraft} from '../lib/guest-types';
import type {Actor,Venue} from '../lib/common';
process.env.Z2_MEMORY='1';
const store=db(),config=structuredClone(defaultVenueSettings);
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
for(const v of ['cape-town','johannesburg'] as const)Object.assign(config.operationalSettings.publicBookings[v],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
const owner:Actor={id:'owner',name:'Owner',role:'owner'},guest:Actor={id:'guest',name:'Guest',role:'reviewer'};
const other={...guest,id:'other'};
const access=(user:Actor)=>({user,check:()=>{},checkFresh:()=>{}});
const later=Date.parse('2099-03-01T18:00:00+02:00'),day=86400000;
let id=0;
function show(date:string,venue:Venue='cape-town'){
  store.prepare("INSERT INTO shows VALUES(?,?,?,'18:00','active',0,?,'{}','{}')")
    .run(++id,venue,date,JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{'golden-circle':1250}}));
  for(const t of physicalTableDefinitions)store.prepare("INSERT INTO tables(show_id,code,zone,capacity,status,physical,configured,override) VALUES(?,?,?,?,'available',1,1,0)")
    .run(id,t.code,t.zoneId,t.defaultCapacity);
  return id;
}
function buy(date='2099-02-28',user=guest,venue:Venue='cape-town'){
  const draft:GuestDraft={kind:'booking',showId:show(date,venue),venue,guests:2,zone:'golden-circle',first:'Lake',last:'Guest',
    email:'review@example.invalid',phone:'+27 82 123 4567',company:'',requests:'',attending:'',callback:false,meals:{},consent:true,
    ageVersion:ageRestrictionPolicy.version};
  return placeGuest(user.id,draft,randomUUID(),reviewGuest(draft).version,true);
}
const run=(user:Actor,body:Record<string,unknown>,now=later)=>actOnReview(access(user),body,now);
const base={action:'submit',rating:3,foodRating:5,ambienceRating:4,valueRating:3,serviceRating:2,privacyRequested:true,contactRequested:true,
  reviewText:'The show was wonderful. Service was slow during dinner.'};
const feed=(params='')=>publishedReviews(new URLSearchParams(params));
const report=(params='month=2099-02')=>monthlyReviews(owner,new URLSearchParams(params),later+1);
const invitation=(ref:string)=>guestInvitations(guest,undefined,later).find(i=>i.ref===ref)!;
const messages=(ref:string,topic:string,user=guest)=>{
  const filters={q:ref,topic};
  const {rows}=mailbox(user,filters,true);
  return mailbox(user,{...filters,id:String(rows[0]?.id)},true);
};
test('automated review invitations preserve exact copy, timing, unique attendance and opt-out evidence',()=>{
  const source=readFileSync('../src/lib/workflows/automatedWorkflows.ts','utf8');
  assert.ok(source.includes('body: `'+invitationText+'`'));
  const subject='Rate your Zingara experience';
  assert.ok(source.includes('subject: "'+subject+'"'));
  assert.equal(rules().find(r=>r.topic==='post-show-review')!.enabled,false);
  const order=buy(),declined=buy(undefined,other),tooLate=buy('2099-02-27');
  store.prepare("UPDATE tickets SET status='checked_in' WHERE id=?").run(order.tickets[0].id);
  dispatch(later);
  assert.equal(messages(order.ref,'post-show-review').count,0);
  const change={action:'preference',revision:0,enabled:false};
  run(other,change);
  assert.throws(()=>run(other,change),{status:409});
  assert.equal(reviewPreference(guest.id).enabled,true);
  changeRule(access(owner),{topic:'post-show-review',enabled:true,revision:0});
  assert.equal(schedulePreview(owner,later-1).reviews,1); // the previous day is still in its final millisecond
  assert.equal(schedulePreview(owner,later).reviews,2);
  assert.deepEqual(dispatch(later),{delivered:1,suppressed:1,failed:0});
  assert.equal(dispatch(later).delivered,0);
  assert.equal(messages(tooLate.ref,'post-show-review').count,0);
  assert.equal(messages(declined.ref,'post-show-review',other).count,0);
  assert.equal(mailbox(owner,{q:declined.ref,state:'suppressed'},false).count,1);
  const row=invitation(order.ref);
  assert.equal(row.verified,true);assert.equal(row.state,'ready');
  const body=messages(order.ref,'post-show-review').body!;
  assert.equal(body.subject,subject);
  assert.deepEqual(body.from,{name:'Zingara',address:'bookings@zingara.co.za'});
  assert.equal(body.message,invitationText.replace('{{customerName}}','Lake Guest').replace('{{showName}}',config.showTitle)
    .replace('{{reviewUrl}}','http://localhost:4270/communications/reviews/guest?invitation='+row.id));
  assert.equal(guestInvitations(other,row.id,later).length,0);
  assert.throws(()=>run(other,{...base,id:row.id}),{status:404});
  assert.throws(()=>run(guest,{...base,reviewText:'<b>invalid review text</b>',id:row.id}),{status:400});
  assert.throws(()=>run(guest,{...base,id:row.id,foodRating:true}),{status:400});
  run(guest,{...base,id:row.id});
  assert.throws(()=>run(guest,{...base,id:row.id}),{status:409});
  const {item}=reviewList(owner,new URLSearchParams({id:row.id,contact:'contact_requested',privacy:'private'}));
  assert.equal(item?.alert,'Lake G. just submitted a 3 star private review');
  assert.throws(()=>run(guest,{id:row.id,action:'publish',revision:1}),{status:403});
  assert.throws(()=>run(owner,{id:row.id,action:'publish',revision:1}),{status:409});
  assert.equal(feed().reviews.length,0);
  run(owner,{id:row.id,action:'publish_anonymous',revision:1});
  assert.throws(()=>run(owner,{id:row.id,action:'feature',revision:1}),{status:409});
  run(owner,{id:row.id,action:'feature',revision:2});
  const shared=new URLSearchParams({id:row.id});
  assert.equal(reviewList(owner,shared).item?.status,'published');
  assert.throws(()=>reviewList(guest,shared),{status:403});
  assert.throws(()=>reviewList(owner,new URLSearchParams({id:randomUUID()})),{status:404});
  const published=feed('featured=true');
  assert.equal(published.reviews[0].displayName,'Anonymous');
  assert.equal(published.reviews[0].verifiedGuest,true);
  assert.doesNotMatch(JSON.stringify(published),/Guest G|Lake|@|ZNG-|contactRequested/);
  const {report:month}=report();
  assert.equal(month.total,1);assert.equal(month.invitedBookings,1);assert.equal(month.matchedResponses,1);
  assert.equal(report('month=2099-03&basis=submission').report.total,1);
  assert.equal(report('month=2099-02&basis=submission').report.total,0);
  assert.equal(report('month=2099-02&category=food&stars=3').report.total,0);
  assert.equal(report('month=2099-02&category=food&stars=3').report.invitedBookings,1);
  assert.equal(Buffer.from(createMonthlyGuestReviewPdf(month)).subarray(0,4).toString(),'%PDF');
  run(owner,{id:row.id,action:'unpublish',revision:3});
  assert.equal(feed().reviews.length,0);
  run(owner,{id:row.id,action:'contact',revision:4});
  run(owner,{id:row.id,action:'undo_contact',revision:5});
  const reply={id:row.id,action:'reply',revision:6,message:'Thank you <guest>.'};
  let attempts=0;
  assert.throws(()=>actOnReview({...access(owner),checkFresh:()=>{if(++attempts===2)throw Error('Expired')}},reply,later),/Expired/);
  assert.equal(messages(order.ref,'review-reply').count,0);
  run(owner,reply);
  assert.throws(()=>run(owner,reply),{status:409});
  assert.throws(()=>run(owner,{id:row.id,action:'undo_contact',revision:7}),{status:409});
  assert.match(messages(order.ref,'review-reply').body!.html,/Thank you &lt;guest&gt;/);
  assert.equal(messages(order.ref,'review-reply',other).count,0);
  assert.equal(reviewList(owner,new URLSearchParams('contact=contacted&reply=replied&status=not_published')).count,1);
  assert.throws(()=>store.prepare("UPDATE guest_reviews SET content='{}' WHERE id=?").run(row.id));
  assert.throws(()=>store.prepare('DELETE FROM review_replies WHERE review=?').run(row.id));
});
test('manual links expire, respect recipient drift, role scope and privacy across bulk moderation',()=>{
  const orders=[buy(),buy(),buy(),buy(undefined,guest,'johannesburg')];
  const ids=orders.map(order=>{
    run(owner,{action:'link',ref:order.ref});
    assert.throws(()=>run(owner,{action:'invite',ref:order.ref}),{status:409});
    const row=invitation(order.ref);
    assert.equal(row.verified,false);
    return row.id;
  });
  assert.throws(()=>run(guest,{...base,id:ids[0]},later+30*day),{status:410});
  store.prepare("UPDATE bookings SET details=json_set(details,'$.customer.email','changed@example.invalid') WHERE ref=?").run(orders[0].ref);
  assert.throws(()=>run(guest,{...base,id:ids[0]}),{status:410});
  run(guest,{...base,id:ids[1],privacyRequested:false,rating:5});
  run(guest,{...base,id:ids[2],reviewText:'I am Lake, we loved the brilliant show.'});
  run(guest,{...base,id:ids[3]});
  assert.throws(()=>run(owner,{action:'bulk',items:[
    {action:'publish',id:ids[1],revision:1},{action:'publish_anonymous',id:ids[2],revision:1},
  ]}),{status:409});
  assert.equal(feed().reviews.length,0);
  installAuth(store);
  staffList(owner);
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('staff','Team','reviewer','fiction','fiction','fiction')").run();
  store.prepare("INSERT INTO staff_grants VALUES('staff',1,'marketing','[\"cape-town\"]',1)").run();
  const staff={...other,id:'staff'};
  assert.equal(reviewList(staff,new URLSearchParams()).count,2);
  assert.throws(()=>run(staff,{action:'publish_anonymous',revision:1,id:ids[3]}),{status:404});
  assert.throws(()=>monthlyReviews(staff,new URLSearchParams('month=2099-02')),{status:403});
  run(staff,{action:'publish',revision:1,id:ids[1]});
  assert.equal(feed('venue=cape-town').reviews[0].displayName,'Lake G.');
  assert.equal(feed('venue=johannesburg').reviews.length,0);
  dispatch(later);
  assert.equal(mailbox(staff,{q:orders[3].ref},false).count,0);
  assert.ok(mailbox(staff,{q:orders[2].ref},false).count>0);
  assert.equal(mailbox(staff,{},false).pending,0);
  store.prepare("UPDATE auth_accounts SET enabled=0 WHERE id='staff'").run();
  assert.throws(()=>reviewList(staff,new URLSearchParams()),{status:403});
  assert.throws(()=>mailbox(staff,{},false),{status:403});
});
test('moved ticket and cancellation envelopes follow the actual booking and never include a stale live ticket',()=>{
  const {ref}=buy('2099-04-01'),destination=show('2099-04-02');
  dispatch();
  const request={kind:'ticket-resend',action:'preview',ref,venue:'cape-town'};
  const before=compose(access(owner),request);
  assert.ok('version' in before);
  const options=transferOptions(owner,ref),target=options.shows.find(s=>s.id===destination)!;
  transferBooking(access(owner),{ref,destination,signature:target.signature,revision:options.revision,request:randomUUID()});
  dispatch();
  const moved=messages(ref,'booking-transfer');
  assert.equal(moved.count,1);assert.match(moved.body!.message,/April 2099/);
  const resend={...request,action:'file',version:before.version,request:randomUUID()};
  assert.throws(()=>compose(access(owner),resend),{status:409});
  const current=compose(access(owner),request);
  assert.ok('version' in current);
  assert.notEqual(current.message,before.message);
  compose(access(owner),{...resend,version:current.version});
  assert.equal(messages(ref,'ticket-resend').body!.message,current.message);
  const preview=manageBooking(access(owner),{ref,action:'cancellation-preview'},true);
  assert.ok('revision' in preview);
  const cmd={ref,action:'cancel',revision:preview.revision,request:randomUUID(),reason:'Fictional cancellation'};
  manageBooking(access(owner),cmd,true);manageBooking(access(owner),cmd,true);
  assert.throws(()=>compose(access(owner),request),{status:404});
  dispatch();dispatch();
  const notice=messages(ref,'cancellation-refund');
  assert.equal(notice.count,1);
  assert.equal(notice.body!.subject,'Cancellation notice for '+ref);
  assert.match(notice.body!.message,/Any eligible refund will be reviewed by the box office\./);
  assert.doesNotMatch(notice.body!.message,/live ticket|\/book\?ref|Fictional cancellation/i);
  assert.throws(()=>run(owner,{action:'invite',ref},later+50*day),{status:404});
});
test('pending EFT messages never disclose an obsolete receipt amount, while filed evidence is preserved',()=>{
  const order=buy('2099-05-10');
  const booking=store.prepare('SELECT id,paid FROM bookings WHERE ref=?').get(order.ref)!;
  const receipt=store.prepare('SELECT id FROM receipts WHERE booking_id=?').get(booking.id)!;
  const queue=()=>store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'payment-received',?)")
    .run(booking.id,JSON.stringify({ref:order.ref,receipt:receipt.id,amount:booking.paid}));
  dispatch();
  const snapshot=messages(order.ref,'payment-received').body;
  assert.ok(snapshot);
  queue();dispatch();
  assert.equal(mailbox(owner,{q:order.ref,topic:'payment-received',state:'suppressed',search:'Receipt already filed.'},false).count,1);
  queue();store.prepare('UPDATE receipts SET amount=amount-1 WHERE id=?').run(receipt.id);dispatch();
  queue();store.prepare("UPDATE receipts SET amount=?,status='reversed' WHERE id=?").run(booking.paid,receipt.id);dispatch();
  assert.equal(mailbox(owner,{q:order.ref,topic:'payment-received',state:'suppressed',search:'Receipt changed'},false).count,2);
  assert.equal(messages(order.ref,'payment-received').count,1);
  assert.deepEqual(messages(order.ref,'payment-received').body,snapshot);
});

test('Operational pause permissions, independent channels, revision and immutable evidence survive failures and dispatch',()=>{
  const {ref,showId}=buy('2099-06-01');
  const outside=buy('2099-06-01',other,'johannesburg');
  const booking=store.prepare('SELECT customer_id,id,paid FROM bookings WHERE ref=?').get(ref)!;
  const customer=Number(booking.customer_id);
  const foreign=Number(store.prepare('SELECT customer_id FROM bookings WHERE ref=?').get(outside.ref)?.customer_id);
  const now=Date.parse('2099-05-31T12:00:00+02:00'),hour=3600000;
  installAuth(store);staffList(owner);
  const staff={...guest,id:'crm-staff'};
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('crm-staff','CRM','reviewer','fiction','fiction','fiction')").run();
  store.prepare("INSERT INTO staff_grants VALUES('crm-staff',1,'box-office','[\"cape-town\"]',1)").run();
  const command={customer,channel:'email',revision:0,request:randomUUID(),action:'pause',reason:'Other',otherReason:'Reviewing corrections',duration:'1-hour'};
  const apply=(input:Record<string,unknown>,instant=now)=>changePause(access(staff),input,instant);
  assert.throws(()=>apply(command),{status:403});
  assert.throws(()=>pauses(staff,customer,now),{status:403});
  store.prepare("UPDATE staff_grants SET role='marketing' WHERE actor='crm-staff'").run();
  assert.throws(()=>apply({...command,customer:foreign}),{status:404});
  assert.throws(()=>apply({...command,otherReason:''}),{status:400});
  assert.throws(()=>apply({...command,duration:'forever'}),{status:400});
  let attempts=0;
  assert.throws(()=>changePause({...access(staff),checkFresh:()=>{if(++attempts===2)throw Error('Revoked')}},command,now),/Revoked/);
  assert.equal(pauses(staff,customer,now).rows.length,0);
  assert.equal(apply(command).channels[0].current?.expires,now+hour);
  assert.equal(apply(command,now+10).rows.length,1);
  assert.throws(()=>apply({...command,otherReason:'Changed'}),{status:409});
  assert.throws(()=>apply({...command,request:randomUUID()}),{status:409});
  apply({...command,request:randomUUID(),duration:'4-hours',channel:'push'});
  assert.equal(activePause(customer,'email',now+hour-1),true);
  assert.equal(activePause(customer,'email',now+hour),false);
  assert.equal(activePause(customer,'push',now+hour),true);
  assert.ok(pausedFor(Number(booking.id),'booking_confirmation',now));
  for(const kind of ['cancellation_notice','payment_confirmation','payment_link','refund_confirmation','ticket_resend'] as const)
    assert.equal(pausedFor(Number(booking.id),kind,now),false);
  dispatch(now);dispatch(now);
  const filter={q:ref,show:String(showId)};
  const history=mailbox(staff,filter,false);
  assert.equal(history.rows.length,2);
  assert.ok(!history.shows.some(s=>s.venue==='johannesburg'));
  assert.equal(mailbox(staff,{...filter,search:'temporarily PAUSED'},false).count,1);
  assert.equal(mailbox(staff,{...filter,search:'%'},false).count,0);
  assert.equal(mailbox(guest,filter,true).count,1);
  assert.equal(mailbox(guest,filter,true).rows[0].topic,'payment-received');
  const body=messages(ref,'payment-received').body!;
  assert.equal(mailbox(guest,{...filter,search:body.subject},true).count,1);
  assert.equal(mailbox(guest,{...filter,show:String(outside.showId)},true).count,0);
  const resume={...command,request:randomUUID(),action:'resume',revision:1};
  assert.equal(apply(resume,now+1).channels[0].current,null);
  assert.ok(activePause(customer,'push',now+1));
  assert.throws(()=>store.prepare('DELETE FROM customer_pauses WHERE customer=?').run(customer),/retained/);
  dispatch(now+hour);
  assert.equal(messages(ref,'booking-confirmation').count,0);
  store.prepare("UPDATE auth_accounts SET enabled=0 WHERE id='crm-staff'").run();
  assert.throws(()=>pauses(staff,customer,now+hour),{status:403});
});

test('Review invitation and personal response cannot bypass a pause or be backfilled after expiry',()=>{
  const {ref}=buy('2099-07-01');
  const customer=Number(store.prepare('SELECT customer_id FROM bookings WHERE ref=?').get(ref)?.customer_id);
  const now=Date.parse('2099-07-02T18:00:00+02:00'),hour=3600000;
  const pause=(revision:number,time:number)=>changePause(access(owner),{customer,channel:'email',action:'pause',
    reason:'Customer requested temporary pause',duration:'1-hour',revision,request:randomUUID()},time);
  const rule=rules().find(r=>r.topic==='post-show-review')!;
  if(!rule.enabled)changeRule(access(owner),{...rule,enabled:true});
  pause(0,now);
  dispatch(now);
  assert.equal(mailbox(owner,{q:ref,topic:'post-show-review',state:'suppressed'},false).count,1);
  assert.throws(()=>run(owner,{action:'invite',ref},now),{status:409});
  dispatch(now+hour);
  assert.equal(messages(ref,'post-show-review').count,0);
  const review=run(owner,{action:'invite',ref},now+hour);
  assert.ok(review&&'invitation' in review&&review.invitation);
  run(guest,{...base,id:review.invitation},now+hour);
  pause(1,now+hour+1);
  const response={id:review.invitation,action:'reply',revision:1,message:'Thank you for letting us know.'};
  assert.throws(()=>run(owner,response,now+hour+2),{status:409});
  assert.equal(messages(ref,'review-reply').count,0);
  run(owner,response,now+2*hour+1);
  assert.equal(messages(ref,'review-reply').count,1);
});

test('Custom guest notes require an exact preview and current recipient, preserve edited versions and never send a bulk campaign',()=>{
  const {ref,showId}=buy('2099-08-01');
  const now=Date.parse('2099-08-01T09:00:00+02:00');
  const write=(input:Record<string,unknown>,time=now)=>compose(access(owner),input,time);
  const base={ref,venue:'cape-town',subject:'Guest update · {{bookingRef}}',message:'Hello {{customerName}}\nDoors at {{showTime}}. <b>Example</b>'};
  const template={...base,name:'Doors',action:'template',revision:0};
  const draft={...base,action:'preview'};
  assert.throws(()=>compose(access(guest),draft,now),{status:403});
  assert.throws(()=>write({...draft,venue:'johannesburg'}),{status:404});
  assert.throws(()=>write({...draft,message:'{{ticketCode}}'}),{status:400});
  assert.throws(()=>write({...draft,subject:'{{customer',message:'Name}}'}),{status:400});
  assert.throws(()=>write({...draft,subject:'Unwanted\nheaders'}),{status:400});
  write(template);
  write({...template,revision:1,message:'Example'});
  assert.throws(()=>write({...template,message:'Changed'}),{status:409});
  const choices=composeOptions(owner);
  assert.deepEqual(choices.versions.map(row=>row.revision),[2,1]);
  assert.equal(choices.versions[1].message,base.message);
  assert.equal(Object.getPrototypeOf(choices.versions[1]),Object.prototype);
  assert.throws(()=>store.prepare("DELETE FROM message_templates WHERE name='Doors'").run(),/Retain/);
  const checked=write(draft);
  assert.ok('version' in checked);
  assert.equal(checked.subject,'Guest update · '+ref);
  assert.equal(checked.message,['Hello Lake Guest\nDoors at 18:00. <b>Example</b>','','AGE RESTRICTION',
    'No children under 13 will be admitted. Guests aged 13–18 require parental guidance.',
    'The Royal Countess is an adult-oriented dinner show and may include strong language, sexual innuendo and mature themes.'].join('\n'));
  const command={...base,version:checked.version,action:'file',request:randomUUID()};
  assert.throws(()=>write({...command,message:'Changed'}),{status:409});
  let checks=0;
  assert.throws(()=>compose({...access(owner),checkFresh:()=>{if(++checks===2)throw Error('Revoked')}},command,now),/Revoked/);
  assert.equal(messages(ref,'custom-message').count,0);
  const stored=write(command);
  assert.ok('id' in stored);
  const replay=write(command,now+1);
  assert.ok('id' in replay&&replay.id===stored.id&&replay.replay);
  const repeated=write({...command,request:randomUUID()},now+60000);
  assert.ok('id' in repeated&&repeated.id===stored.id&&repeated.replay);
  const fresh=write({...command,request:randomUUID()},now+60001);
  assert.ok('id' in fresh&&fresh.id!==stored.id);
  const {body,count}=messages(ref,'custom-message');
  assert.equal(count,2);
  assert.equal(body!.message,checked.message);
  assert.ok(!body!.html.includes('<b>Example</b>'));
  assert.equal(messages(ref,'custom-message',other).count,0);
  const booking=store.prepare('SELECT * FROM bookings WHERE ref=?').get(ref)!;
  changePause(access(owner),{customer:Number(booking.customer_id),channel:'email',action:'pause',
    reason:'Updating booking details',revision:0,request:randomUUID(),duration:'4-hours'},now+70000);
  const paused=write({...command,request:randomUUID()},now+180000);
  assert.ok('id' in paused&&paused.reason);
  assert.equal(messages(ref,'custom-message').count,2);
  assert.equal(mailbox(owner,{topic:'custom-message',q:ref,state:'suppressed'},false).count,1);
  const snapshot=store.prepare('SELECT count(*) n FROM outbox').get()?.n;
  const broadcast={action:'broadcast-preview',subject:'Doors',message:'Example',show:showId,channel:'email'};
  for(const channel of ['email','sms','push']){
    const result=write({...broadcast,channel,venue:'cape-town'});
    assert.ok('active' in result);
    assert.equal(result.active,1);
    assert.equal(result.guests,2);
    assert.equal(result.notice,'Delivery could not be confirmed, so no message was recorded as sent.');
    assert.throws(()=>write({...broadcast,channel,action:'broadcast'}),{status:400});
  }
  assert.throws(()=>write({...broadcast,venue:'johannesburg'}),{status:404});
  assert.throws(()=>write({...broadcast,channel:['email']}),{status:400});
  assert.equal(store.prepare('SELECT count(*) n FROM outbox').get()?.n,snapshot);
  store.prepare("UPDATE guest_orders SET actor='other' WHERE ref=?").run(ref);
  assert.throws(()=>write({...command,request:randomUUID()}),{status:409});
  store.prepare("UPDATE bookings SET status='cancelled' WHERE ref=?").run(ref);
  assert.throws(()=>write({...command,request:randomUUID()}),{status:404});
  const empty=write(broadcast);
  assert.ok('active' in empty&&empty.active===0&&empty.guests===0);
  assert.equal(empty.notice,'No active bookings are available for this broadcast.');
  assert.equal(store.prepare('SELECT count(*) n FROM outbox').get()?.n,snapshot);
});

test('manual show templates use a bounded venue sample, active counts and immutable drafts without bulk delivery',()=>{
  const {ref,showId}=buy('2099-08-02');
  const {templates}=composeOptions(owner);
  const count=()=>store.prepare('SELECT count(*) n FROM outbox').get()?.n;
  const before=count();
  const write=(input:Record<string,unknown>)=>compose(access(owner),input);
  assert.equal(templates.length,15);
  for(const template of templates){
    const draft={action:'audience-template',show:showId,venue:'cape-town',template:template.id,
      subject:template.subject,message:template.body,channel:template.channel};
    const result=write(draft);
    assert.ok('active' in result&&result.active===1);
    assert.ok(result.notice.includes('no message was recorded'));
    assert.throws(()=>compose(access(guest),draft),{status:403});
    assert.throws(()=>write({...draft,venue:'johannesburg'}),{status:404});
    if(template.trigger==='show-reminder'||template.trigger==='post-show-review'){
      assert.throws(()=>write({...draft,action:'manual-template',revision:0}),{status:409});
      if(template.channel==='email'){
        assert.equal(result.sender,template.trigger==='post-show-review'?'Zingara <bookings@zingara.co.za>':'Zingara Bookings <bookings@zingara.co.za>');
        if(template.trigger==='show-reminder')assert.ok(result.message.includes(ref));
      }
    }
  }
  const manual={action:'manual-template',template:'email-reservation-confirmed',venue:'cape-town',channel:'email',
    revision:0,subject:'Reservation {{bookingRef}}',message:'Hello {{customerName}} {{ticketCode}}'};
  assert.throws(()=>write({...manual,message:'{{secret}}'}),{status:400});
  write(manual);
  assert.throws(()=>write(manual),{status:409});
  write({...manual,channel:'sms',revision:1});
  assert.deepEqual(composeOptions(owner).edits.map(row=>row.channel),['sms','email']);
  const sample=write({...manual,action:'audience-template',show:showId});
  assert.ok('message' in sample&&sample.message.includes('Hello Lake Guest [protected]'));
  assert.equal(sample.subject,'Reservation '+ref);
  assert.throws(()=>store.exec('DELETE FROM manual_message_templates'),/Retain/);
  store.prepare("UPDATE bookings SET status='checked_in' WHERE ref=?").run(ref);
  const reminder=write({...manual,action:'audience-template',show:showId,template:'email-show-reminder'});
  assert.ok('active' in reminder&&reminder.active===0);
  assert.equal(count(),before);
});
