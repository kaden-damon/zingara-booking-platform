import {showWording} from './show-wording';
import {calculateBookingAddonFinancialUpdate,getBookingAddonCatalogue,getBookingAddonTotal,getBookingBarAddonTotal,
  getOperationalAddonAgreement,normalizeInternalBookingAddons} from '@/lib/bookingAddons';
import {getReconciledPaymentStatus} from '@/lib/bookingReconciliation';
import {validateOperationalFinancialComponents} from '@/lib/bookingOperationalAuthority';
import {validateDietaryAddonChange} from '@/lib/dietaryAddonOrdering';
import type {BookingAddon} from '@/lib/zingaraDemo';
import {expectInput,RequestError,type Access} from './access';
import {atomic,audit,db} from './db';
import {assertBookingEditor,requiredHolder} from './booking-locks';
import {verifyTicketBooking} from './admission';
import {assertStaff,operationalProfile} from './staff';
import {assertStaffAvailable} from './maintenance';
import {amendmentSource,installAmendments} from './amend';
import {amendmentDigest as digest,amendmentTerms,verifyAmendment} from './amend-proof';
import {captureDietaryChange} from './communications-dietary';
import type {Venue} from './common';

const invalid='Review the selected add-ons.';
const stale='The booking changed. Reopen the add-ons before continuing.';
export type ExtrasView={
  revision:string;amount:number;canPrice:boolean;total:number;paid:number;
  choices:{id:string;name:string;unit:number;quantity:number}[];
};

export function changeExtras(access:Access,value:unknown){
  expectInput(value&&typeof value==='object'&&!Array.isArray(value),invalid);
  const {ref,editor,lockId,action,guests,request,revision,quantities}=value as Record<string,unknown>;
  const save=action==='save';
  const keys=['ref','editor','lockId','action','guests',...(save?['request','revision','quantities']:[])];
  expectInput((save||action==='read')&&typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref)
    &&typeof guests==='number'&&Number.isSafeInteger(guests)&&Object.keys(value).every(k=>keys.includes(k)),invalid);
  const holder=requiredHolder(editor,lockId),{user}=access;
  assertStaff(user,'bookings:manage');
  const profile=operationalProfile(user);
  const guard=()=>{
    access.check();
    if(save&&profile)access.checkFresh();
    expectInput(operationalProfile(user)===profile,'Booking authority changed.',403);
  };
  return atomic(()=>{
    const store=db();
    const b=store.prepare(`SELECT b.id,s.venue FROM bookings b JOIN shows s ON s.id=b.show_id
      WHERE b.ref=? AND b.imported=0 AND b.archived=0 AND b.source='online'`).get(ref);
    expectInput(b,stale,404);
    assertStaffAvailable(user);
    assertStaff(user,'bookings:manage',String(b.venue));
    const id=Number(b.id);
    assertBookingEditor(user,ref,id,holder);
    const src=amendmentSource(id,guests,profile);
    const {before,details}=src,items:BookingAddon[]=details.addons;
    const catalogue=getBookingAddonCatalogue(b.venue as Venue);
    const known=new Set(catalogue.map(a=>a.id));
    expectInput(items.every(a=>known.has(a.id))&&new Set(items.map(a=>a.id)).size===items.length,invalid,409);
    const choices=catalogue.map(a=>{
      const existing=items.find(x=>x.id===a.id);
      const unit=existing?existing.unitPrice??existing.price/(existing.quantity??1):a.unitPrice??a.price;
      return {id:a.id,name:existing?.name??a.name,unit:Math.round(unit*100),quantity:existing?existing.quantity??1:0};
    });
    const version=digest([user.id,holder.editor,src.b,src.receipts,src.tickets,choices,...(profile?[profile]:[])]);
    if(!save)return {revision:version,amount:before.addons,choices,canPrice:!!profile,total:before.total,paid:before.paid} satisfies ExtrasView;
    expectInput(typeof revision==='string'&&/^[a-f0-9]{64}$/.test(revision)&&typeof request==='string'
      &&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(request)
      &&quantities&&typeof quantities==='object'&&!Array.isArray(quantities)
      &&Object.entries(quantities).every(([key,n])=>known.has(key)&&Number.isSafeInteger(n)&&n>0&&n<=10000),invalid);
    const input=quantities as Record<string,number>;
    const requested=choices.filter(c=>Object.hasOwn(input,c.id)).map(c=>({id:c.id,quantity:input[c.id],unitPrice:c.unit/100}));
    const fingerprint=digest([user.id,ref,guests,holder.editor,revision,requested,...(profile?[profile]:[])]);
    installAmendments();
    const prior=store.prepare('SELECT id,booking_id,fingerprint FROM booking_amendments WHERE request=?').get(request);
    if(prior){
      expectInput(prior.booking_id===id&&prior.fingerprint===fingerprint&&verifyAmendment(id)?.revision===prior.id,stale,409);
      return {ref,replay:true};
    }
    expectInput(revision===version,stale,409);
    expectInput(choices.some(c=>(input[c.id]??0)!==c.quantity),'Change a quantity before saving.');
    let selected:BookingAddon[];
    try{
      selected=normalizeInternalBookingAddons(requested,{allowCustomPricing:false,existingAddons:items,location:b.venue as Venue});
      validateDietaryAddonChange({date:String(src.b.date),time:String(src.b.time),existingAddons:items,requestedAddons:selected});
    }catch(error){throw new RequestError(error instanceof Error?showWording(error.message):invalid)}
    // The release RPC for a changed total rechecks the named staff identity.
    // A local role cannot replace that check, even with reconciliation access.
    const updated={...before,items:selected};
    const revised={...details,addons:selected,guestAmendment:request};
    const amount=getBookingAddonTotal(selected);
    let order=String(src.b.summary);
    if(Math.round(amount*100)!==before.addons){
      expectInput(profile,'Changing the amount requires authorised financial reconciliation.',403);
      const paid=before.paid/100,total=before.total/100,old=before.addons/100;
      const recalculated=calculateBookingAddonFinancialUpdate({amountPaid:paid,currentServiceFee:0,currentTotalAmount:total,
        newAddonsTotal:amount,oldAddonsTotal:old,partySize:guests,subtotalAmount:before.subtotal/100});
      const components=getOperationalAddonAgreement({
        basis:{bookingKind:'standard',performanceDate:String(src.b.date),performanceTime:String(src.b.time),
          guestCount:guests,ticketAmount:before.ticketAmount/100,gratuityAmount:0,barTabAmount:before.barCredit/100,
          otherAmount:old,totalAmount:total,amountPaid:paid,blockedReason:null,
          retainedAmounts:{forfeitedAmount:before.forfeited/100,refundReviewAmount:before.refundReview/100,
            gratuityReviewAmount:0,gratuityForfeitedAmount:0}},
        addonDelta:amount-old,barTabDelta:getBookingBarAddonTotal(selected)-getBookingBarAddonTotal(items),
        gratuityDelta:recalculated.serviceFee,complimentary:false,amountPaid:paid,discountAmount:0});
      // The released add-on calculation reserves any released paid portion
      // for review. No cash is returned and previous allocations remain held.
      const retained=Math.max(paid,recalculated.totalAmount);
      expectInput(components&&validateOperationalFinancialComponents(components,retained)&&
        components.barTabAmount===before.barCredit/100&&components.otherAmount===amount,stale,409);
      updated.addons=Math.round(amount*100);
      updated.refundReview=Math.round(components.refundReviewAmount*100);
      updated.total=updated.subtotal=Math.round(retained*100);
      updated.balance=updated.total-before.paid;
      updated.payment=getReconciledPaymentStatus(retained,paid);
      const stamp={recordedAt:new Date().toISOString(),recordedByStaffId:profile};
      revised.operationalFinancialAgreement={...components,...stamp};
      if(details.valueAllocation)revised.valueAllocationHistory=[...(details.valueAllocationHistory??[]),details.valueAllocation];
      if(updated.barCredit||updated.refundReview||updated.forfeited){
        revised.valueAllocation={...details.valueAllocation,...components,...stamp,version:1,policyApplied:true,guestCount:guests,
          ticketGratuityAmount:0,ticketGratuityPaidAmount:0,ticketPaidAmount:Math.max(0,updated.ticketAmount-updated.balance)/100,
          totalRetainedValue:retained,newOutstanding:updated.balance/100,manualResolutionRequired:updated.refundReview>0};
      }else delete revised.valueAllocation;
      order=JSON.stringify({...src.summary,addons:updated.addons,total:updated.total,payment:before.paid,balance:updated.balance});
    }
    const saved=JSON.stringify(revised);
    const initial=JSON.stringify({...before,items,profile,priorOrder:src.summary});
    const after=JSON.stringify({...updated,terms:amendmentTerms(saved,order,String(src.b.actor),String(src.b.fingerprint))});
    const proof=digest([id,user.id,request,fingerprint,initial,after]);
    const change=store.prepare(`UPDATE bookings SET addons=?,subtotal=?,total=?,payment=?,balance=?,details=?
      WHERE id=? AND details=? AND status='confirmed' AND paid=?`)
      .run(updated.addons,updated.subtotal,updated.total,updated.payment,updated.balance,saved,id,src.b.details,before.paid);
    expectInput(change.changes===1,stale,409);
    if(order!==src.b.summary)expectInput(store.prepare('UPDATE guest_orders SET summary=? WHERE booking_id=? AND summary=?')
      .run(order,id,src.b.summary).changes===1,stale,409);
    const show=Number(src.b.show_id);
    const financial=(v:typeof before)=>({total:v.total,balance:v.balance,paid:v.paid,addons:v.addons,refundReview:v.refundReview});
    audit(user.id,'booking.addons-updated',ref,{show,request,proof,profile,before:financial(before),after:financial(updated)});
    const event=Number(store.prepare('SELECT last_insert_rowid() id').get()!.id);
    store.prepare(`INSERT INTO booking_amendments(booking_id,request,fingerprint,actor,event,before_state,after_state)
      VALUES(?,?,?,?,?,?,?)`).run(id,request,fingerprint,user.id,event,initial,after);
    verifyTicketBooking(ref,show,{allowPendingAmendment:true});
    captureDietaryChange(id,event,items);
    assertBookingEditor(user,ref,id,holder);
    return {ref,replay:false};
  },guard);
}
