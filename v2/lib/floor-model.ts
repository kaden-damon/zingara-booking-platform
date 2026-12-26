import type { Zone } from './common';

export type Party = {
  id: number; ref: string; name: string; guests: number; zone: string; eligible: boolean;
};
export type Position = { x: number; y: number; r: number };
export type Edit = Position & { id: number; note: string; assignment: number | null };
export type Unit = Edit & {
  code: string; zone: Zone; capacity: number; min: number; max: number;
  status: string; locked: number | null; parent: number | null;
};
export type Plan = {
  show: number; revision: number; units: Unit[]; parties: Party[];
  inventory: {code: string; zone: string; status: string}[];
};
export type Command = { show: number; revision: number; key: string; edits: Edit[] };

export const center = 445;
export const canvas = { w: 1030, h: 890 };
export const rings = [154, 233, 311, 389];
export const tableRadius = 32;

export function seatFits(unit: Unit, party: Party) {
  return party.eligible && unit.zone === party.zone && unit.locked === null &&
    unit.status === 'available' && !unit.parent &&
    party.guests >= unit.min && party.guests <= unit.max;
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
  const {x,y,zone} = unit;
  const distance = Math.hypot(x - center, y - center);
  const outside = zone === 'royal-balcony'
    ? x < 918 || x > 979 || !((y >= 137 && y <= 301) || (y >= 589 && y <= 753))
    : Math.abs(y-center) < 51 ||
      (zone === 'golden-circle' && (distance < 135 || distance > 239)) ||
      (zone === 'middle-ring' && (distance < 304 || distance > 318)) ||
      (zone === 'royal-booths' && (distance < 383 || distance > 398));
  if (outside) return 'Keep table ' + unit.code + ' inside its zone and clear of the aisles.';
  const other = units.find(t => t.id !== unit.id && Math.hypot(t.x - x, t.y - y) < tableRadius * 2);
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
