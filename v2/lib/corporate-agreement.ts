import {validateCorporateBuyoutAgreement,type CorporateBuyoutAgreement} from '@/lib/corporateBuyoutAgreement';
import {getBookingDietaryAddonId} from '@/lib/bookingAddons';
import {validateFinancialReconciliation} from '@/lib/bookingReconciliation';
import {db,audit} from './db';
import {expectInput} from './access';
import {assertStaff,operationalProfile} from './staff';
import type {Actor} from './common';
import {changed,digest,exists,type NativeBooking,type Terms} from './corporate-proof';
import {amount,cents} from './buyout-packages';

const invalid='Check the documented Buyout components.';
const isText=(value:unknown)=>typeof value==='string'&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value);
function keys(value:unknown,allowed:string[]){
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>allowed.includes(k));
}

// The release permits a documented reconciliation on this specific native
// path only. A standalone draft in Accounts is not an issued booking invoice.
export function eligibleAgreement(b:NativeBooking,state:Terms){
  return !!(state.buyout&&b.buyout&&!state.released&&!state.distribution&&state.buyout.additional===0&&
    b.payment==='pending_payment'&&b.status==='pending_payment'&&!b.paid&&!b.addons&&!state.extras.length&&
    !db().prepare('SELECT 1 FROM receipts WHERE booking_id=?').get(b.id)&&
    !db().prepare('SELECT 1 FROM tickets WHERE booking_id=?').get(b.id)&&
    !(exists('legacy_booking_payment_evidence')&&db().prepare('SELECT 1 FROM legacy_booking_payment_evidence WHERE booking_id=?').get(b.id))&&
    !(exists('xero_documents')&&db().prepare('SELECT 1 FROM xero_documents WHERE source_booking_id=? OR source_booking_reference=?').get(b.id,b.ref)));
}

export function reconcileAgreement(user:Actor,b:NativeBooking,state:Terms,input:Record<string,unknown>){
  assertStaff(user,'bookings:manage',b.venue);
  if(!operationalProfile(user,b.venue))assertStaff(user,'bookings:reconcile',b.venue);
  const plan=state.buyout,store=db();
  expectInput(store.isTransaction&&plan&&eligibleAgreement(b,state),'Review the existing payment, package and document evidence.',409);
  const total=amount(input.total);
  const reason='Authorised Box Office booking adjustment.';
  const problem=validateFinancialReconciliation({amountPaid:b.paid/100,totalAmount:total/100,reason});
  expectInput(!problem,problem||invalid);
  // The underlying nine-argument financial reconciliation updates the booking
  // first. It rejects a negative intermediate subtotal or an unchanged ledger.
  expectInput(b.total!==total&&b.subtotal+total>=b.total,'Review the revised booking total.',409);
  const terms=input.components as CorporateBuyoutAgreement;
  expectInput(keys(terms,['sourceDocument','sourceSha256','packageName','originalBase','discount','vat','gratuity','addons','requirements'])&&
    isText(terms.sourceDocument)&&isText(terms.packageName)&&typeof terms.sourceSha256==='string'&&
    keys(terms.requirements,['strictlyHalaal','kosher','sourceQuantity','allocationUnconfirmed'])&&isText(terms.requirements.sourceQuantity)&&
    Array.isArray(terms.addons)&&terms.addons.length<=40&&terms.addons.every(a=>keys(a,['id','name','description','amount'])&&
      typeof a.id==='string'&&isText(a.name)&&isText(a.description)),invalid);
  const error=validateCorporateBuyoutAgreement(terms,total/100);
  expectInput(!error,error||invalid);
  const {requirements:r}=terms;
  expectInput(r.strictlyHalaal+r.kosher<=state.guests,'Meal requirements exceed the agreed guest count.');
  const extras=terms.addons.map(a=>({id:a.id,name:a.name,description:a.description,kind:'custom' as const,
    pricingType:'priced' as const,quantity:1,unitPrice:a.amount,price:a.amount}));
  expectInput(!extras.some(a=>getBookingDietaryAddonId(a)),
    'Use documented charge names. Record meal quantities separately from supplier orders.');
  const addons=extras.reduce((sum,a)=>sum+cents(a.price),0);
  const base=amount(cents(terms.originalBase)),vat=amount(cents(terms.vat)),discount=amount(cents(terms.discount));
  const gratuity=amount(cents(terms.gratuity)),ticket=base+vat,subtotal=ticket+addons;
  expectInput(Number.isSafeInteger(subtotal)&&subtotal-discount+gratuity===total,invalid);
  const details=JSON.parse(b.details);
  const revised={...details,addons:extras,buyoutComponentAgreement:terms,subtotalPrice:subtotal/100,
    discountAmount:discount/100,serviceFeeAmount:gratuity/100,totalPrice:total/100};
  const revoked=exists('balance_links')?Number(store.prepare("UPDATE balance_links SET status='revoked' WHERE booking=? AND status='active'")
    .run(b.id).changes):0;
  expectInput(store.prepare(`UPDATE bookings SET total=?,balance=?,discount=?,gratuity=?,subtotal=?,addons=?,details=?
    WHERE id=? AND imported=0 AND archived=0 AND paid=0 AND payment='pending_payment' AND status='pending_payment'`)
    .run(total,total,discount,gratuity,subtotal,addons,JSON.stringify(revised),b.id).changes===1,changed,409);
  // The original catalogue version and original agreed total stay in place.
  // Current commercial components are independent of that historical snapshot.
  plan.base=base-discount;
  plan.vat=vat;
  plan.components={packageName:terms.packageName,requirements:r,proof:digest(terms)};
  Object.assign(state,{ticket,extras,total,discount,gratuity});
  audit(user.id,'corporate.buyout.component-reconciliation',b.ref,{atVenue:b.venue,booking:b.id,
    request:input.request,before:{total:b.total,subtotal:b.subtotal,gratuity:b.gratuity,discount:b.discount,addons:b.addons},
    after:{total,subtotal,gratuity,discount,addons,paid:b.paid,balance:total,proof:plan.components.proof},
    revoked,supplierOrdersCreated:false});
}
