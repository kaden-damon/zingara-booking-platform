import {createHash,randomUUID} from 'node:crypto';
import {comparePhysicalTableCodes, getPhysicalTableDefinition, getTableBookingMaximum, physicalTableDefinitions, isLegacyPlaceholderTableCode} from '@/lib/physicalTables';
import {isValidCapacityMergedParent,resolveZoneCapacityState,type CapacityTable} from '@/lib/capacityModel';
import {getInternalShowBookingDecision} from '@/lib/internalShowBookingPolicy';
import {getConfiguredZoneMaxSeats,getConfiguredZoneMaxTables,getEnabledSeatingZones} from '@/lib/zingaraDemo';
import {canStaff,staffShow} from './staff';
import {verifyComplimentary} from './comp-proof';
import {settings,today} from './availability';
import {zones, type Actor, type Zone} from './common';
import {db, atomic, audit} from './db';
import {bookingGuestSql} from './register-edits';
import {canRelease,seatFits,assignmentProblem,center,different,rings,editOf,placementError,type LayoutRef,type Plan,type Unit,type Command,type Edit,type Party} from './floor-model';

export class FloorError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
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
    CREATE TRIGGER IF NOT EXISTS floor_layout_no_update BEFORE UPDATE ON floor_layouts
      BEGIN SELECT RAISE(ABORT,'Layout revisions cannot be changed'); END;
    CREATE TRIGGER IF NOT EXISTS floor_layout_no_delete BEFORE DELETE ON floor_layouts
      BEGIN SELECT RAISE(ABORT,'Layout revisions cannot be deleted'); END;
  `);
  installed=!store.isTransaction;
}

type Row = {
  id: number; zone: Zone; code: string; capacity: number | null; status: string;
  configured: number; physical: number; override: number; parent_id: number | null; scope: string;
  booking_id: number | null; assignment: number | null; custom_price:number|null;
  kind: 'temporary'|'merged'|null; members:string|null;
  x: number | null; y: number | null; r: number | null; note: string | null;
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
  if(!performance || ['archived','venue_closure'].includes(String(performance.status)))throw new FloorError('Performance unavailable.',404);
  return String(performance.venue);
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

function snapshot(show: number,staff:Actor,ownParty?:number): Plan {
  const canSeat=ownParty!==undefined||staffShow(staff,'bookings:manage',show);
  const store = db();
  const performance = store.prepare('SELECT status, buyout, date FROM shows WHERE id=?').get(show);
  if (!performance) throw new FloorError('Performance unavailable.',404);
  const revision = Number(store.prepare('SELECT max(revision) AS n FROM floor_changes WHERE show_id=?').get(show)?.n ?? 0);
  const rows = store.prepare(`
    SELECT t.*,p.x,p.y,p.r,p.note,p.assignment,u.kind,u.members FROM tables t
    LEFT JOIN floor_positions p ON p.table_id=t.id LEFT JOIN floor_operational_units u ON u.table_id=t.id
    WHERE t.show_id=? AND coalesce(u.retired,0)=0
  `).all(show) as unknown as Row[];
  rows.sort((a,b)=>comparePhysicalTableCodes(a.code,b.code));
  const policy=getInternalShowBookingDecision({status:String(performance.status),hasActiveBuyout:!!performance.buyout});
  const assignable = !performance.buyout && String(performance.date)>=today() && policy.allowed && !policy.requiresManagementApproval;
  const claims=new Map<number,string[]>();
  for(const row of rows)if(row.booking_id!==null){
    const codes=claims.get(row.booking_id)??[];
    codes.push(row.code);
    claims.set(row.booking_id,codes);
  }
  const bookings = store.prepare(`
    SELECT b.id,b.ref,b.guests,b.zone,b.status,b.entitlements,${bookingGuestSql()} AS name
    FROM bookings b JOIN customers c ON c.id=b.customer_id
    WHERE b.show_id=? AND b.archived=0 AND b.status IN ('confirmed','checked_in','pending_payment','new')
    ORDER BY b.imported,b.created DESC,b.id
  `).all(show).map(row=>({id:Number(row.id),ref:String(row.ref),name:String(row.name),
    partySize:Number(row.guests),status:String(row.status),
    zoneId:String(row.zone??'') as Zone,zoneEntitlements:JSON.parse(String(row.entitlements))}));
  const inventory: Plan['inventory'] = [];
  const units: Unit[] = [];
  const byId = new Map(rows.map(t=>[t.id,t]));
  const parents = new Set(rows.map(t=>t.parent_id));

  // Recheck the same active entitlements as guest booking. A merged parent is never extra stock.
  const config = settings();
  // A reversed child link alone cannot prove the original member list. Incomplete
  // imports stay visible outside the plan and never masquerade as extra stock.
  const temporary = (t:Row)=>!t.physical && !!t.override && t.scope==='operational' && !t.parent_id &&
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
  const parties = bookings.map(row=>{
    const allocations = row.zoneEntitlements;
    const oneZone = Array.isArray(allocations) && (!allocations.length ||
      (allocations.length===1 && allocations[0]?.zoneId===row.zoneId && allocations[0]?.pax===row.partySize));
    const active=assignable && row.status==='confirmed' && oneZone && allowed.has(row.zoneId);
    const party = {
      id:Number(row.id),ref:String(row.ref),name:String(row.name),guests:row.partySize,
      zone:row.zoneId,eligible:active && !claims.has(row.id),claims:claims.get(row.id)??[]
    } satisfies Party;
    if(active && party.claims.length===1)movable.set(row.id,party);
    return party;
  });

  for (const row of rows) {
    if (!row.physical && !row.override && (isLegacyPlaceholderTableCode(row.zone,row.code) || !Object.hasOwn(zones,row.zone))) continue;
    const def = getPhysicalTableDefinition(row.zone,row.code);
    const pos = positions.get(row.code);
    const capacity = row.configured ? row.capacity ?? 0 : 0;
    if (!def || !pos || !row.physical || parents.has(row.id)) {
      const members=row.kind==='merged'?JSON.parse(row.members!) as number[]:[];
      const children=rows.filter(t=>t.parent_id===row.id);
      const merged=row.kind==='merged' && children.length===members.length &&
        isValidCapacityMergedParent(capacityTables.get(String(row.id))!,capacityTables) &&
        children.every(t=>!t.assignment && !t.override && !parents.has(t.id) && positions.has(t.code) &&
          bounded(t)) && row.code===children.map(t=>t.code).join('+');
      if((!merged && !temporary(row)) || !Object.hasOwn(zones,row.zone) || row.assignment!==null && row.booking_id!==row.assignment){
        inventory.push({code:row.code,zone:row.zone,status:row.status});
        continue;
      }
      const local = row.assignment;
      const party=local!==null?movable.get(local):undefined;
      if(party && party.zone===row.zone && row.status==='booked' && capacity>0)party.source=row.id;
      const min=merged ? children.reduce((n,t)=>n+getPhysicalTableDefinition(t.zone,t.code)!.minimumCapacity,0):1;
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
    units.push({
      id:row.id,zone:row.zone,code:row.code,x:row.x??pos.x,y:row.y??pos.y,r:row.r??pos.r,
      note:row.note??'',capacity,min:def.minimumCapacity,max:usable ? max : 0,
      status:row.parent_id ? 'merged' : !capacity ? 'unconfigured' : row.status,
      parent:row.parent_id,locked:local ? null : row.booking_id ?? parent?.booking_id ?? null,
      assignment:local
    });
  }
  return {show,revision,units,parties:ownParty!==undefined?parties.filter(p=>p.id===ownParty):canSeat?parties:[],inventory,canSeat,editable:assignable,areas};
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

function applyCommand(staff:Actor,request:Command,review?:{digest:string;snapshot:string},ownParty?:number) {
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
  const plan = snapshot(show,staff,ownParty);
  // A retry may acknowledge its own commit only while that revision is current.
  if (plan.revision!==(existing?.revision??revision)) throw new FloorError('The saved floor has changed. Review the latest version.',409);
  const byId = new Map(plan.units.map(t=>[t.id,t]));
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
    if (!unit) throw new FloorError('Table unavailable for this performance.',409);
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
    unit.x=edit.x; unit.y=edit.y; unit.r=edit.r; unit.note=edit.note;
  }
  for(const [id,table] of released)bookings.push({id,table,released:true});
  const put = store.prepare(`INSERT INTO floor_positions(table_id,x,y,r,note,assignment)
    VALUES(?,?,?,?,?,?) ON CONFLICT(table_id) DO UPDATE SET
    x=excluded.x,y=excluded.y,r=excluded.r,note=excluded.note,assignment=excluded.assignment`);
  for (const edit of edits) {
    const error = placementError(byId.get(edit.id)!,plan.units);
    if (error) throw new FloorError(error);
    put.run(edit.id,edit.x,edit.y,edit.r,edit.note,edit.assignment);
  }
  store.prepare('INSERT INTO floor_changes(key,show_id,revision,actor,digest) VALUES(?,?,?,?,?)')
    .run(key,show,revision+1,staff.id,digest);
  const summarize = ({id,x,y,r,note}:Edit)=>({id,x,y,r,hasNote:!!note});
  audit(staff.id,'floor.saved',String(show),{revision:revision+1,before:before.map(summarize),after:edits.map(summarize),
    bookings:bookings.map(b=>({...b,code:byId.get(b.table)?.code,fromCode:b.from?byId.get(b.from)?.code:undefined})),
    reviewedPlan:review?.snapshot,layout:request.layout&&{id:request.layout.id,revision:request.layout.revision}});
  return snapshot(show,staff,ownParty);
}

// Internal booking lifecycle only. Never return a floor snapshot or accept a
// client-selected seat. The caller owns ticket, payment and session checks.
export function moveOwnPartyInTransaction(actor:Actor,ref:string,destination:number|null,move:()=>void):{table:string|null}{
  const store=db();
  if(!store.isTransaction)throw new FloorError('Open the booking transaction before changing the floor.',409);
  const read=store.prepare(`SELECT b.id,b.guests,b.zone,b.show_id,b.status,b.entitlements,b.source,o.actor
    FROM bookings b JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref
    WHERE b.ref=? AND b.imported=0 AND b.archived=0 AND (
      (b.source='online' AND b.payment<>'comp_vip') OR
      (b.source='admin' AND b.payment='comp_vip' AND json_extract(b.details,'$.bookingOrigin')='admin_staff')
    )`);
  const before=read.get(ref);
  if(!before)throw new FloorError('Booking unavailable.',404);
  const id=Number(before.id),show=Number(before.show_id),comp=before.source==='admin';
  // This staff cancellation can only release the booking's existing claim.
  // The internal COMP order identity is never a self-service privilege.
  if(comp?!staffShow(actor,'bookings:manage',show):before.actor!==actor.id&&actor.role!=='owner')
    throw new FloorError('Booking unavailable.',404);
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
  if(claims.length>1||claims.some(t=>t.show_id!==show))
    throw new FloorError('Review the complete table assignment in Floor Studio.',409);
  let code:string|undefined;
  if(claims.length){
    const source=snapshot(show,actor,id);
    const table=source.units.find(t=>t.id===claims[0].id);
    if(!table||!canRelease(table,source.parties[0]))throw new FloorError('Review the existing table in Floor Studio.',409);
    code=table.code;
    applyCommand(actor,{show,revision:source.revision,key:randomUUID(),edits:[
      {...editOf(table),assignment:null,release:id}
    ]},undefined,id);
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
  const target=snapshot(destination,actor,id);
  const party=target.parties[0];
  if(!party?.eligible)throw new FloorError('The destination has insufficient seating in this area.',409);
  const matches=target.units.filter(t=>t.code===code && seatFits(t,party));
  if(matches.length!==1)return {table:null};
  applyCommand(actor,{show:destination,revision:target.revision,key:randomUUID(),edits:[
    {...editOf(matches[0]),assignment:id}
  ]},undefined,id);
  return {table:matches[0].code};
}
