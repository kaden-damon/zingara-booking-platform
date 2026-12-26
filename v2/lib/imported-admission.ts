import {createHash} from 'node:crypto';
import {corporatePartySizeThreshold} from '@/lib/bookingClassification';
import {normalizeShowCustomPricing} from '@/lib/showSpecificPricing';
import {expectInput,validDate} from './access';
import {requiresFullPayment,today} from './availability';
import {db} from './db';
import {zones,type Zone} from './common';
import {bookingGuestSql} from './register-edits';

const review='Imported ticket evidence is incomplete or has changed. Review the original booking before admission.';
export function proven(condition:unknown):asserts condition{expectInput(condition,review,409);}
export const digest=(s:string)=>createHash('sha256').update(s).digest('hex');

export function installImportedAdmissions(){
  db().exec(`CREATE TABLE IF NOT EXISTS imported_admission_evidence(
    booking_id INTEGER PRIMARY KEY REFERENCES bookings,show_id INTEGER NOT NULL REFERENCES shows,
    snapshot TEXT NOT NULL,required INTEGER NOT NULL CHECK(required>0),
    population TEXT NOT NULL CHECK(json_valid(population))
  );
  CREATE INDEX IF NOT EXISTS imported_performance ON imported_admission_evidence(show_id);
  CREATE TRIGGER IF NOT EXISTS import_admission_preserve BEFORE UPDATE ON imported_admission_evidence
    BEGIN SELECT RAISE(ABORT,'Imported evidence is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS import_admission_keep BEFORE DELETE ON imported_admission_evidence
    BEGIN SELECT RAISE(ABORT,'Imported evidence is retained'); END;
  CREATE TRIGGER IF NOT EXISTS imported_digest_keep BEFORE DELETE ON admission_tickets WHEN OLD.sealed=''
    BEGIN SELECT RAISE(ABORT,'Imported ticket identity is retained'); END;
  CREATE TRIGGER IF NOT EXISTS imported_digest_preserve BEFORE UPDATE ON admission_tickets WHEN OLD.sealed=''
    BEGIN SELECT RAISE(ABORT,'Imported ticket identity is immutable'); END;`);
}

export const importedEvidenceInstalled=()=>!!db().prepare(
  "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='imported_admission_evidence'").get();

type SourceRow={id:number;ref:string;show_id:number;customer_id:number;source:string;guests:number;payment:string;
  zone:Zone;total:number;paid:number;balance:number;details:string;date:string;time:string;venue:string;pricing:string;name:string};
type SourceTicket={id:number;status:string;digest:string|null;sealed:string|null;at:string|null;used:number|null};
export type Population={id:number;index:number;name:string;digest:string}[];

// No identity or entitlement can be recovered from the anonymous projection by itself.
// Bind the imported source rows without copying a pass, receipt reference or customer contact.
export function importedSnapshot(id:number,show:number){
  const store=db();
  proven(store.isTransaction);
  const row=store.prepare(`SELECT b.id,b.ref,b.show_id,b.customer_id,b.source,b.guests,b.payment,b.zone,b.total,b.paid,
    b.balance,b.details,s.date,s.time,s.venue,s.pricing,${bookingGuestSql()} name
    FROM bookings b JOIN shows s ON s.id=b.show_id JOIN customers c ON c.id=b.customer_id
    WHERE b.id=? AND b.show_id=? AND b.imported=1 AND b.archived=0 AND b.status='confirmed'
      AND b.entitlements='[]' AND s.buyout=0 AND s.status IN ('active','sold_out','sold-out','inactive','blackout','special_event')`)
    .get(id,show) as unknown as SourceRow|undefined;
  proven(row && validDate(row.date) && row.date>=today() && Object.hasOwn(zones,row.zone));
  const {name,...source}=row;
  const metadata=JSON.parse(source.details);
  const pricing=JSON.parse(source.pricing);
  proven(pricing && typeof pricing==='object' && !Array.isArray(pricing) &&
    (pricing.paymentPolicy==null || ['standard','full-payment-only'].includes(pricing.paymentPolicy)));
  proven(['admin','online'].includes(source.source) && ['customer_public','admin_staff','data_import'].includes(metadata?.origin) &&
    metadata.corporate===false && !metadata.corporateRequestId && source.guests>0 && source.guests<corporatePartySizeThreshold &&
    [source.guests,source.total,source.paid,source.balance].every(Number.isSafeInteger) &&
    source.total>0 && source.paid>0 && source.balance>=0 && source.paid+source.balance===source.total &&
    source.payment===(source.balance?'deposit_paid':'fully_paid'));
  const receipts=store.prepare('SELECT id,amount,fee,status FROM receipts WHERE booking_id=? ORDER BY id').all(id);
  proven(receipts.every(r=>Number.isSafeInteger(r.amount)&&Number(r.amount)>0 &&
    (r.status==='fully_paid'||r.status==='deposit_paid')) && receipts.reduce((n,r)=>n+Number(r.amount),0)===source.paid);
  const tickets=store.prepare(`SELECT t.id,t.status,a.digest,a.sealed,d.ticket used,e.created at FROM tickets t
    LEFT JOIN admission_tickets a ON a.ticket=t.id AND a.show_id=?
    LEFT JOIN admissions d ON d.ticket=t.id AND d.booking_id=t.booking_id AND d.show_id=?
    LEFT JOIN events e ON e.id=d.event_id AND e.target=? AND e.action='ticket.admitted'
      AND json_extract(e.data,'$.ticket')=t.id AND json_extract(e.data,'$.show')=d.show_id
    WHERE t.booking_id=? ORDER BY t.id`).all(show,show,source.ref,id) as unknown as SourceTicket[];
  proven(tickets.length===source.guests && tickets.every(t=>t.status==='valid' && !!t.used===!!t.at));
  const snapshot=digest(JSON.stringify([source,receipts,tickets.map(t=>t.id)]));
  return {source,receipts,tickets,name,snapshot};
}

export function importedInspection(id:number,show:number,matched:number|null){
  proven(importedEvidenceInstalled());
  const store=db();
  const proof=store.prepare('SELECT snapshot,required,population FROM imported_admission_evidence WHERE booking_id=? AND show_id=?')
    .get(id,show);
  proven(proof);
  const {source:b,snapshot,tickets:rows,name}=importedSnapshot(id,show);
  proven(proof.snapshot===snapshot && Number.isSafeInteger(proof.required) &&
    Number(proof.required)>0 && Number(proof.required)<=b.paid);
  expectInput(!b.balance || !requiresFullPayment(b.date,normalizeShowCustomPricing(JSON.parse(b.pricing))),
    'Full payment is required before check-in.',409);
  const population:Population=JSON.parse(String(proof.population));
  proven(Array.isArray(population) && population.length===b.guests && new Set(population.map(p=>p.id)).size===b.guests);
  const tickets=population.map((member,i)=>{
    const t=rows.find(r=>r.id===member.id);
    proven(t && t.digest && t.sealed==='' && t.digest===member.digest && member.index===i+1 && typeof member.name==='string');
    return {id:t.id,status:t.used?'checked_in':'valid',at:t.at,name:member.name};
  });
  const tables=store.prepare('SELECT code FROM tables WHERE show_id=? AND booking_id=? ORDER BY code')
    .all(show,id).map(t=>String(t.code));
  const entered=tickets.filter(t=>t.status==='checked_in').length;
  proven(matched===null || tickets.some(t=>t.id===matched));
  return {ref:b.ref,name,show,imported:true,zone:zones[b.zone],tables,guests:b.guests,entered,balance:b.balance,
    version:digest(JSON.stringify([snapshot,name,tickets,matched,tables])),matched,tickets};
}
