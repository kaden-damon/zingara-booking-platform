import {buildCrossZoneMoveConfirmation,getManualBookingMoveZoneCapacity} from '@/lib/bookingTableMoves';
import {publicStandardPaymentPolicy,standardDepositPerGuest} from '@/lib/standardPaymentPolicy';
import {getBookingAddonTotal} from '@/lib/bookingAddons';
import {getPerformanceStartTimestamp} from '@/lib/dietaryAddonOrdering';
import {expectInput,type Access} from './access';
import {performanceById} from './availability';
import {assertBookingEditor,requiredHolder} from './booking-locks';
import {readPayments} from './calendar-financial';
import {showDate,venues,zones,type Actor,type Zone} from './common';
import {digest,exists} from './corporate-proof';
import {atomic,audit,db} from './db';
import {overrideDue} from './expired-order';
import {canRelease,seatFits,type FloorOperation,type Plan} from './floor-model';
import {readFloorInTransaction} from './floor-store';
import {managementSource} from './register-transfer';
import {assertShow} from './staff';
import {verifyAmendment} from './amend-proof';

type Holder=ReturnType<typeof requiredHolder>;
type Command=Extract<FloorOperation,{action:'move-zone'}>;
const stale='Review the current booking, prices and available tables again.';
const ineligible='Review this agreement with Box Office before changing zones.';

function authority(actor:Actor,plan:Plan,id:number,holder?:Holder){
  const p=plan.parties.find(t=>t.id===id);
  assertShow(actor,'tables:manage',plan.show);
  assertShow(actor,'bookings:manage',plan.show);
  expectInput(holder&&plan.canSeat&&plan.editable&&p,stale,409);
  assertBookingEditor(actor,p.ref,id,holder);
  return p;
}

// This is the released single-table mapping agreement. Moving all guests
// preserves their original terms and does not create a payment or refund.
function choices(actor:Actor,plan:Plan,id:number,holder:Holder){
  const p=authority(actor,plan,id,holder);
  expectInput(p.zoneReview&&p.seating&&!p.seating.seats.length&&p.seating.sources.length<=1,stale,409);
  const from=plan.units.find(t=>t.id===p.source);
  expectInput(from?from.price==null&&canRelease(from,p):p.eligible&&!p.seating.sources.length,stale,409);
  const {b,revision,issued}=managementSource(p.ref);
  const summary=JSON.parse(String(b.summary)),details=JSON.parse(String(b.details));
  const show=performanceById(plan.show);
  const totals=db().prepare('SELECT subtotal,gratuity,discount,addons FROM bookings WHERE id=?').get(id);
  expectInput(show&&!show.buyout&&!show.fullOnly&&(getPerformanceStartTimestamp(show.date,show.time)??0)>Date.now()&&
    totals&&totals.subtotal===b.total&&totals.gratuity===0&&totals.discount===0&&totals.addons===summary.addons&&
    b.id===p.id&&b.zone===p.zone&&b.guests===p.guests&&b.show_id===show.id&&issued&&
    !verifyAmendment(id)&&overrideDue(id)===undefined&&summary.kind==='booking'&&summary.fullOnly===false&&
    summary.showId===show.id&&summary.date===show.date&&summary.time===show.time&&summary.venue===show.venue&&
    summary.section===zones[p.zone as Zone]&&summary.guests===p.guests&&summary.total===b.total&&
    details.bookingOrigin==='customer_public'&&details.paymentPolicy==='standard'&&
    details.publicPaymentPolicy===publicStandardPaymentPolicy&&details.gratuityPolicy==='pay-at-venue'&&
    !details.guestAllocations&&!details.corporateRequestId&&!details.valueAllocation&&!details.operationalFinancialAgreement&&
    !details.promoRedemption&&!summary.promoCode&&!summary.discount&&Array.isArray(details.addons)&&
    Math.round(getBookingAddonTotal(details.addons)*100)===summary.addons&&summary.payment+summary.balance===summary.total&&
    Number.isSafeInteger(summary.price)&&summary.price>0&&summary.price*p.guests+summary.addons===b.total&&
    details.pricingProvenance?.agreedPricePerPerson===summary.price/100&&details.pricingProvenance.bookingFeeAmount===0&&
    details.pricingProvenance.depositPerPerson===standardDepositPerGuest,
    ineligible,409);
  const receipts=readPayments([{id:String(id),amountPaid:Number(b.paid)/100}]);
  const events=db().prepare("SELECT data FROM events WHERE action='booking.created' AND target=?").all(p.ref);
  const created=events.length===1&&JSON.parse(String(events[0].data));
  expectInput(created&&created.receipt===Number(receipts[0]?.id)&&created.paid===summary.payment&&
    created.fee===summary.fee&&created.guests===p.guests,ineligible,409);
  const agreed=Number(summary.price);
  const targets=plan.units.flatMap(unit=>{
    if(unit.zone===p.zone||unit.price!=null||unit.hidden||!seatFits(unit,{...p,zone:unit.zone}))return [];
    const offer=show.offers.find(o=>o.zone===unit.zone);
    const area=plan.areas.find(a=>a.zone===unit.zone);
    if(!offer||!area||!offer.open||offer.remaining<p.guests||p.guests<offer.min||p.guests>offer.max||
      !Number.isSafeInteger(offer.price)||offer.price<=0||
      !getManualBookingMoveZoneCapacity({bookingPax:p.guests,currentBookingPaxInTargetZone:0,
        currentShowPaxInTargetZone:area.active,targetZoneCapacity:area.base,targetZoneIsCurrentZone:false}).eligible)return [];
    const difference=(offer.price-agreed)*p.guests;
    if(!Number.isSafeInteger(difference))return [];
    const decision:Command['decision']=difference>0?'comp-upgrade':difference<0?'retain-price':'same-price';
    const snapshot=digest([actor.id,holder,plan.show,plan.revision,p.seating?.version,revision,receipts,from,unit,area,offer,decision]);
    return [{id:unit.id,code:unit.code,zone:unit.zone,price:offer.price,difference,decision,snapshot,
      confirmation:buildCrossZoneMoveConfirmation({bookingName:p.name,currentTable:from?.code??'Unassigned',
        currentZone:zones[p.zone as Zone],guestCount:p.guests,showLabel:venues[show.venue]+' · '+showDate(show.date)+' · '+show.time,
        targetTable:unit.code,targetZone:zones[unit.zone]})}];
  });
  return {targets,agreed};
}
export type ZoneChoices=ReturnType<typeof choices>;

export function zoneChoices(access:Access,input:unknown){
  expectInput(input&&typeof input==='object'&&!Array.isArray(input)&&
    Object.keys(input).every(k=>['show','revision','party','editor','lockId'].includes(k)),stale);
  const {show,revision,party,editor,lockId}=input as Record<string,unknown>;
  expectInput(Number.isSafeInteger(show)&&Number.isSafeInteger(revision)&&Number.isSafeInteger(party),stale);
  const holder=requiredHolder(editor,lockId);
  return atomic(()=>{
    assertShow(access.user,'bookings:manage',Number(show));
    assertShow(access.user,'tables:manage',Number(show));
    expectInput(exists('floor_changes'),stale,409);
    const plan=readFloorInTransaction(access.user,Number(show));
    expectInput(plan.revision===revision,stale,409);
    return choices(access.user,plan,Number(party),holder);
  },access.check);
}

export function moveZone(actor:Actor,plan:Plan,data:Command,fingerprint:string,replay:boolean,holder?:Holder){
  const {show,revision,key,target,party:id,decision,snapshot}=data;
  expectInput(holder&&data.confirm===true&&Number.isSafeInteger(target)&&Number.isSafeInteger(id)&&
    Object.keys(data).every(k=>['show','revision','key','action','target','party','decision','snapshot','confirm'].includes(k)),stale);
  const p=authority(actor,plan,id,holder);
  if(replay){
    expectInput(p.source===target&&p.seating?.sources.length===1,stale,409);
    return plan;
  }
  const {targets,agreed}=choices(actor,plan,id,holder);
  const to=targets.find(t=>t.id===target);
  const from=plan.units.find(t=>t.id===p.source);
  expectInput(to&&to.snapshot===snapshot&&decision===to.decision,stale,409);
  const store=db();
  if(from){
    expectInput(store.prepare(`UPDATE tables SET status='available',booking_id=NULL WHERE id=? AND show_id=? AND zone=?
      AND booking_id=? AND parent_id IS NULL AND status='booked'`).run(from.id,show,p.zone,id).changes===1&&
      store.prepare('UPDATE floor_positions SET assignment=NULL WHERE table_id=? AND assignment=?').run(from.id,id).changes===1,stale,409);
  }
  expectInput(store.prepare(`UPDATE bookings SET zone=? WHERE id=? AND show_id=? AND zone=? AND archived=0 AND imported=0
    AND status='confirmed' AND source='online' AND entitlements='[]'`).run(to.zone,id,show,p.zone).changes===1&&
    store.prepare(`UPDATE guest_orders SET summary=json_set(summary,'$.section',?)
    WHERE ref=? AND booking_id=? AND json_extract(summary,'$.section')=?`).run(zones[to.zone],p.ref,id,zones[p.zone as Zone]).changes===1,stale,409);
  expectInput(store.prepare(`UPDATE tables SET status='booked',booking_id=? WHERE id=? AND show_id=? AND zone=?
    AND booking_id IS NULL AND status='available' AND configured=1 AND parent_id IS NULL AND custom_price IS NULL
    AND NOT EXISTS(SELECT 1 FROM tables WHERE booking_id=?)
    AND NOT EXISTS(SELECT 1 FROM floor_positions WHERE table_id=? AND assignment IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM floor_contract_claims WHERE table_id=? OR booking_id=?)
    AND NOT EXISTS(SELECT 1 FROM floor_seats WHERE table_id=? OR booking_id=?)`)
    .run(id,target,show,to.zone,id,target,target,id,target,id).changes===1,stale,409);
  const unit=plan.units.find(t=>t.id===target)!;
  store.prepare(`INSERT INTO floor_positions(table_id,x,y,r,note,assignment) VALUES(?,?,?,?,?,?)
    ON CONFLICT(table_id) DO UPDATE SET assignment=excluded.assignment`).run(target,unit.x,unit.y,unit.r,unit.note,id);
  store.prepare('INSERT INTO floor_changes(key,show_id,revision,actor,digest) VALUES(?,?,?,?,?)')
    .run(key,show,revision+1,actor.id,fingerprint);
  audit(actor.id,'floor.saved',String(show),{revision:revision+1,bookings:[{id,table:target,from:from?.id,
    code:to.code,fromCode:from?.code,fromZone:p.zone,zone:to.zone,guests:p.guests}]});
  audit(actor.id,'booking.zone-change',p.ref,{show,revision:revision+1,from:p.zone,to:to.zone,decision,agreed,
    offered:to.price,difference:to.difference,guests:p.guests,financialChange:false,table:to.code,fromCode:from?.code});
  const latest=readFloorInTransaction(actor,show);
  const saved=authority(actor,latest,id,holder);
  expectInput(saved.source===target&&saved.zone===to.zone&&saved.seating?.sources.length===1&&
    managementSource(p.ref).issued,stale,409);
  return latest;
}
