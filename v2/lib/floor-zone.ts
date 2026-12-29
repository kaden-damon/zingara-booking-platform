import {deriveZoneEntitlements} from '@/lib/bookingGuestAllocations';
import {corporateShow} from './corporate-desk';
import {verifyTicketBooking} from './admission';
import {verifyStaffSale} from './staff-sale-proof';
import {exchangeContractTables} from './floor-contract';
import {priceEvidence} from './floor-pricing';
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
import {canRelease,tableSetProblem,zoneCandidates,type FloorOperation,type Plan,type Unit,type Party} from './floor-model';
import {exchangeTableClaims} from './floor-set';
import {floorVenue,readFloorInTransaction,zonePricingAccess} from './floor-store';
import {managementSource} from './register-transfer';
import {assertShow} from './staff';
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

// Reprice exactly the paying guests in this group. Other sections retain
// their complete agreed totals, even when they have different rates.
function financialState(unit:number,guests:number,addons:number,paid:number,otherTickets:number){
  const tickets=unit*guests+otherTickets,total=tickets+addons;
  if(![unit,tickets,total,addons,paid].every(n=>Number.isSafeInteger(n)&&n>=0)||!unit)return;
  const components=canonicalOperationalFinancialComponents({ticketAmount:tickets/100,otherAmount:addons/100,
    gratuityAmount:0,barTabAmount:0,barGratuityAmount:0,forfeitedAmount:0,gratuityForfeitedAmount:0,
    refundReviewAmount:0,gratuityReviewAmount:0,discountAmount:0});
  if(!validateOperationalFinancialComponents(components,total/100))return;
  return {unit,total,paid,balance:Math.max(0,total-paid),unallocated:Math.max(0,paid-total),payment:total<=paid?'fully_paid':'deposit_paid',components};
}

function selection(tables:unknown,plan:Plan){
  if(tables===undefined)return;
  expectInput(Array.isArray(tables)&&tables.length>1&&tables.length<=plan.units.length&&
    tables.every(Number.isSafeInteger)&&new Set(tables).size===tables.length,stale,409);
  return (tables as number[]).toSorted((a,b)=>a-b);
}

function onlineTerms(canPrice:boolean,plan:Plan,p:Party){
  const {id}=p;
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
    Math.round(getBookingAddonTotal(details.addons)*100)===summary.addons&&summary.balance===Math.max(0,summary.total-summary.payment)&&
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
  const original=canPrice&&
    priceEvidence(id,p.ref,show.id,p.guests,agreed,addons,summary.payment,summary.fee);
  return {p,version,revision,receipts,from,agreed,paid,addons,original,show,paidGuests:p.guests,otherTickets:0};
}

function staffTerms(actor:Actor,plan:Plan,party:Party,source:unknown){
  const allocation=party.contract?.zones.find(z=>z.zone===source);
  expectInput(party.contract?.standard&&party.zoneReview&&allocation,stale,409);
  const {id,ref}=party;
  const show=performanceById(plan.show);
  const performance=corporateShow(actor,plan.show,0,true);
  const sale=verifyStaffSale(id);
  const {distribution}=sale;
  const group=distribution.allocations.find(a=>a.zoneId===source);
  const rate=distribution.rates.find(r=>r.zoneId===source);
  const from=plan.units.filter(t=>allocation.tables.includes(t.id));
  const b=db().prepare(`SELECT b.total,b.addons,b.details,o.summary,(SELECT max(id) FROM events WHERE target=b.ref) event
    FROM bookings b JOIN guest_orders o ON o.booking_id=b.id WHERE b.id=? AND b.status='confirmed'
    AND b.gratuity=0 AND b.discount=0 AND b.paid>0 AND json_extract(b.details,'$.paymentPolicy')='standard'
    AND json_extract(b.details,'$.valueAllocation') IS NULL AND json_extract(b.details,'$.operationalFinancialAgreement') IS NULL`).get(id);
  expectInput(show&&performance.direct&&!performance.fullOnly&&b&&group&&rate&&!distribution.staffPrice&&
    !JSON.parse(String(b.summary)).fullOnly&&sale.show===plan.show&&sale.guests===party.guests&&
    group.paidPax+group.complimentaryPax===allocation.guests&&from.length===allocation.tables.length&&
    from.every(t=>t.price==null)&&!verifyAmendment(id),ineligible,409);
  verifyTicketBooking(ref,plan.show);
  const agreed=Math.round(rate.pricePerPerson*100),addons=Number(b.addons);
  const otherTickets=Number(b.total)-agreed*group.paidPax-addons;
  expectInput(Number.isSafeInteger(otherTickets)&&otherTickets>=0&&agreed>0,stale,409);
  const p={...party,guests:allocation.guests,zone:allocation.zone};
  return {p,version:party.contract.version,revision:digest([b,performance.version]),receipts:sale.receipt,
    from,agreed,paid:sale.paid,addons,original:sale.version,show,paidGuests:group.paidPax,otherTickets,
    staff:{allocation,sale,sections:performance.sections}};
}

function choices(actor:Actor,plan:Plan,id:number,holder:Holder,tables?:number[],source?:unknown){
  const party=authority(actor,plan,id,holder);
  expectInput(!!party.contract?.standard===(source!==undefined),stale,409);
  const {allowed,profile}=zonePricingAccess(actor,floorVenue(plan.show));
  if(source!==undefined)expectInput(allowed,ineligible,403);
  const terms=source===undefined?onlineTerms(allowed,plan,party):staffTerms(actor,plan,party,source);
  const {p,version,revision,receipts,from,agreed,paid,addons,original,show,paidGuests,otherTickets}=terms;
  const staff='staff' in terms?terms.staff:undefined;
  const before=financialState(agreed,paidGuests,addons,paid,otherTickets);
  expectInput(before,ineligible,409);
  const groups:{zone:Zone;ids:number[]}[]=[];
  const candidates:Unit[][]=[];
  for(const [zone,units] of zoneCandidates(plan.units,p)){
    const offer=show.offers.find(o=>o.zone===zone);
    const area=plan.areas.find(a=>a.zone===zone);
    if(!offer||!area||!Number.isSafeInteger(offer.price)||offer.price<=0)continue;
    if(staff){
      if(p.contract?.zones.some(z=>z.zone===zone)||
        !staff.sections.some(s=>s.zone===zone&&s.operational>=p.guests))continue;
    }else if(!offer.open||offer.remaining<p.guests||p.guests<offer.min||p.guests>offer.max||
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
    const difference=(offer.price-agreed)*paidGuests;
    if(!Number.isSafeInteger(difference))return [];
    const decision:Command['decision']=difference>0?'comp-upgrade':difference<0?'retain-price':'same-price';
    const snapshot=digest([actor.id,holder,plan.show,plan.revision,version,revision,receipts,from,set,area,offer,decision,source,paidGuests,profile]);
    const confirmation=buildCrossZoneMoveConfirmation({bookingName:p.name,currentTable:fromCode||'Unassigned',
      currentZone:zones[p.zone as Zone],guestCount:p.guests,showLabel:venues[show.venue]+' · '+showDate(show.date)+' · '+show.time,
      targetTable:code,targetZone:zones[unit.zone]});
    const after=financialState(offer.price,paidGuests,addons,paid,otherTickets);
    const choice=difference>0?'charge' as const:'reduce' as const;
    const financial=original&&before&&after&&difference&&after.total-before.total===difference?{
      decision:choice,before,after,snapshot:digest([snapshot,choice,original,before,after]),
      confirmation:confirmation.replace(/No change$/,[
        (choice==='charge'?'Charge upgrade · ':'Reduce price · ')+money(Math.abs(difference)),
        'Total · '+money(before.total)+' → '+money(after.total),
        'Paid · '+money(paid),'Balance · '+money(before.balance)+' → '+money(after.balance),
        ...(after.unallocated||before.unallocated?['Unallocated · '+money(before.unallocated)+' → '+money(after.unallocated)]:[])
      ].join('\n')),
    }:undefined;
    return [{id:unit.id,code,zone:unit.zone,tables,price:offer.price,difference,decision,snapshot,confirmation,financial}];
  });
  return {targets,groups,agreed,original:original||undefined,fromCode,before,staff,paidGuests,direct:!!profile};
}
export type ZoneChoices=Pick<ReturnType<typeof choices>,'targets'|'groups'|'agreed'|'paidGuests'|'direct'>;

export function zoneChoices(access:Access,input:unknown){
  expectInput(input&&typeof input==='object'&&!Array.isArray(input)&&
    Object.keys(input).every(k=>['show','revision','party','editor','lockId','tables','fromZone'].includes(k)),stale);
  const {show,revision,party,editor,lockId,tables,fromZone}=input as Record<string,unknown>;
  expectInput(Number.isSafeInteger(show)&&Number.isSafeInteger(revision)&&Number.isSafeInteger(party),stale);
  const holder=requiredHolder(editor,lockId);
  return atomic(()=>{
    assertShow(access.user,'bookings:manage',Number(show));
    assertShow(access.user,'tables:manage',Number(show));
    expectInput(exists('floor_changes'),stale,409);
    const plan=readFloorInTransaction(access.user,Number(show));
    expectInput(plan.revision===revision,stale,409);
    const {targets,groups,agreed,paidGuests,direct}=choices(access.user,plan,Number(party),holder,selection(tables,plan),fromZone);
    return {targets,groups,agreed,paidGuests,direct};
  },access.check);
}

export function moveZone(actor:Actor,plan:Plan,data:Command,fingerprint:string,replay:boolean,holder?:Holder){
  const {show,revision,key,target,party:id,decision,snapshot}=data;
  expectInput(holder&&data.confirm===true&&Number.isSafeInteger(target)&&Number.isSafeInteger(id)&&
    Object.keys(data).every(k=>['show','revision','key','action','target','tables','party','decision','snapshot','confirm','fromZone'].includes(k)),stale);
  const p=authority(actor,plan,id,holder);
  const tables=selection(data.tables,plan),destination=tables??[target];
  expectInput(destination[0]===target,stale,409);
  if(data.fromZone!==undefined)return moveStaffAllocation(actor,plan,p,data,destination,fingerprint,replay,holder);
  expectInput(p.tableSet,stale,409);
  const repriced=decision==='charge'||decision==='reduce';
  const {allowed,profile}=zonePricingAccess(actor,floorVenue(show));
  if(repriced)expectInput(allowed,ineligible,403);
  if(replay){
    expectInput(JSON.stringify(p.tableSet.sources)===JSON.stringify(destination),stale,409);
    if(repriced){
      const {b,issued}=managementSource(p.ref);
      const history=db().prepare(`SELECT data FROM events WHERE target=? AND actor=? AND action='booking.zone-change'
        AND json_extract(data,'$.key')=?`).get(p.ref,actor.id,key);
      const event=history&&JSON.parse(String(history.data));
      expectInput(issued&&event&&event.after?.total===b.total&&event.after?.paid===b.paid&&event.after?.balance===b.balance&&
        event.profile===profile&&event.decision===decision&&event.to===b.zone&&event.after.unit===JSON.parse(String(b.summary)).price,stale,409);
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
      '$.balance',max(0,?-json_extract(summary,'$.payment'))) WHERE booking_id=? AND ref=?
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
  audit(actor.id,'booking.zone-change',p.ref,{show,revision:revision+1,from:p.zone,to:to.zone,decision,agreed,profile,
    offered:to.price,difference:to.difference,guests:p.guests,financialChange:!!change,table:to.code,fromCode:fromCode||undefined,...set,
    ...(change?{original,before:change.before,after:change.after,refundIssued:false,key}:{})});
  const latest=readFloorInTransaction(actor,show);
  const saved=authority(actor,latest,id,holder);
  const {b,issued}=managementSource(p.ref);
  expectInput(saved.zone===to.zone&&issued&&JSON.stringify(saved.tableSet?.sources)===JSON.stringify(destination)&&
    (tables?saved.source===undefined:saved.source===target),stale,409);
  if(change){
    const summary=JSON.parse(String(b.summary));
    const current=zonePricingAccess(actor,floorVenue(show));
    expectInput(current.allowed&&current.profile===profile,ineligible,403);
    expectInput(b.total===change.after.total&&b.paid===change.before.paid&&b.balance===change.after.balance&&
      b.payment===change.after.payment&&summary.price===change.after.unit&&
      priceEvidence(id,p.ref,show,p.guests,summary.price,summary.addons,summary.payment,summary.fee)===original,stale,409);
  }
  return latest;
}

// The existing staff sale binds the original rates, receipt and tickets.
// Move a complete selected allocation, preserving every other allocation,
// without assigning Paid or COMP status to an individual guest by guesswork.
function moveStaffAllocation(actor:Actor,plan:Plan,p:Party,data:Command,destination:number[],fingerprint:string,
  replay:boolean,holder:Holder){
  const {show,key,revision,decision,target,fromZone}=data;
  const store=db(),{id,ref}=p;
  const {allowed,profile}=zonePricingAccess(actor,floorVenue(show));
  expectInput(allowed,ineligible,403);
  expectInput(p.contract?.standard&&fromZone,stale,409);
  if(replay){
    const activity=store.prepare(`SELECT data FROM events WHERE target=? AND actor=? AND action='booking.zone-change'
      AND json_extract(data,'$.key')=?`).get(ref,actor.id,key);
    const event=activity&&JSON.parse(String(activity.data));
    const current=p.contract.zones.find(z=>z.zone===event?.to);
    expectInput(current&&event.profile===profile&&event.fingerprint===fingerprint&&event.from===fromZone&&event.decision===decision&&
      JSON.stringify(current.tables)===JSON.stringify(destination),stale,409);
    verifyTicketBooking(ref,show);
    return plan;
  }
  const {targets,agreed,fromCode,before,staff,paidGuests}=choices(actor,plan,id,holder,data.tables?destination:undefined,fromZone);
  const to=targets.find(t=>t.id===target);
  const repriced=decision==='charge'||decision==='reduce';
  const selected=repriced?to?.financial:to;
  expectInput(staff&&to&&selected&&selected.decision===decision&&selected.snapshot===data.snapshot,stale,409);
  const {sale,allocation}=staff;
  const after=repriced?to.financial!.after:before;
  const allocations=sale.distribution.allocations.map(a=>a.zoneId===fromZone?{...a,zoneId:to.zone}:a);
  const parts=deriveZoneEntitlements(allocations);
  const sources=allocation.tables;
  exchangeContractTables(plan,p,'staff-sale:'+sale.version,allocation,to.zone,destination);
  if(repriced&&exists('balance_links')){
    const links=store.prepare("UPDATE balance_links SET status='revoked' WHERE booking=? AND status='active'").run(id).changes;
    if(links)audit(actor.id,'balance.revoke',ref,{show,zoneChange:true});
  }
  expectInput(store.prepare(`UPDATE bookings SET total=?,subtotal=?,balance=?,payment=?,zone=?,entitlements=?,
    details=json_set(details,'$.guestAllocations',json(?)) WHERE id=? AND show_id=? AND status='confirmed'
    AND source='admin' AND total=? AND paid=? AND balance=? AND payment=? AND imported=0 AND archived=0`)
    .run(after.total,after.total,after.balance,after.payment,parts[0].zoneId,JSON.stringify(parts),JSON.stringify(allocations),
      id,show,before.total,before.paid,before.balance,before.payment).changes===1,stale,409);
  store.prepare('INSERT INTO floor_changes(key,show_id,revision,actor,digest) VALUES(?,?,?,?,?)')
    .run(key,show,revision+1,actor.id,fingerprint);
  audit(actor.id,'floor.saved',String(show),{revision:revision+1,zone:to.zone,staffSale:true,
    bookings:[{id,table:target,from:sources[0],sources,targets:destination,guests:allocation.guests,
      code:to.code,fromCode:fromCode||undefined,fromZone,zone:to.zone}]});
  audit(actor.id,'booking.zone-change',ref,{show,key,fingerprint,revision:revision+1,from:fromZone,to:to.zone,
    decision,agreed,profile,offered:to.price,difference:to.difference,guests:allocation.guests,paidGuests,
    financialChange:repriced,original:sale.version,before,after,refundIssued:false,sources,targets:destination});
  const latest=readFloorInTransaction(actor,show);
  const saved=authority(actor,latest,id,holder);
  const current=saved.contract?.zones.find(z=>z.zone===to.zone);
  expectInput(current&&JSON.stringify(current.tables)===JSON.stringify(destination),stale,409);
  const access=zonePricingAccess(actor,floorVenue(show));
  expectInput(access.allowed&&access.profile===profile,ineligible,403);
  verifyTicketBooking(ref,show);
  return latest;
}
