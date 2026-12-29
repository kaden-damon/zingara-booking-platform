import {activePause} from './communications-pauses';
import {createHash} from 'node:crypto';
import {buildDuplicateIntegrityGroups,type DuplicateIntegrityRecord} from '@/lib/duplicateIntegrity';
import {normalizePhoneForComparison} from '@/lib/phone';
import {expectInput} from './access';
import {db,audit} from './db';
import {staffVenues} from './staff';
import {venues,type Actor,type Venue} from './common';
import type {Customer} from './customers';
import {personFields,type PersonValues} from './customer-fields';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const exists=(name:string)=>!!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
const normalized=(value:string)=>value.trim().replace(/\s+/g,' ').toLowerCase();

export function potentialDuplicates(user:Actor){
  const scope=staffVenues(user,'bookings:manage');
  expectInput(scope.length,'Booking management required.',403);
  const rows=db().prepare(`SELECT b.id,b.ref,b.customer_id,b.source,b.guests,b.status,b.payment,b.zone,b.total,b.paid,b.balance,b.created,
    s.id show,s.time,s.date,s.venue,c.name,json_extract(b.details,'$.customer.email') email,json_extract(b.details,'$.customer.phone') mobile,
    (SELECT count(*) FROM tickets t WHERE t.booking_id=b.id) ticketCount,
    (SELECT group_concat(t.code,', ') FROM tables t WHERE t.show_id=s.id AND t.booking_id=b.id) assignments
    FROM bookings b JOIN customers c ON c.id=b.customer_id JOIN shows s ON s.id=b.show_id
    WHERE b.imported=0 AND b.archived=0 AND s.venue IN (SELECT value FROM json_each(?))
      AND b.status IN ('confirmed','checked_in','pending_payment','new') ORDER BY b.id`).all(JSON.stringify(scope));
  // Imported dates are day-only. The release 5/30-minute rules require real timestamps.
  const records=rows.flatMap((row):DuplicateIntegrityRecord[]=>{
    const createdAt=String(row.created).replace(' ','T')+'Z';
    if(!createdAt.includes('T')||!Number.isFinite(Date.parse(createdAt)))return [];
    const email=String(row.email??''),mobile=String(row.mobile??'');
    return [{
      id:String(row.id),reference:String(row.ref),bookingStatus:String(row.status),status:String(row.payment),
      amount:Number(row.total)/100,amountPaid:Number(row.paid)/100,outstanding:Number(row.balance)/100,
      customer:String(row.name),email,mobile,createdAt,createdBy:row.source==='online'?'Public Online':'Not recorded',
      customerIdentity:[row.customer_id,normalized(email),mobile.replace(/\D/g,'')].join('|'),
      capacityPax:Number(row.guests),pax:Number(row.guests),showId:String(row.show),
      source:String(row.source),recordType:row.source==='corporate-direct'?'corporate-booking':'standard-booking',
      company:'',seatingZone:String(row.zone??''),showLabel:venues[row.venue as Venue]+' · '+row.date+' · '+row.time,
      ticketCount:Number(row.ticketCount),tableAssignments:row.assignments?[String(row.assignments)]:[],
    }];
  });
  return buildDuplicateIntegrityGroups(records);
}

export function mergePreview(user:Actor,survivor:Customer,duplicate:Customer){
  if(user.role!=='owner'||survivor.id===duplicate.id||survivor.archived||duplicate.archived||!exists('guest_orders')||
    !survivor.email||!survivor.mobile||!survivor.visits||!duplicate.visits||survivor.importedCompany||duplicate.importedCompany||
    normalized(survivor.name)!==normalized(duplicate.name)||normalized(survivor.email)!==normalized(duplicate.email)||
    survivor.location!==duplicate.location)return null;
  const phone=normalizePhoneForComparison(survivor.mobile);
  if(!phone||normalizePhoneForComparison(duplicate.mobile)!==phone)return null;
  const ids=[survivor.id,duplicate.id];
  // A merge cannot silently supersede a manager's explicit link or detach proof.
  if(exists('booking_customer_changes')&&db().prepare(`SELECT 1 FROM booking_customer_changes x
    JOIN bookings b ON b.id=x.booking_id WHERE x.current IN (?,?) OR b.customer_id IN (?,?) LIMIT 1`).get(...ids,...ids))return null;
  if(ids.some(id=>activePause(id,'email')||activePause(id,'push')))return null;
  const rows=db().prepare(`SELECT b.id,b.customer_id,b.ref,b.imported,b.archived,b.status,b.payment,b.show_id,b.details,b.paid,b.balance,
    b.total,b.source,b.guests,c.name,o.actor FROM bookings b JOIN customers c ON c.id=b.customer_id
    LEFT JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref WHERE b.customer_id IN (?,?) ORDER BY b.id`).all(...ids);
  if(rows.length!==survivor.visits+duplicate.visits||!rows[0]?.actor||rows.some(b=>{
    const purchaser=JSON.parse(String(b.details)).customer;
    return b.imported||b.archived||b.source!=='online'||!['confirmed','checked_in'].includes(String(b.status))||
      b.actor!==rows[0].actor||b.name!==rows[0].name||!purchaser?.name||!purchaser.email||
      normalized(purchaser.name)!==normalized(survivor.name)||normalized(purchaser.email)!==normalized(survivor.email)||
      normalizePhoneForComparison(purchaser.phone)!==phone;
  }))return null;
  if(exists('balance_links')&&db().prepare(`SELECT 1 FROM balance_links l JOIN bookings b ON b.id=l.booking
    WHERE b.customer_id IN (?,?) AND l.status='active'`).get(...ids))return null;
  // 20261019143000 preserves the union of active company links. Bind the
  // company revisions as well as the relationship to the review.
  const links=db().prepare(`SELECT l.*,c.venue,c.archived,c.revision,json_extract(c.data,'$.legalName') name
    FROM customer_links l JOIN customer_companies c ON c.id=l.company
    WHERE l.customer IN (?,?) ORDER BY l.customer,l.company`).all(...ids);
  const existing=new Set(links.filter(l=>l.customer===survivor.id&&l.active).map(l=>l.company));
  const additions=links.filter(l=>l.customer===duplicate.id&&l.active&&!existing.has(l.company));
  if(additions.some(l=>l.archived||!l.name||survivor.location&&survivor.location!==l.venue))return null;
  const values=Object.fromEntries((Object.keys(personFields) as (keyof PersonValues)[]).map(k=>[k,survivor[k]||duplicate[k]]));
  for(const k of ['jobTitle','vip','dietary'] as const)if(survivor[k]&&duplicate[k]&&survivor[k]!==duplicate[k])return null;
  values.notes=[...new Set([survivor.notes,duplicate.notes].filter(Boolean))].join('\n\n');
  if(values.notes.length>2000)return null;
  return {signature:hash([survivor,duplicate,rows,links]),values,additions,refs:rows.filter(r=>r.customer_id===duplicate.id).map(r=>String(r.ref))};
}
export function mergeNativeProfiles(user:Actor,survivor:Customer,duplicate:Customer,signature:unknown,reason:unknown,request:string){
  expectInput(db().isTransaction&&user.role==='owner','Owner access required.',403);
  const preview=mergePreview(user,survivor,duplicate);
  expectInput(preview&&preview.signature===signature,'The profiles or related records changed. Review them again.',409);
  expectInput(typeof reason==='string'&&reason.trim().length>=5&&reason.length<=255,'Enter a short Management Note.');
  const changed=db().prepare('UPDATE bookings SET customer_id=? WHERE customer_id=?').run(survivor.id,duplicate.id);
  expectInput(changed.changes===preview.refs.length,'The related bookings have changed.',409);
  const link=db().prepare(`INSERT INTO customer_links(customer,company,active) VALUES(?,?,1)
    ON CONFLICT(customer,company) DO UPDATE SET active=1 WHERE active=0`);
  for(const addition of preview.additions){
    expectInput(link.run(survivor.id,addition.company).changes===1,'Review the company links again.',409);
    audit(user.id,'customer.link','customers/'+survivor.id,{company:addition.company,from:duplicate.id});
  }
  db().prepare('UPDATE customer_links SET active=0 WHERE customer=? AND active=1').run(duplicate.id);
  const save=db().prepare(`INSERT INTO customer_profiles VALUES(?,?,?,1,?,?) ON CONFLICT(customer) DO UPDATE SET
    data=excluded.data,revision=revision+1,archived=excluded.archived`);
  save.run(survivor.id,survivor.location,JSON.stringify(preview.values),0,survivor.created);
  const original=Object.fromEntries((Object.keys(personFields) as (keyof PersonValues)[]).map(key=>[key,duplicate[key]]));
  save.run(duplicate.id,duplicate.location,JSON.stringify({...original,mergedInto:survivor.id}),1,duplicate.created);
  db().prepare(`INSERT INTO customer_actions(request,fingerprint,subject,entity,revision,actor,action,changes)
    VALUES(?,?,'customers',?,?,?,'merged',?)`).run('duplicate:'+request,signature as string,duplicate.id,duplicate.revision+1,user.id,
    JSON.stringify([String(survivor.id),reason.trim()]));
  for(const ref of preview.refs)audit(user.id,'booking.customer-merged',ref,{from:duplicate.id,to:survivor.id});
  return [String(duplicate.id),reason.trim(),...preview.refs,...preview.additions.map(a=>String(a.name))];
}
