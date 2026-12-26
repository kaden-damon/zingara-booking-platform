import { db } from './db';
import type { Actor, Venue } from './common';

export type EnquiryFilters = Partial<Record<'q'|'kind'|'venue'|'show'|'page', string>>;
type Performance = { id: number; date: string; time: string; venue: Venue };
type Enquiry = Performance & {
  ref: string; created: string; kind: 'corporate' | 'waitlist'; guests: number;
  section: string; name: string; company: string; callback: number;
  email: string; phone: string; requests: string;
};

const pageSize = 20;
const source = ` FROM guest_orders o
  JOIN shows s ON s.id=json_extract(o.summary,'$.showId')
  WHERE o.booking_id IS NULL AND o.enquiry IS NOT NULL
  AND json_extract(o.summary,'$.kind') IN ('corporate','waitlist')`;
const showFields = 's.id,s.venue,s.date,s.time';

export function enquiries(actor: Actor, filter: EnquiryFilters) {
  if (actor.role !== 'owner') throw new Error('Owner access required.');
  const store = db();
  // Guest checkout creates its own ledger on first use. This reader never initializes it.
  if (!store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='guest_orders'").get())
    return { rows: [] as Enquiry[], performances: [] as Performance[], page:1, pages:1, total:0 };
  const performances = store.prepare('SELECT DISTINCT '+showFields+source+' ORDER BY s.date DESC,s.time DESC,s.id DESC')
    .all() as unknown as Performance[];
  const args: string[] = [];
  let where = source;
  const reference = filter.q?.trim().slice(0,90);
  if (reference) {
    where += ' AND instr(upper(o.ref), upper(?))>0';
    args.push(reference);
  }
  for (const [column,value] of [["json_extract(o.summary,'$.kind')",filter.kind],['s.venue',filter.venue],['s.id',filter.show]] as const) {
    if (value) {
      where += ' AND '+column+'=?';
      args.push(value);
    }
  }
  const total = Number(store.prepare('SELECT count(*) n'+where).get(...args)?.n);
  const pages = Math.max(1,Math.ceil(total/pageSize));
  const page = Math.max(1, Math.min(pages,Math.trunc(Number(filter.page)||1)));
  const rows = store.prepare(`SELECT ${showFields},o.ref,o.created,
    json_extract(o.summary,'$.kind') kind, json_extract(o.summary,'$.guests') guests,
    json_extract(o.summary,'$.section') section, json_extract(o.enquiry,'$.customer.name') name,
    json_extract(o.enquiry,'$.customer.email') email, json_extract(o.enquiry,'$.customer.phone') phone,
    json_extract(o.enquiry,'$.company') company, json_extract(o.enquiry,'$.callback') callback,
    json_extract(o.enquiry,'$.requests') requests
    ${where} ORDER BY o.created DESC, o.rowid DESC LIMIT ? OFFSET ?`)
    .all(...args,pageSize,(page-1)*pageSize) as unknown as Enquiry[];
  return {rows,performances,total,page,pages};
}
