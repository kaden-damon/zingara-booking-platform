import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ageRestrictionPolicy } from '@/lib/ageRestrictionPolicy';
import { defaultVenueSettings } from '@/lib/zingaraDemo';
import { db } from '../lib/db';
import { enquiries } from '../lib/enquiries';
import { placeGuest, reviewGuest } from '../lib/guest';
import type { GuestDraft } from '../lib/guest-types';
import type { Actor } from '../lib/common';

import {blankCorporate} from '../lib/corporate-request';
process.env.Z2_MEMORY='1';
const owner: Actor = {id:'owner',role:'owner',name:'Owner'};
const reviewer: Actor = {id:'reviewer',role:'reviewer',name:'Reviewer'};

test('only owners can read the private register and the first read does not initialise an empty ledger',()=>{
  const store = db();
  assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
  assert.throws(()=>enquiries(reviewer,{}),/Owner access/);
  assert.equal(enquiries(owner,{}).total,0);
  assert.equal(store.prepare("SELECT 1 FROM sqlite_schema WHERE name='guest_orders'").get(),undefined);
});

test('saved customer submissions join the requested performance, combine filters and paginate independently of financial bookings',()=>{
  const store=db();
  assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
  const config=structuredClone(defaultVenueSettings);
  for (const venue of ['cape-town','johannesburg'] as const) {
    config.operationalSettings.publicBookings[venue]={...config.operationalSettings.publicBookings[venue], enabled:true, opensAt:null};
  }
  store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
  const show=store.prepare("INSERT INTO shows VALUES(?,?,?, '19:30',?,0,'{}','{}','{}')");
  show.run(1,'cape-town','2099-02-01','active');
  show.run(2,'johannesburg','2099-02-02','sold_out');
  show.run(3,'cape-town','2099-02-01','active');
  const base:GuestDraft={
    kind:'corporate',showId:1,venue:'cape-town',zone:'golden-circle',guests:22,
    first:'Pat',last:'Guest',email:'guest@example.invalid',phone:'+27 82 123 4567',company:'Frost',
    callback:true,requests:'Step-free access',attending:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version,
  };
  const send=(draft:GuestDraft)=>placeGuest(reviewer.id,draft,randomUUID(),reviewGuest(draft).version,true);
  const booking=send({...base,kind:'booking',guests:3,showId:3});
  const first=send({...base,corporate:blankCorporate('cape-town','2099-02-15')});
  for(let i=0;i<20;i++){
    // Pagination with distinct originating accounts and contacts inside the release submission windows.
    const next={...base,corporate:blankCorporate('cape-town','2099-02-15'),company:'Guest company '+i,email:'company'+i+'@example.invalid'};
    placeGuest('agent-'+i,next,randomUUID(),reviewGuest(next).version,true);
  }
  const waitlist:GuestDraft={...base,kind:'waitlist',venue:'johannesburg',showId:2,zone:'',guests:4,company:'',callback:false,requests:''};
  const waiting=send(waitlist);
  assert.equal(send(waitlist).ref,waiting.ref);
  const previous=store.prepare('SELECT total_changes() n').get()?.n;
  store.exec('PRAGMA query_only=ON');
  try {
    assert.throws(()=>enquiries(reviewer,{q:first.ref}),/Owner access/);
    const all=enquiries(owner,{});
    assert.equal(all.total,22);
    assert.equal(all.rows.length,20);
    assert.equal(all.pages,2);
    assert.deepEqual(all.performances.map(x=>x.id),[2,1]);
    assert.equal(all.rows[0].ref,waiting.ref);
    const last=enquiries(owner,{page:'9999'});
    assert.equal(last.page,2);
    assert.equal(last.rows.length,2);
    assert.equal(new Set([...all.rows,...last.rows].map(row=>row.ref)).size,22);
    const match=enquiries(owner,{venue:'cape-town',kind:'corporate',show:'1',q:first.ref.toLowerCase()});
    assert.equal(match.total,1);
    const row=match.rows[0];
    assert.equal(row.name,'Pat Guest');
    assert.equal(row.company,'Frost');
    assert.equal(row.email,base.email);
    assert.equal(row.callback,1);
    assert.equal(row.requests,base.requests);
    assert.equal(row.section,'Golden Circle');
    assert.equal(row.guests,22);
    assert.equal(row.date,'2099-02-01');
    assert.equal(JSON.parse(row.corporate!).alternativeDate,'2099-02-15');
    assert.equal(JSON.parse(row.corporate!).occasion,'Year-End Function');
    assert.equal(row.time,'19:30');
    assert.equal(enquiries(owner,{show:'2',kind:'corporate'}).total,0);
    assert.equal(enquiries(owner,{show:'2',kind:'waitlist',venue:'johannesburg'}).rows[0].ref,waiting.ref);
    for(const q of [booking.ref,'%','_',"' OR 1=1 --"])assert.equal(enquiries(owner,{q}).total,0);
    assert.equal(store.prepare('SELECT total_changes() n').get()?.n,previous);
  } finally {store.exec('PRAGMA query_only=OFF');}
});
