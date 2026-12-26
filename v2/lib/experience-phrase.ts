import {randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {getSecretPasswordLifecycleStatus as state} from '@/lib/secretPasswordLifecycle';
import {resolveScheduledSecretPassword,type SecretPasswordSchedule} from '@/lib/secretPasswordResolution';
import {type Actor,venues,type Venue} from './common';
import {type Access,expectInput,todaySA,validDate} from './access';
import {requireGrantOwner} from './scam-access';
import {db,atomic,audit} from './db';

// Theatrical content only. Keep revision history out of identity, ticket keys and activity payloads.
function install(){
  db().exec(`CREATE TABLE IF NOT EXISTS performance_phrases(
    revision INTEGER PRIMARY KEY,venue TEXT NOT NULL, target TEXT NOT NULL,
    value TEXT NOT NULL CHECK(json_valid(value)),actor TEXT NOT NULL,created TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS phrase_by_venue ON performance_phrases(venue,target,revision DESC);
    CREATE TRIGGER IF NOT EXISTS phrase_update BEFORE UPDATE ON performance_phrases BEGIN SELECT RAISE(ABORT,'Immutable history'); END;
    CREATE TRIGGER IF NOT EXISTS phrase_delete BEFORE DELETE ON performance_phrases BEGIN SELECT RAISE(ABORT,'Immutable history'); END;`);
}
type Config=typeof defaultVenueSettings.operationalSettings.secretPasswordExperience[Venue];
function current(venue:Venue){
  const values=db().prepare(`SELECT target,value,revision FROM performance_phrases WHERE revision IN
    (SELECT max(revision) FROM performance_phrases WHERE venue=? GROUP BY target) ORDER BY revision DESC`).all(venue);
  const stored=values.find(r=>r.target==='config');
  const config:Config=stored?JSON.parse(String(stored.value)):defaultVenueSettings.operationalSettings.secretPasswordExperience[venue];
  const schedules=values.filter(r=>r.target!=='config').map(r=>{
    const value:SecretPasswordSchedule=JSON.parse(String(r.value));
    // Revisions are unique even when two edits share a clock tick.
    return {...value,updatedAt:String(r.revision).padStart(20,'0'),status:state(value)};
  });
  return {venue,config,schedules,revision:Number(values[0]?.revision??0)};
}
export function phraseDesk(actor:Actor,venue:Venue){
  requireGrantOwner(actor);
  install();
  return {...current(venue),shows:db().prepare(`SELECT id,date,time FROM shows WHERE venue=? AND date>=?
    AND status NOT IN ('cancelled','archived') ORDER BY date,time,id`).all(venue,todaySA()).map(r=>({id:String(r.id),label:r.date+' · '+r.time+' · #'+r.id}))};
}
export function performancePhrase(showId:number,communication=false){
  try{
    const store=db();
    if(!store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='performance_phrases'").get())return null;
    const row=store.prepare("SELECT venue,date,time FROM shows WHERE id=? AND status NOT IN ('cancelled','archived')").get(showId);
    if(!row||!Object.hasOwn(venues,String(row.venue)))return null;
    const venueLocation=row.venue as Venue;
    const {config,schedules}=current(venueLocation);
    if(config.enabled!==true||communication&&config.includeInCommunications!==true)return null;
    return resolveScheduledSecretPassword({configuration:config,show:{id:String(showId),date:String(row.date),time:String(row.time)},schedules,venueLocation});
  }catch{return null} // Optional artwork must never block ticketing.
}
function line(value:unknown,limit:number){
  expectInput(typeof value==='string'&&value.trim().length>=2&&value.trim().length<=limit&&!/\p{Cc}/u.test(value),'Check the wording and length.');
  return value.trim();
}
function time(value:unknown){
  if(value==null||value==='')return null;
  expectInput(typeof value==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value),'Choose a valid time.');
  return value;
}
export function savePhrase(access:Access,input:Record<string,unknown>){
  requireGrantOwner(access.user);
  const venue=input.venue;
  expectInput(venue==='cape-town'||venue==='johannesburg','Choose a venue.');
  return atomic(()=>{
    install();
    const {schedules,revision}=current(venue);
    expectInput(input.revision===revision,'Refresh this venue and check the latest schedules.',409);
    const operation=input.operation;
    let target='config',value:SecretPasswordSchedule|Config;
    if(operation==='config'){
      const {enabled,includeInCommunications}=input;
      expectInput(typeof enabled==='boolean'&&typeof includeInCommunications==='boolean','Choose the delivery options.');
      value={enabled,includeInCommunications,heading:line(input.heading,80),instruction:line(input.instruction,240)};
    }else{
      const before=schedules.find(s=>s.id===input.id);
      expectInput(operation==='create'?input.id===undefined:!!before,'Choose a current schedule.',409);
      expectInput(before?.status!=='expired','Expired schedules are historical.',409);
      target=before?.id??randomUUID();
      if(before&&(operation==='enable'||operation==='disable')){
        const enabled=operation==='enable';
        if(before.enabled===enabled)return {revision};
        value={...before,enabled};
      }else{
        expectInput(operation==='create'||operation==='edit','Choose a schedule action.');
        const {scopeType}=input;
        expectInput(scopeType==='range'||scopeType==='date'||scopeType==='show','Choose a schedule type.');
        const startTime=time(input.startTime),endTime=time(input.endTime);
        expectInput(!startTime&&!endTime||startTime&&endTime&&endTime>startTime,'Choose both times in order.');
        let startDate=input.startDate,endDate=input.endDate;
        let showId=null;
        if(scopeType==='show'){
          expectInput(typeof input.showId==='string'&&/^[1-9]\d*$/.test(input.showId)&&!startTime,'Choose a performance.');
          const show=db().prepare("SELECT date FROM shows WHERE id=? AND venue=? AND status NOT IN ('cancelled','archived')").get(input.showId,venue);
          expectInput(show,'Choose a performance at this venue.');
          startDate=endDate=show.date;
          showId=input.showId;
        }else expectInput(!input.showId,'Only performance overrides reference a show.');
        expectInput(typeof startDate==='string'&&validDate(startDate)&&typeof endDate==='string'&&validDate(endDate)&&
          startDate<=endDate&&(scopeType!=='date'||startDate===endDate),'Choose valid dates in order.');
        value={id:target,venueLocation:venue,scopeType,showId,startDate,endDate,startTime,endTime,
          phrase:line(input.phrase,80),enabled:before?.enabled??true};
        expectInput(state(value)!=='expired','Choose a current or future schedule.',409);
      }
    }
    const saved=db().prepare('INSERT INTO performance_phrases(venue,target,value,actor) VALUES(?,?,?,?)')
      .run(venue,target,JSON.stringify(value),access.user.id);
    const next=Number(saved.lastInsertRowid);
    audit(access.user.id,'experience.'+operation,target,{atVenue:venue,revision:next,previous:revision,enabled:value.enabled});
    return {revision:next};
  },access.checkFresh);
}
