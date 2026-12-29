import {createHash} from 'node:crypto';
import type {Access} from './access';
import type {Actor} from './common';
import {atomic,db} from './db';
import {cookiePrivacy} from './privacy';
import {canPreview} from './scam-access';
import {staffAuthority} from './staff';

// This is an opt-in fictional QA exercise only. The preview and real traffic
// have no event collection path. Never write account or booking identifiers.
export function qaFunnelEnabled(){
  return process.env.Z2_QA==='1'&&process.env.Z2_QA_FUNNEL==='1'&&process.env.Z2_LOCAL==='1';
}
export function qaFunnelVersion(user:Actor){
  if(!qaFunnelEnabled()||user.role!=='reviewer'||staffAuthority(user)||canPreview(user))return null;
  const {config}=cookiePrivacy();
  return config.enabled?config.consentVersion:0;
}

const events=['site_view','journey_started','show_selected','seating_selected','guest_details_completed'];
const uuid=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-)4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const hash=(domain:string,key:unknown)=>createHash('sha256').update('z2-qa-'+domain+':'+key).digest('hex');
const idle=30*60000,windowMs=31*86400000;
const installed=(table='website_events')=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'").get(table);
const human=(agent:string)=>!!agent.trim()&&!/bot|crawler|spider|headless|lighthouse|preview|uptime/i.test(agent);
const sources=['direct','zingara','google','facebook','instagram','tiktok','bing','other-referral','unknown'];
function validSource(value:unknown):value is {source:string;campaign:string|null}{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==2)return false;
  const {source,campaign}=value as Record<string,unknown>;
  return typeof source==='string'&&sources.includes(source)&&
    (campaign===null||typeof campaign==='string'&&/^[a-f0-9]{64}$/.test(campaign));
}
function install(){
  db().exec(`CREATE TABLE IF NOT EXISTS website_events(
    event TEXT PRIMARY KEY,occurred INTEGER NOT NULL,version INTEGER NOT NULL,
    visitor TEXT NOT NULL,visit TEXT NOT NULL,journey TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('site_view','session_started','journey_started','show_selected','seating_selected','guest_details_completed')),
    venue TEXT CHECK(venue IN ('cape-town','johannesburg')),
    device TEXT NOT NULL CHECK(device IN ('mobile','tablet','desktop'))
  );
  CREATE INDEX IF NOT EXISTS website_period ON website_events(occurred,venue);
  CREATE INDEX IF NOT EXISTS website_visit ON website_events(visit,occurred);
  CREATE UNIQUE INDEX IF NOT EXISTS website_start ON website_events(visit) WHERE kind='session_started';
  CREATE TABLE IF NOT EXISTS website_sources(
    event TEXT PRIMARY KEY REFERENCES website_events(event) ON DELETE CASCADE,source TEXT NOT NULL,campaign TEXT
  );
  CREATE TABLE IF NOT EXISTS website_starts(
    proof TEXT PRIMARY KEY,event TEXT NOT NULL REFERENCES website_sources(event) ON DELETE CASCADE,started INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS website_start_source ON website_starts(event);`);
}

export function recordWebsiteEvent(access:Access,input:unknown,agent:string){
  if(!qaFunnelEnabled()||!input||typeof input!=='object'||Array.isArray(input)||!human(agent))return false;
  const data=input as Record<string,unknown>;
  const {event,visit,visitor,journey,kind,venue,analytics,version,acquisition}=data;
  if(acquisition!==undefined&&(kind!=='site_view'||!validSource(acquisition)))return false;
  if(Object.keys(data).length!==(acquisition?9:8)||analytics!==true||typeof version!=='number'||!Number.isSafeInteger(version)||
    ![event,visit,visitor,journey].every(uuid)||new Set([event,visit,visitor,journey]).size!==4||
    typeof kind!=='string'||!events.includes(kind)||
    !(venue==='cape-town'||venue==='johannesburg'||venue===null&&['site_view','journey_started'].includes(kind)))return false;
  const device=/ipad|tablet|kindle/i.test(agent)?'tablet':/mobile|android|iphone/i.test(agent)?'mobile':'desktop';
  const deviceVisitor=hash('visitor',visitor),session=hash('visit',visit);
  const key=hash('event',event),trip=hash('journey',journey);
  return atomic(()=>{
    if(!version||qaFunnelVersion(access.user)!==version)return false;
    const store=db(),now=Date.now();
    if(!installed('website_sources'))install();
    // Bound both collection and reporting. Optional telemetry is not an audit
    // trail and none of its rows belong in an operational backup.
    store.prepare('DELETE FROM website_events WHERE occurred<?').run(now-windowMs);
    const last=store.prepare('SELECT occurred,visitor,version FROM website_events WHERE visit=? ORDER BY occurred DESC LIMIT 1').get(session);
    if(last&&(last.visitor!==deviceVisitor||last.version!==version||Number(last.occurred)<=now-idle))return false;
    const prior=store.prepare('SELECT * FROM website_events WHERE event=?').get(key);
    if(prior)return prior.visit===session&&prior.visitor===deviceVisitor&&prior.version===version&&
      prior.journey===trip&&prior.venue===venue&&prior.kind===kind;
    const weights=store.prepare(`SELECT count(*) n,count(*) FILTER(WHERE visit=?) recent
      FROM website_events WHERE occurred>?`).get(session,now-60000)!;
    const added=last?1:2;
    if(Number(weights.n)+added>300||Number(weights.recent)+added>180)return false;
    const insert=store.prepare('INSERT INTO website_events VALUES(?,?,?,?,?,?,?,?,?)');
    if(!last)insert.run(hash('start',visit),now,version,deviceVisitor,session,trip,'session_started',venue,device);
    // The asynchronous site view may arrive after the journey event. Only
    // the first site view of this session can supply the referral.
    if(acquisition)store.prepare(`INSERT INTO website_sources(event,source,campaign)
      SELECT event,?,? FROM website_events e WHERE e.visit=? AND e.kind='session_started'
        AND e.venue IS ? AND e.journey=? AND NOT EXISTS(
          SELECT 1 FROM website_events prior WHERE prior.visit=e.visit AND prior.kind='site_view')`)
      .run(acquisition.source,acquisition.campaign,session,venue,trip);
    insert.run(key,now,version,deviceVisitor,session,trip,kind,venue,device);
    return true;
  },access.check);
}

// The original hold and request distinguish genuine starts from browser events,
// duplicate submissions, later balance collections and zero-value completions.
export function holdProof(request:unknown,fingerprint:unknown,started:unknown){
  return hash('hold',JSON.stringify([request,fingerprint,started]));
}

export function recordWebsiteStart(access:Access,key:string,input:unknown,agent:string){
  if(!qaFunnelEnabled()||!input||typeof input!=='object'||Array.isArray(input)||!human(agent)||!uuid(key))return false;
  const {version,visit,visitor,journey,analytics}=input as Record<string,unknown>;
  if(Object.keys(input).length!==5||!version||analytics!==true||![visit,visitor,journey].every(uuid))return false;
  return atomic(()=>{
    if(qaFunnelVersion(access.user)!==version||!installed('website_starts'))return false;
    const store=db();
    const order=store.prepare(`SELECT h.started,o.fingerprint,s.venue FROM guest_orders o
      JOIN checkout_holds h ON h.booking_id=o.booking_id
      JOIN bookings b ON b.id=h.booking_id AND b.ref=o.ref JOIN shows s ON s.id=b.show_id
      WHERE o.actor=? AND o.request=? AND b.imported=0 AND b.source='online'
        AND json_extract(b.details,'$.bookingOrigin')='customer_public' AND h.due>0`).get(access.user.id,key);
    if(!order||Number(order.started)<=Date.now()-idle||Number(order.started)>Date.now())return false;
    const result=store.prepare(`INSERT INTO website_starts(proof,event,started)
      SELECT ?,s.event,? FROM website_sources s JOIN website_events e ON e.event=s.event
      WHERE e.visit=? AND e.visitor=? AND e.version=? AND e.kind='session_started'
        AND EXISTS(SELECT 1 FROM website_events d WHERE d.visit=e.visit AND d.visitor=e.visitor
          AND d.journey=? AND d.version=e.version AND d.venue=? AND d.kind='guest_details_completed'
          AND d.occurred>? AND d.occurred<=?) ON CONFLICT(proof) DO NOTHING`)
      .run(holdProof(key,order.fingerprint,order.started),order.started,hash('visit',visit),hash('visitor',visitor),
        Number(version),hash('journey',journey),order.venue,Number(order.started)-idle,order.started);
    return result.changes===1;
  },access.check);
}

export function websiteEvents(from:string,to:string,locations:string[],holds:Map<string,boolean>){
  if(!qaFunnelEnabled()||!installed())return;
  const {config}=cookiePrivacy();
  if(!config.enabled)return;
  const start=Date.parse(from+'T00:00:00+02:00'),end=Date.parse(to+'T00:00:00+02:00')+86400000;
  // Distinct visitors over a period must not be summed from the daily counts.
  // A view before any venue was selected is visible only to the all-venue read.
  const counts=`count(DISTINCT visitor) FILTER(WHERE kind='site_view') visitors,
    count(DISTINCT visit) FILTER(WHERE kind='session_started') sessions,
    count(*) FILTER(WHERE kind='site_view') site_views,
    count(*) FILTER(WHERE kind='journey_started') recorded_journey_starts,
    count(*) FILTER(WHERE kind='show_selected') performance_selected,
    count(*) FILTER(WHERE kind='seating_selected') seating_selected,
    count(*) FILTER(WHERE kind='guest_details_completed') guest_details_reached,
    count(*) FILTER(WHERE kind='session_started' AND device='desktop') desktop,
    count(*) FILTER(WHERE kind='session_started' AND device='mobile') mobile,
    count(*) FILTER(WHERE kind='session_started' AND device='tablet') tablet`;
  const retained=Date.now()-windowMs;
  const scope=[config.consentVersion,JSON.stringify(locations),Number(locations.length===2)];
  const bounds=[Math.max(start,retained),end,...scope];
  const where=`occurred>=? AND occurred<? AND version=? AND
      (venue IN (SELECT value FROM json_each(?)) OR (?=1 AND venue IS NULL))`;
  const rows=db().prepare(`WITH observed AS (
    SELECT date(occurred/1000,'unixepoch','+2 hours') day,kind,visit,visitor,device FROM website_events
    WHERE ${where}
  ) SELECT day,${counts} FROM observed GROUP BY day
  UNION ALL SELECT 'period',${counts} FROM observed HAVING count(*)>0`)
    .all(...bounds);
  if(!rows.length)return;
  const period=rows.find(r=>r.day==='period')!;
  const devices=['desktop','mobile','tablet'].map(label=>({label,value:Number(period[label])}));
  const countsByDay=new Map(rows.map(row=>[String(row.day),{
    visitors:Number(row.visitors),sessions:Number(row.sessions),site_views:Number(row.site_views),
    recorded_journey_starts:Number(row.recorded_journey_starts),performance_selected:Number(row.performance_selected),
    seating_selected:Number(row.seating_selected),guest_details_reached:Number(row.guest_details_reached),
  }]));
  const first=(kind:string)=>{
    const row=db().prepare(`SELECT occurred FROM website_events WHERE ${where} AND kind=? ORDER BY occurred LIMIT 1`)
      .get(retained,end,...scope,kind);
    return row?new Date(Number(row.occurred)).toISOString():null;
  };
  const history={visitorTrackingAvailableFrom:first('site_view'),sessionTrackingAvailableFrom:first('session_started'),
    legacyFunnelAvailableFrom:first('journey_started')};
  const referrals=new Map<string,number>();
  const campaigns=new Map<string,{sessions:number;starts:number;completed:number}>();
  const startsByDay=new Map<string,number>();
  let starts=0,completed=0;
  if(installed('website_sources')){
    for(const row of db().prepare(`SELECT source,campaign,count(*) n FROM website_events
      JOIN website_sources USING(event) WHERE ${where} AND kind='session_started' GROUP BY source,campaign`).iterate(...bounds)){
      if(!validSource({source:row.source,campaign:row.campaign}))continue;
      const source=String(row.source);
      referrals.set(source,(referrals.get(source)??0)+Number(row.n));
      if(row.campaign){
        const tag=String(row.campaign);
        const group=campaigns.get(tag)??{sessions:0,starts:0,completed:0};
        group.sessions+=Number(row.n);
        campaigns.set(tag,group);
      }
    }
    if(holds.size)for(const row of db().prepare(`SELECT proof,campaign,date(started/1000,'unixepoch','+2 hours') day
      FROM website_starts JOIN website_sources USING(event) JOIN website_events USING(event)
      WHERE ${where} AND kind='session_started' AND started>=? AND started<?
        AND proof IN (SELECT value FROM json_each(?))`).iterate(...bounds,bounds[0],end,JSON.stringify([...holds.keys()]))){
      const paid=Number(holds.get(String(row.proof)));
      starts++;
      completed+=paid;
      const day=String(row.day);
      startsByDay.set(day,(startsByDay.get(day)??0)+1);
      const group=campaigns.get(String(row.campaign));
      if(group){group.starts++;group.completed+=paid}
    }
  }
  const ordered=[...referrals].map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label));
  const tagged=[...campaigns].map(([tag,group])=>({tag:tag.slice(0,12),...group}))
    .sort((a,b)=>b.sessions-a.sessions||a.tag.localeCompare(b.tag));
  return {devices,countsByDay,...history,sources:ordered.length?ordered:null,campaigns:tagged.length?tagged:null,
    payments:ordered.length?{starts,completed,startsByDay}:null};
}
