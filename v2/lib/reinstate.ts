import {validateExpiry,hasOverrides,installOverrides} from './expired-order';
import {atomic,audit,db} from './db';
import {expectInput,todaySA,type Access} from './access';
import {assertStaff} from './staff';
import {assertStaffAvailable} from './maintenance';
import {amendmentDigest as digest} from './amend-proof';
import {checkStandardCapacity} from './amend';
import {assertBookingEditor,requiredHolder} from './booking-locks';
import {readPayments} from './calendar-financial';
import {installCycles,lastCancellation} from './cancellation-history';
import {admissionCode,verifyTicketBooking} from './admission';
import {zones,type Zone} from './common';

const unavailable='Review the cancellation, payment and ticket history before reinstating this booking.';
const changed='The booking changed. Check payment and capacity again.';
function released(ref:string,access:Access){
  const store=db();
  const b=store.prepare(`SELECT b.*,s.venue,s.date,s.time,s.buyout,s.status performance,o.summary,
    (SELECT max(id) FROM events WHERE target=b.ref AND action LIKE 'booking.%') event
    FROM bookings b JOIN shows s ON s.id=b.show_id JOIN guest_orders o ON o.ref=b.ref AND o.booking_id=b.id
    WHERE b.ref=? AND b.imported=0 AND b.source='online'`).get(ref);
  expectInput(b,unavailable,404);
  assertStaff(access.user,'bookings:manage',String(b.venue));
  return b;
}
function preview(ref:string,b:ReturnType<typeof released>){
  const store=db(),show=Number(b.show_id),guests=Number(b.guests),id=Number(b.id);
  if(b.archived){
    expectInput(!b.buyout&&Object.hasOwn(zones,String(b.zone))&&!['archived','venue_closure','cancelled'].includes(String(b.performance)),unavailable,409);
    const {expiry,required}=validateExpiry(id);
    const state=checkStandardCapacity(show,{guests:0,zone:String(b.zone)},guests);
    expectInput(state,unavailable,409);
    const available=state.effectiveOperationalCapacity-state.activeEntitlementPax;
    const revision=digest([b,expiry,required,available]);
    return {expiry,required,display:{revision,ref,guests,section:zones[b.zone as Zone],available,
      paid:0,balance:Number(b.balance),date:String(b.date),historical:String(b.date)<todaySA(),reviews:0,unpaid:true}};
  }
  expectInput(b.status==='cancelled'&&!b.buyout&&['active','sold_out','sold-out','inactive','blackout','special_event'].includes(String(b.performance))&&
    ['deposit_paid','fully_paid'].includes(String(b.payment))&&Number(b.paid)>0&&Number(b.balance)>=0&&
    Number(b.paid)+Number(b.balance)===b.total&&b.entitlements==='[]'&&Object.hasOwn(zones,String(b.zone))&&
    !store.prepare('SELECT 1 FROM tables WHERE booking_id=?').get(id)&&
    store.prepare("SELECT 1 FROM sqlite_schema WHERE name='cancellations'").get(),unavailable,409);
  const details=JSON.parse(String(b.details)),order=JSON.parse(String(b.summary));
  expectInput(details.bookingOrigin==='customer_public'&&!details.valueAllocation&&!details.corporateRequestId&&
    order.kind==='booking'&&order.showId===show&&order.guests===guests&&order.total===b.total,unavailable,409);
  const release=store.prepare(`SELECT * FROM ${lastCancellation()} WHERE booking_id=?`).get(id);
  const event=store.prepare(`SELECT actor,data,id FROM events WHERE target=? AND action='booking.cancel' ORDER BY id DESC LIMIT 1`).get(ref);
  expectInput(release&&event&&event.actor===release.actor,unavailable,409);
  const data=JSON.parse(String(event.data)),policy=JSON.parse(String(release.policy));
  expectInput(data.show===show&&data.before==='confirmed'&&data.after==='cancelled'&&data.tickets===guests&&
    data.origin===release.origin&&data.refundable===Math.round(policy.refundableAmount*100)&&
    data.forfeited===Math.round(policy.forfeitedAmount*100)&&policy.previousRefundAmount===0&&
    policy.refundState!=='refund-in-progress'&&Math.round(policy.paidAmount*100)===b.paid,unavailable,409);
  const receipts=readPayments([{id:String(id),amountPaid:Number(b.paid)/100}]);
  const tickets=store.prepare(`SELECT t.id,t.status,a.show_id,c.ticket entered FROM tickets t
    LEFT JOIN admission_tickets a ON a.ticket=t.id LEFT JOIN admissions c ON c.ticket=t.id
    WHERE t.booking_id=? ORDER BY t.id`).all(id);
  expectInput(tickets.length===guests&&tickets.every(t=>t.status==='cancelled'&&t.show_id===show&&!t.entered),unavailable,409);
  const state=checkStandardCapacity(show,{guests:0,zone:String(b.zone)},guests);
  expectInput(state,unavailable,409);
  const available=state.effectiveOperationalCapacity-state.activeEntitlementPax;
  const revision=digest([b,release,event,receipts,tickets,available]);
  return {cancellation:String(release.request),tickets,display:{revision,ref,guests,section:zones[b.zone as Zone],available,unpaid:false,
    paid:Number(b.paid),balance:Number(b.balance),date:String(b.date),historical:String(b.date)<todaySA(),reviews:
      Number(store.prepare('SELECT count(*) n FROM cancellation_reviews WHERE booking_id=?').get(id)?.n)}};
}
export type Reinstatement=ReturnType<typeof preview>['display'];

export function reinstate(access:Access,input:Record<string,unknown>){
  const {action,ref,editor,lockId,revision,request}=input;
  const save=action==='reinstate';
  expectInput(typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref)&&(action==='preview'||save)&&
    Object.keys(input).every(k=>['action','editor','lockId','ref',...(save?['revision','request']:[])].includes(k)),unavailable);
  const holder=requiredHolder(editor,lockId);
  const guard=()=>{access.checkFresh();assertStaffAvailable(access.user);assertStaff(access.user,'bookings:manage')};
  return atomic(()=>{
    const b=released(ref,access),store=db(),id=Number(b.id),actor=access.user.id;
    if(!save){
      assertBookingEditor(access.user,ref,id,holder);
      return preview(ref,b).display;
    }
    expectInput(typeof request==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(request)&&
      typeof revision==='string'&&/^[a-f0-9]{64}$/.test(revision),changed);
    const fingerprint=digest([ref,actor,revision]);
    if(hasOverrides()){
      const previous=store.prepare('SELECT fingerprint FROM checkout_reinstatements WHERE request=?').get(request);
      if(previous){
        expectInput(previous.fingerprint===fingerprint,changed,409);
        return {ref,replay:true};
      }
    }
    if(store.prepare("SELECT 1 FROM sqlite_schema WHERE name='reinstatements'").get()){
      const prior=store.prepare('SELECT fingerprint FROM reinstatements WHERE request=?').get(request);
      if(prior){
        expectInput(prior.fingerprint===fingerprint,changed,409);
        return {ref,replay:true};
      }
    }
    assertBookingEditor(access.user,ref,id,holder);
    const result=preview(ref,b);
    const {display}=result;
    expectInput(display.revision===revision,changed,409);
    if(result.expiry!==undefined){
      installOverrides();
      expectInput(store.prepare("UPDATE bookings SET status='confirmed',archived=0 WHERE id=? AND archived=1 AND status='cancelled'").run(id).changes===1,changed,409);
      audit(actor,'booking.reinstated',ref,{before:'cancelled',after:'confirmed',unpaid:true,required:result.required,
        show:b.show_id,guests:b.guests,total:b.total,paid:0,balance:b.balance,historical:display.historical,tickets:0,floorAssignmentRequired:true});
      store.prepare(`INSERT INTO checkout_reinstatements VALUES(?,last_insert_rowid(),?,?,?,?,?)`)
        .run(id,result.expiry,actor,request,fingerprint,result.required);
      assertBookingEditor(access.user,ref,id,holder);
      return {ref,replay:false};
    }
    const {tickets,cancellation}=result;
    installCycles();
    expectInput(store.prepare("UPDATE bookings SET status='confirmed' WHERE id=? AND status='cancelled'").run(id).changes===1,changed,409);
    expectInput(store.prepare("UPDATE tickets SET status='valid' WHERE booking_id=? AND status='cancelled'").run(id).changes===b.guests,changed,409);
    verifyTicketBooking(ref,Number(b.show_id));
    expectInput(tickets.every(t=>admissionCode(Number(t.id),Number(b.show_id))),unavailable,409);
    audit(actor,'booking.reinstated',ref,{before:'cancelled',after:'confirmed',show:b.show_id,guests:b.guests,
      paid:b.paid,balance:b.balance,remaining:display.available-display.guests,historical:display.historical,
      floorAssignmentRequired:true,tickets:tickets.length,reviewCount:display.reviews});
    store.prepare(`INSERT INTO reinstatements(booking_id,event,actor,request,fingerprint,cancellation)
      VALUES(?,last_insert_rowid(),?,?,?,?)`).run(id,actor,request,fingerprint,cancellation);
    assertBookingEditor(access.user,ref,id,holder);
    return {ref,replay:false};
  },guard);
}
