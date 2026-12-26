import {createHash,randomUUID} from 'node:crypto';
import {getPhysicalTableDefinition} from '@/lib/physicalTables';
import {expectInput,type Access} from './access';
import {type Actor,type Venue} from './common';
import {verifyComplimentary} from './comp-proof';
import {atomic,audit,db} from './db';
import {editOf,type Party,type Plan,type Unit} from './floor-model';
import {planAssignments} from './floor-planning';
import {commitFloorInTransaction,floorVenue,installFloor,readFloorInTransaction} from './floor-store';
import {assertShow,canStaff,requiresTerms} from './staff';

// The release threshold is based on the approved 415 seats in each venue.
// Extra chairs, temporary units and booth exceptions cannot change it.
const baseline=415;
const batchSize=25;
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
type State='disabled'|'enabled'|'manual_paused'|'threshold_paused';
type Entry<T>={id:number;actor:string;data:T};
type Defaults={enabled:boolean;threshold:number;days:number;generation:string};
type Assignment={state:State;threshold:number;override:boolean;generation:string;performance:string;
  reason:string;action:string;queue?:[number,string][]};
type Progress={total:number;processed:number;assigned:number;manual:number;skipped:number;
  status:'pending'|'processing'|'completed'|'failed'};
const venueEvent='floor.assignment-defaults',showEvent='floor.assignment-control',jobEvent='floor.assignment-progress';
const changed='This assignment plan changed. Refresh it before continuing.';

function last<T>(action:string,target:string):Entry<T>|undefined{
  const row=db().prepare('SELECT id,actor,data FROM events WHERE target=? AND action=? ORDER BY id DESC LIMIT 1')
    .get(target,action);
  if(row)return {id:Number(row.id),actor:String(row.actor),data:JSON.parse(String(row.data)) as T};
}

// A delayed job acts on an actual authorised approval, never a guest's session
// or a generic system owner. Reassignment, account reset and revoked scope stop it.
function officer(id:string,venue:Venue,global:boolean){
  const row=db().prepare(`SELECT a.role,a.version,a.salt,g.revision FROM auth_accounts a
    LEFT JOIN staff_grants g ON g.actor=a.id WHERE a.id=? AND a.enabled=1 AND a.factor IS NOT NULL`).get(id);
  if(!row)return;
  const user:Actor={id,name:id,role:row.role as Actor['role']};
  if(!canStaff(user,'tables:manage',venue)||!canStaff(user,'bookings:manage',venue)||
    global&&!canStaff(user,'settings:manage',venue)||requiresTerms(user))return;
  return {user,generation:hash([id,row.role,row.version,row.salt,row.revision])};
}
function authorised(record:Entry<Assignment|Defaults>|undefined,venue:Venue,global:boolean){
  if(!record)return;
  const current=officer(record.actor,venue,global);
  return current&&record.data.generation===current.generation?current.user:undefined;
}

function verified(plan:Plan){
  const counts=new Map<string,number>();
  for(const unit of [...plan.units,...plan.inventory]){
    const key=unit.code.trim().toLowerCase();
    counts.set(key,(counts.get(key)??0)+1);
  }
  const known=(unit:Unit)=>getPhysicalTableDefinition(unit.zone,unit.code)?.maximumCapacity===unit.capacity;
  const byId=new Map(plan.units.map(t=>[t.id,t]));
  const unique=(t:Unit)=>t.code===t.code.trim()&&counts.get(t.code.toLowerCase())===1;
  // Floor Studio has already validated parent identity, child ownership, zone,
  // configured capacity, claims, minimum occupancy and operational scope.
  return plan.units.filter(t=>{
    if(!unique(t)||t.max<=0)return false;
    if(!t.kind)return known(t);
    if(t.kind==='temporary')return true;
    return t.members?.every(id=>{
      const child=byId.get(id);
      return child&&unique(child)&&known(child)&&child.parent===t.id;
    });
  });
}

function controls(show:number){
  const venue=floorVenue(show) as Venue;
  const performance=db().prepare('SELECT venue,date,time,status,buyout FROM shows WHERE id=?').get(show)!;
  const schedule=db().prepare("SELECT max(id) AS id FROM events WHERE target=? AND action='show.edit'").get(String(show));
  const identity=hash([show,performance,schedule?.id]);
  const config=last<Defaults>(venueEvent,venue);
  const record=last<Assignment>(showEvent,String(show));
  const defaults=config?.data??{enabled:false,threshold:70,days:10};
  const current=record?.data.performance===identity?record:undefined;
  const state=current?.data.state??'disabled';
  const global=defaults.enabled&&!!authorised(config,venue,true);
  const actor=state==='enabled'&&global?authorised(current,venue,false):undefined;
  const threshold=current?.data.threshold??defaults.threshold;
  const override=!!current?.data.override&&current.data.action==='resume'&&!!current.data.reason;
  const date=Date.parse(performance.date+'T'+performance.time+'+02:00');
  const remaining=date-Date.now();
  return {venue,defaults,identity,record:current,revision:record?.id??0,venueRevision:config?.id??0,
    global,state,threshold,override,actor,upcoming:remaining>0,
    reminder:remaining>0&&remaining<=defaults.days*86400000&&state==='threshold_paused'};
}

// Internal read for the captive delivery runner. Approval identities and
// pending booking queues must never enter the reminder payload.
export function automaticReminderState(show:number){
  const {venue,revision,state,defaults,global}=controls(show);
  return {venue,revision,state,defaults:{days:defaults.days},global};
}

function progress(control:Pick<ReturnType<typeof controls>,'record'>){
  const job=control.record;
  if(!job?.data.queue)return;
  const saved=last<Progress>(jobEvent,'job:'+job.id);
  const total=job.data.queue.length;
  const result:Progress=saved?.data??{total,processed:0,assigned:0,manual:0,skipped:0,status:total?'pending':'completed'};
  return {id:job.id,...result};
}
const signature=(p:Party)=>hash([p.id,p.ref,p.zone,p.guests]);
function review(user:Actor,show:number){
  assertShow(user,'tables:manage',show);
  assertShow(user,'bookings:manage',show);
  const c=controls(show);
  const plan=readFloorInTransaction(user,show);
  const units=verified(plan);
  const available=units.filter(t=>!t.locked&&!t.assignment&&!t.parent&&t.status==='available');
  const guests=plan.parties.reduce((n,p)=>n+p.guests,0);
  const percent=Math.round(guests*10000/baseline)/100;
  const waiting=plan.parties.filter(p=>!p.claims?.length);
  const result=progress(c);
  const paused=c.state==='enabled'&&!c.override&&percent>=c.threshold;
  const version=hash([show,c.identity,c.revision,c.venueRevision,plan.revision,result,
    waiting.map(p=>[signature(p),p.eligible]),units.map(t=>[t.id,t.zone,t.code,t.max,t.min,t.status,t.assignment,t.locked]),guests]);
  const status={show,version,venue:c.venue,canConfigure:canStaff(user,'settings:manage',c.venue),
    defaults:{enabled:c.defaults.enabled,threshold:c.defaults.threshold,days:c.defaults.days},global:c.global,
    threshold:c.threshold,state:paused?'threshold_paused' as const:c.state,override:c.override,
    active:!!c.actor&&!paused&&c.upcoming&&plan.editable,guests,percent,baseline,waiting:waiting.length,
    editable:plan.editable&&c.upcoming,reminder:c.reminder,job:result,
    available:available.length,seats:available.reduce((n,t)=>n+t.capacity,0)};
  return {plan,units,waiting,status,c};
}

export type AutomaticStatus=ReturnType<typeof review>['status'];
export function automaticStatus(access:Access,show:number){
  expectInput(Number.isSafeInteger(show)&&show>0,'Choose a performance.');
  assertShow(access.user,'tables:manage',show);
  assertShow(access.user,'bookings:manage',show);
  installFloor();
  return atomic(()=>review(access.user,show).status,access.check);
}

const remainingTicketCapacity=(plan:Plan,guests:number)=>Math.max(0,plan.areas.reduce((sum,a)=>sum+a.base,0)-guests);
function pauseAtLimit(show:number,c:ReturnType<typeof controls>,plan:Plan){
  const guests=plan.parties.reduce((sum,p)=>sum+p.guests,0);
  const percent=Math.round(guests*10000/baseline)/100;
  if(c.override||percent<c.threshold)return false;
  audit('floor-automatic',showEvent,String(show),{state:'threshold_paused',action:'threshold-reached',override:false,
    reason:'',performance:c.identity,threshold:c.threshold,guests,percent,previous:c.revision,venue:c.venue,
    remainingTicketCapacity:remainingTicketCapacity(plan,guests)});
  return true;
}

export function controlAssignment(access:Access,input:unknown){
  expectInput(input&&typeof input==='object'&&!Array.isArray(input),'Choose an assignment action.');
  const {show,action,key,version,threshold,enabled,days}=input as Record<string,unknown>;
  const supplied=(input as Record<string,unknown>).reason;
  const reason=typeof supplied==='string'?supplied.trim():'';
  const venueChange=action==='venue';
  const keys=['key','show','action','version','reason',...(venueChange?['enabled','threshold','days']:action==='threshold'?['threshold']:[])];
  expectInput(typeof show==='number'&&Number.isSafeInteger(show)&&show>0&&typeof action==='string'&&
    ['venue','enable','disable','pause','resume','threshold','continue'].includes(action)&&
    typeof key==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(key)&&
    typeof version==='string'&&reason.length<=500&&Object.keys(input).every(k=>keys.includes(k)),
    'Check the automatic assignment request.');
  if(venueChange||action==='resume')expectInput(reason,'Enter an operational reason.');
  if(venueChange||action==='threshold')expectInput(typeof threshold==='number'&&threshold>=50&&threshold<=100&&
    Math.round(threshold*100)/100===threshold,'Use a threshold from 50% to 100%.');
  if(venueChange)expectInput(typeof days==='number'&&Number.isInteger(days)&&days>=1&&days<=60&&
    typeof enabled==='boolean','Choose a reminder from 1 to 60 days.');
  assertShow(access.user,'tables:manage',show);
  assertShow(access.user,'bookings:manage',show);
  installFloor();
  return atomic(()=>{
    const {user}=access;
    const {status,c,waiting,plan}=review(user,show);
    const before={state:c.state,threshold:c.threshold,override:c.override};
    const identity=officer(user.id,c.venue,venueChange);
    expectInput(identity&&identity.user.role===user.role,'Check your staff access.',403);
    const prior=last<{digest:string}>('floor.assignment-request',key);
    const digest=hash([user.id,input]);
    if(prior){
      expectInput(prior.data.digest===digest,changed,409);
      return {status,replay:true};
    }
    expectInput(status.version===version,changed,409);
    if(venueChange){
      audit(user.id,venueEvent,c.venue,{threshold,days,enabled,reason,generation:identity.generation,previous:c.venueRevision,before:status.defaults,atVenue:c.venue});
    }else if(action==='continue'){
      expectInput(status.active&&status.job&&status.job.processed<status.job.total,changed,409);
    }else{
      const active=status.state==='enabled';
      const paused=status.state==='manual_paused'||status.state==='threshold_paused';
      if(action==='enable'||action==='resume')expectInput(status.editable&&status.global&&status.available>0&&
        (action==='enable'?status.state==='disabled':paused),'Automatic assignment is unavailable for this performance.',409);
      else expectInput(action==='pause'?active:status.state!=='disabled',changed,409);
      const limit=action==='threshold'?Number(threshold):c.threshold;
      let state:State=action==='disable'?'disabled':action==='pause'?'manual_paused':
        action==='threshold'?status.state:'enabled';
      if(state==='enabled'&&action!=='resume'&&status.percent>=limit)state='threshold_paused';
      const queue=action==='resume'?waiting.map(p=>[p.id,signature(p)]):undefined;
      audit(user.id,showEvent,String(show),{state,action,reason,threshold:limit,performance:c.identity,
        previous:c.revision,before,venue:c.venue,guests:status.guests,percent:status.percent,override:action==='resume',
        remainingTicketCapacity:remainingTicketCapacity(plan,status.guests),generation:identity.generation,queue});
    }
    audit(user.id,'floor.assignment-request',key,{digest,action,show,atVenue:c.venue});
    return {status:review(user,show).status,replay:false};
  },access.checkFresh);
}

function place(user:Actor,show:number,approval:number,plan:Plan,queue:[number,string][]){
  // No historical assignment evidence can be inferred from an anonymous import.
  // Existing manual, imported or partial arrangements never enter this writer.
  const candidates=new Map(plan.parties.filter(p=>p.eligible).map(p=>[p.id,p]));
  const current=db().prepare(`SELECT id,payment FROM bookings WHERE show_id=? AND imported=0 AND archived=0
    AND status='confirmed' AND id IN (SELECT value FROM json_each(?))
    AND NOT EXISTS(SELECT 1 FROM tables WHERE booking_id=bookings.id)
    AND ((source='online' AND payment IN ('fully_paid','deposit_paid')) OR (source='admin' AND payment='comp_vip'))`)
    .all(show,JSON.stringify(queue.map(([id])=>id)));
  const live=new Set(current.map(b=>Number(b.id)));
  const parties=queue.flatMap(([id,version])=>{
    const party=candidates.get(id);
    return party&&live.has(id)&&signature(party)===version?[party]:[];
  });
  for(const b of current)if(b.payment==='comp_vip'&&parties.some(p=>p.id===b.id))verifyComplimentary(Number(b.id));
  const units=verified(plan);
  const snapshot=hash([approval,show,plan.revision,queue]);
  const {assignments,unresolved}=planAssignments({...plan,units,parties},snapshot);
  if(assignments.length){
    const edits=assignments.map(a=>({...editOf(units.find(u=>u.id===a.table)!),assignment:a.party}));
    commitFloorInTransaction(user,{show,revision:plan.revision,key:randomUUID(),edits},{digest:snapshot,snapshot});
  }
  const skipped=queue.length-parties.length;
  const manual=parties.length-assignments.length;
  audit(user.id,'floor.assignment-result',String(show),{approval,assigned:assignments.map(a=>[a.party,a.table]),manual,skipped,
    unresolved:unresolved.map(r=>r.reason),bookings:queue.map(([id])=>id)});
  return {assigned:assignments.length,manual,skipped};
}

// Called after the native order and its evidence have been committed to the
// surrounding transaction. A seating failure must never undo a valid checkout.
export function placeConfirmedPartyInTransaction(id:number){
  const store=db();
  expectInput(store.isTransaction,'A booking transaction is required.',409);
  const row=store.prepare("SELECT show_id FROM bookings WHERE id=? AND imported=0 AND status='confirmed'").get(id);
  if(!row)return;
  const show=Number(row.show_id);
  if(!last(showEvent,String(show)))return;
  store.exec('SAVEPOINT automatic_placement');
  try{
    const c=controls(show);
    if(c.actor&&c.upcoming){
      installFloor();
      const plan=readFloorInTransaction(c.actor,show);
      const party=plan.parties.find(p=>p.id===id);
      if(plan.editable&&party?.eligible&&!last('floor.assignment-insert','booking:'+id)&&
        !pauseAtLimit(show,c,plan)){
        const result=place(c.actor,show,c.revision,plan,[[id,signature(party)]]);
        audit(c.actor.id,'floor.assignment-insert','booking:'+id,{show,approval:c.revision,...result,atVenue:c.venue});
      }
    }
    store.exec('RELEASE automatic_placement');
  }catch{
    store.exec('ROLLBACK TO automatic_placement; RELEASE automatic_placement');
    audit('floor-automatic','floor.assignment-failed',String(show),{booking:id});
  }
}

// One serialised batch. Re-read both the approval and its durable progress in
// the same transaction as all claims, so replay cannot consume a party twice.
export function processAssignmentBatch(show:number,approval:number){
  try{
    return atomic(()=>{
      const c=controls(show);
      const job=progress(c);
      if(!job||job.id!==approval||job.processed===job.total||!c.actor||!c.upcoming||!c.override)return false;
      const queue=c.record!.data.queue!.slice(job.processed,job.processed+batchSize);
      installFloor();
      const plan=readFloorInTransaction(c.actor,show);
      expectInput(plan.editable,changed,409);
      const outcome=place(c.actor,show,approval,plan,queue);
      const processed=job.processed+queue.length;
      audit(c.actor.id,jobEvent,'job:'+approval,{atVenue:c.venue,total:job.total,processed,status:processed===job.total?'completed':'processing',
        assigned:job.assigned+outcome.assigned,manual:job.manual+outcome.manual,skipped:job.skipped+outcome.skipped});
      return processed<job.total;
    });
  }catch{
    atomic(()=>{
      const record=last<Assignment>(showEvent,String(show));
      const job=progress({record});
      if(job&&job.id===approval&&job.processed<job.total){
        const venue=db().prepare('SELECT venue FROM shows WHERE id=?').get(show)?.venue;
        audit('floor-automatic',jobEvent,'job:'+approval,{...job,atVenue:venue,status:'failed'});
      }
    });
    return false;
  }
}
