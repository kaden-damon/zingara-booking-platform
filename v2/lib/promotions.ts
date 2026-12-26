import {createHash} from 'node:crypto';
import {getDiscountAmount,normalizePromoCode,type PromoValidationResult} from '@/lib/pricing';
import {getPromoStatus,type PromoCodeWithUsage} from '@/lib/supabase/promoCodes';
import {expectInput} from './access';
import {localAuth} from './auth-local';
import {db} from './db';
import {zones} from './common';

const unavailable='That promo code is no longer available for this booking. Please refresh your payment summary and try again.';
const invalid={status:'invalid',discountAmount:0} as const;
export type ValidatedPromotion=(PromoValidationResult&{status:'valid';code:string;promoCodeId:string;revision:number})|typeof invalid;

export function promotionsInstalled(){
  return !!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='promo_redemptions'").get();
}

// Same one-minute public validation budget, scoped to the authenticated local visitor.
// Call before validating a supplied code, outside the reservation transaction.
export function limitPromo(actor:string){
  localAuth.limit('promo:'+createHash('sha256').update(actor).digest('hex'),15);
}

// Status and pricing use the released rules. Both live holds and completed
// bookings consume capacity. Only completed bookings count as discount given.
export type PromoRow=PromoCodeWithUsage&{revision:number;confirmed:number};
export const promoQuery=`SELECT p.*,
  (SELECT count(*) FROM promo_redemptions r WHERE r.promo_code_id=p.id AND r.state<>'expired') redemption_count,
  (SELECT count(*) FROM promo_redemptions r WHERE r.promo_code_id=p.id AND r.state='confirmed') confirmed,
  (SELECT coalesce(sum(r.discount),0) FROM promo_redemptions r WHERE r.promo_code_id=p.id AND r.state='confirmed') total_discount_given
  FROM promo_codes p`;

function validate(code:string,show:number,zone:string,subtotal:number,alreadyReserved:boolean):ValidatedPromotion{
  if(!promotionsInstalled()||typeof code!=='string'||!code.trim()||!Number.isSafeInteger(show)||!Object.hasOwn(zones,zone)
    ||!Number.isFinite(subtotal)||subtotal<=0||Number(subtotal.toFixed(2))!==subtotal)return invalid;
  const row=db().prepare(promoQuery+` JOIN shows s ON s.id=? WHERE p.code=? AND p.active=1
    AND (p.location IS NULL OR p.location=s.venue) AND (p.show_id IS NULL OR p.show_id=s.id)`)
    .get(show,normalizePromoCode(code)) as unknown as PromoRow|undefined;
  if(!row)return invalid;
  if(alreadyReserved)row.redemption_count--;
  if(getPromoStatus(row)!=='Active')return invalid;
  const discountType=row.discount_type,discountValue=row.discount_value/100;
  const discountAmount=getDiscountAmount({discountType,discountValue},subtotal);
  if(discountAmount<=0)return invalid;
  return {status:'valid',code:row.code,description:'Promo code applied.',discountType,discountValue,
    discountAmount,promoCodeId:row.id,revision:row.revision};
}

export function validatedPromo(code:string,show:number,zone:string,subtotal:number){
  return validate(code,show,zone,subtotal,false);
}

type Source='guest'|'staff'|'corporate';
function booking(bookingId:number,source:Source='guest'){
  const store=db();
  const b=store.prepare(`SELECT b.id,b.ref,b.customer_id,b.show_id,b.zone,b.status,b.payment,b.archived,
    b.total,b.paid,b.balance,b.subtotal,b.discount,b.gratuity,s.venue,
    json_extract(b.details,'$.promoRedemption') evidence
    FROM bookings b JOIN shows s ON s.id=b.show_id WHERE b.id=? AND b.imported=0 AND ${source==='corporate'?
      "b.source='corporate-direct' AND json_extract(b.details,'$.bookingOrigin')='admin_staff' AND json_type(b.details,'$.guestAllocations')='array'":source==='staff'?
      "b.source='admin' AND json_extract(b.details,'$.bookingOrigin')='admin_staff' AND json_type(b.details,'$.staffSale')='object'":
      "b.source='online' AND json_extract(b.details,'$.bookingOrigin')='customer_public'"} `).get(bookingId);
  expectInput(b,unavailable,409);
  return b;
}
type Booking=ReturnType<typeof booking>;
const zero=(b:Booking)=>b.total===0&&b.gratuity===0&&b.paid===0&&b.balance===0&&b.discount===b.subtotal&&Number(b.discount)>0;
function noCheckout(id:number){
  return !db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='checkout_holds'").get()||
    !db().prepare('SELECT 1 FROM checkout_holds WHERE booking_id=?').get(id);
}
function savedTerms(b:Booking){
  expectInput(b.evidence&&Number.isSafeInteger(b.subtotal)&&Number.isSafeInteger(b.discount)&&Number(b.discount)>0&&
    (Number(b.total)>0||zero(b))&&Number(b.total)===Number(b.subtotal)-Number(b.discount)+Number(b.gratuity),unavailable,409);
  const terms=JSON.parse(String(b.evidence));
  expectInput(terms&&typeof terms.code==='string'&&typeof terms.promoCodeId==='string'&&Number.isSafeInteger(terms.revision)
    &&terms.subtotalAmount===Number(b.subtotal)/100&&terms.discountAmount===Number(b.discount)/100,unavailable,409);
  return terms;
}
function currentTerms(b:Booking,held:boolean){
  const terms=savedTerms(b);
  const result=validate(terms.code,Number(b.show_id),String(b.zone),terms.subtotalAmount,held);
  expectInput(result.status==='valid'&&result.revision===terms.revision&&result.promoCodeId===terms.promoCodeId&&
    result.code===terms.code&&result.discountAmount===terms.discountAmount,unavailable,409);
  return result;
}

export function reservePromo(bookingId:number,code:string,revision:number){
  expectInput(db().isTransaction,unavailable,409);
  const b=booking(bookingId);
  expectInput(!b.archived&&b.status==='pending_payment'&&b.payment==='pending_payment'&&b.paid===0&&b.balance===b.total&&
    (zero(b)?noCheckout(bookingId):db().prepare(`SELECT 1 FROM checkout_holds h LEFT JOIN checkout_decisions d USING(booking_id)
      WHERE h.booking_id=? AND h.expires>? AND d.booking_id IS NULL`).get(bookingId,Date.now())),unavailable,409);
  const promo=currentTerms(b,false);
  expectInput(normalizePromoCode(code)===promo.code&&revision===promo.revision,unavailable,409);
  insertRedemption(bookingId,b,promo,revision);
}

function insertRedemption(bookingId:number,b:Booking,promo:Extract<ValidatedPromotion,{status:'valid'}>,revision:number){
  const result=db().prepare(`INSERT INTO promo_redemptions
    (booking_id,promo_code_id,code,revision,subtotal,discount,booking_reference,customer_id,show_id,location,zone)
    VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(booking_id) DO NOTHING`)
    .run(bookingId,promo.promoCodeId,promo.code,revision,b.subtotal,b.discount,b.ref,b.customer_id,b.show_id,b.venue,b.zone);
  expectInput(result.changes===1,unavailable,409);
}

// A confirmed booking may move to a surviving CRM profile. Preserve the
// original purchaser and require a continuous, audited chain for every move.
function sameCustomer(b:Booking,original:number,confirmed:boolean){
  if(!confirmed)return b.customer_id===original;
  let current=original;
  const events=db().prepare(`SELECT json_extract(data,'$.from') previous,json_extract(data,'$.to') next
    FROM events WHERE target=? AND action='booking.customer-merged' ORDER BY id`).all(b.ref);
  for(const event of events){
    if(current!==event.previous||!Number.isSafeInteger(event.next)||event.next===event.previous)return false;
    current=Number(event.next);
  }
  return b.customer_id===current;
}

function redemption(bookingId:number,state:'reserved'|'confirmed'='reserved',source:Source='guest'){
  expectInput(state==='confirmed'||db().isTransaction,unavailable,409);
  const b=booking(bookingId,source);
  const row=promotionsInstalled()?db().prepare('SELECT * FROM promo_redemptions WHERE booking_id=?').get(bookingId):null;
  if(!row&&!b.evidence&&!b.discount)return;
  const terms=savedTerms(b);
  expectInput(row&&row.state===state&&row.booking_reference===b.ref&&sameCustomer(b,Number(row.customer_id),state==='confirmed')&&
    row.show_id===b.show_id&&row.zone===b.zone&&row.location===b.venue&&row.subtotal===b.subtotal&&row.discount===b.discount&&
    row.promo_code_id===terms.promoCodeId&&row.revision===terms.revision&&row.code===terms.code,unavailable,409);
  return b;
}

// Recheck terms immediately before a new approval. An existing timely approval
// always fulfils against the original price, including after an owner edit.
export function authorisePromo(bookingId:number){
  const b=redemption(bookingId);
  if(!b)return;
  expectInput(!b.archived&&b.status==='pending_payment'&&b.payment==='pending_payment'&&b.paid===0&&b.balance===b.total,unavailable,409);
  currentTerms(b,true);
}
function finish(bookingId:number,state:'confirmed'|'expired',source:Source='guest'){
  const b=redemption(bookingId,'reserved',source);
  if(!b)return;
  if(zero(b)){
    expectInput(state==='confirmed'&&!b.archived&&b.status==='confirmed'&&b.payment==='fully_paid'&&noCheckout(bookingId),unavailable,409);
  }else{
    const decision=db().prepare(`SELECT d.outcome,d.gross,h.due,h.fee,d.decided,h.started,h.expires
      FROM checkout_decisions d JOIN checkout_holds h USING(booking_id) WHERE d.booking_id=?`).get(bookingId);
    expectInput(decision&&(state==='confirmed'?
      decision.outcome==='approved'&&Number(decision.decided)>=Number(decision.started)&&Number(decision.decided)<Number(decision.expires)&&
      decision.gross===Number(decision.due)+Number(decision.fee)&&b.status==='confirmed'&&!b.archived&&b.paid===decision.due:
      ['failed','expired','cancelled'].includes(String(decision.outcome))&&!decision.gross&&b.status==='cancelled'&&b.archived&&b.paid===0),unavailable,409);
  }
  const {changes}=db().prepare("UPDATE promo_redemptions SET state=? WHERE booking_id=? AND state='reserved'").run(state,bookingId);
  expectInput(changes===1,unavailable,409);
}
export function confirmPromo(bookingId:number){finish(bookingId,'confirmed')}
export function expirePromo(bookingId:number){finish(bookingId,'expired')}

// A staff sale is settled atomically. It competes with public holds under
// the same capacity trigger, and never exposes a pending redemption.
export function confirmStaffPromo(id:number){
  expectInput(db().isTransaction,unavailable,409);
  const b=booking(id,'staff');
  expectInput(b.status==='confirmed'&&!b.archived&&db().prepare(
    "SELECT 1 FROM guest_orders WHERE booking_id=? AND actor='internal-staff:'||ref").get(id),unavailable,409);
  const promo=currentTerms(b,false);
  insertRedemption(id,b,promo,promo.revision);
  finish(id,'confirmed','staff');
}
export function verifyStaffPromo(id:number){
  const b=redemption(id,'confirmed','staff');
  expectInput(b&&(!zero(b)||noCheckout(id)),unavailable,409);
}

// Corporate staff allocation consumes the code when the commercial agreement
// is recorded. This confirms the redemption only. The invoice remains unpaid.
function redemptionGuard(extra=''){
  return `CREATE TRIGGER redemption_final BEFORE UPDATE OF state ON promo_redemptions
    WHEN OLD.state<>'reserved' OR NEW.state='reserved' OR NOT EXISTS(
      SELECT 1 FROM bookings WHERE id=OLD.booking_id
      AND ((NEW.state='confirmed' AND status='confirmed' AND archived=0)${extra}
        OR (NEW.state='expired' AND status='cancelled' AND archived=1 AND paid=0)))
    BEGIN SELECT RAISE(ABORT,'Invalid redemption transition'); END`;
}
export const originalRedemptionGuard=redemptionGuard();
const agreementGuard=redemptionGuard(`
        OR (NEW.state='confirmed' AND source='corporate-direct' AND imported=0 AND archived=0
          AND status='pending_payment' AND payment='pending_payment' AND total>0 AND paid=0 AND balance=total
          AND subtotal=OLD.subtotal AND discount=OLD.discount AND ref=OLD.booking_reference
          AND customer_id=OLD.customer_id AND show_id=OLD.show_id AND zone=OLD.zone
          AND json_extract(details,'$.bookingOrigin')='admin_staff'
          AND json_type(details,'$.guestAllocations')='array'
          AND EXISTS (SELECT 1 FROM corporate_actions a JOIN corporate_contracts c ON c.booking=a.booking
            JOIN events e ON e.target=bookings.ref AND e.actor=a.actor AND e.action='booking.corporate-create'
              AND json_extract(e.data,'$.proof')=a.proof
            WHERE a.booking=OLD.booking_id AND a.revision=1 AND a.action='create' AND c.enquiry IS NULL
              AND c.id=json_extract(bookings.details,'$.corporateContract')
              AND json_extract(a.state,'$.promotion')=json_extract(bookings.details,'$.promoRedemption')
              AND json_extract(a.state,'$.promotion.promoCodeId')=OLD.promo_code_id
              AND json_extract(a.state,'$.promotion.revision')=OLD.revision
              AND json_extract(a.state,'$.promotion.code')=OLD.code
              AND json_extract(a.state,'$.total')=bookings.total))`);

export function confirmCorporatePromo(id:number){
  const store=db();
  expectInput(store.isTransaction&&promotionsInstalled(),unavailable,409);
  const b=booking(id,'corporate');
  if(zero(b)){
    expectInput(!b.archived&&b.status==='confirmed'&&b.payment==='fully_paid'&&noCheckout(id)&&
      store.prepare(`SELECT 1 FROM corporate_actions WHERE booking=? AND revision=1 AND action='create'
        AND json_extract(state,'$.basis')='online' AND json_extract(state,'$.checkout.payment')=0
        AND json_extract(state,'$.checkout.fullOnly')=0`).get(id),unavailable,409);
    const promo=currentTerms(b,false);
    insertRedemption(id,b,promo,promo.revision);
    finish(id,'confirmed','corporate');
    return;
  }
  expectInput(!b.archived&&b.status==='pending_payment'&&b.payment==='pending_payment'&&b.paid===0&&
    Number(b.total)>0&&b.balance===b.total&&noCheckout(id)&&
    !store.prepare("SELECT 1 FROM receipts WHERE booking_id=?").get(id),unavailable,409);
  const promo=currentTerms(b,false);
  // The original guard predates locally linked Corporate contracts. Upgrade
  // just that known definition, once and in the same transaction as the order.
  const guard=store.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND name='redemption_final'").get()?.sql;
  if(guard===originalRedemptionGuard){
    store.exec('DROP TRIGGER redemption_final; '+agreementGuard);
  }else expectInput(guard===agreementGuard,unavailable,409);
  insertRedemption(id,b,promo,promo.revision);
  expectInput(store.prepare("UPDATE promo_redemptions SET state='confirmed' WHERE booking_id=? AND state='reserved'")
    .run(id).changes===1,unavailable,409);
  verifyCorporatePromo(id);
}

export function verifyCorporatePromo(id:number,checkout=false){
  const saved=redemption(id,'confirmed','corporate');
  expectInput(saved&&(Number(saved.total)>0||checkout&&zero(saved))&&!saved.archived&&noCheckout(id)===(!checkout||zero(saved)),unavailable,409);
}

export function verifyZeroPromo(bookingId:number){
  const b=redemption(bookingId,'confirmed');
  expectInput(b&&zero(b)&&!b.archived&&['confirmed','checked_in'].includes(String(b.status))&&b.payment==='fully_paid'
    &&noCheckout(bookingId),unavailable,409);
  const receipts=db().prepare('SELECT amount,fee,status FROM receipts WHERE booking_id=?').all(bookingId);
  expectInput(receipts.length===1&&receipts[0].amount===0&&receipts[0].fee===0&&receipts[0].status==='fully_paid',unavailable,409);
}
