import {createHash} from 'node:crypto';
import {bookingFailureReasonLabels} from '@/lib/bookingFailureRecovery';
import type {PublicBookingFailureReason} from '@/lib/bookingFailureTracking';
import {atomic,db} from './db';
import {zones,type Zone,type Venue} from './common';
import {hasEnquiryTable} from './enquiries';
import {validDate} from './access';

export function installFailureLedger(){
  db().exec(`CREATE TABLE IF NOT EXISTS booking_failures(
    id INTEGER PRIMARY KEY, journey TEXT NOT NULL, occurred INTEGER NOT NULL, show_id INTEGER NOT NULL REFERENCES shows(id),
    venue TEXT NOT NULL CHECK(venue IN ('cape-town','johannesburg')), performance_date TEXT NOT NULL,
    zone TEXT, guests INTEGER CHECK(guests BETWEEN 1 AND 10000), reason TEXT NOT NULL, status INTEGER NOT NULL,
    quoted INTEGER CHECK(quoted BETWEEN 0 AND 1000000000), ref TEXT
  );
  CREATE INDEX IF NOT EXISTS failures_by_venue ON booking_failures(venue,occurred DESC);
  CREATE INDEX IF NOT EXISTS failures_by_journey ON booking_failures(journey,occurred);
  CREATE INDEX IF NOT EXISTS failures_by_date ON booking_failures(occurred DESC);
  CREATE TABLE IF NOT EXISTS booking_recoveries(
    journey TEXT PRIMARY KEY, booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id), occurred INTEGER NOT NULL
  );`);
  for(const table of ['booking_failures','booking_recoveries']){
    for(const op of ['update','delete']){
      db().exec(`CREATE TRIGGER IF NOT EXISTS ${table}_${op} BEFORE ${op} ON ${table}
        BEGIN SELECT RAISE(ABORT,'Booking failure history is immutable'); END;`);
    }
  }
}

type Attempt={actor:string;key:string;performance?:{id:number;venue:Venue;zone:Zone|null;guests:number|null}};
type Failure={reason:PublicBookingFailureReason;status:number};
export function bookingAttempt(actor:string,input:Record<string,unknown>):Attempt|null{
  if(typeof input.key!=='string'||!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(input.key))return null;
  const key=input.key;
  if(input.action==='resume')return {actor,key};
  if(input.action!=='place'||input.accepted!==true||typeof input.version!=='string'||!/^[\da-f]{64}$/.test(input.version))return null;
  const draft=input.draft as Record<string,unknown>|undefined;
  if(!draft||draft.kind!=='booking'||!Number.isSafeInteger(draft.showId)||
    (draft.venue!=='cape-town'&&draft.venue!=='johannesburg'))return null;
  const guests=Number.isSafeInteger(draft.guests)&&Number(draft.guests)>0&&Number(draft.guests)<=10000?Number(draft.guests):null;
  const zone=typeof draft.zone==='string'&&Object.hasOwn(zones,draft.zone)?draft.zone as Zone:null;
  return {actor,key,performance:{id:Number(draft.showId),venue:draft.venue,guests,zone}};
}
export const bookingFailureJourney=(a:Attempt,venue:string)=>createHash('sha256').update(JSON.stringify(['booking-recovery',a.actor,a.key,venue])).digest('hex');

// Callbacks may run after a retry commits, even in another process. Use the
// timestamp recorded by checkout, never callback arrival order, to decide
// whether a rejected attempt preceded the confirmed sale.
function capture(attempt:Attempt,failure:Failure|undefined,occurred:number){
  const {actor,key,performance}=attempt;
  const store=db();
  const holds=hasEnquiryTable('checkout_holds');
  const order=hasEnquiryTable('guest_orders')?store.prepare(`SELECT b.id,b.ref,b.show_id,b.guests,b.zone,b.total,
    b.status,s.venue,s.date,b.imported,b.source,${holds?'h.started':'NULL'} started,
    json_extract(e.data,'$.completedAt') completed,json_type(e.data,'$.completedAt') clock
    FROM guest_orders o JOIN bookings b ON o.booking_id=b.id AND o.ref=b.ref JOIN shows s ON s.id=b.show_id
    ${holds?'LEFT JOIN checkout_holds h ON h.booking_id=b.id':''}
    LEFT JOIN events e ON e.target=b.ref AND e.actor=o.actor AND e.action='booking.created'
    WHERE o.actor=? AND o.request=? AND json_extract(o.summary,'$.kind')='booking'`).get(actor,key):null;
  if(order&&(order.imported||order.source!=='online'||performance&&performance.venue!==order.venue))return;
  const completed=order?.clock==='integer'&&Number.isSafeInteger(order.completed)&&Number(order.completed)>0
    &&Number(order.completed)<=Date.now()?Number(order.completed):null;
  const confirmed=order&&['confirmed','checked_in'].includes(String(order.status));
  if(failure){
    // An equal timestamp cannot prove which came first. Do not count a
    // duplicate submitted against an already completed booking as lost.
    if(completed!==null?occurred>=completed:confirmed)return;
    // Never attach a later retry's quote, party size or reference to a
    // rejection that happened before there was a saved order.
    const saved=order&&Number.isSafeInteger(order.started)&&Number(order.started)<=occurred?order:null;
    const show=saved??(performance&&store.prepare('SELECT id show_id,date,venue FROM shows WHERE id=? AND venue=?')
      .get(performance.id,performance.venue));
    if(!show||!validDate(String(show.date)))return;
    const journey=bookingFailureJourney(attempt,String(show.venue));
    const value=saved&&Number.isSafeInteger(saved.total)&&Number(saved.total)>=0&&Number(saved.total)<=1_000_000_000?saved.total:null;
    const ref=saved&&/^ZNG-[A-Z0-9]{6}$/.test(String(saved.ref))?saved.ref:null;
    const zone=saved?Object.hasOwn(zones,String(saved.zone))?saved.zone:null:performance?.zone??null;
    if(!hasEnquiryTable('booking_failures'))installFailureLedger();
    store.prepare(`INSERT INTO booking_failures(journey,occurred,show_id,venue,performance_date,zone,guests,reason,status,quoted,ref)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(journey,occurred,show.show_id,show.venue,show.date,zone,
      saved?.guests??performance?.guests??null,failure.reason,failure.status,value,ref);
  }
  if(!order||!confirmed||!validDate(String(order.date)))return;
  // Historical creation events lack a millisecond timestamp. Only their
  // explicit successful response may link an already recorded failure.
  if(completed===null&&(failure||order.clock!==null))return;
  const at=completed??occurred;
  if(!failure&&at>occurred)return;
  const journey=bookingFailureJourney(attempt,String(order.venue));
  store.prepare(`INSERT INTO booking_recoveries(journey,booking_id,occurred)
    SELECT ?,b.id,? FROM bookings b JOIN events e ON e.target=b.ref AND e.action='booking.created'
    JOIN receipts r ON r.id=json_extract(e.data,'$.receipt') AND r.booking_id=b.id
      AND r.amount=json_extract(e.data,'$.paid') AND r.fee=json_extract(e.data,'$.fee')
      AND r.status IN ('deposit_paid','fully_paid')
    WHERE b.id=? AND e.actor=? AND b.archived=0 AND b.imported=0 AND b.source='online'
      AND b.status IN ('confirmed','checked_in') AND b.payment IN ('deposit_paid','fully_paid')
      AND EXISTS(SELECT 1 FROM booking_failures WHERE journey=? AND occurred<=?)
    ON CONFLICT DO NOTHING`).run(journey,at,order.id,actor,journey,at);
}

// First-party after-response evidence only. Never persist the raw request,
// identifier, actor, error or a client-supplied amount. Serialize a failure's
// read and append so a successful retry cannot slip between the two.
export function recordBookingOutcome(attempt:Attempt,failure?:Failure,occurred=Date.now()){
  if(!Number.isSafeInteger(occurred)||occurred<=0)return;
  if(failure){
    if(!Object.hasOwn(bookingFailureReasonLabels,failure.reason)||!Number.isInteger(failure.status)||
      failure.status<400||failure.status>599)return;
    atomic(()=>capture(attempt,failure,occurred));
  }else if(hasEnquiryTable('booking_failures'))capture(attempt,undefined,occurred);
}
