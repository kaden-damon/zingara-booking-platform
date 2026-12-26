import {createHash} from 'node:crypto';
import {comparePhysicalTableCodes, getPhysicalTableDefinition, getTableBookingMaximum, physicalTableDefinitions, isLegacyPlaceholderTableCode} from '@/lib/physicalTables';
import {resolveZoneCapacityState} from '@/lib/capacityModel';
import {getInternalShowBookingDecision} from '@/lib/internalShowBookingPolicy';
import {getConfiguredZoneMaxSeats,getEnabledSeatingZones} from '@/lib/zingaraDemo';
import {settings,today} from './availability';
import {zones, type Actor, type Zone} from './common';
import {db, atomic, audit} from './db';
import {bookingGuestSql} from './register-edits';
import {assignmentProblem,center,different,rings,editOf,placementError,type LayoutRef,type Plan,type Unit,type Command,type Edit,type Party} from './floor-model';

export class FloorError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function requireFloorAccess(staff: Actor) {
  if (staff.role !== 'owner') throw new FloorError('Floor access is restricted.',403);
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
  booking_id: number | null; assignment: number | null;
  x: number | null; y: number | null; r: number | null; note: string | null;
};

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

function snapshot(show: number): Plan {
  const store = db();
  const performance = store.prepare('SELECT status, buyout, date FROM shows WHERE id=?').get(show);
  if (!performance) throw new FloorError('Performance unavailable.',404);
  const revision = Number(store.prepare('SELECT max(revision) AS n FROM floor_changes WHERE show_id=?').get(show)?.n ?? 0);
  const rows = store.prepare(`
    SELECT t.*,p.x,p.y,p.r,p.note,p.assignment FROM tables t
    LEFT JOIN floor_positions p ON p.table_id=t.id WHERE t.show_id=?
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
  const temporary = rows.filter(t=>!t.physical && t.override && !t.parent_id && !parents.has(t.id))
    .map(t=>({id:String(t.id),showId:String(show),zoneId:t.zone,availabilityScope:t.scope,
      isOverride:true,status:t.status,seatCapacity:t.capacity,capacityConfigured:!!t.configured}));
  const allowed = new Set(getEnabledSeatingZones(config).filter(zone=>Object.hasOwn(zones,zone.id) &&
    !resolveZoneCapacityState({baseCapacity:getConfiguredZoneMaxSeats(config,zone),bookings,
      showId:String(show),tables:temporary,zoneId:zone.id}).overOperationalCapacity).map(zone=>zone.id));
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
    if (!def || !pos || !row.physical || parents.has(row.id)) {
      inventory.push({code:row.code,zone:row.zone,status:row.status});
      continue;
    }
    const capacity = row.configured ? row.capacity ?? 0 : 0;
    const max = getTableBookingMaximum({zoneId:row.zone,tableNumber:row.code,physicalTable:true,
      seatCapacity:capacity,capacityConfigured:Boolean(row.configured),isOverride:Boolean(row.override)});
    const usable = capacity >= def.minimumCapacity && capacity <= def.maximumCapacity && !row.override;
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
  return {show,revision,units,parties,inventory};
}

export function readFloorInTransaction(staff:Actor,show:number) {
  requireFloorAccess(staff);
  if(!db().isTransaction)throw new FloorError('Open the booking transaction before reading the floor.',409);
  return snapshot(show);
}

export function readFloor(staff: Actor, show: number) {
  requireFloorAccess(staff);
  installFloor();
  const store = db();
  store.exec('BEGIN');
  try {
    const result = snapshot(show);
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
  requireFloorAccess(staff);
  installFloor();
  return atomic(()=>commitFloorInTransaction(staff,request),checkAccess);
}

// The caller owns the transaction and must recheck its own session and booking authority at commit.
export function commitFloorInTransaction(staff:Actor,request:Command) {
  requireFloorAccess(staff);
  const store=db();
  if(!store.isTransaction)throw new FloorError('Open the booking transaction before changing the floor.',409);
  if (!request || !Number.isSafeInteger(request.show) || !Number.isSafeInteger(request.revision) ||
    typeof request.key !== 'string' || !/^[0-9a-f-]{36}$/i.test(request.key) ||
    !Array.isArray(request.edits) || !request.edits.length || request.edits.length>physicalTableDefinitions.length ||
    !request.edits.every(isValidEdit) || new Set(request.edits.map(t=>t.id)).size!==request.edits.length) {
    throw new FloorError('Check the selected tables, notes and rotation.');
  }
  const {show,key,revision,edits} = request;
  const digest = createHash('sha256').update(JSON.stringify([staff.id,show,revision,edits,...(request.layout?[request.layout]:[])])).digest('hex');
  const existing = store.prepare('SELECT digest,revision FROM floor_changes WHERE key=?').get(key);
  if (existing && existing.digest!==digest) throw new FloorError('A different change used this save reference.',409);
  const plan = snapshot(show);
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
  audit(staff.id,'floor.saved',String(show),{revision:revision+1,before:before.map(summarize),after:edits.map(summarize),bookings,
    layout:request.layout&&{id:request.layout.id,revision:request.layout.revision}});
  return snapshot(show);
}
