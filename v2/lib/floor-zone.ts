import {buildCrossZoneMoveConfirmation,getManualBookingMoveZoneCapacity} from '@/lib/bookingTableMoves';
import {canonicalOperationalFinancialComponents,validateOperationalFinancialComponents} from '@/lib/bookingOperationalAuthority';
import {publicStandardPaymentPolicy,standardDepositPerGuest} from '@/lib/standardPaymentPolicy';
import {getBookingAddonTotal} from '@/lib/bookingAddons';
import {getPerformanceStartTimestamp} from '@/lib/dietaryAddonOrdering';
import {expectInput,type Access} from './access';
import {performanceById} from './availability';
import {assertBookingEditor,requiredHolder} from './booking-locks';
import {readPayments} from './calendar-financial';
import {money,showDate,venues,zones,type Actor,type Zone} from './common';
import {digest,exists} from './corporate-proof';
import {atomic,audit,db} from './db';
import {overrideDue} from './expired-order';
import {canRelease,seatFits,type FloorOperation,type Plan} from './floor-model';
import {readFloorInTransaction} from './floor-store';
import {managementSource} from './register-transfer';
import {assertShow,staffShow} from './staff';
import {assertStaffAvailable} from './maintenance';
import {verifyAmendment} from './amend-proof';

type Holder=ReturnType<typeof requiredHolder>;
type Command=Extract<FloorOperation,{action:'move-zone'}>;
const stale='Review the current booking, prices and available tables again.';
const ineligible='Review this agreement with Box Office before changing zones.';

function authority(actor:Actor,plan:Plan,id:number,holder?:Holder){
  const p=plan.parties.find(t=>t.id===id);
  assertStaffAvailable(actor);
  assertShow(actor,'tables:manage',plan.show);
  assertShow(actor,'bookings:manage',plan.show);
  expectInput(holder&&plan.canSeat&&plan.editable&&p,stale,409);
  assertBookingEditor(actor,p.ref,id,holder);
  return p;
}

// The released roster calculation reduces to an exact unit price for this
// one homogeneous Standard section. No guest-level ratios or inferred fees.
function financialState(unit:number,guests:number,addons:number,paid:number){
  const tickets=unit*guests,total=tickets+addons;
  if(![unit,tickets,total,addons,paid].every(n=>Number.isSafeInteger(n)&&n>=0)||!unit||total<paid)return;
  const components=canonicalOperationalFinancialComponents({ticketAmount:tickets/100,otherAmount:addons/100,
    gratuityAmount:0,barTabAmount:0,barGratuityAmount:0,forfeitedAmount:0,gratuityForfeitedAmount:0,
    refundReviewAmount:0,gratuityReviewAmount:0,discountAmount:0});
  if(!validateOperationalFinancialComponents(components,total/100))return;
  return {unit,total,paid,balance:total-paid,payment:total===paid?'fully_paid':'deposit_paid',components};
}

// The confirmation records the booked rate. Later changes must trace to an
// immutable Floor decision. Never derive the old rate from current settings.
function priceEvidence(id:number,ref:string,show:number,guests:number,unit:number,addons:number,payment:number,fee:number){
  const store=db();
  const original=store.prepare(`SELECT q.payload FROM outbox q JOIN guest_orders o ON o.booking_id=q.booking_id
    JOIN events e ON e.actor=o.actor AND e.target=o.ref AND e.action='booking.created'
    WHERE q.topic='booking-confirmation' AND q.booking_id=? AND o.ref=?`).all(id,ref);
  if(original.length!==1)return;
  const saved=JSON.parse(String(original[0].payload));
  if(saved?.ref!==ref||saved.showId!==show||saved.guests!==guests||saved.addons!==addons||
    saved.payment!==payment||saved.fee!==fee||saved.fullOnly!==false||saved.discount||saved.promoCode||
    !Number.isSafeInteger(saved.price)||saved.price<=0||saved.total!==saved.price*guests+addons||
    saved.total!==saved.payment+saved.balance)return;
  let current=saved.price;
  const changes=store.prepare(`SELECT data FROM events WHERE action='booking.zone-change' AND target=?
    AND json_extract(data,'$.financialChange')=1 ORDER BY id`).all(ref);
  for(const row of changes){
    const event=JSON.parse(String(row.data));
    if(event.show!==show||event.guests!==guests||event.before?.unit!==current||event.original!==digest(saved)||
      event.after?.unit!==event.offered||event.after?.total!==event.offered*guests+addons)return;
    current=event.after.unit;
  }
  return unit===current?digest(saved):undefined;
}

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
  const paid=Number(b.paid),addons=Number(summary.addons);
  const before=financialState(agreed,p.guests,addons,paid);
  const original=staffShow(actor,'bookings:reconcile',plan.show)&&before&&
    priceEvidence(id,p.ref,show.id,p.guests,agreed,addons,summary.payment,summary.fee);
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
    const confirmation=buildCrossZoneMoveConfirmation({bookingName:p.name,currentTable:from?.code??'Unassigned',
      currentZone:zones[p.zone as Zone],guestCount:p.guests,showLabel:venues[show.venue]+' · '+showDate(show.date)+' · '+show.time,
      targetTable:unit.code,targetZone:zones[unit.zone]});
    const after=financialState(offer.price,p.guests,addons,paid);
    const choice=difference>0?'charge' as const:'reduce' as const;
    const financial=original&&before&&after&&difference&&after.total-before.total===difference?{
      decision:choice,before,after,snapshot:digest([snapshot,choice,original,before,after]),
      confirmation:confirmation.replace(/No change$/,[
        (choice==='charge'?'Charge upgrade · ':'Reduce price · ')+money(Math.abs(difference)),
        'Total · '+money(before.total)+' → '+money(after.total),
        'Paid · '+money(paid),'Balance · '+money(before.balance)+' → '+money(after.balance)
      ].join('\n')),
    }:undefined;
    return [{id:unit.id,code:unit.code,zone:unit.zone,price:offer.price,difference,decision,snapshot,confirmation,financial}];
  });
  return {targets,agreed,original:original||undefined};
}
export type ZoneChoices=Pick<ReturnType<typeof choices>,'targets'|'agreed'>;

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
    const {targets,agreed}=choices(access.user,plan,Number(party),holder);
    return {targets,agreed};
  },access.check);
}

export function moveZone(actor:Actor,plan:Plan,data:Command,fingerprint:string,replay:boolean,holder?:Holder){
  const {show,revision,key,target,party:id,decision,snapshot}=data;
  expectInput(holder&&data.confirm===true&&Number.isSafeInteger(target)&&Number.isSafeInteger(id)&&
    Object.keys(data).every(k=>['show','revision','key','action','target','party','decision','snapshot','confirm'].includes(k)),stale);
  const p=authority(actor,plan,id,holder);
  const repriced=decision==='charge'||decision==='reduce';
  if(repriced)assertShow(actor,'bookings:reconcile',show);
  if(replay){
    expectInput(p.source===target&&p.seating?.sources.length===1,stale,409);
    if(repriced){
      const {b,issued}=managementSource(p.ref);
      const history=db().prepare(`SELECT data FROM events WHERE target=? AND actor=? AND action='booking.zone-change'
        AND json_extract(data,'$.key')=?`).get(p.ref,actor.id,key);
      const event=history&&JSON.parse(String(history.data));
      expectInput(issued&&event&&event.after?.total===b.total&&event.after?.paid===b.paid&&event.after?.balance===b.balance&&
        event.decision===decision&&event.to===b.zone&&event.after.unit===JSON.parse(String(b.summary)).price,stale,409);
      readPayments([{id:String(id),amountPaid:Number(b.paid)/100}]);
    }
    return plan;
  }
  const {targets,agreed,original}=choices(actor,plan,id,holder);
  const to=targets.find(t=>t.id===target);
  const from=plan.units.find(t=>t.id===p.source);
  const selected=repriced?to?.financial:to;
  expectInput(to&&selected&&selected.snapshot===snapshot&&selected.decision===decision,stale,409);
  const store=db();
  const change=repriced?to.financial:undefined;
  if(change){
    const {before,after}=change;
    // A price change is not a collection. Keep applied receipts, gateway
    // charges, ticket identities, deposit and other components unchanged.
    const links=exists('balance_links')?store.prepare("UPDATE balance_links SET status='revoked' WHERE booking=? AND status='active'").run(id).changes:0;
    if(links)audit(actor.id,'balance.revoke',p.ref,{show,zoneChange:true});
    expectInput(store.prepare(`UPDATE bookings SET total=?,subtotal=?,balance=?,payment=?,
      details=json_set(details,'$.pricingProvenance.agreedPricePerPerson',?)
      WHERE id=? AND total=? AND paid=? AND balance=? AND payment=?`)
      .run(after.total,after.total,after.balance,after.payment,after.unit/100,
        id,before.total,before.paid,before.balance,before.payment).changes===1,stale,409);
    // Summary.payment is the amount on the original checkout, not later EFTs.
    expectInput(store.prepare(`UPDATE guest_orders SET summary=json_set(summary,'$.price',?,'$.total',?,
      '$.balance',?-json_extract(summary,'$.payment')) WHERE booking_id=? AND ref=?
      AND json_extract(summary,'$.total')=? AND json_extract(summary,'$.price')=?`)
      .run(after.unit,after.total,after.total,id,p.ref,before.total,before.unit).changes===1,stale,409);
  }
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
    offered:to.price,difference:to.difference,guests:p.guests,financialChange:!!change,table:to.code,fromCode:from?.code,
    ...(change?{original,before:change.before,after:change.after,refundIssued:false,key}:{})});
  const latest=readFloorInTransaction(actor,show);
  const saved=authority(actor,latest,id,holder);
  const {b,issued}=managementSource(p.ref);
  expectInput(saved.source===target&&saved.zone===to.zone&&saved.seating?.sources.length===1&&issued,stale,409);
  if(change){
    const summary=JSON.parse(String(b.summary));
    assertShow(actor,'bookings:reconcile',show);
    expectInput(b.total===change.after.total&&b.paid===change.before.paid&&b.balance===change.after.balance&&
      b.payment===change.after.payment&&summary.price===change.after.unit&&
      priceEvidence(id,p.ref,show,p.guests,summary.price,summary.addons,summary.payment,summary.fee)===original,stale,409);
  }
  return latest;
}
