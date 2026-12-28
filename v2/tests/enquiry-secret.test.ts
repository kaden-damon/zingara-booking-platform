import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import type {Actor} from '../lib/common';
import {guestInfo,ledger,placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';
import {changeSecret,secretSettings} from '../lib/enquiry-secret';
import {enquiries,printWaitlist} from '../lib/enquiries';
import {changeRule,dispatch,mailbox} from '../lib/communications';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const owner:Actor={role:'owner',name:'Owner',id:'owner'};
const guest:Actor={role:'reviewer',name:'Guest',id:'guest'};
const access={user:owner,check:()=>{},checkFresh:()=>{}};
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
const insert=store.prepare("INSERT INTO shows VALUES(?,'cape-town',?,'19:30',?,0,'{}','{}','{}')");
for(let i=1;i<=6;i++)insert.run(i,'2099-02-0'+i,i===2?'active':'sold_out');
const draft:GuestDraft={kind:'waitlist',secret:true,showId:1,venue:'cape-town',zone:'',guests:4,first:'Amber',last:'Guest',phone:'0821234567',
  email:'amber@example.invalid',company:'',requests:'',attending:'',callback:false,meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
const place=(patch:Partial<GuestDraft>={},actor=guest.id,key=randomUUID())=>{
  const request={...draft,...patch};
  return placeGuest(actor,request,key,reviewGuest(request).version,true);
};
const feature='secret-guest-list',ack='secret-acknowledgement',staff='secret-staff';
function set(topic:string,enabled:boolean){
  const current=secretSettings(owner).find(row=>row.topic===topic)!;
  return changeSecret(access,{...current,enabled});
}

test('Secret Guest List starts OFF, enforces fresh management access, stale confirmation rejection, SQL and audit safeguards',()=>{
  assert.equal(guestInfo().secretGuestList,false);
  assert.throws(()=>reviewGuest(draft),{status:409});
  assert.throws(()=>secretSettings(guest),{status:403});
  const command={topic:feature,enabled:true,revision:0};
  assert.throws(()=>changeSecret({...access,user:guest},command),{status:403});
  assert.throws(()=>changeRule(access,{topic:ack,enabled:false,revision:0}),{status:400});
  let checks=0;
  assert.throws(()=>changeSecret({...access,checkFresh:()=>{if(++checks===2)throw Error('Revoked')}},command),/Revoked/);
  assert.equal(guestInfo().secretGuestList,false);
  ledger();
  const direct=()=>store.prepare("INSERT INTO guest_orders(actor,request,fingerprint,ref,summary) VALUES('fiction','x','x','fiction',?)")
    .run(JSON.stringify({kind:'waitlist',secret:true}));
  assert.throws(direct,/currently unavailable/);
  changeSecret(access,command);
  assert.equal(guestInfo().secretGuestList,true);
  assert.throws(()=>changeSecret(access,{...command,enabled:false}),{status:409});
  assert.throws(()=>place({showId:2}),{status:409});
  assert.throws(()=>place({guests:20}));
  assert.throws(()=>place({guests:0}));
  assert.throws(()=>place({first:'x'.repeat(81)}));
  assert.throws(()=>place({company:'Company'}));
  assert.throws(()=>place({kind:'booking'}));
  const {version}=reviewGuest(draft);
  set(feature,false);
  assert.throws(()=>placeGuest(guest.id,draft,randomUUID(),version,true),{status:409});
  assert.throws(direct,/currently unavailable/);
  assert.equal(store.prepare('SELECT count(*) n FROM guest_orders').get()?.n,0);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='secret_guest_list.feature_status_updated'").get()?.n,2);
});

test('One active request per contact and performance, source filters and printing, private guest and staff inboxes, no payment or seat reservation',()=>{
  set(feature,true);
  const key=randomUUID();
  const first=place({},guest.id,key);
  assert.equal(first.secret,true);
  assert.deepEqual(place({},guest.id,key),first);
  const duplicate=place({email:'new@example.invalid'});
  assert.equal(duplicate.ref,first.ref);
  assert.ok('duplicate' in duplicate&&duplicate.duplicate);
  assert.equal(place({phone:'0821234568',secret:false}).ref,first.ref);
  assert.throws(()=>place({},'other'),{status:409});
  assert.throws(()=>store.prepare("UPDATE guest_orders SET summary=json_remove(summary,'$.secret') WHERE ref=?").run(first.ref),/source cannot change/);
  set(feature,false);
  const plain=place({secret:false,showId:3});
  assert.equal(enquiries(owner,{source:feature}).rows[0].ref,first.ref);
  assert.equal(enquiries(owner,{source:'waitlist'}).rows[0].ref,plain.ref);
  const printed=printWaitlist(owner,{source:feature});
  assert.match(printed,/Secret Guest List/);
  assert.doesNotMatch(printed,/New Waitlist Enquiry/);
  assert.equal(enquiries(owner,{source:feature,kind:'corporate'}).total,0);
  assert.equal(dispatch().delivered,4);
  assert.equal(dispatch().delivered,0);
  const inbox=mailbox(guest,{q:first.ref},true);
  assert.equal(inbox.count,1);
  assert.equal(inbox.rows[0].topic,ack);
  assert.equal(mailbox({...guest,id:'local-box-office'},{topic:staff},true).count,0);
  assert.equal(mailbox(owner,{q:first.ref,topic:staff},false).count,1);
  assert.throws(()=>mailbox(guest,{topic:staff},false),{status:403});
  const body=mailbox(guest,{id:String(inbox.rows[0].id)},true).body!;
  assert.equal(body.to,draft.email);
  assert.equal(body.subject,"🎪 You're on Zingara's Secret Guest List!");
  const release=readFileSync('../src/lib/email/secretGuestListAcknowledgementEmail.ts','utf8');
  const content=release.split('const message = [')[1].split('].join')[0];
  const legal=release.match(/const legalNotice =\s*"(.+?)";/)![1];
  const approved=content.split('\n').slice(2,-1).map(line=>{
    const entry=line.trim().replace(/,$/,'');
    if(entry==='legalNotice')return legal;
    if(entry.startsWith('`Performance:'))return 'Show: '+new Intl.DateTimeFormat('en-ZA',{dateStyle:'full',timeStyle:'short',timeZone:'Africa/Johannesburg'})
      .format(new Date('2099-02-01T19:30+02:00'));
    if(entry.startsWith('`Venue:'))return 'Venue: Cape Town';
    if(entry.startsWith('`Number of guests:'))return 'Number of guests: 4';
    return JSON.parse(entry);
  });
  assert.equal(body.message,approved.join('\n'));
  for(const table of ['bookings','receipts','tickets'])assert.equal(store.prepare('SELECT count(*) n FROM '+table).get()?.n,0);
});

test('Independent staff and guest subscription changes never replay a previously suppressed item',()=>{
  set(feature,true);
  set(staff,false);
  const a=place({showId:4});
  set(staff,true);
  set(ack,false);
  const b=place({showId:5});
  set(ack,true);
  const c=place({showId:6});
  set(feature,false);
  dispatch();
  assert.equal(mailbox(owner,{q:a.ref,topic:staff,state:'suppressed'},false).count,1);
  assert.equal(mailbox(owner,{q:a.ref,topic:ack,state:'suppressed'},false).count,1);
  assert.equal(mailbox(owner,{q:b.ref,topic:staff,state:'delivered'},false).count,1);
  assert.equal(mailbox(owner,{q:b.ref,topic:ack,state:'suppressed'},false).count,1);
  assert.equal(mailbox(owner,{q:c.ref,state:'delivered'},false).count,2);
  assert.equal(dispatch().delivered,0);
  assert.equal(guestInfo().secretGuestList,false);
});

test('Guest list entry, form and confirmations retain release copy',()=>{
  const target=readFileSync('app/book/journey.tsx','utf8').replaceAll('&apos;',"'");
  const source=['page.tsx','SecretGuestListPanel.tsx'].map(file=>readFileSync('../src/app/book/'+file,'utf8')).join('\n').replaceAll('&apos;',"'");
  for(const text of ['The Secret Guest List','Sold out? Not so fast… we might still have a trick up our sleeve.',"See If There's Room",
    "The tent may be full, but we might just have a trick up our sleeve. Tell us when you'd like to join the magic and how many seats you're after. We'll see if we can squeeze you in!",
    "You're already on the list for this show. We'll be in touch if room opens up.",
    "You're on the list. We'll be in touch if we can make a little magic happen."]){
    assert.ok(source.includes(text.replace('this show.','this performance.')));
    assert.ok(target.includes(text));
  }
});
