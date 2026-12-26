import {expectInput,type Access} from './access';
import {atomic,audit,db} from './db';
import {staffVenues} from './staff';
import type {Actor} from './common';

const switches={'secret-guest-list':false,'secret-acknowledgement':true,'secret-staff':true};
type Key=keyof typeof switches;
const exists=(table:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'").get(table);
export function installMessageRules(){
  db().exec(`CREATE TABLE IF NOT EXISTS message_rules(
    topic TEXT PRIMARY KEY,enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),activation INTEGER NOT NULL,
    revision INTEGER NOT NULL,actor TEXT NOT NULL
  )`);
}
export function installIntakeGuard(){
  installMessageRules();
  if(!exists('guest_orders'))return;
  db().exec(`CREATE INDEX IF NOT EXISTS active_waitlist ON guest_orders(json_extract(summary,'$.showId'))
      WHERE duplicate IS NOT NULL AND booking_id IS NULL;
    CREATE TRIGGER IF NOT EXISTS secret_list_gate BEFORE INSERT ON guest_orders
      WHEN json_extract(new.summary,'$.secret')=1 AND
      (new.booking_id IS NOT NULL OR json_extract(new.summary,'$.kind')<>'waitlist'
       OR NOT EXISTS(SELECT 1 FROM message_rules WHERE topic='secret-guest-list' AND enabled=1))
      BEGIN SELECT RAISE(ABORT,'The Secret Guest List is currently unavailable.'); END;
    CREATE TRIGGER IF NOT EXISTS secret_list_source BEFORE UPDATE OF summary ON guest_orders
      WHEN json_extract(new.summary,'$.secret') IS NOT json_extract(old.summary,'$.secret')
      BEGIN SELECT RAISE(ABORT,'The enquiry source cannot change.'); END;`);
}
export function secretConfig(){
  const saved=exists('message_rules')?db().prepare("SELECT topic,enabled,revision FROM message_rules WHERE topic LIKE 'secret-%'").all():[];
  return (Object.keys(switches) as Key[]).map(topic=>{
    const row=saved.find(r=>r.topic===topic);
    return {topic,enabled:row?!!row.enabled:switches[topic],revision:Number(row?.revision??0)};
  });
}
export const secretEnabled=()=>secretConfig().find(row=>row.topic==='secret-guest-list')!.enabled;
export const managesSecret=(user:Actor)=>staffVenues(user,'settings:manage').length===2;
export function secretSettings(user:Actor){
  expectInput(managesSecret(user),'Management settings access required.',403);
  return secretConfig();
}
export function changeSecret(access:Access,input:Record<string,unknown>){
  return atomic(()=>{
    const before=secretSettings(access.user).find(row=>row.topic===input.topic);
    expectInput(before&&typeof input.enabled==='boolean','Choose a Secret Guest List setting.');
    expectInput(before.revision===input.revision,'The setting changed. Refresh before saving.',409);
    if(before.enabled===input.enabled)return secretSettings(access.user);
    installIntakeGuard();
    db().prepare(`INSERT INTO message_rules VALUES(?,?,?,?,?) ON CONFLICT(topic) DO UPDATE SET
      enabled=excluded.enabled,activation=excluded.activation,revision=excluded.revision,actor=excluded.actor`)
      .run(before.topic,Number(input.enabled),Date.now(),before.revision+1,access.user.id);
    audit(access.user.id,before.topic==='secret-guest-list'?'secret_guest_list.feature_status_updated':'secret_guest_list.notification_updated',
      before.topic,{before:before.enabled,enabled:input.enabled,revision:before.revision+1});
    return secretSettings(access.user);
  },access.checkFresh);
}
