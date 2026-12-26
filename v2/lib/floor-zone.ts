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
import {canRelease,tableSetProblem,zoneCandidates,type FloorOperation,type Plan,type Unit} from './floor-model';
import {exchangeTableClaims} from './floor-set';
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

function selection(tables:unknown,plan:Plan){
  if(tables===undefined)return;
  expectInput(Array.isArray(tables)&&tables.length>1&&tables.length<=plan.units.length&&
    tables.every(Number.isSafeInteger)&&new Set(tables).size===tables.length,stale,409);
  return (tables as number[]).toSorted((a,b)=>a-b);
}

function choices(actor:Actor,plan:Plan,id:number,holder:Holder,tables?:number[]){
  const p=authority(actor,plan,id,holder);
  expectInput(p.zoneReview&&p.tableSet&&!p.seating?.seats.length,stale,409);
  const {sources,version}=p.tableSet;
  const from=plan.units.filter(t=>sources.includes(t.id));
  expectInput(from.length===sources.length&&from.every(t=>t.price==null)&&
    (sources.length>1?!tableSetProblem(plan.units,p,sources)&&from.every(t=>t.locked===p.id):
      sources.length?canRelease(from[0],p):p.eligible),stale,409);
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
  const groups:{zone:Zone;ids:number[]}[]=[];
  const candidates:Unit[][]=[];
  for(const [zone,units] of zoneCandidates(plan.units,p)){
    const offer=show.offers.find(o=>o.zone===zone);
    const area=plan.areas.find(a=>a.zone===zone);
    if(!offer||!area||!offer.open||offer.remaining<p.guests||p.guests<offer.min||p.guests>offer.max||
      !Number.isSafeInteger(offer.price)||offer.price<=0||
      !getManualBookingMoveZoneCapacity({bookingPax:p.guests,currentBookingPaxInTargetZone:0,
        currentShowPaxInTargetZone:area.active,targetZoneCapacity:area.base,targetZoneIsCurrentZone:false}).eligible)continue;
    if(tables){
      const set=units.filter(t=>tables.includes(t.id)).sort((a,b)=>a.id-b.id);
      if(set.length===tables.length&&!tableSetProblem(set,{...p,zone},tables))candidates.push(set);
      continue;
    }
    for(const t of units)if(t.max>=p.guests)candidates.push([t]);
    if(units.length>1&&units.map(t=>t.min).sort((a,b)=>a-b).slice(0,2).reduce((s,n)=>s+n,0)<=p.guests)
      groups.push({zone,ids:units.map(t=>t.id)});
  }
  expectInput(!tables||candidates.length===1,stale,409);
  const fromCode=from.map(t=>t.code).join(', ');
  const targets=candidates.flatMap(set=>{
    const unit=set[0],code=set.map(t=>t.code).join(', ');
    const offer=show.offers.find(o=>o.zone===unit.zone)!;
    const area=plan.areas.find(a=>a.zone===unit.zone)!;
    const difference=(offer.price-agreed)*p.guests;
    if(!Number.isSafeInteger(difference))return [];
    const decision:Command['decision']=difference>0?'comp-upgrade':difference<0?'retain-price':'same-price';
    const snapshot=digest([actor.id,holder,plan.show,plan.revision,version,revision,receipts,from,set,area,offer,decision]);
    const confirmation=buildCrossZoneMoveConfirmation({bookingName:p.name,currentTable:fromCode||'Unassigned',
      currentZone:zones[p.zone as Zone],guestCount:p.guests,showLabel:venues[show.venue]+' · '+showDate(show.date)+' · '+show.time,
      targetTable:code,targetZone:zones[unit.zone]});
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
    return [{id:unit.id,code,zone:unit.zone,tables,price:offer.price,difference,decision,snapshot,confirmation,financial}];
  });
  return {targets,groups,agreed,original:original||undefined,fromCode};
}
export type ZoneChoices=Pick<ReturnType<typeof choices>,'targets'|'groups'|'agreed'>;

export function zoneChoices(access:Access,input:unknown){
  expectInput(input&&typeof input==='object'&&!Array.isArray(input)&&
    Object.keys(input).every(k=>['show','revision','party','editor','lockId','tables'].includes(k)),stale);
  const {show,revision,party,editor,lockId,tables}=input as Record<string,unknown>;
  expectInput(Number.isSafeInteger(show)&&Number.isSafeInteger(revision)&&Number.isSafeInteger(party),stale);
  const holder=requiredHolder(editor,lockId);
  return atomic(()=>{
    assertShow(access.user,'bookings:manage',Number(show));
    assertShow(access.user,'tables:manage',Number(show));
    expectInput(exists('floor_changes'),stale,409);
    const plan=readFloorInTransaction(access.user,Number(show));
    expectInput(plan.revision===revision,stale,409);
    const {targets,groups,agreed}=choices(access.user,plan,Number(party),holder,selection(tables,plan));
    return {targets,groups,agreed};
  },access.check);
}

export function moveZone(actor:Actor,plan:Plan,data:Command,fingerprint:string,replay:boolean,holder?:Holder){
  const {show,revision,key,target,party:id,decision,snapshot}=data;
  expectInput(holder&&data.confirm===true&&Number.isSafeInteger(target)&&Number.isSafeInteger(id)&&
    Object.keys(data).every(k=>['show','revision','key','action','target','tables','party','decision','snapshot','confirm'].includes(k)),stale);
  const p=authority(actor,plan,id,holder);
  const tables=selection(data.tables,plan),destination=tables??[target];
  expectInput(p.tableSet&&destination[0]===target,stale,409);
  const repriced=decision==='charge'||decision==='reduce';
  if(repriced)assertShow(actor,'bookings:reconcile',show);
  if(replay){
    expectInput(JSON.stringify(p.tableSet.sources)===JSON.stringify(destination),stale,409);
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
  const {targets,agreed,original,fromCode}=choices(actor,plan,id,holder,tables);
  const to=targets.find(t=>t.id===target);
  const sources=p.tableSet.sources;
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
  expectInput(store.prepare(`UPDATE bookings SET zone=? WHERE id=? AND show_id=? AND zone=? AND archived=0 AND imported=0
    AND status='confirmed' AND source='online' AND entitlements='[]'`).run(to.zone,id,show,p.zone).changes===1&&
    store.prepare(`UPDATE guest_orders SET summary=json_set(summary,'$.section',?)
    WHERE ref=? AND booking_id=? AND json_extract(summary,'$.section')=?`).run(zones[to.zone],p.ref,id,zones[p.zone as Zone]).changes===1,stale,409);
  exchangeTableClaims(actor,plan,p,destination,key,fingerprint,to.zone);
  const set=sources.length>1||tables?{manualSet:true,sources,targets:destination}:{};
  audit(actor.id,'floor.saved',String(show),{revision:revision+1,zone:to.zone,bookings:[{id,table:target,from:sources[0],
    code:to.code,fromCode:fromCode||undefined,fromZone:p.zone,zone:to.zone,guests:p.guests,...set}]});
  audit(actor.id,'booking.zone-change',p.ref,{show,revision:revision+1,from:p.zone,to:to.zone,decision,agreed,
    offered:to.price,difference:to.difference,guests:p.guests,financialChange:!!change,table:to.code,fromCode:fromCode||undefined,...set,
    ...(change?{original,before:change.before,after:change.after,refundIssued:false,key}:{})});
  const latest=readFloorInTransaction(actor,show);
  const saved=authority(actor,latest,id,holder);
  const {b,issued}=managementSource(p.ref);
  expectInput(saved.zone===to.zone&&issued&&JSON.stringify(saved.tableSet?.sources)===JSON.stringify(destination)&&
    (tables?saved.source===undefined:saved.source===target),stale,409);
  if(change){
    const summary=JSON.parse(String(b.summary));
    assertShow(actor,'bookings:reconcile',show);
    expectInput(b.total===change.after.total&&b.paid===change.before.paid&&b.balance===change.after.balance&&
      b.payment===change.after.payment&&summary.price===change.after.unit&&
      priceEvidence(id,p.ref,show,p.guests,summary.price,summary.addons,summary.payment,summary.fee)===original,stale,409);
  }
  return latest;
}
