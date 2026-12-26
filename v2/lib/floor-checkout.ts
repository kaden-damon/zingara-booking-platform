import {randomUUID} from 'node:crypto';
import {getInternalShowBookingDecision} from '@/lib/internalShowBookingPolicy';
import {getPerformanceStartTimestamp} from '@/lib/dietaryAddonOrdering';
import {expectInput} from './access';
import {verifyTicketBooking} from './admission';
import {assertBookingEditor} from './booking-locks';
import {zones,type Actor,type Zone} from './common';
import {corporateShow} from './corporate-desk';
import {digest,exists} from './corporate-proof';
import {audit,db} from './db';
import {directCancellationClaims,staffSaleClaims} from './floor-contract';
import {assertStaffAvailable} from './maintenance';
import {assertShow} from './staff';

const stale='The selected custom-priced temporary table is no longer available. Refresh and choose again.';
type Choice={id:number;code:string;zone:Zone;capacity:number;price:number|null;version:string};

// The caller authorises the show before listing. Read only the temporary
// catalogue, never creating a floor or returning guests, staff or notes.
function inventory(show:number,owner:number|null){
  const store=db();
  if(!Number.isSafeInteger(show)||!exists('floor_operational_units'))return [];
  const performance=store.prepare('SELECT date,time,status,buyout FROM shows WHERE id=?').get(show);
  if(!performance||performance.buyout||(getPerformanceStartTimestamp(String(performance.date),String(performance.time))??0)<=Date.now())return [];
  const policy=getInternalShowBookingDecision({status:String(performance.status),hasActiveBuyout:false});
  if(!policy.allowed||policy.requiresManagementApproval)return [];
  // A locally configured price must match its most recent immutable edit.
  // No inferred legacy overrides, merged units, duplicate aliases or holds.
  const rows=store.prepare(`WITH decisions AS (
    SELECT e.id event,f.revision,entry.value item,
      row_number() OVER(PARTITION BY json_extract(entry.value,'$.id') ORDER BY e.id DESC) n
    FROM events e JOIN json_each(e.data,'$.after') entry
      LEFT JOIN floor_changes f ON f.show_id=? AND f.actor=e.actor AND f.revision=json_extract(e.data,'$.revision')
    WHERE e.action='floor.temporary' AND e.target=?
  )
  SELECT t.id,t.code,t.zone,t.capacity,t.custom_price price,d.event,d.revision,
    (SELECT max(revision) FROM floor_changes WHERE show_id=t.show_id) current
  FROM tables t JOIN floor_operational_units u ON u.table_id=t.id
    JOIN decisions d ON d.n=1 AND d.revision IS NOT NULL AND json_extract(d.item,'$.id')=t.id
  WHERE t.show_id=? AND t.status=? AND t.booking_id IS ? AND t.parent_id IS NULL
    AND t.configured=1 AND t.capacity>0 AND t.custom_price>0
    AND t.physical=0 AND t.override=1 AND t.scope='operational' AND u.kind='temporary' AND u.retired=0 AND u.members='[]'
    AND json_extract(d.item,'$.zone')=t.zone AND json_extract(d.item,'$.code')=t.code
    AND json_extract(d.item,'$.price')=t.custom_price AND json_extract(d.item,'$.seats')=t.capacity
    AND json_extract(d.item,'$.status')='available'
    AND NOT EXISTS(SELECT 1 FROM tables x WHERE x.parent_id=t.id OR
      (x.show_id=t.show_id AND x.id<>t.id AND trim(x.code)=trim(t.code) COLLATE NOCASE))
    AND NOT EXISTS(SELECT 1 FROM floor_positions WHERE table_id=t.id AND assignment IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM floor_seats WHERE table_id=t.id)
    AND NOT EXISTS(SELECT 1 FROM floor_table_claims WHERE table_id=t.id)
    AND NOT EXISTS(SELECT 1 FROM floor_contract_claims WHERE table_id=t.id AND booking_id IS NOT ?)
  ORDER BY t.zone,t.code,t.id`).all(show,String(show),show,owner===null?'available':'booked',owner,owner);
  return rows.flatMap(row=>{
    const {id,code,zone,price,capacity,event,revision,current}=row;
    if(typeof code!=='string'||!code.trim()||typeof zone!=='string'||!Object.hasOwn(zones,zone)||
      ![id,price,capacity,event,revision,current].every(Number.isSafeInteger))return [];
    const choice:Choice={id:Number(id),code,zone:zone as Zone,capacity:Number(capacity),price:Number(price),
      version:digest([show,performance,row])};
    return [{choice,revision:Number(current),event}];
  });
}

export function temporaryChoices(show:number):Choice[]{
  return inventory(show,null).map(record=>record.choice);
}

const same=(saved:Choice,choice:Choice)=>saved&&Object.keys(saved).length===6&&
  saved.id===choice.id&&saved.code===choice.code&&saved.zone===choice.zone&&saved.capacity===choice.capacity&&
  saved.price===choice.price&&saved.version===choice.version;

function authority(user:Actor,show:number){
  assertStaffAvailable(user);
  assertShow(user,'bookings:manage',show);
}

// An existing all-paid allocation is the source of the rate and headcount.
// The selected unit supplies neither additional sale capacity nor guest IDs.
function evidence(user:Actor,show:number,id:number,choice:Choice){
  authority(user,show);
  const store=db();
  const b=store.prepare(`SELECT ref,source,guests,status,payment,balance,details FROM bookings
    WHERE id=? AND show_id=? AND zone=? AND archived=0 AND imported=0 AND source IN ('admin','corporate-direct')
      AND status IN ('pending_payment','confirmed') AND payment IN ('pending_payment','deposit_paid','fully_paid')`)
    .get(id,show,choice.zone);
  expectInput(b&&Number.isSafeInteger(b.guests)&&Number(b.guests)>0&&Number(b.guests)<=choice.capacity&&choice.price,stale,409);
  const guests=Number(b.guests),ref=String(b.ref),standard=b.source==='admin';
  assertBookingEditor(user,ref,id);
  const details=JSON.parse(String(b.details));
  expectInput(details.bookingOrigin==='admin_staff'&&details.createdByStaffId===user.id&&same(details.checkoutTable,choice)&&
    details.pricingProvenance?.authorizedByStaffId===user.id&&details.pricingProvenance.source==='temporary-table'&&
    Math.round(details.pricingProvenance.agreedPricePerPerson*100)===choice.price,stale,409);
  const claims=standard?staffSaleClaims(show,id):directCancellationClaims(show,id);
  const direct='state' in claims?claims:null;
  if(direct)expectInput(direct.b.revision===1&&direct.b.command==='create'&&direct.b.editor===user.id,stale,409);
  const sale='proof' in claims?claims.proof:undefined;
  const distribution=direct?direct.state.distribution:sale&&'distribution' in sale?sale.distribution:undefined;
  const a=distribution?.allocations[0],rate=distribution?.rates[0];
  const selected=distribution?.staffPrice;
  expectInput(distribution&&selected?.source==='temporary-table'&&selected.price===choice.price&&
    selected.key===choice.id+'.'+choice.version&&selected.table&&same(selected.table,choice)&&
    distribution.allocations.length===1&&a?.zoneId===choice.zone&&
    a.paidPax===guests&&a.complimentaryPax===0&&distribution.rates.length===1&&rate?.zoneId===choice.zone&&
    rate.pricePerPerson===choice.price/100&&Number.isSafeInteger(choice.price*guests)&&
    Math.round(distribution.pricing.seatingSubtotal*100)===choice.price*guests&&
    distribution.seating.length===1&&distribution.seating[0].zoneId===choice.zone&&distribution.seating[0].pax===guests,stale,409);
  if(standard||!b.balance)verifyTicketBooking(ref,show);
  else expectInput(!store.prepare('SELECT 1 FROM tickets WHERE booking_id=?').get(id),stale,409);
  expectInput(!store.prepare("SELECT 1 FROM events WHERE target=? AND action='ticket.admitted'").get(ref)&&
    !store.prepare("SELECT 1 FROM tickets WHERE booking_id=? AND status<>'valid'").get(id),stale,409);
  return {standard,ref,guests,owned:claims.owned,contractRevision:direct?.b.revision,
    agreement:direct?direct.b.agreement:'staff-sale:'+sale!.version,proof:digest([b,direct?.b.proof,sale?.version])};
}

// Creation only. This deliberately grants no general table-management access,
// no ability to move an existing claim and no endpoint for a standalone write.
export function assignCheckoutTable(user:Actor,show:number,booking:number,choice:Choice){
  const store=db();
  expectInput(store.isTransaction&&choice&&Number.isSafeInteger(booking),stale,409);
  authority(user,show);
  const input=inventory(show,null).find(r=>r.choice.id===choice.id);
  expectInput(input&&same(choice,input.choice),stale,409);
  const saved=evidence(user,show,booking,choice);
  const performance=corporateShow(user,show,booking,true);
  const section=performance.sections.find(z=>z.zone===choice.zone);
  expectInput(performance.direct&&section&&section.operational>=saved.guests&&!saved.owned.length&&
    !store.prepare(`SELECT 1 FROM events e JOIN json_each(e.data,'$.bookings') j
      WHERE e.action='floor.saved' AND json_extract(j.value,'$.id')=?`).get(booking),stale,409);
  const key=randomUUID(),revision=input.revision+1;
  authority(user,show);
  const result=store.prepare(`UPDATE tables SET status='booked',booking_id=?
    WHERE id=? AND show_id=? AND zone=? AND code=? AND capacity=? AND custom_price=? AND configured=1
      AND physical=0 AND override=1 AND scope='operational' AND parent_id IS NULL AND status='available' AND booking_id IS NULL`)
    .run(booking,choice.id,show,choice.zone,choice.code,choice.capacity,choice.price);
  expectInput(result.changes===1,stale,409);
  store.prepare('INSERT INTO floor_changes(key,show_id,revision,actor,digest) VALUES(?,?,?,?,?)')
    .run(key,show,revision,user.id,digest([key,user.id,show,booking,saved.proof,choice]));
  store.prepare(`INSERT INTO floor_contract_claims(table_id,booking_id,show_id,agreement,zone,pax,code,revision)
    VALUES(?,?,?,?,?,?,?,?)`).run(choice.id,booking,show,saved.agreement,choice.zone,saved.guests,choice.code,revision);
  audit(user.id,'floor.saved',String(show),{revision,zone:choice.zone,contractRevision:saved.contractRevision,
    staffSale:saved.standard,checkoutTable:choice,bookings:[{id:booking,table:choice.id,code:choice.code,guests:saved.guests,
      released:false,sources:[],targets:[choice.id]}]});
  const after=evidence(user,show,booking,choice);
  const unit=inventory(show,booking).find(r=>r.choice.id===choice.id);
  expectInput(after.proof===saved.proof&&after.owned.length===1&&after.owned[0].table_id===choice.id&&
    after.owned[0].revision===revision&&unit?.revision===revision&&unit.event===input.event&&
    same({...unit.choice,version:choice.version},choice),stale,409);
}
