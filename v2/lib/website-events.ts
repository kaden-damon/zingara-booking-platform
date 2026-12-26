import {createHash} from 'node:crypto';
import type {Access} from './access';
import type {Actor} from './common';
import {atomic,db} from './db';
import {cookiePrivacy} from './privacy';
import {canPreview} from './scam-access';
import {staffAuthority} from './staff';

// This is an opt-in fictional QA exercise only. The preview and real traffic
// have no event collection path. There is no link to an account or an order.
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
const installed=()=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='website_events' AND type='table'").get();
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
  CREATE UNIQUE INDEX IF NOT EXISTS website_start ON website_events(visit) WHERE kind='session_started';`);
}

export function recordWebsiteEvent(access:Access,input:unknown,agent:string){
  if(!qaFunnelEnabled()||!input||typeof input!=='object'||Array.isArray(input)||!agent.trim()||
    /bot|crawler|spider|headless|lighthouse|preview|uptime/i.test(agent))return false;
  const data=input as Record<string,unknown>;
  const {event,visit,visitor,journey,kind,venue,analytics,version}=data;
  if(Object.keys(data).length!==8||analytics!==true||typeof version!=='number'||!Number.isSafeInteger(version)||
    ![event,visit,visitor,journey].every(uuid)||new Set([event,visit,visitor,journey]).size!==4||
    typeof kind!=='string'||!events.includes(kind)||
    !(venue==='cape-town'||venue==='johannesburg'||venue===null&&['site_view','journey_started'].includes(kind)))return false;
  const device=/ipad|tablet|kindle/i.test(agent)?'tablet':/mobile|android|iphone/i.test(agent)?'mobile':'desktop';
  const deviceVisitor=hash('visitor',visitor),session=hash('visit',visit);
  const key=hash('event',event),trip=hash('journey',journey);
  return atomic(()=>{
    if(!version||qaFunnelVersion(access.user)!==version)return false;
    const store=db(),now=Date.now();
    if(!installed())install();
    // Bound both collection and reporting. Optional telemetry is not an audit
    // trail and none of its rows belong in an operational backup.
    store.prepare('DELETE FROM website_events WHERE occurred<?').run(now-windowMs);
    const last=store.prepare('SELECT occurred,visitor,version FROM website_events WHERE visit=? ORDER BY occurred DESC LIMIT 1').get(session);
    if(last&&(last.visitor!==deviceVisitor||last.version!==version||Number(last.occurred)<=now-idle))return false;
    if(store.prepare('SELECT 1 FROM website_events WHERE event=?').get(key))return true;
    const weights=store.prepare(`SELECT count(*) n,count(*) FILTER(WHERE visit=?) recent
      FROM website_events WHERE occurred>?`).get(session,now-60000)!;
    const added=last?1:2;
    if(Number(weights.n)+added>300||Number(weights.recent)+added>180)return false;
    const insert=store.prepare('INSERT INTO website_events VALUES(?,?,?,?,?,?,?,?,?)');
    if(!last)insert.run(hash('start',visit),now,version,deviceVisitor,session,trip,'session_started',venue,device);
    insert.run(key,now,version,deviceVisitor,session,trip,kind,venue,device);
    return true;
  },access.check);
}

export function websiteEvents(from:string,to:string,locations:string[]){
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
  const rows=db().prepare(`WITH observed AS (
    SELECT date(occurred/1000,'unixepoch','+2 hours') day,kind,visit,visitor,device FROM website_events
    WHERE occurred>=? AND occurred<? AND version=? AND
      (venue IN (SELECT value FROM json_each(?)) OR (?=1 AND venue IS NULL))
  ) SELECT day,${counts} FROM observed GROUP BY day
  UNION ALL SELECT 'period',${counts} FROM observed HAVING count(*)>0`)
    .all(Math.max(start,Date.now()-windowMs),end,config.consentVersion,JSON.stringify(locations),Number(locations.length===2));
  if(!rows.length)return;
  const period=rows.find(r=>r.day==='period')!;
  const devices=['desktop','mobile','tablet'].map(label=>({label,value:Number(period[label])}));
  const countsByDay=new Map(rows.map(row=>[String(row.day),{
    visitors:Number(row.visitors),sessions:Number(row.sessions),site_views:Number(row.site_views),
    recorded_journey_starts:Number(row.recorded_journey_starts),performance_selected:Number(row.performance_selected),
    seating_selected:Number(row.seating_selected),guest_details_reached:Number(row.guest_details_reached),
  }]));
  return {devices,countsByDay};
}
