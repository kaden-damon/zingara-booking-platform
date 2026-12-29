import {createHash,randomUUID} from 'node:crypto';
import {calculatePayFastTransactionAmounts,calculatePayFastBookingReconciliation} from '@/lib/payfast/transactionFee';
import {calculateSavedBookingDeposit,isPaymentLinkEligible} from '@/lib/paymentControls';
import {isPaymentLinkBalanceSnapshotCurrent} from '@/lib/payment-links/paymentLinkBalance';
import {getSelectedBookingPaymentAmount} from '@/lib/payment-links/customerPaymentLinks';
import {assertStaff,canStaff,operationalProfile,staffAuthority} from './staff';
import {assertPublicAvailable,assertStaffAvailable} from './maintenance';
import {atomic,audit,db} from './db';
import {expectInput,owner,type Access} from './access';
import {assertCollection,issueReinstatedTickets} from './payments';
import {activeReceiptSql} from './receipt-evidence';
import {requiresFullPayment} from './availability';
import {normalizeShowCustomPricing} from '@/lib/showSpecificPricing';
import {effectivePricingSql} from './calendar-public';
import {overrideDue} from './expired-order';
import {verifyAmendment} from './amend-proof';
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
  CREATE TABLE IF NOT EXISTS balance_instalments(
    link TEXT PRIMARY KEY REFERENCES balance_links, amount INTEGER NOT NULL CHECK(amount>0),
    revision INTEGER NOT NULL REFERENCES booking_amendments
  );
  CREATE TRIGGER IF NOT EXISTS instalment_fixed BEFORE UPDATE ON balance_instalments BEGIN SELECT RAISE(ABORT,'Immutable deposit'); END;
  CREATE TRIGGER IF NOT EXISTS instalment_keep BEFORE DELETE ON balance_instalments BEGIN SELECT RAISE(ABORT,'Immutable deposit'); END;
  CREATE TABLE IF NOT EXISTS balance_guest_deposits(
    link TEXT PRIMARY KEY REFERENCES balance_links,amount INTEGER NOT NULL CHECK(amount>0),
    guests INTEGER NOT NULL CHECK(guests>0)
  );
  CREATE TRIGGER IF NOT EXISTS deposit_fixed BEFORE UPDATE ON balance_guest_deposits BEGIN SELECT RAISE(ABORT,'Immutable deposit'); END;
  CREATE TRIGGER IF NOT EXISTS deposit_keep BEFORE DELETE ON balance_guest_deposits BEGIN SELECT RAISE(ABORT,'Immutable deposit'); END;
  CREATE TABLE IF NOT EXISTS balance_actions(
    request TEXT PRIMARY KEY,link TEXT NOT NULL REFERENCES balance_links,fingerprint TEXT NOT NULL,
    action TEXT NOT NULL,actor TEXT NOT NULL,at INTEGER NOT NULL,receipt INTEGER UNIQUE REFERENCES receipts,
    gross INTEGER,fee INTEGER,CHECK(action!='pay' OR (receipt IS NOT NULL AND gross>fee AND fee>=0))
  );
  CREATE TABLE IF NOT EXISTS balance_transactions(
    receipt INTEGER PRIMARY KEY REFERENCES balance_actions(receipt),id TEXT NOT NULL UNIQUE);
  CREATE TRIGGER IF NOT EXISTS transaction_fixed BEFORE UPDATE ON balance_transactions BEGIN SELECT RAISE(ABORT,'Immutable transaction'); END;
  CREATE TRIGGER IF NOT EXISTS transaction_keep BEFORE DELETE ON balance_transactions BEGIN SELECT RAISE(ABORT,'Immutable transaction'); END;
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
      'booking.manual-payment-corrected','booking.metadata-edit','booking.show-transfer','booking.guests-amended','booking.cancel')) change
    FROM bookings b JOIN shows s ON b.show_id=s.id JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
    WHERE b.imported=0 AND b.source='online' AND b.ref=?`).get(ref);
  expectInput(row,unavailable,404);
  const amount=Number(row.balance),paid=Number(row.paid),total=Number(row.total);
  const details=JSON.parse(String(row.details));
  const restored=row.status==='confirmed'?overrideDue(Number(row.id)):undefined;
  const candidate=!row.buyout&&['confirmed','checked_in'].includes(String(row.status))&&(row.payment==='deposit_paid'||!!restored&&row.payment==='pending_payment'&&paid===0)&&
    !['archived','venue_closure','cancelled'].includes(String(row.performance))&&
    details.bookingOrigin==='customer_public'&&!details.corporateRequestId&&
    isPaymentLinkEligible({bookingStatus:String(row.status),paymentStatus:String(row.payment),archived:!!row.archived,
      totalAmount:total/100,confirmedPaidAmount:paid/100})&&amount>0&&paid+amount===total;
  const amended=candidate?verifyAmendment(Number(row.id)):null;
  // An allocation can never authorise collection by itself. Its proved
  // ledger excludes all protected value from the required deposit.
  const eligible=candidate&&(!details.valueAllocation||!!amended);
  // Use the saved booking agreement only. Never fall back to current venue pricing.
  const fixed=details.pricingProvenance?.depositPerPerson,percentage=details.depositPercentage;
  const rate=fixed??(typeof percentage==='number'&&percentage>0&&percentage<=100&&
    (details.paymentOption==='deposit'||(details.paymentOption==='full'&&percentage<100))?
    total/100*percentage/100/Number(row.guests):null);
  const guestRate=eligible&&details.paymentPolicy==='standard'&&Number.isFinite(rate)&&rate>0?rate:null;
  // The order, not the person initiating the link, chooses the amount. Avoid
  // estimating an original payment option from an imported or revised total.
  const manual=eligible&&!details.gratuityAcceptance?.accepted&&!details.valueAllocation&&
    (details.paymentOption==='full'||details.paymentOption==='deposit'&&guestRate)&&details.gratuityPolicy==='pay-at-venue'?
    Math.round(100*getSelectedBookingPaymentAmount({booking_reference:ref,amount_paid:paid/100,total_amount:total/100,
      guest_count:Number(row.guests),payment_policy_snapshot:details.paymentPolicy==='full-payment-only'?'full-payment-only':null,
      booking_status:String(row.status),payment_status:String(row.payment),balance_outstanding:amount/100,
      archived_at:null,booking_source:'online',customer_id:'',id:String(row.id),service_fee:null,section:null,
      show_id:String(row.show_id),notes:'__zingara_booking_meta__:'+row.details})):0;
  return {row,amount,paid,total,eligible,guestRate,manual,restored,deposit:amended?.depositDue??0,amendment:amended?.revision,revision:hash(row)};
}
function checkCollection(source:ReturnType<typeof order>,ref:string){
  const {row,restored}=source;
  if(!restored){
    verifyTicketBooking(ref,Number(row.show_id),{allowPendingAmendment:true});
    return;
  }
  const prior=db().prepare(`SELECT coalesce(sum(amount),0) paid,count(*) FILTER(WHERE
    status NOT IN ('deposit_paid','fully_paid') OR amount<=0) bad FROM receipts WHERE booking_id=?`+activeReceiptSql()).get(row.id);
  const show=db().prepare(`SELECT ${effectivePricingSql('s')} pricing FROM shows s WHERE s.id=?
    AND NOT EXISTS(SELECT 1 FROM tickets WHERE booking_id=?)`).get(row.show_id,row.id);
  expectInput(prior?.paid===row.paid&&!prior?.bad&&show&&
    (!requiresFullPayment(String(row.date),normalizeShowCustomPricing(JSON.parse(String(show.pricing))))||
      restored===source.amount),stale,409);
}
function guestAmount(source:ReturnType<typeof order>,guests:number){
  if(!source.guestRate||!Number.isSafeInteger(guests)||guests<1||guests>Number(source.row.guests))return 0;
  return Math.min(source.amount,Math.round(100*calculateSavedBookingDeposit({
    totalAmount:source.total/100,guestCount:guests,depositPerPerson:source.guestRate
  })));
}
function instalment(id:string){
  if(db().prepare("SELECT 1 FROM sqlite_schema WHERE name='balance_guest_deposits'").get()){
    const selected=db().prepare('SELECT amount,guests FROM balance_guest_deposits WHERE link=?').get(id);
    if(selected)return selected;
  }
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='balance_instalments'").get())return;
  return db().prepare('SELECT amount,revision FROM balance_instalments WHERE link=?').get(id);
}
function manualAccess(actor:Actor,venue:string){
  return staffAuthority(actor)?.role==='super-admin'||!!operationalProfile(actor,venue);
}
function manualLink(id:string){
  return !!db().prepare("SELECT 1 FROM balance_actions WHERE link=? AND action='create-manual'").get(id);
}
function charge(link:Link){return Number(instalment(link.id)?.amount??link.amount)}
function state(link:Link,source:ReturnType<typeof order>,now:number){
  if(link.status!=='active')return link.status;
  if(link.expires<=now)return 'expired';
  if(manualLink(link.id)&&(!source.manual||source.manual!==charge(link)))return 'stale';
  const due=instalment(link.id);
  if(due&&(due.guests!==undefined?due.amount!==guestAmount(source,Number(due.guests)):
    due.revision!==source.amendment||due.amount!==source.deposit||source.deposit>source.amount))return 'stale';
  if(!source.eligible||source.revision!==link.revision||source.amount!==link.amount||
    !isPaymentLinkBalanceSnapshotCurrent({amountPaid:source.paid/100,totalAmount:source.total/100,outstandingAmount:source.amount/100,
      metadata:{checkoutAmount:charge(link)/100,amountPaidSnapshot:link.paid/100,totalAmountSnapshot:link.total/100}}))return 'stale';
  return 'active';
}
export function linkPanel(actor:Actor,ref:string){
  assertCollection(actor,ref);
  install();
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='guest_orders'").get())return null;
  const source=order(ref);
  const items=db().prepare('SELECT * FROM balance_links WHERE booking=? ORDER BY rowid DESC LIMIT 20').all(source.row.id) as unknown as Link[];
  const manual=manualAccess(actor,String(source.row.venue));
  const canSend=canStaff(actor,'communications:manage',String(source.row.venue));
  return {ref,manual:manual?source.manual:0,canSend,canRevoke:actor.role==='owner',eligible:source.eligible,guests:source.guestRate?Number(source.row.guests):0,deposit:source.deposit,amount:source.amount,revision:source.revision,
    items:items.map(link=>({id:link.id,manual:manualLink(link.id),amount:charge(link),status:state(link,source,Date.now()),expires:link.expires}))};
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
  const amount=charge(link),amounts=calculatePayFastTransactionAmounts(amount/100);
  return {id,ref:link.ref,status,expires:link.expires,amount,deposit:!!instalment(id),fee:Math.round(amounts.transactionFeeAmount*100),
    date:String(source.row.date),venue:String(source.row.venue)};
}
export function activeLinkAmount(booking:unknown,id:unknown,now=Date.now()){
  if(typeof booking!=='number'||typeof id!=='string'||!uuid.test(id)||
    !db().prepare("SELECT 1 FROM sqlite_schema WHERE name='balance_links'").get())return;
  const link=db().prepare('SELECT l.*,b.ref FROM balance_links l JOIN bookings b ON b.id=l.booking WHERE l.id=? AND l.booking=?')
    .get(id,booking) as unknown as (Link&{ref:string})|undefined;
  if(link&&state(link,order(link.ref),now)==='active')return charge(link);
}
export function currentLink(actor:string,ref:string){return currentLinkDetails(actor,ref)?.id}
export function currentLinkDetails(actor:string,ref:string){
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='balance_links'").get())return;
  const found=db().prepare(`SELECT l.id,l.booking FROM balance_links l JOIN bookings b ON b.id=l.booking JOIN guest_orders o ON o.booking_id=b.id
    WHERE b.ref=? AND o.actor=? AND l.status='active' AND l.expires>?`).get(ref,actor,Date.now());
  if(!found)return;
  const amount=activeLinkAmount(found.booking,found.id);
  if(amount)return {id:String(found.id),amount};
}

export function actOnLink(access:Access,body:Record<string,unknown>){
  const {action,ref,request}=body;
  const user=access.user;
  const partial=action==='create-guest-deposit';
  const manual=action==='create-manual';
  const guest=action==='pay',creating=manual||partial||action==='create'||action==='create-deposit';
  if(!guest&&!operationalProfile(user))assertStaff(user,'bookings:reconcile');
  expectInput(typeof request==='string'&&uuid.test(request)&&typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref)&&
    typeof action==='string'&&['create','create-deposit','create-guest-deposit','create-manual','revoke','send','pay'].includes(action)&&
    Object.keys(body).every(k=>(partial&&k==='guests')||['action','ref','request',creating?'revision':'id'].includes(k)),unavailable);
  const guard=()=>{
    access.checkFresh();
    assertStaffAvailable(user);
    assertCollection(user,ref);
    if(manual||action==='send'&&typeof body.id==='string'&&
      db().prepare("SELECT 1 FROM sqlite_schema WHERE name='balance_actions'").get()&&manualLink(body.id))
      expectInput(manualAccess(user,String(order(ref).row.venue)),'Authorised booking operations access is required.',403);
    if(action==='send'){
      assertStaff(user,'communications:manage',String(order(ref).row.venue));
    }
    if(action==='revoke')owner(user);
  };
  const arg=creating?body.revision:body.id;
  expectInput(typeof arg==='string'&&(creating?/^[a-f0-9]{64}$/.test(arg):uuid.test(arg)),unavailable);
  if(partial)expectInput(Number.isSafeInteger(body.guests),unavailable);
  const fingerprint=hash([action,ref,user.id,arg,...(partial?[body.guests]:[])]);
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
    const {row,paid,total,revision}=source;
    let amount=source.amount;
    const id=creating?randomUUID():arg;
    let receipt:number|null=null,gross:number|null=null,fee:number|null=null;
    if(creating){
      expectInput(source.eligible&&arg===revision,stale,409);
      checkCollection(source,ref);
      const open=store.prepare("SELECT * FROM balance_links WHERE booking=? AND status='active'").get(row.id) as unknown as Link|undefined;
      if(open){
        const status=state(open,source,now);
        const replacement=partial&&status==='active'&&(!instalment(open.id)||charge(open)!==guestAmount(source,Number(body.guests)));
        expectInput(status!=='active'||replacement,'A current balance payment link already exists. View, copy or resend that link.',409);
        store.prepare('UPDATE balance_links SET status=? WHERE id=?').run(replacement?'revoked':status,open.id);
        if(replacement)audit(user.id,'balance.revoke',ref,{amount:charge(open),replaced:true});
      }
      store.prepare("INSERT INTO balance_links VALUES(?,?,?,?,?,?,?,?,?,'active')")
        .run(id,row.id,now,now+7*86400000,user.id,amount,paid,total,revision);
      if(manual){
        amount=source.manual;
        expectInput(Number.isSafeInteger(amount)&&amount>0&&amount<=source.amount,stale,409);
        if(amount!==source.amount){
          expectInput(guestAmount(source,Number(row.guests))===amount,stale,409);
          store.prepare('INSERT INTO balance_guest_deposits VALUES(?,?,?)').run(id,amount,row.guests);
        }
      }else if(partial){
        amount=guestAmount(source,Number(body.guests));
        expectInput(amount>0&&amount<=source.amount,stale,409);
        store.prepare('INSERT INTO balance_guest_deposits VALUES(?,?,?)').run(id,amount,Number(body.guests));
      }else if(action==='create-deposit'){
        expectInput(source.amendment&&source.deposit>0&&source.deposit<=amount,stale,409);
        amount=source.deposit;
        store.prepare('INSERT INTO balance_instalments VALUES(?,?,?)').run(id,amount,source.amendment);
      }
    }else{
      const link=store.prepare('SELECT * FROM balance_links WHERE booking=? AND id=?').get(row.id,id) as unknown as Link|undefined;
      expectInput(link&&state(link,source,now)==='active',stale,409);
      amount=charge(link);
      if(action==='revoke')store.prepare("UPDATE balance_links SET status='revoked' WHERE id=?").run(id);
      else if(action==='send'){
        expectInput(!!JSON.parse(String(row.details)).customer?.email,'No email available for this booking.',409);
        store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'balance-link',?)")
          .run(row.id,JSON.stringify({ref,link:id,amount}));
      }else{
        expectInput(process.env.Z2_LOCAL==='1'||process.env.Z2_QA==='1'||process.env.Z2_MEMORY==='1','Local checkout only.',403);
        checkCollection(source,ref);
        // This isolated checkout has no merchant credentials or external transport.
        // Compute the decision from the saved balance under the write lock.
        const quote=calculatePayFastTransactionAmounts(amount/100);
        const applied=calculatePayFastBookingReconciliation(total/100,paid/100,quote.bookingAppliedAmount);
        gross=Math.round(quote.providerGrossAmount*100);fee=Math.round(quote.transactionFeeAmount*100);
        const balance=source.amount-amount,credited=paid+amount,payment=balance?'deposit_paid':'fully_paid';
        expectInput(balance>=0&&amount>0&&gross===amount+fee&&Math.round(applied.amountPaid*100)===credited&&
          Math.round(applied.outstandingAmount*100)===balance,stale,409);
        receipt=Number(store.prepare("INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,?,?,?)").run(row.id,amount,fee,payment).lastInsertRowid);
        store.prepare("UPDATE balance_links SET status='used' WHERE id=?").run(id);
        store.prepare('UPDATE bookings SET paid=?,balance=?,payment=? WHERE id=?').run(credited,balance,payment,row.id);
        if(source.restored){
          if(amount>=source.restored)issueReinstatedTickets(user.id,ref,receipt);
          else checkCollection(order(ref),ref);
        }else verifyTicketBooking(ref,Number(row.show_id),{allowPendingAmendment:amount<source.deposit});
        store.prepare("INSERT INTO outbox(booking_id,topic,payload) VALUES(?,'payment-received',?)")
          .run(row.id,JSON.stringify({ref,receipt,amount}));
        audit(user.id,'booking.settled',ref,{receipt,paid:amount,fee,before:{paid,balance:source.amount},after:{paid:credited,balance}});
      }
    }
    store.prepare('INSERT INTO balance_actions VALUES(?,?,?,?,?,?,?,?,?)').run(request,id,fingerprint,action,user.id,now,receipt,gross,fee);
    if(receipt!==null)store.prepare('INSERT INTO balance_transactions VALUES(?,?)').run(receipt,randomUUID());
    audit(user.id,'balance.'+action,ref,{amount,receipt,fee,...(partial?{guests:body.guests}:{})});
    return {id,replay:false};
  },guest?access.check:guard);
}
