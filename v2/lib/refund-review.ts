import {verifyFloorExcess} from './floor-pricing';
import {lastCancellation} from './cancellation-history';
import {buildRefundEligibilityRows} from '@/lib/refundReadiness';
import type {BookingCancellationPolicy} from '@/lib/bookingManagementPolicy';
import {hasAmendments,verifyAmendment} from './amend-proof';
import {readPayments} from './calendar-financial';
import {owner,expectInput,type Access} from './access';
import type {Actor} from './common';
import {activeReceiptSql} from './receipt-evidence';
import {verifyStaffSale} from './staff-sale-proof';
import {db} from './db';

const stale='Review the original receipts and saved allocation before continuing.';
export function reductionReviews(actor:Actor,ref?:string){
  owner(actor);
  if(!hasAmendments())return [];
  const notes=!!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='reduction_reviews'").get();
  const rows=db().prepare(`SELECT b.id,b.ref,a.created,a.id amendment FROM booking_amendments a JOIN bookings b ON b.id=a.booking_id
    WHERE json_extract(a.after_state,'$.refundReview')>0 AND b.archived=0 AND (b.status IN ('confirmed','checked_in') OR (b.source='corporate-direct' AND b.status='pending_payment'))
    AND NOT EXISTS(SELECT 1 FROM booking_amendments later WHERE later.booking_id=b.id AND later.id>a.id)
    ${ref?'AND b.ref=?':''} ORDER BY a.id DESC`).all(...(ref?[ref]:[]));
  return rows.map(row=>{
    const saved=verifyAmendment(Number(row.id));
    expectInput(saved&&saved.refundReview>0&&saved.revision===row.amendment,stale,409);
    const history=notes?db().prepare('SELECT actor,note,created,amendment FROM reduction_reviews WHERE booking_id=? ORDER BY id DESC').all(row.id):[];
    return {id:Number(row.id),ref:String(row.ref),amendment:saved.revision,created:String(row.created),
      amount:saved.refundReview,version:saved.revision+history.length,count:history.length,notes:ref?history:[]};
  });
}

// Explicit, local evidence review only. No local checkout has a PayFast provider
// transaction or live refund history. Retain both the net obligation and gross.
export function refundEvidence(access:Access,ref:string){
  owner(access.user);
  access.checkFresh();
  const store=db();
  const b=store.prepare(`SELECT * FROM bookings WHERE ref=? AND archived=0 AND imported=0 AND (source IN ('online','corporate-direct') OR (source='admin' AND status='cancelled'))`).get(ref);
  expectInput(b&&Number(b.paid)>0&&Math.max(0,Number(b.total)-Number(b.paid))===b.balance,stale,409);
  const unallocated=Math.max(0,Number(b.paid)-Number(b.total));
  if(unallocated&&b.source==='online')verifyFloorExcess(Number(b.id));
  if(b.source==='admin')verifyStaffSale(Number(b.id),true);
  const id=String(b.id),paid=Number(b.paid);
  const payments=readPayments([{id,amountPaid:paid/100}]);
  const fees=payments.reduce((sum,p)=>sum+Math.round(Number(p.transactionFeeAmount)*100),0);
  const count=store.prepare('SELECT count(*) n FROM receipts WHERE booking_id=?'+activeReceiptSql()).get(b.id)?.n;
  expectInput(payments.length===count,stale,409);
  const online=payments.filter(p=>p.method==='isolated');
  const manual=payments.filter(p=>p.method==='eft').reduce((sum,p)=>sum+Math.round(p.amount*100),0);
  const [preflight]=buildRefundEligibilityRows({bookings:[{amount_paid:paid/100,id,booking_reference:ref,
    booking_status:String(b.status),payment_status:String(b.payment)}],payments:online.map(p=>({
      booking_id:id,amount:p.amount,provider_gross_amount:p.providerGrossAmount})),
    ready:false,readinessReason:'PayFast refunds are not enabled for this environment.',refunds:[]});
  let review=0,forfeited=0;
  if(b.status==='cancelled'){
    const row=store.prepare(`SELECT policy FROM ${lastCancellation()} WHERE booking_id=?`).get(b.id);
    const event=store.prepare("SELECT data FROM events WHERE target=? AND action='booking.cancel' ORDER BY id DESC LIMIT 1").all(ref);
    expectInput(row&&event.length===1,stale,409);
    const policy:BookingCancellationPolicy=JSON.parse(String(row.policy)),data=JSON.parse(String(event[0].data));
    review=Math.round(policy.refundableAmount*100);
    forfeited=Math.round(policy.forfeitedAmount*100);
    expectInput(policy.manualRefundRequired&&!policy.automaticRefundEligible&&policy.previousRefundAmount===0&&
      Math.round(policy.paidAmount*100)===paid&&Math.round(policy.transactionFeeAmount*100)===fees&&
      review===data.refundable&&forfeited===data.forfeited&&(data.unallocated??0)===unallocated&&review+forfeited<=paid-unallocated&&
      !store.prepare("SELECT 1 FROM tickets WHERE booking_id=? AND status!='cancelled'").get(b.id),stale,409);
  }else{
    const saved=verifyAmendment(Number(b.id));
    expectInput(saved&&saved.refundReview>0,stale,409);
    review=saved.refundReview;
    forfeited=saved.forfeited;
  }
  access.checkFresh();
  return {review,paid,fees,forfeited,manual,receipts:payments.length,
    onlineGross:online.reduce((sum,p)=>sum+Math.round(Number(p.providerGrossAmount)*100),0),
    ...(unallocated?{unallocated}:{}),singleGross:!unallocated&&!manual&&payments.length===1&&preflight.refundAmount!=null?Math.round(preflight.refundAmount*100):null,
    reason:preflight.reason,eligible:preflight.eligible};
}
export type RefundEvidence=ReturnType<typeof refundEvidence>;
