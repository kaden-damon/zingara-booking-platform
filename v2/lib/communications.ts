import {atomic,audit,db} from './db';
import {expectInput,owner,type Access} from './access';
import type {Actor,Venue} from './common';
import {settings} from './availability';
import {reminderDue,renderGuestMessage,type GuestMessageKind} from './guest-copy';

export const topics:Record<GuestMessageKind,string>={
  'booking-confirmation':'Booking confirmations','payment-received':'Payment receipts',
  'waitlist-acknowledgement':'Waitlist','corporate-acknowledgement':'Corporate enquiries','pre-show':'Pre-show reminders'
};
const windowMs=20*60*1000; // automatedWorkflows.preShowReminderDeliveryWindowMs
export function installCommunications(){
  db().exec(`CREATE TABLE IF NOT EXISTS message_rules(
    topic TEXT PRIMARY KEY,enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),activation INTEGER NOT NULL,
    revision INTEGER NOT NULL,actor TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS message_deliveries(
    outbox_id INTEGER PRIMARY KEY REFERENCES outbox, ref TEXT NOT NULL, topic TEXT NOT NULL, show_id INTEGER,
    actor TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('delivered','suppressed','failed')),
    body TEXT, processed INTEGER NOT NULL, attempts INTEGER NOT NULL, reason TEXT,
    CHECK((state='delivered')=(body IS NOT NULL))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS reminder_once ON message_deliveries(ref,show_id) WHERE topic='pre-show';
  CREATE INDEX IF NOT EXISTS guest_inbox ON message_deliveries(actor,state,outbox_id);
  CREATE INDEX IF NOT EXISTS message_booking ON message_deliveries(ref,topic,show_id);
  CREATE TRIGGER IF NOT EXISTS preserve_message BEFORE UPDATE ON message_deliveries
    WHEN old.state<>'failed' BEGIN SELECT RAISE(ABORT,'Message is final'); END;
  CREATE TRIGGER IF NOT EXISTS retain_message BEFORE DELETE ON message_deliveries
    BEGIN SELECT RAISE(ABORT,'Message is retained'); END;`);
}
export function rules(){
  installCommunications();
  const saved=db().prepare('SELECT * FROM message_rules').all();
  return (Object.keys(topics) as GuestMessageKind[]).map(topic=>{
    const r=saved.find(v=>v.topic===topic);
    return {topic,label:topics[topic],enabled:r?!!r.enabled:topic!=='pre-show',revision:Number(r?.revision??0),activation:Number(r?.activation??0)};
  });
}
export function changeRule(access:Access,body:Record<string,unknown>){
  owner(access.user);
  return atomic(()=>{
    const current=rules().find(r=>r.topic===body.topic);
    const enabled=body.enabled;
    expectInput(current&&typeof enabled==='boolean','Choose a notification.');
    expectInput(current.revision===body.revision,'Settings changed. Refresh before saving.',409);
    if(enabled===current.enabled)return;
    const at=Date.now();
    db().prepare(`INSERT INTO message_rules VALUES(?,?,?,?,?) ON CONFLICT(topic) DO UPDATE SET
      enabled=excluded.enabled,activation=excluded.activation,revision=excluded.revision,actor=excluded.actor`)
      .run(current.topic,Number(enabled),at,current.revision+1,access.user.id);
    audit(access.user.id,'notification.changed',current.topic,{before:current.enabled,after:enabled,revision:current.revision+1});
  },access.checkFresh);
}
const ready=()=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='guest_orders' AND type='table'").get();
function schedules(now:number,activation:number){
  if(!ready())return [];
  const config=settings();
  // Search only the local orders that can enter the reminder window.
  const rows=db().prepare(`SELECT b.id,b.ref,b.show_id,s.date,s.venue FROM guest_orders o
    JOIN bookings b ON b.id=o.booking_id AND b.ref=o.ref JOIN shows s ON s.id=b.show_id
    WHERE b.imported=0 AND b.archived=0 AND b.status='confirmed'
    AND b.payment IN ('deposit_paid','fully_paid','comp_vip')
    AND s.date BETWEEN date(?/1000,'unixepoch','+2 hours') AND date(?/1000,'unixepoch','+2 hours','+2 days')
    AND NOT EXISTS(SELECT 1 FROM message_deliveries d WHERE d.ref=b.ref AND d.topic='pre-show' AND d.show_id=s.id)
    ORDER BY s.date,b.id`).all(now,now);
  return rows.flatMap(row=>{
    const due=reminderDue(String(row.date),row.venue as Venue,config);
    return due>=activation&&now<due+windowMs?[{ref:String(row.ref),booking:Number(row.id),show:Number(row.show_id),due}]:[];
  });
}

export function schedulePreview(user:Actor,now=Date.now()){
  owner(user);
  const rule=rules().find(r=>r.topic==='pre-show')!;
  const next=schedules(now,rule.enabled?rule.activation:now);
  return {count:next.length,due:next.filter(r=>r.due<=now).length,next:next.length?Math.min(...next.map(r=>r.due)):null};
}

type QueueItem={id:number;topic:GuestMessageKind;ref:string;actor:string;show_id:number;booking_id:number|null;payload:string;created:string;status:string;archived:number;imported:number;payment:string};
const queued=`SELECT q.id,q.topic,q.booking_id,q.payload,q.created,b.status,b.archived,b.imported,b.payment,o.ref,o.actor,
  coalesce(b.show_id,json_extract(o.summary,'$.showId')) show_id
  FROM outbox q JOIN guest_orders o ON o.ref=json_extract(q.payload,'$.ref') AND o.booking_id IS q.booking_id
  LEFT JOIN bookings b ON b.id=o.booking_id`;

function processMessage(row:QueueItem,config:ReturnType<typeof rules>,now:number){
  const {id,topic,ref,actor,show_id}=row;
  const rule=config.find(r=>r.topic===topic);
  const payload=JSON.parse(row.payload);
  let state:'delivered'|'suppressed'|'failed'='delivered',reason=null,body=null;
  if(!rule?.enabled){state='suppressed';reason='Notification disabled.'}
  else if(row.booking_id!==null&&(row.imported||row.archived||!['deposit_paid','fully_paid','comp_vip'].includes(row.payment)||
    (row.status!=='confirmed'&&!(row.status==='checked_in'&&topic==='payment-received')))){
    state='suppressed';reason='Booking is no longer eligible.';
  }else if(topic==='pre-show'&&(payload.show!==show_id||!Number.isFinite(payload.due)||payload.due<rule.activation||
    now<payload.due||now>=payload.due+windowMs)){
    state='suppressed';reason='Reminder is outside the eligible window.';
  }else{
    try{
      if(topic==='payment-received'&&!Number.isSafeInteger(payload.receipt))throw new Error();
      body=JSON.stringify(renderGuestMessage(ref,topic,payload.receipt));
    }catch{state='failed';reason='Check the order, contact and template before retrying.'}
  }
  // The database is the only transport. Commit the complete envelope together with
  // its terminal state. No SMTP, provider call, push or external URL resolution.
  db().prepare(`INSERT INTO message_deliveries VALUES(?,?,?,?,?,?,?,?,1,?)
    ON CONFLICT(outbox_id) DO UPDATE SET attempts=attempts+1,state=excluded.state,body=excluded.body,
    reason=excluded.reason,processed=excluded.processed,
    show_id=CASE WHEN excluded.topic='pre-show' THEN message_deliveries.show_id ELSE excluded.show_id END
    WHERE message_deliveries.state='failed'`)
    .run(id,ref,topic,show_id,actor,state,body,now,reason);
  return state;
}

// SQLite serialises writers. Multiple workers see the same durable result after a restart.
export function dispatch(now=Date.now(),access?:Access,retry?:number){
  if(access)owner(access.user);
  return atomic(()=>{
    const config=rules();
    const result={delivered:0,failed:0,suppressed:0};
    if(!ready())return result;
    const store=db();
    if(retry!==undefined){
      expectInput(access&&Number.isSafeInteger(retry),'Select a failed message.');
      const row=store.prepare(queued+" JOIN message_deliveries d ON d.outbox_id=q.id WHERE q.id=? AND d.state='failed'").get(retry) as unknown as QueueItem;
      expectInput(row,'This message is no longer awaiting retry.',409);
      result[processMessage(row,config,now)]++;
      audit(access.user.id,'notification.retry',String(retry),result);
      return result;
    }
    const rule=config.find(r=>r.topic==='pre-show')!;
    if(rule.enabled){
      const add=store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'pre-show',?)");
      const get=store.prepare(queued+' WHERE q.id=?');
      for(const item of schedules(now,rule.activation).filter(r=>r.due<=now).slice(0,50)){
        const id=add.run(item.booking,JSON.stringify(item)).lastInsertRowid;
        result[processMessage(get.get(id) as unknown as QueueItem,config,now)]++;
      }
    }
    const batch=store.prepare(queued+` WHERE q.topic<>'pre-show' AND NOT EXISTS(
      SELECT 1 FROM message_deliveries d WHERE d.outbox_id=q.id) ORDER BY q.id LIMIT 50`).all() as unknown as QueueItem[];
    for(const item of batch)result[processMessage(item,config,now)]++;
    if(access||result.failed||result.delivered||result.suppressed)
      audit(access?.user.id??'local-scheduler','notification.batch','outbox',result);
    return result;
  },access?.checkFresh);
}

export function mailbox(actor:Actor,filters:{q?:string;topic?:string;state?:string;page?:string;id?:string},personal:boolean){
  if(!personal)owner(actor);
  installCommunications();
  const where:string[]=[],args:(string|number)[]=[];
  if(personal){where.push("d.actor=? AND d.state='delivered'");args.push(actor.id)}
  if(filters.topic){where.push('d.topic=?');args.push(filters.topic)}
  if(filters.state){where.push('d.state=?');args.push(filters.state)}
  if(filters.q){
    where.push("instr(lower(d.ref),lower(?))>0");args.push(filters.q.trim().slice(0,90));
  }
  const base=' FROM message_deliveries d WHERE '+(where.join(' AND ')||'1');
  const store=db();
  const count=Number(store.prepare('SELECT count(*) count'+base).get(...args)?.count);
  const pages=Math.max(1,Math.ceil(count/20)),page=Math.max(1,Math.min(pages,Math.trunc(Number(filters.page)||1)));
  const rows=store.prepare(`SELECT d.outbox_id id,d.ref,d.processed,d.topic,d.state,d.attempts,d.reason,
    json_extract(d.body,'$.subject') subject,
    (SELECT e.action FROM events e WHERE e.target=d.ref AND e.action IN ('attendance.confirmed','attendance.declined')
      AND json_extract(e.data,'$.show')=d.show_id ORDER BY e.id DESC LIMIT 1) attendance
    ${base} ORDER BY d.outbox_id DESC LIMIT 20 OFFSET ?`).all(...args,(page-1)*20);
  const match=rows.find(r=>r.id===Number(filters.id));
  const item=match?store.prepare('SELECT body'+base+' AND d.outbox_id=?').get(...args,match.id):null;
  const body=item?.body?JSON.parse(String(item.body)) as ReturnType<typeof renderGuestMessage>:null;
  return {rows,count,pages,page,body,pending:personal?0:Number(store.prepare(`SELECT count(*) n FROM outbox o
    WHERE NOT EXISTS(SELECT 1 FROM message_deliveries d WHERE d.outbox_id=o.id)`).get()?.n)};
}
