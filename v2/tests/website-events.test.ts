import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test,{beforeEach} from 'node:test';
import {type Access} from '../lib/access';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {cookiePrivacy,savePrivacy} from '../lib/privacy';
import {changeStaff} from '../lib/staff';
import {qaFunnelVersion,recordWebsiteEvent} from '../lib/website-events';
import {websiteConversion} from '../lib/website-conversion';
import {landingSource,qaBookingEvent,qaCheckoutSignal,qaChoiceSaved} from '../app/book/funnel';
import {cookieConsentStorageKey,createConsent} from '@/lib/cookieConsent';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const owner:Access={user:{role:'owner',name:'Owner',id:'owner'},check(){},checkFresh(){}};
const viewer:Access={...owner,user:{role:'reviewer',name:'Guest',id:'fictional-viewer'}};
const finance:Access={...owner,user:{role:'reviewer',name:'Staff',id:'finance'}};
for(const {user} of [viewer,finance])store.prepare(`INSERT INTO auth_accounts(id,name,role,salt,verifier,factor)
  VALUES(?,?,'reviewer','test','unused','paired')`).run(user.id,user.name);
changeStaff(owner,{target:'finance',version:1,revision:0,role:'finance',venues:['cape-town']});
const body=()=>({event:randomUUID(),visitor:randomUUID(),journey:randomUUID(),visit:randomUUID(),
  version:cookiePrivacy().config.consentVersion,kind:'site_view',analytics:true,venue:'cape-town'});
const installed=()=>!!store.prepare("SELECT name FROM sqlite_schema WHERE name='website_events'").get();
const record=(data:unknown,agent='Mobile')=>recordWebsiteEvent(viewer,data,agent);
const count=()=>store.prepare('SELECT count(*) n FROM website_events').get()?.n;
beforeEach(()=>{
  process.env.Z2_LOCAL='1';
  process.env.Z2_QA='1';
  process.env.Z2_QA_FUNNEL='1';
  if(installed())store.exec('DELETE FROM website_events');
  const cfg=cookiePrivacy();
  if(!cfg.config.enabled)savePrivacy(owner,{...cfg,reset:true,config:{...cfg.config,enabled:true}});
});

test('no collection outside explicit test mode or for owner, staff, headless, unconsented or stale traffic',()=>{
  const data=body();
  for(const name of ['Z2_QA','Z2_LOCAL','Z2_QA_FUNNEL']){
    process.env[name]='0';
    assert.equal(qaFunnelVersion(viewer.user),null);
    assert.equal(record(data),false);
    process.env[name]='1';
  }
  for(const denied of [owner,finance]){
    assert.equal(qaFunnelVersion(denied.user),null);
    assert.equal(recordWebsiteEvent(denied,data,'Mobile'),false);
  }
  for(const invalid of [null,undefined,[],{analytics:false},{version:0},{analytics:'yes'},{version:data.version-1},
    {kind:'payment_initiated'},{kind:'booking_completed'},{kind:'session_started'},{email:'fictional@example.invalid'},
    {venue:'unknown'},{journey:data.visit},{visitor:'not-a-uuid'},{visit:'fictional-account'},{actor:'fictional'}]){
    assert.equal(record(invalid&&typeof invalid==='object'&&!Array.isArray(invalid)?{...data,...invalid}:invalid),false);
  }
  assert.equal(record(data,'HeadlessChrome'),false);
  assert.equal(installed(),false);
  assert.equal(websiteConversion(owner,{}).report.trafficScope,null);
});

test('distinct visits and devices, idempotent retries, per-venue stages, SAST dates and no inferred conversion',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-11-04T21:59:50Z')});
  const first=body();
  assert.equal(record(first),true);
  assert.equal(record(first),true);
  assert.equal(count(),2);
  assert.equal(record({...first,visitor:randomUUID(),event:randomUUID()}),false);
  const event=(kind:string)=>({...first,event:randomUUID(),kind});
  for(const kind of ['journey_started','show_selected','seating_selected','guest_details_completed'])assert.equal(record(event(kind)),true);
  t.mock.timers.tick(10000);
  assert.equal(record(event('site_view')),true);
  t.mock.timers.tick(1800000);
  assert.equal(record(event('site_view')),false);
  assert.equal(record({...body(),visitor:first.visitor,venue:'johannesburg'},'Desktop'),true);
  assert.equal(record({...body(),venue:null},'Tablet'),true);
  const raw=JSON.stringify(store.prepare('SELECT * FROM website_events').all());
  for(const hidden of [first.visitor,first.journey,first.visit,first.event,viewer.user.id,viewer.user.name])assert.ok(!raw.includes(hidden));
  const range={from:'2026-11-04',to:'2026-11-05'};
  const data=websiteConversion(owner,range).report;
  assert.equal(data.trafficScope,'fictional-qa');
  assert.deepEqual(data.devices?.map(d=>d.value),[1,1,1]);
  const t0=data.totals;
  assert.deepEqual([t0.visitors,t0.sessions,t0.site_views,t0.recorded_journey_starts,t0.performance_selected,
    t0.seating_selected,t0.guest_details_reached],[2,3,4,1,1,1,1]);
  assert.deepEqual(data.daily.map(d=>[d.visitors,d.sessions,d.site_views]),[[1,1,1],[2,2,3]]);
  assert.deepEqual([t0.completed_bookings,t0.payment_started,t0.visitor_completed_bookings,t0.payment_completed],[0,null,null,null]);
  assert.equal(websiteConversion(finance,range).report.totals.site_views,2);
  assert.throws(()=>websiteConversion(finance,{...range,venue:'johannesburg'}),{status:403});
  process.env.Z2_QA_FUNNEL='0';
  assert.equal(websiteConversion(owner,range).report.totals.site_views,null);
});

test('a version reset or disabled category blocks stale devices and reports, late revocation rolls back',()=>{
  const data=body();
  assert.equal(record(data),true);
  const reset=savePrivacy(owner,{...cookiePrivacy(),reset:true});
  assert.equal(record(data),false);
  assert.equal(websiteConversion(owner,{}).report.trafficScope,null);
  let checks=0;
  assert.throws(()=>recordWebsiteEvent({...viewer,check(){if(++checks===2)throw Error('Revoked')}},body(),'Mobile'),/Revoked/);
  assert.equal(count(),2);
  assert.equal(record(body()),true);
  savePrivacy(owner,{...reset,config:{...reset.config,enabled:false},reset:false});
  assert.equal(qaFunnelVersion(viewer.user),0);
  assert.equal(record(body()),false);
  assert.equal(websiteConversion(owner,{}).report.trafficScope,null);
});

test('per-minute limits and rolling QA retention do not change booking data',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-04-01T12:00:00Z')});
  const first=body();
  for(let n=0;n<179;n++)assert.equal(record({...first,event:randomUUID()}),true);
  assert.equal(record(first),false);
  assert.equal(count(),180);
  t.mock.timers.tick(32*86400000);
  assert.equal(websiteConversion(owner,{from:'2026-04-01',to:'2026-04-01'}).report.totals.visitors,null);
  assert.equal(record(body()),true);
  assert.equal(count(),2);
  assert.equal(store.prepare('SELECT count(*) n FROM bookings').get()?.n,0);
});

test('the device honours current explicit analytics only, withdraws, rotates idle sessions and drops unrelated inputs',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-02-01T12:00:00Z')});
  function area(){
    const data=new Map<string,string>();
    return {data,getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>data.set(key,value),
      removeItem:(key:string)=>data.delete(key)};
  }
  const browser=area(),tab=area(),seen=new Set<string>(),version=cookiePrivacy().config.consentVersion;
  const choose=(analytics:boolean,marketing:boolean,v=version)=>browser.setItem('z2.'+cookieConsentStorageKey,
    JSON.stringify(createConsent(v,{analytics,marketing})));
  const view=()=>qaBookingEvent(browser,tab,seen,version,'site_view','cape-town','');
  assert.equal(view(),undefined);
  choose(false,true);
  assert.equal(view(),undefined);
  choose(true,true,version-1);
  assert.equal(view(),undefined);
  assert.equal(browser.data.size,1);
  assert.equal(tab.data.size,0);
  choose(true,false);
  const initial=view()!;
  assert.equal(record(initial),true);
  assert.deepEqual(qaCheckoutSignal(browser,tab,version),{version,analytics:true,visitor:initial.visitor,visit:initial.visit,journey:initial.journey});
  assert.equal(view(),undefined);
  t.mock.timers.tick(1);
  choose(true,true);
  qaChoiceSaved(true,true);
  assert.equal(view(),undefined,'a marketing-only change cannot create a second visitor');
  const selected=qaBookingEvent(browser,tab,seen,version,'show_selected','cape-town','private-selection')!;
  assert.doesNotMatch(JSON.stringify(selected),/private-selection|session|recordedAt|marketing|@/);
  assert.equal(selected.visit,initial.visit);
  t.mock.timers.tick(1800000);
  assert.equal(qaCheckoutSignal(browser,tab,version),undefined);
  const later=view()!;
  assert.equal(initial.visitor,later.visitor);
  assert.notEqual(initial.visit,later.visit);
  assert.notEqual(initial.journey,later.journey);
  assert.equal(Object.keys(later).length,8);
  assert.equal(record(later),true);
  choose(false,true);
  assert.equal(qaCheckoutSignal(browser,tab,version),undefined);
  assert.equal(view(),undefined);
  assert.equal(browser.data.size,1);
  assert.equal(tab.data.size,0);
  choose(true,false);
  qaChoiceSaved(false);
  assert.equal(view(),undefined);
  qaChoiceSaved(true);
  assert.notEqual(view()!.visitor,initial.visitor);
});

test('consented session source and campaign never send raw tags, identifiers, queries or referrers',async()=>{
  const first=body(),{version}=first;
  let consent=createConsent(version,{analytics:false,marketing:true});
  const browser={getItem:()=>JSON.stringify(consent),setItem(){},removeItem(){}};
  const tags='?utm_campaign=evening-sale&utm_source=newsletter&utm_medium=email';
  const landing=(referrer:string,search=tags)=>landingSource(referrer,'localhost',search,browser,version);
  assert.equal(await landing(''),undefined);
  consent=createConsent(version,{analytics:true,marketing:false});
  const referral=await landing('https://www.google.co.za/a?ref=test',tags+'&gclid=private&email=private&fbclid=private');
  assert.equal(referral?.source,'google');
  assert.match(referral?.campaign??'',/^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(referral),/sale|private|newsletter|email|co\.za/);
  assert.equal((await landing(''))?.campaign,referral?.campaign);
  assert.notEqual((await landing('',tags.replace('email','social')))?.campaign,referral?.campaign);
  assert.deepEqual(await landing('','?utm_campaign=guest%40example.invalid'),{source:'direct',campaign:null});
  for(const [url,source] of [['http://localhost:4270/book','zingara'],['https://fb.com','facebook'],
    ['https://www.instagram.com','instagram'],['https://tiktok.com','tiktok'],['https://bing.com','bing'],
    ['https://other.invalid','other-referral'],['invalid','unknown']])assert.equal((await landing(url))?.source,source);
  for(const acquisition of [null,{},[],{source:'direct',campaign:'private'},{source:'untrusted',campaign:null},
    {...referral,email:'private'}])assert.equal(record({...first,acquisition}),false);
  assert.equal(record({...first,kind:'journey_started',acquisition:referral}),false);
  assert.equal(record({...first,event:randomUUID(),kind:'journey_started'}),true);
  assert.equal(record({...first,acquisition:referral}),true);
  assert.equal(record({...first,acquisition:referral}),true);
  assert.equal(record({...first,event:randomUUID(),acquisition:{source:'direct',campaign:null}}),true);
  assert.equal(record({...body(),venue:'johannesburg',acquisition:{source:'bing',campaign:null}}),true);
  assert.equal(record({...body(),venue:null,acquisition:{source:'direct',campaign:null}}),true);
  const scoped=websiteConversion(finance,{}).report;
  assert.deepEqual(scoped.sources,[{label:'google',value:1}]);
  assert.deepEqual(scoped.campaigns,[{tag:referral?.campaign?.slice(0,12),sessions:1,starts:0,completed:0}]);
  assert.deepEqual(websiteConversion(owner,{}).report.sources?.map(r=>r.label),['bing','direct','google']);
});
