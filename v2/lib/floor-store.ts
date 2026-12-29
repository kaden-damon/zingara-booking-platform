import {createHash,randomUUID} from 'node:crypto';
import {comparePhysicalTableCodes, getPhysicalTableDefinition, getTableBookingMaximum, physicalTableDefinitions, isLegacyPlaceholderTableCode} from '@/lib/physicalTables';
import {isValidCapacityMergedParent,resolveZoneCapacityState,type CapacityTable} from '@/lib/capacityModel';
import {getInternalShowBookingDecision,isInternalShowApprovalReasonValid,normalizeInternalShowApprovalReason} from '@/lib/internalShowBookingPolicy';
import {getConfiguredZoneMaxSeats,getConfiguredZoneMaxTables,getEnabledSeatingZones} from '@/lib/zingaraDemo';
import {canEditFloorCapacitySession,getSeatingBookingLimit} from '@/lib/seatingBookingLimits';
import {canStaff,operationalProfile,staffShow} from './staff';
import {verifyComplimentary} from './comp-proof';
import {settings,today} from './availability';
import {zones, type Actor, type Zone} from './common';
import {db, atomic, audit} from './db';
import {bookingGuestSql} from './register-edits';
import {assertBookingEditor,type requiredHolder} from './booking-locks';
import {expectInput} from './access';
import {attendee,minimumForSet,contractSetProblem,chairProblem,tableSetProblem,zoneCandidates,type Seat,type FloorOperation,type InventoryTemplate} from './floor-model';
import {applyTableSet,readSetEvidence,readMinimumAgreements,type SetCommand} from './floor-set';
import {validShape,type Shape} from './floor-geometry';
import {contractPlan,staffSaleClaims,contractClaims,directCancellationClaims} from './floor-contract';
import {canRelease,seatFits,assignmentProblem,center,different,rings,editOf,placementError,type LayoutRef,type Plan,type Unit,type Command,type Edit,type Party} from './floor-model';

export class FloorError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function canConfigureFloor(staff:Actor,venue:string){
  if(staff.role==='owner')return staff.id==='owner';
  return canStaff(staff,'tables:manage',venue)&&canEditFloorCapacitySession({staffProfileId:operationalProfile(staff,venue)});
}

export function requireFloorAccess(staff: Actor,show:number) {
  if(staff.role==='owner')return;
  if (!canStaff(staff,'tables:manage') || (Number.isSafeInteger(show) && !staffShow(staff,'tables:manage',show))) throw new FloorError('Floor access is restricted.',403);
}

let installed=false;
export function installFloor() {
  if(installed)return;
  const store=db();
  store.exec(`
    CREATE TABLE IF NOT EXISTS floor_changes(
      key TEXT PRIMARY KEY, show_id INTEGER NOT NULL REFERENCES shows, revision INTEGER NOT NULL,
      actor TEXT NOT NULL, digest TEXT NOT NULL, UNIQUE(show_id,revision)
    );
    CREATE TABLE IF NOT EXISTS floor_operational_units(
      table_id INTEGER PRIMARY KEY REFERENCES tables, kind TEXT NOT NULL CHECK(kind IN ('temporary','merged')),
      members TEXT NOT NULL CHECK(json_valid(members)), retired INTEGER NOT NULL DEFAULT 0 CHECK(retired IN (0,1))
    );
    CREATE TABLE IF NOT EXISTS floor_positions(
      table_id INTEGER PRIMARY KEY REFERENCES tables, x INTEGER NOT NULL, y INTEGER NOT NULL,
      r INTEGER NOT NULL, note TEXT NOT NULL, assignment INTEGER UNIQUE REFERENCES bookings
    );
    CREATE TABLE IF NOT EXISTS floor_layouts(
      id TEXT NOT NULL, revision INTEGER NOT NULL, venue TEXT NOT NULL, name TEXT NOT NULL,
      geometry TEXT NOT NULL CHECK(json_valid(geometry)), actor TEXT NOT NULL,
      operation TEXT NOT NULL UNIQUE, digest TEXT NOT NULL, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id,revision)
    );
    CREATE INDEX IF NOT EXISTS floor_layout_venue ON floor_layouts(venue,id,revision);
    CREATE INDEX IF NOT EXISTS floor_claims ON tables(booking_id) WHERE booking_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS floor_seats(
      booking_id INTEGER NOT NULL REFERENCES bookings, show_id INTEGER NOT NULL REFERENCES shows,
      table_id INTEGER NOT NULL REFERENCES tables, guest INTEGER NOT NULL CHECK(guest>0),
      slot INTEGER NOT NULL CHECK(slot>0), PRIMARY KEY(booking_id,guest), UNIQUE(table_id,slot)
    );
    CREATE INDEX IF NOT EXISTS floor_seats_show ON floor_seats(show_id,booking_id,guest);
    CREATE TABLE IF NOT EXISTS floor_seat_notes(
      booking_id INTEGER NOT NULL,guest INTEGER NOT NULL,note TEXT NOT NULL CHECK(length(note)>0 AND length(note)<=1000),
      PRIMARY KEY(booking_id,guest),FOREIGN KEY(booking_id,guest) REFERENCES floor_seats(booking_id,guest) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS floor_contract_claims(
      table_id INTEGER PRIMARY KEY REFERENCES tables,booking_id INTEGER NOT NULL REFERENCES bookings,
      show_id INTEGER NOT NULL REFERENCES shows,agreement TEXT NOT NULL,zone TEXT NOT NULL,
      pax INTEGER NOT NULL CHECK(pax>0),code TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0)
    );
    CREATE INDEX IF NOT EXISTS floor_contract_booking ON floor_contract_claims(booking_id,table_id);
    CREATE TABLE IF NOT EXISTS floor_table_claims(
      table_id INTEGER PRIMARY KEY REFERENCES tables,booking_id INTEGER NOT NULL REFERENCES bookings,
      show_id INTEGER NOT NULL REFERENCES shows,zone TEXT NOT NULL,code TEXT NOT NULL,revision INTEGER NOT NULL,
      FOREIGN KEY(show_id,revision) REFERENCES floor_changes(show_id,revision)
    );
    CREATE INDEX IF NOT EXISTS floor_table_booking ON floor_table_claims(booking_id,table_id);
    CREATE INDEX IF NOT EXISTS floor_table_show ON floor_table_claims(show_id,booking_id);
    CREATE TABLE IF NOT EXISTS floor_shapes(
      table_id INTEGER PRIMARY KEY REFERENCES tables, kind TEXT NOT NULL CHECK(kind IN ('round','rectangular','booth')),
      width INTEGER NOT NULL CHECK(width>=24 AND width<=1030),height INTEGER NOT NULL CHECK(height>=20 AND height<=890),
      CHECK(kind<>'round' OR width=height)
    );
    CREATE TABLE IF NOT EXISTS floor_configurations(
      id INTEGER PRIMARY KEY, show_id INTEGER NOT NULL REFERENCES shows, revision INTEGER NOT NULL,
      table_id INTEGER NOT NULL REFERENCES tables, venue TEXT NOT NULL, zone TEXT NOT NULL, code TEXT NOT NULL,
      capacity INTEGER NOT NULL CHECK(capacity>=0), state TEXT NOT NULL CHECK(state IN ('available','disabled','hidden')),
      published INTEGER NOT NULL CHECK(published IN (0,1)), adopted INTEGER REFERENCES floor_configurations,
      actor TEXT NOT NULL, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(show_id,revision),
      CHECK(capacity>0 OR state<>'available'), CHECK(adopted IS NULL OR published=0)
    );
    CREATE INDEX IF NOT EXISTS floor_configuration_table ON floor_configurations(table_id,id);
    CREATE INDEX IF NOT EXISTS floor_configuration_venue ON floor_configurations(venue,zone,code,id) WHERE published=1;
    CREATE TRIGGER IF NOT EXISTS floor_configuration_no_update BEFORE UPDATE ON floor_configurations
      BEGIN SELECT RAISE(ABORT,'Inventory versions cannot be changed'); END;
    CREATE TRIGGER IF NOT EXISTS floor_configuration_no_delete BEFORE DELETE ON floor_configurations
      BEGIN SELECT RAISE(ABORT,'Inventory versions cannot be deleted'); END;
    CREATE TRIGGER IF NOT EXISTS floor_layout_no_update BEFORE UPDATE ON floor_layouts
      BEGIN SELECT RAISE(ABORT,'Layout revisions cannot be changed'); END;
    CREATE TRIGGER IF NOT EXISTS floor_layout_no_delete BEFORE DELETE ON floor_layouts
      BEGIN SELECT RAISE(ABORT,'Layout revisions cannot be deleted'); END;
  `);
  installed=!store.isTransaction;
}

type Row = {
  setOwner:number|null;
  id: number; zone: Zone; code: string; capacity: number | null; status: string;
  configured: number; physical: number; override: number; parent_id: number | null; scope: string;
  booking_id: number | null; assignment: number | null; custom_price:number|null;
  kind: 'temporary'|'merged'|null; members:string|null;
  x: number | null; y: number | null; r: number | null; note: string | null;
  shape: Shape['kind']|null; width:number|null; height:number|null;
};

function bounded(row:Row){
  const def=getPhysicalTableDefinition(row.zone,row.code);
  return !!def && !!row.configured && !!row.capacity && row.capacity>=def.minimumCapacity && row.capacity<=def.maximumCapacity;
}

const positions = new Map<string,{x:number; y:number; r:number}>();
for (const zone of Object.keys(zones)) {
  const catalogue = physicalTableDefinitions.filter(t=> t.zoneId === zone);
  for (const [i,table] of catalogue.entries()) {
    if (zone === 'royal-balcony') {
      positions.set(table.code,{x:946,y:[173,265,625,717][i],r:0});
      continue;
    }
    const inner = zone === 'golden-circle';
    const ring = inner ? (i < 13 ? 1 : 0) : (zone === 'middle-ring' ? 2 : 3);
    const count = inner ? (ring === 1 ? 13 : 10) : catalogue.length;
    const n = i-(ring === 0 ? 13 : 0);
    const half = Math.ceil(count/2);
    const lower = n >= half;
    const gap = Math.asin(59/rings[ring]);
    const angle = gap + (Math.PI-2*gap)*(n % half)/((lower ? count-half : half)-1) + (lower ? 0 : Math.PI);
    positions.set(table.code,{
      x:Math.round(center + Math.cos(angle)*rings[ring]),
      y:Math.round(center + Math.sin(angle)*rings[ring]),
      r:Math.round(angle*180/Math.PI+90)%360
    });
  }
}

export function referencePosition(code:string) {
  return positions.get(code);
}

export function floorVenue(show:number) {
  const performance=db().prepare('SELECT venue,status FROM shows WHERE id=?').get(show);
  if(!performance || ['archived','venue_closure'].includes(String(performance.status)))throw new FloorError('Show unavailable.',404);
  return String(performance.venue);
}

// This only authorises a price decision. Floor and booking access, the
// active editor, current venue and stock checks are still required.
export function zonePricingAccess(staff:Actor,venue:string){
  const profile=operationalProfile(staff,venue);
  return {profile,allowed:!!profile||canStaff(staff,'bookings:reconcile',venue)};
}

export function requireLayoutVersion(show:number,layout:LayoutRef) {
  if(!layout || typeof layout.id!=='string' || !Number.isSafeInteger(layout.revision))
    throw new FloorError('Choose a saved layout.');
  const venue=floorVenue(show);
  if(layout.id==='reference' && layout.revision===1)return;
  const stored=db().prepare('SELECT max(revision) revision FROM floor_layouts WHERE id=? AND venue=?')
    .get(layout.id,venue);
  if(!stored?.revision || stored.revision!==layout.revision)
    throw new FloorError('The layout changed. Refresh layouts and review the latest version.',409);
}

function snapshot(show: number,staff:Actor,ownParty?:number,specialMove=false): Plan {
  const canSeat=ownParty!==undefined||staffShow(staff,'bookings:manage',show);
  const store = db();
  const performance = store.prepare('SELECT status, buyout, date, venue FROM shows WHERE id=?').get(show);
  if (!performance) throw new FloorError('Show unavailable.',404);
  const revision = Number(store.prepare('SELECT max(revision) AS n FROM floor_changes WHERE show_id=?').get(show)?.n ?? 0);
  const rows = store.prepare(`
    SELECT t.*,p.x,p.y,p.r,p.note,p.assignment,u.kind,u.members,s.kind shape,s.width,s.height,c.booking_id setOwner FROM tables t
    LEFT JOIN floor_positions p ON p.table_id=t.id LEFT JOIN floor_operational_units u ON u.table_id=t.id
    LEFT JOIN floor_table_claims c ON c.table_id=t.id
    LEFT JOIN floor_shapes s ON s.table_id=t.id
    WHERE t.show_id=? AND coalesce(u.retired,0)=0
  `).all(show) as unknown as Row[];
  rows.sort((a,b)=>comparePhysicalTableCodes(a.code,b.code));
  const policy=getInternalShowBookingDecision({status:String(performance.status),hasActiveBuyout:!!performance.buyout});
  // Only an authorised single-booking move can carry or release that party's
  // table on a special performance. Studio itself remains protected.
  const singleMove=specialMove&&ownParty!==undefined&&store.isTransaction&&performance.status==='special_event';
  const assignable = !performance.buyout && String(performance.date)>=today() && policy.allowed &&
    (!policy.requiresManagementApproval||singleMove);
  const claims=new Map<number,string[]>();
  for(const row of rows)if(row.booking_id!==null){
    const codes=claims.get(row.booking_id)??[];
    codes.push(row.code);
    claims.set(row.booking_id,codes);
  }
  const bookings = store.prepare(`
    SELECT b.id,b.ref,b.guests,b.zone,b.status,b.entitlements,b.imported,b.source,b.payment,b.total,b.paid,b.balance,b.details,
      json_type(b.details,'$.staffSale') IS NOT NULL saleEvidence,
      ${bookingGuestSql()} AS name,CASE WHEN b.source='admin' AND b.imported=0 AND b.status='confirmed'
        AND b.paid>0 AND b.discount=0 AND b.gratuity=0 AND json_extract(b.details,'$.paymentPolicy')='standard'
        AND json_type(b.details,'$.staffSale')='object' AND json_extract(b.details,'$.staffSale.staffPrice') IS NULL
        AND json_extract(b.details,'$.valueAllocation') IS NULL THEN 1
        WHEN b.source='online' AND b.imported=0 AND b.status='confirmed' AND b.entitlements='[]'
        AND b.paid>0 AND b.discount=0 AND b.gratuity=0 AND json_extract(b.details,'$.paymentPolicy')='standard'
        AND json_extract(b.details,'$.guestAmendment') IS NULL AND json_extract(b.details,'$.valueAllocation') IS NULL
        AND json_extract(b.details,'$.guestAllocations') IS NULL THEN 1 ELSE 0 END zoneReview
    FROM bookings b JOIN customers c ON c.id=b.customer_id
    WHERE b.show_id=? AND b.archived=0 AND b.status IN ('confirmed','checked_in','pending_payment','new')
    ORDER BY b.imported,b.created DESC,b.id
  `).all(show).map(row=>({id:Number(row.id),ref:String(row.ref),name:String(row.name),
    partySize:Number(row.guests),status:String(row.status),native:!row.imported,corporate:!row.imported&&row.source==='corporate-direct',
    staffSale:!row.imported&&(!!row.saleEvidence||row.source==='admin'&&(row.payment!=='comp_vip'||row.entitlements!=='[]')),
    version:createHash('sha256').update(JSON.stringify(row)).digest('hex'),zoneReview:!!row.zoneReview,
    zoneId:String(row.zone??'') as Zone,zoneEntitlements:JSON.parse(String(row.entitlements))}));
  const inventory: Plan['inventory'] = [];
  const units: Unit[] = [];
  const byId = new Map(rows.map(t=>[t.id,t]));
  const parents = new Set(rows.map(t=>t.parent_id));
  const canConfigure=ownParty===undefined&&canConfigureFloor(staff,String(performance.venue));
  const templates=new Map<string,InventoryTemplate>();
  const configurations=new Map<number,InventoryTemplate>();
  for(const r of store.prepare(`SELECT id,show_id,table_id,zone,code,capacity,state,published FROM floor_configurations
      WHERE show_id=? OR (venue=? AND published=1 AND ?=1) ORDER BY id`).all(show,performance.venue,Number(canConfigure))){
    const version={version:Number(r.id),capacity:Number(r.capacity),state:r.state as InventoryTemplate['state']};
    if(r.published)templates.set(r.zone+'/'+r.code,version);
    if(r.show_id===show)configurations.set(Number(r.table_id),version);
  }

  // Recheck the same active entitlements as guest booking. A merged parent is never extra stock.
  const config = settings();
  // A reversed child link alone cannot prove the original member list. Incomplete
  // imports stay visible outside the plan and never masquerade as extra stock.
  // Code-only joins can turn an old or ambiguous unit into a different table.
  const labels=new Map<string,number>();
  const key=(t:Row)=>t.code.trim().toLowerCase();
  for(const t of rows)labels.set(key(t),(labels.get(key(t))??0)+1);
  const unique=(t:Row)=>labels.get(key(t))===1&&t.code===t.code.trim();
  // The later drawing uses GC400–405 at the six GC401–406 positions.
  // Translate only the drawing key for a complete, unambiguous set. Never
  // borrow the capacity, identity, claim or venue template of its neighbour.
  const golden=new Set(rows.filter(t=>t.physical&&t.zone==='golden-circle'&&unique(t)).map(t=>t.code));
  const alternate=['400','401','402','403','404','405'].every(code=>golden.has(code))&&
    !rows.some(t=>t.physical&&t.zone==='golden-circle'&&key(t)==='406');
  const minimum=(t:Row)=>t.zone==='royal-booths'?
    getSeatingBookingLimit(config,String(performance.venue),t.zone).minGuests:
    getPhysicalTableDefinition(t.zone,t.code)!.minimumCapacity;
  const temporary = (t:Row)=>unique(t)&&!t.physical && !!t.override && t.scope==='operational' && !t.parent_id &&
    !parents.has(t.id) && t.kind!=='merged' && !t.code.includes('+') && !t.code.startsWith('Unmapped ');
  const capacityTables = new Map<string,CapacityTable>();
  for(const t of rows)capacityTables.set(String(t.id),{
    id:String(t.id),showId:String(show),zoneId:t.zone,availabilityScope:t.scope,
    isOverride:!!t.override,physicalTable:!!t.physical,status:t.status,seatCapacity:t.capacity,
    capacityConfigured:!!t.configured,bookingReference:t.booking_id?String(t.booking_id):null,
    mergedInto:t.parent_id?String(t.parent_id):null,
    mergedFrom:t.kind==='merged'?(JSON.parse(t.members!) as number[]).map(String):
      !t.physical && !temporary(t)?['unknown']:[]
  });
  const areas:Plan['areas']=[];
  const allowed = new Set<Zone>();
  for(const zone of getEnabledSeatingZones(config)){
    if(!Object.hasOwn(zones,zone.id))continue;
    const state=resolveZoneCapacityState({baseCapacity:getConfiguredZoneMaxSeats(config,zone),bookings,
      showId:String(show),tables:[...capacityTables.values()],zoneId:zone.id});
    const id=zone.id as Zone;
    if(!state.overOperationalCapacity)allowed.add(id);
    areas.push({zone:id,base:state.baseCapacity,active:state.activeEntitlementPax,temporary:state.temporaryCapacity,
      maxTables:getConfiguredZoneMaxTables(config,zone),reserved:state.reservedTableCapacity,unconfigured:state.capacityRequiredCount});
  }
  const movable=new Map<number,Party>();
  const parties:Party[] = bookings.map(row=>{
    const allocations = row.zoneEntitlements;
    const oneZone = Array.isArray(allocations) && (!allocations.length ||
      (allocations.length===1 && allocations[0]?.zoneId===row.zoneId && allocations[0]?.pax===row.partySize));
    const active=assignable && row.native && !row.corporate && !row.staffSale && row.status==='confirmed' && oneZone && allowed.has(row.zoneId);
    const party = {
      id:Number(row.id),ref:String(row.ref),name:String(row.name),guests:row.partySize,
      zone:row.zoneId,eligible:active && !claims.has(row.id),claims:claims.get(row.id)??[]
    } satisfies Party;
    if(active && party.claims.length===1)movable.set(row.id,party);
    return party;
  });

  for (const row of rows) {
    if(!unique(row)||row.setOwner!==null&&row.setOwner!==row.booking_id){
      inventory.push({code:row.code,zone:row.zone,status:'review'});
      continue;
    }
    if (!row.physical && !row.override && (isLegacyPlaceholderTableCode(row.zone,row.code) || !Object.hasOwn(zones,row.zone))) continue;
    const def = getPhysicalTableDefinition(row.zone,row.code);
    const referenceCode=alternate&&row.zone==='golden-circle'&&row.physical&&/^40[0-5]$/.test(row.code)?
      String(Number(row.code)+1):undefined;
    const pos = positions.get(referenceCode??row.code);
    const capacity = row.configured ? row.capacity ?? 0 : 0;
    if (!def && referenceCode && pos && !parents.has(row.id)){
      // The release master has no physical GC400 maximum. Show the actual
      // saved stock and claim without advertising it to any allocator.
      units.push({id:row.id,zone:row.zone,code:row.code,referenceCode,x:row.x??pos.x,y:row.y??pos.y,r:row.r??pos.r,
        ...(row.shape?{shape:{kind:row.shape,width:row.width!,height:row.height!}}:{}),
        note:row.note??'',capacity,min:0,max:0,status:row.parent_id?'merged':row.booking_id?'booked':'review',
        parent:row.parent_id,locked:row.booking_id??byId.get(row.parent_id??-1)?.booking_id??null,assignment:null});
      continue;
    }
    if (!def || !pos || !row.physical || parents.has(row.id)) {
      const members=row.kind==='merged'?JSON.parse(row.members!) as number[]:[];
      const children=rows.filter(t=>t.parent_id===row.id);
      const merged=row.kind==='merged' && children.length===members.length &&
        isValidCapacityMergedParent(capacityTables.get(String(row.id))!,capacityTables) &&
        children.every(t=>unique(t) && !t.assignment && !t.override && !parents.has(t.id) && positions.has(t.code) &&
          bounded(t)) && row.code===children.map(t=>t.code).join('+');
      if((!merged && !temporary(row)) || !Object.hasOwn(zones,row.zone) || row.assignment!==null && row.booking_id!==row.assignment){
        inventory.push({code:row.code,zone:row.zone,status:row.status});
        continue;
      }
      const local = row.assignment;
      const party=local!==null?movable.get(local):undefined;
      if(party && party.zone===row.zone && row.status==='booked' && capacity>0)party.source=row.id;
      const min=merged ? children.reduce((n,t)=>n+minimum(t),0):1;
      units.push({id:row.id,zone:row.zone,code:row.code,x:0,y:0,r:0,kind:merged?'merged':'temporary',
        members,price:row.custom_price,note:row.note??'',capacity,min,max:capacity>0?capacity:0,
        status:row.status,parent:null,locked:local?null:row.booking_id,assignment:local});
      continue;
    }
    const max = getTableBookingMaximum({zoneId:row.zone,tableNumber:row.code,physicalTable:true,
      seatCapacity:capacity,capacityConfigured:Boolean(row.configured),isOverride:Boolean(row.override)});
    const usable = bounded(row) && !row.override && (row.assignment===null || row.assignment===row.booking_id);
    const parent = row.parent_id ? byId.get(row.parent_id) : undefined;
    const local = row.assignment === row.booking_id ? row.assignment : null;
    const party=local!==null?movable.get(local):undefined;
    if(party && party.zone===row.zone && row.status==='booked' && !row.parent_id && usable)party.source=row.id;
    const last=configurations.get(row.id), template=templates.get(row.zone+'/'+row.code);
    const hidden=last?.state==='hidden';
    const area=areas.find(a=>a.zone===row.zone);
    const direct=canConfigure&&area&&assignable&&!row.override&&!row.parent_id&&row.booking_id===null&&row.assignment===null&&
      ['available','disabled'].includes(row.status);
    const control=direct?{minimum:def.minimumCapacity,maximum:def.maximumCapacity,
      state:hidden?'hidden' as const:row.status==='disabled'?'disabled' as const:'available' as const,
      version:last?.version??0,template,
      snapshot:createHash('sha256').update(JSON.stringify([performance,area.base,area.maxTables,row,last,template])).digest('hex')}:undefined;
    units.push({
      id:row.id,zone:row.zone,code:row.code,x:row.x??pos.x,y:row.y??pos.y,r:row.r??pos.r,
      ...(referenceCode?{referenceCode}:{}),...(hidden?{hidden:true}:{}),...(control?{configuration:control}:{}),
      ...(row.shape?{shape:{kind:row.shape,width:row.width!,height:row.height!}}:{}),
      note:row.note??'',capacity,min:minimum(row),max:usable ? max : 0,
      status:row.parent_id ? 'merged' : hidden?'hidden':!capacity ? 'unconfigured' : row.status,
      parent:row.parent_id,locked:local ? null : row.booking_id ?? parent?.booking_id ?? null,
      assignment:local
    });
  }
  if(canSeat&&ownParty===undefined&&parties.length){
    const releases=store.prepare(`SELECT booking FROM (
      SELECT json_extract(x.value,'$.id') booking,json_extract(x.value,'$.released') released,
        row_number() OVER (PARTITION BY json_extract(x.value,'$.id') ORDER BY e.id DESC) n
      FROM events e JOIN json_each(e.data,'$.bookings') x WHERE e.target=? AND e.action='floor.saved'
    ) WHERE n=1 AND released=1`).all(String(show));
    const ids=new Set(releases.map(r=>Number(r.booking)));
    for(const p of parties)if(!p.claims?.length&&ids.has(p.id))p.released=true;
  }
  if(canSeat&&ownParty===undefined&&store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='guest_ticket_names'").get()){
    const indexed=new Map(parties.map(p=>[p.id,p]));
    // Rank all live tickets before filtering. Deliberately named ticket 3
    // remains guest 3 even when the first two labels are absent or defaults.
    for(const row of store.prepare(`WITH live AS (
        SELECT t.id,b.ref,t.booking_id,row_number() OVER(PARTITION BY b.id ORDER BY t.id) guest
        FROM bookings b JOIN tickets t ON t.booking_id=b.id
        WHERE b.show_id=? AND b.imported=0 AND b.archived=0 AND t.status IN ('valid','checked_in'))
      SELECT l.booking_id,l.guest,n.name FROM live l JOIN guest_ticket_names n ON n.id=l.id
      WHERE n.name<>'' AND EXISTS(SELECT 1 FROM events e WHERE e.action='ticket.name-edited'
        AND e.target=l.ref AND json_extract(e.data,'$.id')=l.id)`).all(show)){
      const p=indexed.get(Number(row.booking_id)),name=attendee(row.name);
      if(p&&name&&Number(row.guest)<=p.guests)(p.names??={})[Number(row.guest)]=name;
    }
  }
  if(canSeat&&claims.size)readMinimumAgreements(show,parties,units);
  const canApprove=canSeat&&ownParty===undefined&&operationalProfile(staff,String(performance.venue));
  if(assignable&&canSeat){
    const stored=new Map<number,Seat[]>(),unsafe=new Set<number>();
    const alternateZones=new Map<string,boolean>();
    const manual=readSetEvidence(show);
    for(const row of rows)if(row.setOwner!==null&&row.setOwner!==row.booking_id){
      unsafe.add(row.setOwner);
      if(row.booking_id!==null)unsafe.add(row.booking_id);
    }
    const notes=new Map<number,Record<number,string>>();
    for(const s of store.prepare(`SELECT s.*,t.show_id current_show,t.booking_id owner,p.assignment,n.note
      FROM floor_seats s JOIN tables t ON t.id=s.table_id JOIN bookings b ON b.id=s.booking_id
      LEFT JOIN floor_positions p ON p.table_id=s.table_id
      LEFT JOIN floor_seat_notes n ON n.booking_id=s.booking_id AND n.guest=s.guest
      WHERE s.show_id=? OR t.show_id=? OR b.show_id=? ORDER BY s.booking_id,s.guest`).all(show,show,show)){
      const id=Number(s.booking_id);
      if(s.owner!==id||s.assignment!==null||s.current_show!==show||s.show_id!==show)unsafe.add(id);
      const list=stored.get(id)??[];
      list.push({guest:Number(s.guest),table:Number(s.table_id),slot:Number(s.slot)});
      stored.set(id,list);
      if(s.note&&ownParty===undefined){
        const entries=notes.get(id)??{};
        entries[Number(s.guest)]=String(s.note);notes.set(id,entries);
      }
    }
    for(const row of store.prepare(`SELECT b.id FROM bookings b WHERE b.show_id=? AND (
      EXISTS (SELECT 1 FROM tables t WHERE t.booking_id=b.id AND t.show_id<>b.show_id) OR
      EXISTS (SELECT 1 FROM tickets t WHERE t.booking_id=b.id AND t.status='checked_in') OR
      EXISTS (SELECT 1 FROM floor_positions p JOIN tables t ON p.table_id=t.id WHERE p.assignment=b.id
        AND (t.booking_id IS NOT b.id OR t.show_id<>b.show_id)))`).all(show))unsafe.add(Number(row.id));
    for(const [index,p] of parties.entries()){
      const booking=bookings[index], seats=stored.get(p.id)??[],set=manual.get(p.id);
      if(set&&(!set.valid||set.sources.length!==p.claims?.length||seats.length||p.source!==undefined))unsafe.add(p.id);
      if(unsafe.has(p.id)){p.eligible=false;delete p.source;continue;}
      if(!booking.native||booking.corporate||booking.staffSale||booking.status!=='confirmed'||!allowed.has(booking.zoneId)||
        !(p.eligible||p.source!==undefined||seats.length||set))continue;
      const entitlements=booking.zoneEntitlements;
      if(!Array.isArray(entitlements)||entitlements.length&&!(entitlements.length===1&&
        entitlements[0]?.zoneId===p.zone&&entitlements[0]?.pax===p.guests))continue;
      const sources=rows.filter(t=>t.booking_id===p.id).map(t=>t.id).sort((a,b)=>a-b);
      const version=createHash('sha256').update(JSON.stringify([booking.version,sources,seats,p.names,notes.get(p.id),set?.revision])).digest('hex');
      if(!seats.length){
        p.tableSet={sources,version};
        if(sources.length&&tableSetProblem(units,p,sources))delete p.tableSet;
        if(booking.zoneReview&&p.tableSet&&ownParty===undefined&&sources.every(id=>byId.get(id)?.custom_price===null)){
          const key=p.zone+'/'+p.guests;
          if(!alternateZones.has(key))alternateZones.set(key,zoneCandidates(units,p).size>0);
          if(alternateZones.get(key))p.zoneReview=true;
        }
        if(set)continue;
      }
      p.seating={sources,seats,version};
      if(seats.length&&(p.source!==undefined||chairProblem(units,p,seats)||
        sources.some(id=>!seats.some(s=>s.table===id))))delete p.seating;
      if(p.seating&&notes.has(p.id))p.chairNotes=notes.get(p.id);
    }
  }
  if(canSeat&&ownParty===undefined&&(assignable||performance.buyout&&String(performance.date)>=today()&&
    !['archived','venue_closure'].includes(String(performance.status)))){
    const canPrice=assignable&&bookings.some(b=>b.staffSale&&b.zoneReview)&&zonePricingAccess(staff,String(performance.venue)).allowed;
    for(const [i,party] of parties.entries())if(bookings[i].corporate||bookings[i].staffSale){
      const contract=contractPlan(show,party,units,allowed,!!performance.buyout,bookings[i].staffSale);
      if(contract)party.contract=contract;
      if(contract?.standard&&canPrice&&bookings[i].zoneReview)
        party.zoneReview=true;
    }
  }
  return {show,revision,units,...(canApprove?{canApproveMinimum:true as const}:{}),parties:ownParty!==undefined?parties.filter(p=>p.id===ownParty):canSeat?parties:[],inventory,canSeat,editable:assignable,areas};
}

export function readFloorInTransaction(staff:Actor,show:number) {
  requireFloorAccess(staff,show);
  if(!db().isTransaction)throw new FloorError('Open the booking transaction before reading the floor.',409);
  return snapshot(show,staff);
}

export function readFloor(staff: Actor, show: number) {
  requireFloorAccess(staff,show);
  installFloor();
  const store = db();
  store.exec('BEGIN');
  try {
    const result = snapshot(show,staff);
    store.exec('COMMIT');
    return result;
  } catch (error) {
    if (store.isTransaction) store.exec('ROLLBACK');
    throw error;
  }
}

function isValidEdit(edit: Edit) {
  return edit && Number.isSafeInteger(edit.id) && [edit.x,edit.y,edit.r].every(Number.isInteger) &&
    edit.r>=0 && edit.r<360 && typeof edit.note==='string' && edit.note.length<=1000 &&
    (edit.shape==null || validShape(edit.shape)) &&
    (edit.assignment===null || Number.isSafeInteger(edit.assignment)) &&
    (edit.release===undefined || Number.isSafeInteger(edit.release));
}

export function saveFloor(staff: Actor, request: Command, checkAccess?: () => void) {
  requireFloorAccess(staff,request?.show);
  installFloor();
  return atomic(()=>commitFloorInTransaction(staff,request),checkAccess);
}

// The caller owns the transaction and must recheck its own session and booking authority at commit.
export function commitFloorInTransaction(staff:Actor,request:Command,review?:{digest:string;snapshot:string}) {
  requireFloorAccess(staff,request?.show);
  return applyCommand(staff,request,review);
}

function applyCommand(staff:Actor,request:Command,review?:{digest:string;snapshot:string},ownParty?:number,specialMove=false) {
  const store=db();
  if(!store.isTransaction)throw new FloorError('Open the booking transaction before changing the floor.',409);
  if (!request || !Number.isSafeInteger(request.show) || !Number.isSafeInteger(request.revision) ||
    typeof request.key !== 'string' || !/^[0-9a-f-]{36}$/i.test(request.key) ||
    !Array.isArray(request.edits) || !request.edits.length || request.edits.length>physicalTableDefinitions.length ||
    !request.edits.every(isValidEdit) || new Set(request.edits.map(t=>t.id)).size!==request.edits.length) {
    throw new FloorError('Check the selected tables, notes and rotation.');
  }
  const {show,key,revision,edits} = request;
  const digest = review?.digest ?? createHash('sha256').update(JSON.stringify([staff.id,show,revision,edits,...(request.layout?[request.layout]:[])])).digest('hex');
  const existing = store.prepare('SELECT digest,revision FROM floor_changes WHERE key=?').get(key);
  if (existing && existing.digest!==digest) throw new FloorError('A different change used this save reference.',409);
  const plan = snapshot(show,staff,ownParty,specialMove);
  // A retry may acknowledge its own commit only while that revision is current.
  if (plan.revision!==(existing?.revision??revision)) throw new FloorError('The saved floor has changed. Review the latest version.',409);
  const byId = new Map(plan.units.map(t=>[t.id,t]));
  if(edits.some(e=>byId.get(e.id)?.shape&&e.shape===undefined))
    throw new FloorError('Review the current dimensions before saving this table.',409);
  if (existing) {
    if(edits.some(edit=>!byId.has(edit.id) || different(byId.get(edit.id)!,edit)))
      throw new FloorError('The saved seating has changed. Review the current booking.',409);
    return plan;
  }
  floorVenue(show);
  if(request.layout!==undefined)requireLayoutVersion(show,request.layout);
  if(!plan.canSeat && edits.some(e=>e.release!==undefined || e.assignment!==byId.get(e.id)?.assignment))
    throw new FloorError('Booking and table management access is required.',403);
  const issue=assignmentProblem(plan,edits);
  if(issue)throw new FloorError(issue,409);
  for(const edit of edits){
    if(edit.release===undefined&&edit.assignment===byId.get(edit.id)?.assignment)continue;
    const p=plan.parties.find(p=>p.id===(edit.release??edit.assignment));
    if(p&&ownParty===undefined)assertBookingEditor(staff,p.ref,p.id);
    if(store.prepare('SELECT 1 FROM floor_seats WHERE table_id=? OR booking_id=?').get(edit.id,edit.release??edit.assignment))
      throw new FloorError('Review individual chair assignments in Floor Studio.',409);
  }
  const before = [];
  const bookings:{id:number;table:number;from?:number;released?:boolean}[] = [];
  const released=new Map<number,number>();
  // Free the entire original claim and its unique Studio record before assigning a new table.
  // Both writes, all target checks and the event share a single rollback boundary.
  for(const {id,release} of edits) {
    if(release===undefined)continue;
    const freed=store.prepare(`UPDATE tables SET booking_id=NULL,status='available'
      WHERE id=? AND show_id=? AND booking_id=? AND status='booked'
      AND NOT EXISTS (SELECT 1 FROM tables WHERE booking_id=? AND id<>?)`).run(id,show,release,release,id);
    const unlinked=store.prepare('UPDATE floor_positions SET assignment=NULL WHERE table_id=? AND assignment=?').run(id,release);
    if(!freed.changes || !unlinked.changes)throw new FloorError('Review the complete table assignment.',409);
    released.set(release,id);
  }
  for (const edit of edits) {
    const unit = byId.get(edit.id);
    if (!unit) throw new FloorError('Table unavailable for this show.',409);
    before.push(editOf(unit));
    if (edit.assignment!==null && edit.assignment!==unit.assignment) {
      const id=edit.assignment;
      const result = store.prepare(`
        UPDATE tables SET booking_id=?, status='booked'
        WHERE id=? AND show_id=? AND booking_id IS NULL AND status='available'
        AND NOT EXISTS (SELECT 1 FROM tables WHERE booking_id=?)
      `).run(id,unit.id,show,id);
      if (!result.changes) throw new FloorError('This booking or table already has an assignment.',409);
      bookings.push({id,table:unit.id,from:released.get(id)});
      released.delete(id);
    }
    unit.x=edit.x; unit.y=edit.y; unit.r=edit.r; unit.note=edit.note;unit.shape=edit.shape;
  }
  for(const [id,table] of released)bookings.push({id,table,released:true});
  const put = store.prepare(`INSERT INTO floor_positions(table_id,x,y,r,note,assignment)
    VALUES(?,?,?,?,?,?) ON CONFLICT(table_id) DO UPDATE SET
    x=excluded.x,y=excluded.y,r=excluded.r,note=excluded.note,assignment=excluded.assignment`);
  for (const edit of edits) {
    const error = placementError(byId.get(edit.id)!,plan.units);
    if (error) throw new FloorError(error);
    put.run(edit.id,edit.x,edit.y,edit.r,edit.note,edit.assignment);
    if(edit.shape){
      const {kind,width,height}=edit.shape;
      store.prepare(`INSERT INTO floor_shapes(table_id,kind,width,height) VALUES(?,?,?,?)
        ON CONFLICT(table_id) DO UPDATE SET kind=excluded.kind,width=excluded.width,height=excluded.height`)
        .run(edit.id,kind,width,height);
    }else store.prepare('DELETE FROM floor_shapes WHERE table_id=?').run(edit.id);
  }
  store.prepare('INSERT INTO floor_changes(key,show_id,revision,actor,digest) VALUES(?,?,?,?,?)')
    .run(key,show,revision+1,staff.id,digest);
  const summarize = ({id,x,y,r,note,shape}:Edit)=>({id,x,y,r,shape,hasNote:!!note});
  audit(staff.id,'floor.saved',String(show),{revision:revision+1,before:before.map(summarize),after:edits.map(summarize),
    bookings:bookings.map(b=>({...b,code:byId.get(b.table)?.code,fromCode:b.from?byId.get(b.from)?.code:undefined})),
    reviewedPlan:review?.snapshot,layout:request.layout&&{id:request.layout.id,revision:request.layout.revision}});
  return snapshot(show,staff,ownParty,specialMove);
}

const seatingChanged='Review the complete table assignment in Floor Studio.';
type SeatCommand=Extract<FloorOperation,{action:'seats'}>;
const ordered=(seats:Seat[])=>seats.map(({guest,table,slot})=>({guest,table,slot})).sort((a,b)=>a.guest-b.guest);

// Read-only evidence for booking previews, including snapshots predating Studio.
// A verified whole-party set has no chair assignments. A legacy group of
// unrelated claims is never proof of a deliberate set.
export function chairEvidence(id:number,show:number,sources:number[]){
  const store=db();
  const installed=store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='floor_seats'").get();
  const seats=installed?store.prepare(`SELECT s.guest,s.table_id,s.slot,s.show_id,t.booking_id,t.status,t.capacity,
      t.show_id claim_show,t.zone,b.zone agreement,p.assignment,b.guests,t.configured,t.parent_id
    FROM floor_seats s JOIN bookings b ON b.id=s.booking_id JOIN tables t ON t.id=s.table_id
    LEFT JOIN floor_positions p ON p.table_id=s.table_id WHERE s.booking_id=? ORDER BY s.guest`).all(id):[];
  if(store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='floor_table_claims'").get()){
    const set=readSetEvidence(show,id).get(id);
    if(set)return set.valid&&!seats.length&&JSON.stringify(set.sources)===JSON.stringify([...sources].sort((a,b)=>a-b))?[]:null;
  }
  if(!seats.length)return sources.length<=1?[]:null;
  if(sources.some(key=>!seats.some(s=>s.table_id===key))||seats.some(s=>!sources.includes(Number(s.table_id))||
    s.show_id!==show||s.claim_show!==show||s.booking_id!==id||s.assignment!==null||s.parent_id!==null||
    !s.configured||s.status!=='booked'||s.zone!==s.agreement||Number(s.slot)>Number(s.capacity)||Number(s.guest)>Number(s.guests)))return null;
  return seats.map(s=>({guest:Number(s.guest),table:Number(s.table_id),slot:Number(s.slot)}));
}

function applySeating(staff:Actor,plan:Plan,data:SeatCommand,digest:string,ownParty?:number){
  const {show,revision,key}=data;
  const p=plan.parties.find(p=>p.id===data.party), original=p?.seating;
  if(!p||!original||!plan.canSeat||original.version!==data.version||
    JSON.stringify(original.sources)!==JSON.stringify(data.sources))throw new FloorError(seatingChanged,409);
  const issue=chairProblem(plan.units,p,data.seats);
  if(issue)throw new FloorError(issue,409);
  const seats=ordered(data.seats);
  if(p.source===undefined&&JSON.stringify(seats)===JSON.stringify(original.seats))
    throw new FloorError('Update the chair selection before saving.',409);
  const store=db();
  // The source projection and every affected row must agree. A missing
  // reference, unknown override or foreign claim cannot be released here.
  const ids=store.prepare('SELECT id FROM tables WHERE booking_id=? ORDER BY id').all(p.id).map(t=>t.id);
  if(JSON.stringify(ids)!==JSON.stringify(original.sources)||
     JSON.stringify(chairEvidence(p.id,show,original.sources))!==JSON.stringify(original.seats))
    throw new FloorError(seatingChanged,409);
  const removed=store.prepare('DELETE FROM floor_seats WHERE booking_id=? AND show_id=?').run(p.id,show);
  const detached=store.prepare('UPDATE floor_positions SET assignment=NULL WHERE assignment=? AND table_id=?').run(p.id,p.source??null);
  const freed=store.prepare(`UPDATE tables SET booking_id=NULL,status='available'
      WHERE booking_id=? AND show_id=? AND status='booked' AND parent_id IS NULL`).run(p.id,show);
  if(removed.changes!==original.seats.length||detached.changes!==(p.source?1:0)||freed.changes!==ids.length)
    throw new FloorError(seatingChanged,409);
  const targets=[...new Set(seats.map(s=>s.table))].sort((a,b)=>a-b);
  const claim=store.prepare(`UPDATE tables SET booking_id=?,status='booked' WHERE id=? AND show_id=? AND zone=?
    AND status='available' AND booking_id IS NULL AND parent_id IS NULL AND configured=1
    AND NOT EXISTS(SELECT 1 FROM floor_positions WHERE table_id=tables.id AND assignment IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM floor_seats WHERE table_id=tables.id)`);
  for(const t of targets)if(claim.run(p.id,t,show,p.zone).changes!==1)throw new FloorError(seatingChanged,409);
  const put=store.prepare('INSERT INTO floor_seats(booking_id,show_id,table_id,guest,slot) VALUES(?,?,?,?,?)');
  for(const seat of seats){
    put.run(p.id,show,seat.table,seat.guest,seat.slot);
    // Return a note only to the same explicitly selected guest. A full
    // release, transfer or cancellation never hands it to another party.
    const note=p.chairNotes?.[seat.guest];
    if(note)store.prepare('INSERT INTO floor_seat_notes(booking_id,guest,note) VALUES(?,?,?)').run(p.id,seat.guest,note);
  }
  store.prepare('INSERT INTO floor_changes(key,show_id,revision,actor,digest) VALUES(?,?,?,?,?)')
    .run(key,show,revision+1,staff.id,digest);
  const codes=(ids:number[])=>ids.map(id=>plan.units.find(t=>t.id===id)!.code).join(', ');
  audit(staff.id,'floor.saved',String(show),{revision:revision+1,before:original.seats,after:seats,
    bookings:[{id:p.id,table:targets[0]??original.sources[0],from:original.sources[0],released:!targets.length,
      code:codes(targets.length?targets:original.sources),fromCode:codes(original.sources),sources:original.sources,
      targets,assigned:seats.length,guests:p.guests,retainedNotes:seats.filter(s=>p.chairNotes?.[s.guest]).length}]});
  const latest=snapshot(show,staff,ownParty);
  const verified=latest.parties.find(row=>row.id===p.id)?.seating;
  if(!verified||JSON.stringify(verified.seats)!==JSON.stringify(seats)||JSON.stringify(verified.sources)!==JSON.stringify(targets))
    throw new FloorError(seatingChanged,409);
  return latest;
}

export function commitSeatsInTransaction(staff:Actor,plan:Plan,data:SeatCommand,digest:string,
  replay:boolean,holder?:ReturnType<typeof requiredHolder>){
  if(!db().isTransaction||!plan.canSeat||!staffShow(staff,'tables:manage',data.show)||
    !staffShow(staff,'bookings:manage',data.show))throw new FloorError('Booking and table management access is required.',403);
  if(Object.keys(data).some(k=>!['show','revision','key','action','party','seats','sources','version'].includes(k)))
    throw new FloorError('Check the chair selection.');
  const party=plan.parties.find(p=>p.id===data.party);
  if(!party?.seating)throw new FloorError(seatingChanged,409);
  const guard=()=>assertBookingEditor(staff,party.ref,party.id,holder);
  guard();
  if(replay){
    if(chairProblem(plan.units,party,data.seats)||JSON.stringify(ordered(data.seats))!==JSON.stringify(party.seating.seats))
      throw new FloorError(seatingChanged,409);
    return plan;
  }
  const latest=applySeating(staff,plan,data,digest);
  guard();
  return latest;
}

export function commitSetInTransaction(staff:Actor,plan:Plan,data:SetCommand,digest:string,
  replay:boolean,holder?:ReturnType<typeof requiredHolder>,ownParty?:number){
  applyTableSet(staff,plan,data,digest,replay,holder,ownParty);
  if(replay)return plan;
  const latest=snapshot(plan.show,staff,ownParty),p=latest.parties.find(p=>p.id===data.party);
  if(!p?.tableSet||JSON.stringify(p.tableSet.sources)!==JSON.stringify([...data.tables].sort((a,b)=>a-b)))
    throw new FloorError(seatingChanged,409);
  return latest;
}

// Native Standard amendments own their policy, ticket and financial writes.
// A guest count change cannot silently release, replace or split a claim.
export function resizePartyInTransaction(actor:Actor,ref:string,guests:number,move?:()=>void):void{
  const store=db();
  if(!store.isTransaction||!Number.isSafeInteger(guests)||guests<=0)
    throw new FloorError('Check the revised guest count before continuing.',409);
  installFloor();
  const read=store.prepare(`SELECT b.id,b.zone,b.show_id,b.guests FROM bookings b
    WHERE b.ref=? AND b.archived=0 AND b.imported=0 AND b.source='online' AND b.status='confirmed'
    AND b.payment IN ('deposit_paid','fully_paid') AND b.entitlements='[]'
    AND NOT EXISTS (SELECT 1 FROM tickets WHERE booking_id=b.id AND status='checked_in')`);
  const before=read.get(ref);
  if(!before||!staffShow(actor,'bookings:manage',Number(before.show_id)))throw new FloorError('Booking unavailable.',404);
  const show=Number(before.show_id),id=Number(before.id);
  const review=()=>{
    const plan=snapshot(show,actor,id), party=plan.parties[0];
    const claims=store.prepare('SELECT id,show_id,code,capacity,status FROM tables WHERE booking_id=? ORDER BY id').all(id);
    const source=plan.units.find(t=>t.id===party?.source);
    const seats=party?.seating?.seats??[];
    const tables=plan.units.filter(t=>claims.some(c=>c.id===t.id));
    const fits=seats.length ? seats.every(s=>s.guest<=guests)&&tables.reduce((n,t)=>n+t.min,0)<=guests&&
      tables.reduce((n,t)=>n+t.capacity,0)>=guests :
      party?.tableSet&&claims.length>1?!tableSetProblem(plan.units,{...party,guests},party.tableSet.sources):
        source&&canRelease(source,party)&&guests>=source.min&&guests<=source.max&&claims.length===1;
    if(!party||claims.some(t=>t.show_id!==show)||tables.length!==claims.length||
      (!claims.length?!party.eligible:!fits))
      throw new FloorError('Review or release the existing seating in Floor Studio before changing the guest count.',409);
    return JSON.stringify([claims,seats]);
  };
  const evidence=review();
  if(!move)return;
  const result:unknown=move();
  const after=read.get(ref);
  if(result instanceof Promise || !after || after.id!==id || after.show_id!==show || after.zone!==before.zone ||
     after.guests!==guests || review()!==evidence)throw new FloorError('Review the changed booking and seating.',409);
}

// A fixed-total increase changes the number covered by the same contract.
// Return only occupancy and a revision. The editor cannot supply a new table.
export function directTableFit(actor:Actor,show:number,id:number){
  const {owned,state,b}=contractClaims(show,id,false);
  expectInput(staffShow(actor,'bookings:manage',show)&&zonePricingAccess(actor,b.venue).allowed&&
    state.seating.length===1&&state.seating[0].pax===b.guests&&!state.distribution, seatingChanged,409);
  if(!owned.length)return null;
  const {revision,units,parties}=snapshot(show,actor,id);
  const sources=owned.map(r=>Number(r.table_id));
  const zone=state.seating[0].zoneId;
  const allocation={zone,guests:b.guests,tables:sources};
  const held=units.filter(t=>sources.includes(t.id));
  expectInput(parties[0]&&held.length===sources.length&&!contractSetProblem(units,parties[0],allocation,sources)&&
    held.every(t=>t.status==='booked'&&t.locked===id),seatingChanged,409);
  return {revision,minimum:minimumForSet(parties[0],zone,held),maximum:held.reduce((sum,t)=>sum+t.max,0),
    proof:createHash('sha256').update(JSON.stringify([revision,owned,held.map(t=>[t.id,t.min,t.max,t.capacity])])).digest('hex')};
}

export function resizeDirectTables(actor:Actor,show:number,id:number,count:number,review:ReturnType<typeof directTableFit>){
  const store=db();
  expectInput(store.isTransaction&&Number.isSafeInteger(count),seatingChanged,409);
  const fit=directTableFit(actor,show,id);
  expectInput(fit?.proof===review?.proof,seatingChanged,409);
  if(!fit)return;
  const {owned,b}=contractClaims(show,id,false);
  expectInput(count>=1&&count!==b.guests,seatingChanged,409);
  const release=count>fit.maximum||count<fit.minimum;
  const sources=owned.map(r=>Number(r.table_id)),code=owned.map(r=>String(r.code)).join(', ');
  const next=fit.revision+1,key=randomUUID();
  for(const table of owned){
    const tableId=Number(table.table_id);
    const row=store.prepare(`SELECT configured FROM tables t WHERE id=? AND show_id=? AND booking_id=?
      AND status='booked' AND parent_id IS NULL AND NOT EXISTS (SELECT 1 FROM floor_seats WHERE table_id=t.id)
      AND NOT EXISTS (SELECT 1 FROM floor_table_claims WHERE table_id=t.id)
      AND NOT EXISTS (SELECT 1 FROM floor_positions WHERE table_id=t.id AND assignment IS NOT NULL)`).get(tableId,show,id);
    expectInput(row?.configured===1,seatingChanged,409);
    if(release){
      expectInput(store.prepare('DELETE FROM floor_contract_claims WHERE table_id=? AND booking_id=?').run(tableId,id).changes===1&&
        store.prepare("UPDATE tables SET booking_id=NULL,status='available' WHERE id=? AND booking_id=?")
          .run(tableId,id).changes===1,seatingChanged,409);
    }else{
      expectInput(store.prepare('UPDATE floor_contract_claims SET pax=?,revision=? WHERE table_id=? AND booking_id=? AND pax=?')
        .run(count,next,tableId,id,b.guests).changes===1,seatingChanged,409);
    }
  }
  const digest=createHash('sha256').update(JSON.stringify([actor.id,key,show,id,fit,count,release])).digest('hex');
  store.prepare('INSERT INTO floor_changes(key,show_id,revision,actor,digest) VALUES(?,?,?,?,?)').run(key,show,next,actor.id,digest);
  audit(actor.id,'floor.saved',String(show),{revision:next,contractRevision:b.revision,zone:b.zone,
    bookings:[{id,table:sources[0],from:sources[0],released:release,guests:count,code,fromCode:code,
      sources,targets:release?[]:sources}]});
}

function releaseContractTables(show:number,id:number,agreement:string,count:number){
  const store=db();
  const released=store.prepare(`UPDATE tables SET booking_id=NULL,status='available'
    WHERE booking_id=? AND show_id=? AND status='booked' AND parent_id IS NULL AND configured=1
      AND NOT EXISTS(SELECT 1 FROM floor_seats WHERE table_id=tables.id)
      AND NOT EXISTS(SELECT 1 FROM floor_table_claims WHERE table_id=tables.id)
      AND NOT EXISTS(SELECT 1 FROM floor_positions WHERE table_id=tables.id AND assignment IS NOT NULL)
      AND EXISTS(SELECT 1 FROM floor_contract_claims c WHERE c.table_id=tables.id AND c.booking_id=? AND c.show_id=?
        AND c.zone=tables.zone AND c.code=tables.code AND c.agreement=?)`).run(id,show,id,show,agreement);
  const removed=store.prepare('DELETE FROM floor_contract_claims WHERE booking_id=? AND show_id=? AND agreement=?')
    .run(id,show,agreement);
  if(removed.changes!==count||released.changes!==count)throw new FloorError(seatingChanged,409);
}

// Direct contracts can own several independently assigned zones. Only the
// management transaction can cancel the invoice and retire issued tickets.
export function releaseDirectOnCancellation(actor:Actor,show:number,id:number,move:()=>void){
  const store=db();
  expectInput(store.isTransaction,seatingChanged,409);
  expectInput(staffShow(actor,'bookings:manage',show),'Booking unavailable.',403);
  installFloor();
  const {b,state,owned,ticketCount}=directCancellationClaims(show,id);
  const guard=()=>{
    assertBookingEditor(actor,b.ref,id);
    expectInput(staffShow(actor,'bookings:manage',show)&&
      !store.prepare("SELECT 1 FROM events WHERE target=? AND action='ticket.admitted'").get(b.ref)&&
      !(store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='admissions'").get()&&
        store.prepare('SELECT 1 FROM admissions WHERE booking_id=?').get(id)),seatingChanged,409);
  };
  guard();
  const booking=store.prepare('SELECT * FROM bookings WHERE id=?');
  const tickets=store.prepare('SELECT id,status FROM tickets WHERE booking_id=? ORDER BY id');
  const before=booking.get(id),allTickets=tickets.all(id);
  const issued=allTickets.filter(t=>!state.attendanceRetired?.includes(Number(t.id)));
  expectInput(before&&(b.status==='pending_payment'?!issued.length:
    b.status==='confirmed'&&issued.length===(state.checkout&&b.balance?0:ticketCount)&&issued.every(t=>t.status==='valid')),seatingChanged,409);
  if(owned.length){
    const {revision,units,parties}=snapshot(show,actor,id);
    const zones=state.seating.map(z=>({zone:z.zoneId,guests:z.pax,
      tables:owned.filter(t=>t.zone===z.zoneId).map(t=>Number(t.table_id))})).filter(z=>z.tables.length);
    const sources=owned.map(t=>Number(t.table_id)),code=owned.map(t=>String(t.code)).join(', ');
    expectInput(parties[0]?.id===id&&zones.every(z=>!contractSetProblem(units,parties[0],z,z.tables))&&
      sources.every(source=>units.some(t=>t.id===source&&t.status==='booked'&&t.locked===id)),seatingChanged,409);
    releaseContractTables(show,id,b.agreement,owned.length);
    const key=randomUUID();
    const digest=createHash('sha256').update(JSON.stringify([actor.id,key,show,revision,id,b.proof,owned])).digest('hex');
    store.prepare('INSERT INTO floor_changes(key,show_id,revision,actor,digest) VALUES(?,?,?,?,?)')
      .run(key,show,revision+1,actor.id,digest);
    audit(actor.id,'floor.saved',String(show),{revision:revision+1,contractRevision:b.revision,cancellation:true,
      bookings:[{id,table:sources[0],from:sources[0],released:true,guests:b.guests,code,fromCode:code,sources,targets:[],zones}]});
  }
  const result:unknown=move();
  guard();
  expectInput(!(result instanceof Promise)&&JSON.stringify(booking.get(id))===JSON.stringify({...before,status:'cancelled'})&&
    JSON.stringify(tickets.all(id))===JSON.stringify(allTickets.map(t=>({...t,status:'cancelled'})))&&
    !store.prepare(`SELECT 1 FROM tables WHERE booking_id=? UNION ALL SELECT 1 FROM floor_contract_claims WHERE booking_id=?
      UNION ALL SELECT 1 FROM floor_table_claims WHERE booking_id=? UNION ALL SELECT 1 FROM floor_seats WHERE booking_id=?
      UNION ALL SELECT 1 FROM floor_positions WHERE assignment=?`).get(id,id,id,id,id),seatingChanged,409);
}

// Staff sales own one agreement across all their zones. Cancellation is
// one floor revision even if the staff member seated those zones separately.
function releaseStaffSale(actor:Actor,show:number,id:number,comp:boolean){
  const store=db();
  if(store.prepare("SELECT 1 FROM tickets WHERE booking_id=? AND status<>'valid' AND (?=0 OR status<>'cancelled')").get(id,Number(comp))||
     store.prepare("SELECT 1 FROM events WHERE target=(SELECT ref FROM bookings WHERE id=?) AND action='ticket.admitted'").get(id))
    throw new FloorError('Review this booking before cancellation.',409);
  const {proof,owned}=staffSaleClaims(show,id);
  if(!owned.length)return;
  const {revision,parties}=snapshot(show,actor);
  const party=parties.find(p=>p.id===id);
  if(!party?.contract?.standard||party.contract.remaining!==0)throw new FloorError(seatingChanged,409);
  const sources=owned.map(t=>Number(t.table_id)),code=owned.map(t=>String(t.code)).join(', ');
  releaseContractTables(show,id,'staff-sale:'+proof.version,owned.length);
  const key=randomUUID();
  const digest=createHash('sha256').update(JSON.stringify([actor.id,key,show,revision,id,proof.version,owned])).digest('hex');
  store.prepare('INSERT INTO floor_changes(key,show_id,revision,actor,digest) VALUES(?,?,?,?,?)')
    .run(key,show,revision+1,actor.id,digest);
  audit(actor.id,'floor.saved',String(show),{revision:revision+1,staffSale:true,cancellation:true,
    bookings:[{id,table:sources[0],from:sources[0],released:true,guests:proof.guests,code,fromCode:code,
      sources,targets:[],zones:party.contract.zones.filter(z=>z.tables.length)}]});
}

// Internal booking lifecycle only. Never return a floor snapshot or accept a
// client-selected seat. The caller owns ticket, payment and session checks.
export function moveOwnPartyInTransaction(actor:Actor,ref:string,destination:number|null,move:()=>void,staffOperation=false,restrictedReason?:string):{table:string|null}{
  const store=db();
  if(!store.isTransaction)throw new FloorError('Open the booking transaction before changing the floor.',409);
  const read=store.prepare(`SELECT b.id,b.guests,b.zone,b.show_id,b.status,b.entitlements,b.source,b.payment,b.paid,b.balance,o.actor
    FROM bookings b JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
    WHERE b.ref=? AND b.imported=0 AND b.archived=0 AND (
      (b.source='online' AND b.payment<>'comp_vip' AND json_type(b.details,'$.staffSale') IS NULL) OR
      (b.source='admin' AND json_extract(b.details,'$.bookingOrigin')='admin_staff' AND (
        (b.payment='comp_vip' AND json_type(b.details,'$.staffSale') IS NULL) OR
        (b.payment IN ('deposit_paid','fully_paid') AND json_type(b.details,'$.staffSale')='object')
      ))
    )`);
  const before=read.get(ref);
  if(!before)throw new FloorError('Booking unavailable.',404);
  const id=Number(before.id),show=Number(before.show_id),comp=before.payment==='comp_vip';
  const staffSale=before.source==='admin'&&(!comp||before.entitlements!=='[]');
  // This staff cancellation can only release the booking's existing claim.
  // The internal COMP order identity is never a self-service privilege.
  if(staffOperation&&(!staffShow(actor,'bookings:manage',show)||
    destination!==null&&!staffShow(actor,'bookings:manage',destination)))throw new FloorError('Booking unavailable.',403);
  if(staffSale){
    if(staffOperation!==true||destination!==null||restrictedReason!==undefined)throw new FloorError('Booking unavailable.',403);
    if(before.status!=='confirmed')throw new FloorError('Review this booking before cancellation.',409);
    installFloor();
    const issued=store.prepare("SELECT id FROM tickets WHERE booking_id=? ORDER BY id").all(id);
    releaseStaffSale(actor,show,id,comp);
    const result:unknown=move();
    const after=read.get(ref);
    if(result instanceof Promise||!after||after.id!==id||after.status!=='cancelled'||after.show_id!==show||
       after.source!==before.source||after.actor!==before.actor||after.payment!==before.payment||
       after.paid!==before.paid||after.balance!==before.balance||after.entitlements!==before.entitlements||
       after.guests!==before.guests||after.zone!==before.zone||!staffShow(actor,'bookings:manage',show)||
       store.prepare('SELECT 1 FROM tables WHERE booking_id=? UNION ALL SELECT 1 FROM floor_contract_claims WHERE booking_id=?').get(id,id)||
       JSON.stringify(store.prepare("SELECT id FROM tickets WHERE booking_id=? AND status='cancelled' ORDER BY id").all(id))!==JSON.stringify(issued)||
       store.prepare("SELECT 1 FROM tickets WHERE booking_id=? AND status<>'cancelled'").get(id))
      throw new FloorError('The booking changed. Review this request again.',409);
    return {table:null};
  }
  if(comp?!staffShow(actor,'bookings:manage',show):!staffOperation&&before.actor!==actor.id&&actor.role!=='owner')
    throw new FloorError('Booking unavailable.',404);
  const special=restrictedReason!==undefined;
  if(special&&(!staffOperation||comp||destination===null||!zonePricingAccess(actor,floorVenue(destination)).allowed||
    !isInternalShowApprovalReasonValid(restrictedReason)||normalizeInternalShowApprovalReason(restrictedReason)!==restrictedReason||
    /\p{Cc}/u.test(restrictedReason)||!store.prepare("SELECT 1 FROM shows WHERE id=? AND status='special_event' AND buyout=0").get(destination)))
    throw new FloorError('Authorised management approval is required for this show.',403);
  if(comp){
    if(destination!==null||before.status!=='confirmed'||
      store.prepare("SELECT 1 FROM tickets WHERE booking_id=? AND status='checked_in'").get(id))
      throw new FloorError('Review this complimentary booking before cancellation.',409);
    verifyComplimentary(id);
  }
  if(before.status!=='confirmed'||before.entitlements!=='[]'||destination===show||
      destination!==null && !Number.isSafeInteger(destination))throw new FloorError('Review the booking before moving it.',409);
  installFloor();
  const claims=store.prepare('SELECT id,show_id FROM tables WHERE booking_id=?').all(id);
  const seats=chairEvidence(id,show,claims.map(t=>Number(t.id)));
  if(!seats||claims.some(t=>t.show_id!==show))
    throw new FloorError('Review the complete table assignment in Floor Studio.',409);
  let code:string|undefined;
  if(seats.length){
    const source=snapshot(show,actor,id), held=source.parties[0]?.seating;
    if(!held?.seats.length)throw new FloorError(seatingChanged,409);
    const release:SeatCommand={show,key:randomUUID(),revision:source.revision,action:'seats',party:id,...held,seats:[]};
    applySeating(actor,source,release,createHash('sha256').update(JSON.stringify([actor.id,release])).digest('hex'),id);
  }else if(claims.length>1){
    const source=snapshot(show,actor,id),set=source.parties[0]?.tableSet;
    if(!set)throw new FloorError(seatingChanged,409);
    const release:SetCommand={show,key:randomUUID(),revision:source.revision,action:'release-set',party:id,...set,tables:[]};
    commitSetInTransaction(actor,source,release,createHash('sha256').update(JSON.stringify([actor.id,release])).digest('hex'),false,undefined,id);
  }else if(claims.length){
    // A previous approved move can only free its own carried table. Recheck
    // the latest immutable transfer and matching approval, never a prior visit.
    const carried=!comp&&(staffOperation||before.actor===actor.id)&&!!store.prepare(`SELECT 1 FROM events m
      JOIN events a ON a.target=m.target AND a.actor=m.actor AND a.action='booking.restricted-show-transfer-approved'
        AND a.id>m.id AND json_extract(a.data,'$.request')=json_extract(m.data,'$.request')
      WHERE m.id=(SELECT max(id) FROM events WHERE target=? AND action='booking.show-transfer')
        AND json_extract(m.data,'$.origin')='staff' AND json_extract(m.data,'$.after.show')=?
        AND json_extract(a.data,'$.show')=? AND json_extract(a.data,'$.booking')=?
        AND json_extract(m.data,'$.after.table')=(SELECT code FROM tables WHERE id=? AND booking_id=?)`)
      .get(ref,show,show,id,claims[0].id,id);
    const source=snapshot(show,actor,id,carried);
    const table=source.units.find(t=>t.id===claims[0].id);
    if(!table||!canRelease(table,source.parties[0]))throw new FloorError('Review the existing table in Floor Studio.',409);
    code=table.code;
    applyCommand(actor,{show,revision:source.revision,key:randomUUID(),edits:[
      {...editOf(table),assignment:null,release:id}
    ]},undefined,id,carried);
  }
  const result:unknown=move();
  if(result instanceof Promise)throw new FloorError('Complete the move in one transaction.',409);
  const after=read.get(ref);
  if(!after||after.id!==id||after.source!==before.source||after.actor!==before.actor||
    (comp&&after.status!=='cancelled')||after.guests!==before.guests||after.zone!==before.zone||
    after.entitlements!==before.entitlements||after.show_id!==(destination??show)||
    (destination===null?!['cancelled','refunded'].includes(String(after.status)):after.status!=='confirmed')||
    store.prepare('SELECT 1 FROM tables WHERE booking_id=?').get(id))
    throw new FloorError('The booking changed. Review this request again.',409);
  if(destination===null)return {table:null};
  const target=snapshot(destination,actor,id,special);
  const party=target.parties[0];
  if(!party?.eligible)throw new FloorError('The destination has insufficient seating in this area.',409);
  const matches=target.units.filter(t=>t.code===code && seatFits(t,party));
  if(matches.length!==1)return {table:null};
  applyCommand(actor,{show:destination,revision:target.revision,key:randomUUID(),edits:[
    {...editOf(matches[0]),assignment:id}
  ]},undefined,id,special);
  return {table:matches[0].code};
}
