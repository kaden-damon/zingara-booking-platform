import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {ownOrder,placeGuest,reviewGuest} from '../lib/guest';
import {corporateExtras} from '../lib/corporate-intake';
import {barTerms,corporateTerms,blankCorporate,showPreference} from '../lib/corporate-request';
import type {GuestDraft} from '../lib/guest-types';

process.env.Z2_MEMORY='1';
const connection=db();
assert.equal(connection.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
connection.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
connection.exec("INSERT INTO shows VALUES(1,'cape-town','2099-02-01','19:30','active',0,'{}','{}','{}')");
const draft:GuestDraft={
  kind:'corporate',showId:1,venue:'cape-town',zone:'golden-circle',guests:22,
  first:'Pat',last:'Guest',email:'guest@example.invalid',phone:'+27 82 123 4567',company:'Frost',
  callback:true,requests:'Step-free access',attending:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version,
  corporate:{...blankCorporate('cape-town'),dietary:{'Strict Halaal':2,Vegan:1,Other:1},other:'No onions',extras:['VIP Bar'],bar:'R1,000 pp'},
};
const put=(actor:string,d=draft,id=randomUUID())=>placeGuest(actor,d,id,reviewGuest(d).version,true);

test('Corporate enquiry preserves exact payment terms and venue catalogue',()=>{
  assert.deepEqual(corporateTerms,[
    'Full payment is required upfront to confirm the booking.',
    'A quote will be issued after submission.',
    'Once the quote is accepted an invoice will be generated.',
    'Bookings remain subject to availability.',
    'Proof of payment is required to secure the reservation.',
    'Any applicable 12.5% gratuity will be itemised in your quote. Additional drinks and gratuity on drinks are payable on the night unless included in your agreed booking.',
  ]);
  assert.equal(barTerms,'The selected amount is pre-authorised during checkout and used as your upfront bar tab. Any additional spend is payable on the evening.');
  assert.deepEqual(corporateExtras,['Face Painting · Eye · R100','Face Painting · Half Face · R200','Face Painting · Mask · R200','Tarot Reading · R450','VIP Bar']);
});
test('Direct intake rejects invalid quantities, wrong acknowledgement, obsolete or duplicated extras, supplied money and wrong intent',()=>{
  const details=draft.corporate!;
  for(const change of [{location:''},{location:'johannesburg'},{dietary:{Vegan:1.3}},{dietary:{Vegan:23}},
    {dietary:{Kosher:0}},{dietary:{Vegan:'1'}},{dietary:{'Strictly Halaal':1}},{dietary:null},
    {extras:['VIP Bar','VIP Bar']},{extras:['Arrival Drinks']},{extras:['VIP Bar · R1']},{bar:'R10 pp'},
    {barTotal:1},{other:42},{dietary:{Vegan:1},other:'hidden'}]){
    assert.throws(()=>reviewGuest({...draft,corporate:{...details,other:'',...change}} as GuestDraft),{status:400});
  }
  assert.throws(()=>reviewGuest({...draft,corporate:undefined}),{status:400});
  assert.throws(()=>reviewGuest({...draft,kind:'booking',guests:2}),{status:400});
  const {version}=reviewGuest(draft);
  assert.throws(()=>placeGuest('a',{...draft,corporate:{...details,bar:'No Bar Tab'}},randomUUID(),version,true),{status:409});
});
test('Confirmed enquiry retains one fixed preference, no open amount or money, one guest and staff queue item, scoped recovery and replay',()=>{
  const key=randomUUID(),result=put('a',draft,key);
  assert.equal(put('a',draft,key).ref,result.ref);
  const saved=ownOrder('a',result.ref);
  assert.deepEqual(saved.corporate,{...draft.corporate,barTotal:2200000});
  assert.equal(saved.payment,0);
  assert.deepEqual(saved.tickets,[]);
  assert.match(JSON.stringify(showPreference(saved.corporate!)),/Strictly Halaal: 2, Vegan: 1, Other: 1 · No onions/);
  assert.throws(()=>ownOrder('other',result.ref),{status:404});
  const row=connection.prepare('SELECT enquiry FROM guest_orders WHERE ref=?').get(result.ref)!;
  assert.deepEqual(JSON.parse(String(row.enquiry)).corporateTerms,corporateTerms);
  assert.deepEqual(connection.prepare('SELECT topic FROM outbox ORDER BY topic').all().map(r=>r.topic),['corporate-acknowledgement','corporate-staff']);
  for(const name of ['bookings','tickets','receipts'])assert.equal(connection.prepare('SELECT count(*) n FROM '+name).get()?.n,0);
  const open=put('b',{...draft,corporate:{...draft.corporate!,bar:'Open Tab pp'}});
  assert.equal(open.corporate!.barTotal,null);
  put('c');
  assert.throws(()=>put('d'),{status:429});
  assert.equal(put('a',draft,key).ref,result.ref);
  for(let n=1;n<8;n++)put('a',{...draft,email:'fiction'+n+'@example.invalid'});
  assert.throws(()=>put('a',{...draft,email:'ninth@example.invalid'}),{status:429});
});
