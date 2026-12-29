import type { Zone } from './common';
import {footprintProblem,shapeDiffers,type Shape} from './floor-geometry';

export type Seat = {guest:number;table:number;slot:number};
export type TableSet = {sources:number[];version:string};
export type Seating = TableSet & {seats:Seat[]};
export type ContractZone={zone:Zone;guests:number;tables:number[]};
export type ContractPlan={buyout:boolean;standard?:true;zones:ContractZone[];remaining:number;version:string};
export type Party = {
  id: number; ref: string; name: string; guests: number; zone: string; eligible: boolean;
  minimumAgreements?:Record<string,{guests:number;tables:number[]}>;
  source?: number; claims?: string[]; seating?:Seating; tableSet?:TableSet; contract?:ContractPlan; zoneReview?:boolean;
  names?:Record<number,string>; chairNotes?:Record<number,string>;released?:boolean;
};
export function attendee(value:unknown){
  const name=typeof value==='string'?value.trim():'';
  return /^(guest\s*\d+|unnamed guest(\s*\d+)?)$/i.test(name)?'':name;
}
export type Position = { x: number; y: number; r: number; shape?:Shape|null };
// A release must explicitly name the incumbent. A missing assignment alone never removes a claim.
export type Edit = Position & { id: number; note: string; assignment: number | null; release?: number };
export type InventorySetting={capacity:number;state:'available'|'disabled'|'hidden'};
export type InventoryTemplate=InventorySetting&{version:number};
export type InventoryControl={
  minimum:number;maximum:number;state:InventorySetting['state'];version:number;snapshot:string;template?:InventoryTemplate;
};
export type Unit = Edit & {
  code: string; zone: Zone; capacity: number; min: number; max: number;
  kind?: 'temporary'|'merged'; members?: number[]; price?: number|null;
  status: string; locked: number | null; parent: number | null;
  referenceCode?:string;
  hidden?:boolean;configuration?:InventoryControl;
};
export type Area = {
  zone:Zone; base:number; active:number; temporary:number; maxTables:number; reserved:number; unconfigured:number;
};
export type Plan = {
  canApproveMinimum?:true;
  canSeat:boolean; editable:boolean; areas:Area[];
  show: number; revision: number; units: Unit[]; parties: Party[];
  inventory: {code: string; zone: string; status: string}[];
};
export type LayoutRef = {id:string;revision:number};
export type Layout = LayoutRef & {name:string};
export type LayoutPreview = {
  layout:Layout; places:(Position & {id:number})[]; unmatched:string[]; revision:number;
};
export type LayoutCommand = {
  key:string; show:number; revision:number; name:string;
  action:'create'|'rename'|'duplicate'|'update'; source?:LayoutRef;
};
export type Command = { show: number; revision: number; key: string; edits: Edit[]; layout?:LayoutRef };

export type FloorAction =
  | {action:'move-zone';party:number;target:number;tables?:number[];fromZone?:Zone;decision:'comp-upgrade'|'retain-price'|'same-price'|'charge'|'reduce';snapshot:string;confirm:true}
  | ({action:'seats'; party:number} & Seating)
  | ({action:'table-set'|'release-set';party:number;tables:number[];reviewedPlan?:string} & TableSet)
  | ({action:'seat-note';party:number;version:string;note:string}&Seat)
  | {action:'zone-tables'|'release-zone';party:number;zone:Zone;version:string;sources:number[];tables:number[];reviewedPlan?:string}
  | ({action:'configure';id:number;publish:boolean;snapshot:string;confirm:true}&InventorySetting)
  | {action:'adopt';id:number;version:number;snapshot:string;confirm:true}
  | {action:'temporary'; id?:number; zone:Zone; code:string; capacity:number; price:number|null; disabled:boolean; note:string}
  | {action:'merge'; parent?:number; members:number[]}
  | {action:'unmerge'; parent:number}
  | {action:'allocate'; snapshot:string}
  | {action:'capacity'; confirm:true; zone:Zone; snapshot:string; capacities:number[]};
export type FloorOperation=Pick<Command,'show'|'key'|'revision'> & FloorAction;

export function fitsContractZone(t:Unit,p:Party,allocation:ContractZone){
  return t.zone===allocation.zone&&t.max>0&&t.capacity>0&&!t.parent&&t.assignment===null&&
    (t.status==='available'&&t.locked===null||t.status==='booked'&&t.locked===p.id&&allocation.tables.includes(t.id));
}
export function minimumForSet(p:Party,zone:string,tables:Unit[]){
  const normal=tables.reduce((n,t)=>n+t.min,0);
  const agreement=p.minimumAgreements?.[zone];
  return agreement&&agreement.tables.length===tables.length&&tables.every(t=>agreement.tables.includes(t.id))?
    Math.min(agreement.guests,normal):normal;
}

export function contractSetProblem(units:Unit[],p:Party,allocation:ContractZone,ids:number[],approveMinimum=false){
  if(!Array.isArray(ids)||!ids.length||ids.length>units.length||new Set(ids).size!==ids.length)
    return 'Choose a set of distinct tables for this zone.';
  const tables=units.filter(t=>ids.includes(t.id));
  if(ids.length!==tables.length||!tables.every(t=>fitsContractZone(t,p,allocation)))
    return 'Select available tables in the allocated zone.';
  if(tables.reduce((n,t)=>n+t.max,0)<allocation.guests)return 'Select enough tables for the allocated guests.';
  if(!approveMinimum&&minimumForSet(p,allocation.zone,tables)>allocation.guests)return 'Check the minimum guests for each table.';
  return '';
}

function fitsBooking(t:Unit,p:Party,sources?:number[]){
  return t.zone===p.zone&&!t.parent&&t.max>0&&t.capacity>0&&(
    t.status==='available'&&t.assignment===null&&t.locked===null ||
    t.status==='booked'&&!!sources?.includes(t.id)&&
      (t.assignment===p.id&&t.locked===null||t.assignment===null&&t.locked===p.id)
  );
}

export const eligibleChairTable=(t:Unit,p:Party)=>fitsBooking(t,p,p.seating?.sources);
export const eligibleSetTable=(t:Unit,p:Party)=>fitsBooking(t,p,p.tableSet?.sources);

// Cross-zone moves have one destination rate. A temporary table with a
// separate agreed price must never silently inherit the section's offer.
export function zoneCandidates(units:Unit[],p:Party){
  const byZone=new Map<Zone,Unit[]>();
  for(const t of units){
    if(t.zone===p.zone||t.price!=null||t.hidden||t.min>p.guests||t.parent||t.max<1||
      t.capacity<1||t.status!=='available'||t.assignment!==null||t.locked!==null)continue;
    const group=byZone.get(t.zone)??[];
    group.push(t);
    byZone.set(t.zone,group);
  }
  for(const [area,group] of byZone)
    if(group.reduce((n,t)=>n+t.max,0)<p.guests)byZone.delete(area);
  return byZone;
}

// An explicit set reserves complete units. Never manufacture a distribution
// of guests. The occupancy exception applies only to explicit manual choices.
export function tableSetProblem(units:Unit[],p:Party,ids:number[],approveMinimum=false){
  if(!Array.isArray(ids)||!ids.length||ids.length>units.length||new Set(ids).size!==ids.length)
    return 'Choose distinct tables for this booking.';
  const targets=units.filter(t=>ids.includes(t.id));
  if(targets.length!==ids.length||!targets.every(t=>eligibleSetTable(t,p)))
    return 'Choose available tables in the booked zone.';
  if(targets.reduce((n,t)=>n+t.max,0)<p.guests)return 'Select enough tables for the whole booking.';
  if(!approveMinimum&&minimumForSet(p,p.zone,targets)>p.guests)return 'Check the minimum guests for each table.';
  return '';
}

export function chairProblem(units:Unit[],party:Party,seats:Seat[]){
  if(!Array.isArray(seats)||seats.length>party.guests)return 'Check the number of guests.';
  const guests=new Set<number>(),slots=new Set<string>(),counts=new Map<Unit,number>();
  for(const seat of seats){
    if(!seat||typeof seat!=='object'||Object.keys(seat).length!==3||
      !Number.isSafeInteger(seat.guest)||seat.guest<1||seat.guest>party.guests||guests.has(seat.guest))
      return 'Choose each guest only once.';
    const table=units.find(t=>t.id===seat.table);
    if(!table||!eligibleChairTable(table,party))return 'Choose available tables in the booked zone.';
    const key=seat.table+':'+seat.slot;
    if(!Number.isSafeInteger(seat.slot)||seat.slot<1||seat.slot>table.capacity||slots.has(key))
      return 'Choose a different available chair for every guest.';
    guests.add(seat.guest);slots.add(key);
    counts.set(table,(counts.get(table)??0)+1);
  }
  // A hold can grow to the normal minimum. Do not accept a distribution
  // where even placing all remaining guests would require an exception.
  const required=[...counts].reduce((total,[t,count])=>total+Math.max(t.min,count),0);
  return required>party.guests?'Check the minimum guests for each table.':'';
}

export function mergeSource(t:Unit) {
  return !t.kind && !t.parent && !t.locked && !t.assignment && t.max>0 && t.status==='available';
}

export const center = 445;
export const canvas = { w: 1030, h: 890 };
export const rings = [154, 233, 311, 389];
export const tableRadius = 32;

export function seatFits(unit: Unit, party: Party) {
  return (party.eligible || party.source!==undefined) && unit.zone === party.zone &&
    unit.locked === null && unit.assignment === null &&
    unit.status === 'available' && !unit.parent &&
    party.guests >= unit.min && party.guests <= unit.max;
}

// Unallocated Buyout guests have no zone to match yet. Individual holds
// retain their remaining guests in the partial queue until staff resolve them.
export function missingSingleFit(units:Unit[],party:Party,zone=''){
  if(party.contract)return party.contract.zones.some(z=>!z.tables.length&&(!zone||z.zone===zone)&&
    !units.some(t=>fitsContractZone(t,party,z)&&t.min<=z.guests&&t.max>=z.guests));
  return (party.eligible||party.source!==undefined)&&(!zone||party.zone===zone)&&!units.some(t=>seatFits(t,party));
}

export function canRelease(unit:Unit,party:Party | undefined) {
  return party!==undefined && party.source===unit.id && unit.assignment===party.id &&
    !unit.locked && !unit.parent && unit.status==='booked';
}

export function assignmentEdit(unit:Unit, original:Unit) {
  const edit=editOf(unit);
  if(original.assignment!==null && original.assignment!==unit.assignment) edit.release=original.assignment;
  return edit;
}

// Validate the complete set under the server's write lock and again when rebasing a draft.
export function assignmentProblem(plan:Plan, edits:Edit[]):string {
  const byId=new Map(plan.units.map(t=>[t.id,t]));
  const parties=new Map(plan.parties.map(p=>[p.id,p]));
  const releasing=new Set<number>(), seating=new Set<number>();
  for(const edit of edits) {
    const unit=byId.get(edit.id);
    if(!unit)return 'Table unavailable for this show.';
    if(unit.kind && (edit.x!==unit.x || edit.y!==unit.y || edit.r!==unit.r || edit.shape))
      return 'Operational units do not have separate drawing positions.';
    if(unit.kind==='temporary' && edit.note.length>500)return 'Temporary table notes can contain up to 500 characters.';
    if(edit.assignment===unit.assignment && edit.release===undefined)continue;
    if(unit.assignment!==null || edit.release!==undefined) {
      if(unit.assignment===null || edit.release!==unit.assignment || edit.assignment!==null ||
         !canRelease(unit,parties.get(unit.assignment)))return 'The saved seating changed. Review the current booking.';
      releasing.add(unit.assignment);
    } else if(edit.assignment!==null) {
      const party=parties.get(edit.assignment);
      if(!party || !seatFits(unit,party) || seating.has(party.id))return 'Choose one free table that fits this entire booking in its zone.';
      seating.add(party.id);
    }
  }
  for(const id of seating)if(parties.get(id)?.source!==undefined && !releasing.has(id))
    return 'This booking already has a table. Move it from the assigned table.';
  return '';
}

export function editOf({id,x,y,r,note,assignment,shape}: Unit): Edit {
  return {id,x,y,r,note,assignment,...(shape!==undefined?{shape}:{})};
}

export function different(a: Edit, b: Edit) {
  return a.x !== b.x || a.y !== b.y || a.r !== b.r ||
    a.note !== b.note || a.assignment !== b.assignment || shapeDiffers(a.shape,b.shape);
}

// The four bands describe drawing coordinates only. Capacity always comes from inventory.
export function placementError(unit: Unit, units: Unit[]) {
  if(unit.kind)return '';
  const {x,y,zone} = unit;
  if(!Number.isInteger(x)||!Number.isInteger(y))return 'Enter a whole number for each position.';
  if(!Number.isInteger(unit.r)||unit.r<0||unit.r>=360)return 'Enter a rotation from 0 to 359 degrees.';
  const distance = Math.hypot(x - center, y - center);
  const outside = zone === 'royal-balcony'
    ? x < 918 || x > 979 || !((y >= 137 && y <= 301) || (y >= 589 && y <= 753))
    : Math.abs(y-center) < 51 ||
      (zone === 'golden-circle' && (distance < 135 || distance > 239)) ||
      (zone === 'middle-ring' && (distance < 304 || distance > 318)) ||
      (zone === 'royal-booths' && (distance < 383 || distance > 398));
  if (outside) return 'Keep table ' + unit.code + ' inside its zone and clear of the aisles.';
  const other = units.find(t => !t.kind && t.id !== unit.id && Math.hypot(t.x - x, t.y - y) < tableRadius * 2);
  if (other) return 'Leave room for the chairs at table ' + other.code + '.';
  return footprintProblem(unit,units,center);
}

export function snapPosition(unit: Unit, x: number, y: number) {
  if (unit.zone === 'royal-balcony') return {x: Math.round(x), y: Math.round(y)};
  const d = Math.hypot(x - center, y - center);
  const nearest = rings.reduce((a,b) => Math.abs(a-d) < Math.abs(b-d) ? a : b);
  const scale = d && Math.abs(nearest-d) <= 24 ? nearest / d : 1;
  return {x: Math.round(center+(x-center)*scale), y: Math.round(center+(y-center)*scale)};
}
