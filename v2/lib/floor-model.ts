import type { Zone } from './common';

export type Party = {
  id: number; ref: string; name: string; guests: number; zone: string; eligible: boolean;
  source?: number; claims?: string[];
};
export type Position = { x: number; y: number; r: number };
// A release must explicitly name the incumbent. A missing assignment alone never removes a claim.
export type Edit = Position & { id: number; note: string; assignment: number | null; release?: number };
export type Unit = Edit & {
  code: string; zone: Zone; capacity: number; min: number; max: number;
  kind?: 'temporary'|'merged'; members?: number[]; price?: number|null;
  status: string; locked: number | null; parent: number | null;
};
export type Area = {
  zone:Zone; base:number; active:number; temporary:number; maxTables:number; reserved:number; unconfigured:number;
};
export type Plan = {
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
  | {action:'temporary'; id?:number; zone:Zone; code:string; capacity:number; price:number|null; disabled:boolean; note:string}
  | {action:'merge'; parent?:number; members:number[]}
  | {action:'unmerge'; parent:number}
  | {action:'allocate'; snapshot:string}
  | {action:'capacity'; confirm:true; zone:Zone; snapshot:string; capacities:number[]};
export type FloorOperation=Pick<Command,'show'|'key'|'revision'> & FloorAction;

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
    if(!unit)return 'Table unavailable for this performance.';
    if(unit.kind && (edit.x!==unit.x || edit.y!==unit.y || edit.r!==unit.r))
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

export function editOf({id,x,y,r,note,assignment}: Unit): Edit {
  return {id,x,y,r,note,assignment};
}

export function different(a: Edit, b: Edit) {
  return a.x !== b.x || a.y !== b.y || a.r !== b.r ||
    a.note !== b.note || a.assignment !== b.assignment;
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
  return '';
}

export function snapPosition(unit: Unit, x: number, y: number) {
  if (unit.zone === 'royal-balcony') return {x: Math.round(x), y: Math.round(y)};
  const d = Math.hypot(x - center, y - center);
  const nearest = rings.reduce((a,b) => Math.abs(a-d) < Math.abs(b-d) ? a : b);
  const scale = d && Math.abs(nearest-d) <= 24 ? nearest / d : 1;
  return {x: Math.round(center+(x-center)*scale), y: Math.round(center+(y-center)*scale)};
}
