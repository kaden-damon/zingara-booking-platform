import {fileNotice} from './communications-staff';
import {createHash} from 'node:crypto';
import {expectInput,validDate,type Access} from './access';
import type {Actor,Venue} from './common';
import {atomic,audit,db} from './db';
import {enquiryScope,hasEnquiryTable} from './enquiries';

type Input=Record<string,unknown>;
const changed='This enquiry changed. Refresh before continuing.';
export function installEnquiries(){
  db().exec(`CREATE TABLE IF NOT EXISTS enquiry_cases(
    ref TEXT PRIMARY KEY REFERENCES guest_orders(ref),revision INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN('waiting','removed','promoted','converted','corporate-tentative','quote-sent',
      'awaiting-acceptance','awaiting-payment','confirmed','cancelled')),
    assigned TEXT,assignee TEXT,due INTEGER,archived INTEGER NOT NULL CHECK(archived IN(0,1)),
    booking INTEGER UNIQUE REFERENCES bookings,
    CHECK((status='converted')=(booking IS NOT NULL)),CHECK((assigned IS NULL)=(assignee IS NULL))
  );
  CREATE INDEX IF NOT EXISTS enquiry_due ON enquiry_cases(archived,due,assigned);
  CREATE TABLE IF NOT EXISTS enquiry_actions(
    id INTEGER PRIMARY KEY,ref TEXT NOT NULL REFERENCES enquiry_cases,revision INTEGER NOT NULL,request TEXT NOT NULL UNIQUE,
    fingerprint TEXT NOT NULL,action TEXT NOT NULL,actor TEXT NOT NULL,staff TEXT NOT NULL,note TEXT NOT NULL,
    before_status TEXT NOT NULL,after_status TEXT NOT NULL,at INTEGER NOT NULL,due INTEGER,UNIQUE(ref,revision)
  );
  CREATE TABLE IF NOT EXISTS enquiry_reminders(
    day TEXT NOT NULL,venue TEXT NOT NULL,issued INTEGER NOT NULL,entries TEXT NOT NULL CHECK(json_valid(entries)),
    PRIMARY KEY(day,venue)
  );
  CREATE TRIGGER IF NOT EXISTS enquiry_final BEFORE UPDATE ON enquiry_cases WHEN old.booking IS NOT NULL
    BEGIN SELECT RAISE(ABORT,'Booking association is final'); END;
  CREATE TRIGGER IF NOT EXISTS enquiry_keep BEFORE DELETE ON enquiry_cases
    BEGIN SELECT RAISE(ABORT,'Enquiry retained'); END;
  CREATE TRIGGER IF NOT EXISTS enquiry_history_fixed BEFORE UPDATE ON enquiry_actions
    BEGIN SELECT RAISE(ABORT,'Immutable enquiry history'); END;
  CREATE TRIGGER IF NOT EXISTS enquiry_history_keep BEFORE DELETE ON enquiry_actions
    BEGIN SELECT RAISE(ABORT,'Enquiry history retained'); END;
  CREATE TRIGGER IF NOT EXISTS reminder_fixed BEFORE UPDATE ON enquiry_reminders
    BEGIN SELECT RAISE(ABORT,'Immutable reminder'); END;
  CREATE TRIGGER IF NOT EXISTS reminder_keep BEFORE DELETE ON enquiry_reminders
    BEGIN SELECT RAISE(ABORT,'Reminder retained'); END;`);
}
type Case={ref:string;status:string;revision:number;archived:number;assigned:string|null;assignee:string|null;due:number|null;
  booking:number|null;show:number;venue:Venue;kind:string;date:string;time:string;state:string;buyout:number};

function current(user:Actor,ref:string){
  const scope=enquiryScope(user);
  expectInput(hasEnquiryTable('guest_orders'),'Enquiry unavailable.',404);
  installEnquiries();
  const row=db().prepare(`SELECT o.ref,s.id show,s.venue,s.status state,s.time,s.date,s.buyout,json_extract(o.summary,'$.kind') kind,
    coalesce(c.revision,0) revision,coalesce(c.archived,0) archived,c.assigned,c.assignee,c.due,c.booking,
    coalesce(c.status,CASE json_extract(o.summary,'$.kind') WHEN 'waitlist' THEN 'waiting' ELSE 'corporate-tentative' END) status
    FROM guest_orders o JOIN shows s ON s.id=json_extract(o.summary,'$.showId')
    LEFT JOIN enquiry_cases c ON c.ref=o.ref WHERE o.ref=? AND o.booking_id IS NULL AND o.enquiry IS NOT NULL`).get(ref) as unknown as Case;
  expectInput(row&&scope.includes(row.venue)&&['waitlist','corporate'].includes(row.kind),'Enquiry unavailable.',404);
  return row;
}

// The sale must already have completed through the normal authorised booking journey.
// Recording a conversion never writes a receipt, assigns a table or creates a ticket.
function matchedOrder(row:Case,reference:string){
  const result=db().prepare(`SELECT b.id FROM guest_orders w JOIN guest_orders o ON o.actor=w.actor AND o.rowid>w.rowid
    JOIN bookings b ON b.id=o.booking_id AND b.ref=o.ref
    WHERE w.ref=? AND b.ref=? AND b.show_id=? AND b.show_id=json_extract(o.summary,'$.showId')
      AND b.guests=json_extract(w.summary,'$.guests') AND b.source='online' AND b.imported=0 AND b.archived=0
      AND b.status IN ('confirmed','checked_in') AND b.payment IN ('fully_paid','deposit_paid')
      AND b.paid>0 AND b.balance>=0 AND b.total=b.paid+b.balance
      AND b.paid=(SELECT sum(amount) FROM receipts r WHERE r.booking_id=b.id AND r.status IN ('deposit_paid','fully_paid'))
      AND b.guests=(SELECT count(*) FROM tickets t WHERE t.booking_id=b.id AND t.status IN ('valid','checked_in'))
      AND json_extract(b.details,'$.bookingOrigin')='customer_public'
      AND lower(json_extract(b.details,'$.customer.email'))=lower(json_extract(w.enquiry,'$.customer.email'))
      AND json_extract(b.details,'$.customer.phone')=json_extract(w.enquiry,'$.customer.phone')
      AND NOT EXISTS(SELECT 1 FROM enquiry_cases c WHERE c.booking=b.id)
      AND EXISTS(SELECT 1 FROM events booked JOIN events promoted ON promoted.target=w.ref AND promoted.action='enquiry.promote'
        WHERE booked.target=b.ref AND booked.action='booking.created' AND booked.id>promoted.id)`).get(row.ref,reference,row.show);
  expectInput(result,'No matching confirmed booking was found for this guest and performance.',409);
  return Number(result.id);
}
export function updateEnquiry(access:Access,input:Input,now=Date.now()){
  const {action,ref,revision,request}=input;
  expectInput(typeof action==='string'&&typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref)&&Number.isSafeInteger(revision)&&
    typeof request==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(request),'Check the enquiry and try again.');
  const note=typeof input.note==='string'?input.note.trim():'';
  expectInput(note.length<=2000&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(note),'Enter up to 2,000 characters.');
  const {user}=access;
  const fingerprint=createHash('sha256').update(JSON.stringify([user.id,ref,action,revision,note,input.status,input.booking,input.due])).digest('hex');
  return atomic(()=>{
    const row=current(user,ref);
    const previous=db().prepare('SELECT fingerprint,revision FROM enquiry_actions WHERE request=?').get(request);
    if(previous){
      expectInput(previous.fingerprint===fingerprint,changed,409);
      return {revision:Number(previous.revision),replay:true};
    }
    const wait=row.kind==='waitlist';
    let {status,assigned,assignee,archived,due,booking}=row;
    expectInput(revision===row.revision&&!booking,changed,409);
    expectInput(!archived||action==='restore',changed,409);
    const closed=status==='removed'||status==='cancelled';
    expectInput(!closed||['note','archive','restore'].includes(action),changed,409);
    if(action==='claim'){
      expectInput(!assigned,changed,409);assigned=user.id;assignee=user.name;
    }else if(action==='release'){
      expectInput(assigned&&(assigned===user.id||user.role==='owner'),'Only the assignee or owner may release this enquiry.',403);
      assigned=null;assignee=null;
    }else if(action==='follow'){
      const value=typeof input.due==='string'?input.due:'';
      expectInput(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)&&validDate(value.slice(0,10)),'Enter a South African date and time.');
      due=Date.parse(value+':00+02:00');
      expectInput(due>now,'Choose a future follow-up.');
    }else if(action==='complete'){
      expectInput(due&&note,'Record the follow-up outcome.');due=null;
    }else if(action==='contact'||action==='note'){
      expectInput(note,'Add a note.');
    }else if(wait&&action==='promote'){
      expectInput(status==='waiting'&&!row.buyout&&!['archived','venue_closure','cancelled','special_event'].includes(row.state)&&
        Date.parse(row.date+'T'+row.time.slice(0,5)+':00+02:00')>now,'This performance cannot accept promotions.',409);
      status='promoted';
      db().prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(NULL,'waitlist-promotion',?)")
        .run(JSON.stringify({ref,show:row.show}));
    }else if(wait&&(action==='remove'||action==='convert')){
      if(action==='convert'){
        expectInput(status==='promoted'&&typeof input.booking==='string','Choose a promoted enquiry and confirmed booking.');
        booking=matchedOrder(row,input.booking.trim().toUpperCase());status='converted';
      }else status='removed';
      // Only active/contacted entries participate in the original duplicate guard.
      db().prepare('UPDATE guest_orders SET duplicate=NULL WHERE ref=? AND booking_id IS NULL').run(ref);
    }else if(!wait&&action==='status'){
      expectInput(typeof input.status==='string'&&['corporate-tentative','quote-sent','awaiting-acceptance','awaiting-payment','confirmed','cancelled'].includes(input.status)
        &&input.status!==status&&note,'Choose a different enquiry status and record the reason.');
      status=input.status;
    }else if(!wait&&(action==='archive'||action==='restore')){
      expectInput(!!archived===(action==='restore')&&note,'Record a reason for this change.');
      archived=Number(action==='archive');
    }else expectInput(false,'Choose an available enquiry action.');
    if(archived||['removed','cancelled','converted'].includes(status)){due=null;assigned=null;assignee=null}
    db().prepare(`INSERT INTO enquiry_cases VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(ref) DO UPDATE SET
      revision=excluded.revision,status=excluded.status,assigned=excluded.assigned,assignee=excluded.assignee,
      due=excluded.due,archived=excluded.archived,booking=excluded.booking`)
      .run(ref,row.revision+1,status,assigned,assignee,due,archived,booking);
    db().prepare(`INSERT INTO enquiry_actions(ref,revision,request,fingerprint,action,actor,staff,note,before_status,after_status,at,due)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(ref,row.revision+1,request,fingerprint,action,user.id,user.name,note,row.status,status,now,due);
    audit(user.id,'enquiry.'+action,ref,{before:row.status,after:status,revision:row.revision+1,archived,booking,show:row.show});
    return {revision:row.revision+1,replay:false};
  },access.checkFresh);
}

type Entry={ref:string;show:number;guests:number;state:string};
export function dailyWaitlist(now:number,activation:number){
  const local=new Date(now+7200000);
  if(local.getUTCHours()!==8||now<activation||!hasEnquiryTable('guest_orders'))return 0;
  installEnquiries();
  const day=local.toISOString().slice(0,10);
  let issued=0;
  for(const venue of ['cape-town','johannesburg']){
    if(db().prepare('SELECT 1 FROM enquiry_reminders WHERE day=? AND venue=?').get(day,venue))continue;
    const entries=db().prepare(`SELECT o.ref,s.id show,json_extract(o.summary,'$.guests') guests,coalesce(c.status,'waiting') state
      FROM guest_orders o JOIN shows s ON s.id=json_extract(o.summary,'$.showId')
      LEFT JOIN enquiry_cases c ON c.ref=o.ref WHERE o.booking_id IS NULL AND json_extract(o.summary,'$.kind')='waitlist'
      AND coalesce(c.status,'waiting') IN ('waiting','promoted') AND s.venue=? AND s.buyout=0
      AND s.status NOT IN ('archived','venue_closure','cancelled')
      AND datetime(s.date||'T'||substr(s.time,1,5)||':00+02:00')>datetime(?/1000,'unixepoch')
      ORDER BY s.date,s.time,o.created,o.ref`).all(venue,now);
    if(!entries.length)continue;
    db().prepare('INSERT INTO enquiry_reminders VALUES(?,?,?,?)').run(day,venue,now,JSON.stringify(entries));
    fileNotice(venue,'daily-waitlist',day,null,now);
    audit('local-scheduler','enquiry.daily',day,{venue,count:entries.length});
    issued++;
  }
  return issued;
}
export function reminders(user:Actor){
  const scope=enquiryScope(user);
  if(!hasEnquiryTable('enquiry_reminders'))return [];
  return db().prepare(`SELECT day,venue,entries FROM enquiry_reminders WHERE venue IN (SELECT value FROM json_each(?))
    ORDER BY day DESC,venue LIMIT 14`).all(JSON.stringify(scope)).map(row=>({
      day:String(row.day),venue:row.venue as Venue,entries:JSON.parse(String(row.entries)) as Entry[],
    }));
}
