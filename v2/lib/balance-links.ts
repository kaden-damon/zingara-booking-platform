import {createHash,randomUUID} from 'node:crypto';
import {calculatePayFastTransactionAmounts,calculatePayFastBookingReconciliation} from '@/lib/payfast/transactionFee';
import {isPaymentLinkEligible} from '@/lib/paymentControls';
import {isPaymentLinkBalanceSnapshotCurrent} from '@/lib/payment-links/paymentLinkBalance';
import {assertPublicAvailable} from './maintenance';
import {atomic,audit,db} from './db';
import {expectInput,owner,type Access} from './access';
import {verifyTicketBooking} from './admission';
import type {Actor} from './common';

const stale='This payment link no longer matches the current outstanding balance. Create a current balance link.';
const unavailable='Payment link unavailable.';
const hash=(s:unknown)=>createHash('sha256').update(JSON.stringify(s)).digest('hex');
const uuid=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;
// Link IDs only locate a signed-in account's own booking. They never grant access.
function install(){
  db().exec(`CREATE TABLE IF NOT EXISTS balance_links(
    id TEXT PRIMARY KEY,booking INTEGER NOT NULL REFERENCES bookings,created INTEGER NOT NULL,expires INTEGER NOT NULL,
    issuer TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),paid INTEGER NOT NULL,total INTEGER NOT NULL,
    revision TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN('active','revoked','expired','used','stale')),
    CHECK(amount+paid=total AND expires>created)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS balance_active ON balance_links(booking) WHERE status='active';
  CREATE TABLE IF NOT EXISTS balance_actions(
    request TEXT PRIMARY KEY,link TEXT NOT NULL REFERENCES balance_links,fingerprint TEXT NOT NULL,
    action TEXT NOT NULL,actor TEXT NOT NULL,at INTEGER NOT NULL,receipt INTEGER UNIQUE REFERENCES receipts,
    gross INTEGER,fee INTEGER,CHECK(action!='pay' OR (receipt IS NOT NULL AND gross>fee AND fee>=0))
  );
  CREATE TRIGGER IF NOT EXISTS balance_fixed BEFORE UPDATE ON balance_actions BEGIN SELECT RAISE(ABORT,'Immutable link evidence'); END;
  CREATE TRIGGER IF NOT EXISTS balance_keep BEFORE DELETE ON balance_actions BEGIN SELECT RAISE(ABORT,'Immutable link evidence'); END;
  CREATE TRIGGER IF NOT EXISTS balance_invalidate AFTER UPDATE OF total,paid,balance,guests,show_id,zone,payment,archived,customer_id,details,status ON bookings
    BEGIN UPDATE balance_links SET status=CASE WHEN NEW.archived OR NEW.status IN ('cancelled','refunded') THEN 'revoked' ELSE 'stale' END
      WHERE booking=NEW.id AND status='active'; END;`);
}
type Link={id:string;booking:number;status:string;expires:number;amount:number;paid:number;total:number;revision:string};
function order(ref:string){
  const row=db().prepare(`SELECT b.id,b.ref,b.guests,b.status,b.payment,b.total,b.balance,b.paid,b.archived,b.details,
    b.show_id,s.date,s.time,s.venue,s.buyout,s.status performance,o.actor,o.summary,
    (SELECT max(id) FROM events WHERE target=b.ref AND action IN ('booking.created','booking.settled',
      'booking.manual-payment-corrected','booking.metadata-edit','booking.show-transfer','booking.cancel')) change
    FROM bookings b JOIN shows s ON b.show_id=s.id JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
    WHERE b.imported=0 AND b.source='online' AND b.ref=?`).get(ref);
  expectInput(row,unavailable,404);
  const amount=Number(row.balance),paid=Number(row.paid),total=Number(row.total);
  const details=JSON.parse(String(row.details));
  const eligible=!row.buyout&&row.status==='confirmed'&&row.payment==='deposit_paid'&&
    !['archived','venue_closure','cancelled'].includes(String(row.performance))&&
    details.bookingOrigin==='customer_public'&&!details.valueAllocation&&!details.corporateRequestId&&
    isPaymentLinkEligible({bookingStatus:String(row.status),paymentStatus:String(row.payment),archived:!!row.archived,
      totalAmount:total/100,confirmedPaidAmount:paid/100})&&amount>0&&paid+amount===total;
  return {row,amount,paid,total,eligible,revision:hash(row)};
}
function state(link:Link,source:ReturnType<typeof order>,now:number){
  if(link.status!=='active')return link.status;
  if(link.expires<=now)return 'expired';
  if(!source.eligible||source.revision!==link.revision||source.amount!==link.amount||
    !isPaymentLinkBalanceSnapshotCurrent({amountPaid:source.paid/100,totalAmount:source.total/100,outstandingAmount:source.amount/100,
      metadata:{checkoutAmount:link.amount/100,amountPaidSnapshot:link.paid/100,totalAmountSnapshot:link.total/100}}))return 'stale';
  return 'active';
}
export function linkPanel(actor:Actor,ref:string){
  owner(actor);
  install();
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='guest_orders'").get())return null;
  const source=order(ref);
  const items=db().prepare('SELECT * FROM balance_links WHERE booking=? ORDER BY rowid DESC LIMIT 20').all(source.row.id) as unknown as Link[];
  return {ref,eligible:source.eligible,amount:source.amount,revision:source.revision,
    items:items.map(link=>({id:link.id,amount:link.amount,status:state(link,source,Date.now()),expires:link.expires}))};
}
function owned(user:Actor,id:string){
  if(!uuid.test(id)||!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='balance_links'").get())return;
  const row=db().prepare(`SELECT l.*,b.ref FROM balance_links l JOIN bookings b ON b.id=l.booking
    JOIN guest_orders o ON o.booking_id=b.id AND b.ref=o.ref WHERE l.id=? AND o.actor=? AND b.archived=0`).get(id,user.id) as unknown as (Link&{ref:string})|undefined;
  if(!row)return;
  const source=order(row.ref);
  return {source,link:row,status:state(row,source,Date.now())};
}
export function ownBalance(user:Actor,id:string){
  const ownedLink=owned(user,id);
  if(!ownedLink)return;
  const {source,link,status}=ownedLink;
  const amounts=calculatePayFastTransactionAmounts(link.amount/100);
  return {id,ref:link.ref,status,expires:link.expires,amount:link.amount,fee:Math.round(amounts.transactionFeeAmount*100),
    date:String(source.row.date),venue:String(source.row.venue)};
}
export function currentLink(actor:string,ref:string){
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='balance_links'").get())return;
  const found=db().prepare(`SELECT l.id FROM balance_links l JOIN bookings b ON b.id=l.booking JOIN guest_orders o ON o.booking_id=b.id
    WHERE b.ref=? AND o.actor=? AND l.status='active' AND l.expires>?`).get(ref,actor,Date.now());
  return found?String(found.id):undefined;
}

export function actOnLink(access:Access,body:Record<string,unknown>){
  const {action,ref,request}=body;
  const user=access.user;
  const guest=action==='pay';
  if(!guest)owner(user);
  expectInput(typeof request==='string'&&uuid.test(request)&&typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref)&&
    typeof action==='string'&&['create','revoke','send','pay'].includes(action)&&
    Object.keys(body).every(k=>['action','ref','request',action==='create'?'revision':'id'].includes(k)),unavailable);
  const arg=action==='create'?body.revision:body.id;
  expectInput(typeof arg==='string'&&(action==='create'?/^[a-f0-9]{64}$/.test(arg):uuid.test(arg)),unavailable);
  const fingerprint=hash([action,ref,user.id,arg]);
  return atomic(()=>{
    install();
    const store=db(),now=Date.now();
    if(guest)expectInput(owned(user,arg)?.link.ref===ref,unavailable,404);
    const replay=store.prepare('SELECT link,fingerprint FROM balance_actions WHERE request=?').get(request);
    if(replay){
      expectInput(replay.fingerprint===fingerprint,stale,409);
      return {id:String(replay.link),replay:true};
    }
    if(guest)assertPublicAvailable('payment');
    const source=order(ref);
    const {row,amount,paid,total,revision}=source;
    const id=action==='create'?randomUUID():arg;
    let receipt:number|null=null,gross:number|null=null,fee:number|null=null;
    if(action==='create'){
      expectInput(source.eligible&&arg===revision,stale,409);
      verifyTicketBooking(ref,Number(row.show_id));
      const open=store.prepare("SELECT * FROM balance_links WHERE booking=? AND status='active'").get(row.id) as unknown as Link|undefined;
      if(open){
        const status=state(open,source,now);
        expectInput(status!=='active','A current balance payment link already exists. View, copy or resend that link.',409);
        store.prepare('UPDATE balance_links SET status=? WHERE id=?').run(status,open.id);
      }
      store.prepare("INSERT INTO balance_links VALUES(?,?,?,?,?,?,?,?,?,'active')")
        .run(id,row.id,now,now+7*86400000,user.id,amount,paid,total,revision);
    }else{
      const link=store.prepare('SELECT * FROM balance_links WHERE booking=? AND id=?').get(row.id,id) as unknown as Link|undefined;
      expectInput(link&&state(link,source,now)==='active',stale,409);
      if(action==='revoke')store.prepare("UPDATE balance_links SET status='revoked' WHERE id=?").run(id);
      else if(action==='send'){
        expectInput(!!JSON.parse(String(row.details)).customer?.email,'No email available for this booking.',409);
        store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'balance-link',?)")
          .run(row.id,JSON.stringify({ref,link:id,amount}));
      }else{
        expectInput(process.env.Z2_LOCAL==='1'||process.env.Z2_QA==='1'||process.env.Z2_MEMORY==='1','Local checkout only.',403);
        verifyTicketBooking(ref,Number(row.show_id));
        // This isolated checkout has no merchant credentials or external transport.
        // Compute the decision from the saved balance under the write lock.
        const quote=calculatePayFastTransactionAmounts(amount/100);
        const applied=calculatePayFastBookingReconciliation(total/100,paid/100,quote.bookingAppliedAmount);
        gross=Math.round(quote.providerGrossAmount*100);fee=Math.round(quote.transactionFeeAmount*100);
        expectInput(gross===amount+fee&&Math.round(applied.amountPaid*100)===total&&applied.outstandingAmount===0,stale,409);
        receipt=Number(store.prepare("INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,?,?,'fully_paid')").run(row.id,amount,fee).lastInsertRowid);
        store.prepare("UPDATE balance_links SET status='used' WHERE id=?").run(id);
        store.prepare("UPDATE bookings SET paid=total,balance=0,payment='fully_paid' WHERE id=?").run(row.id);
        verifyTicketBooking(ref,Number(row.show_id));
        store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'payment-received',?)")
          .run(row.id,JSON.stringify({ref,receipt,amount}));
        audit(user.id,'booking.settled',ref,{receipt,paid:amount,fee,before:{paid,balance:amount},after:{paid:total,balance:0}});
      }
    }
    store.prepare('INSERT INTO balance_actions VALUES(?,?,?,?,?,?,?,?,?)').run(request,id,fingerprint,action,user.id,now,receipt,gross,fee);
    audit(user.id,'balance.'+action,ref,{amount,receipt,fee});
    return {id,replay:false};
  },guest?access.check:access.checkFresh);
}
