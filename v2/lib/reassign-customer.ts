import {createHash} from 'node:crypto';
import {atomic,audit,db} from './db';
import {canStaff,staffAuthority} from './staff';
import type {Actor} from './common';
import {expectInput,type Access} from './access';
import {customerDirectory,installCustomers,scopedPerson,type Customer} from './customers';
import {assertBookingEditor,requiredHolder} from './booking-locks';
import {readBookingContact} from './register-edits';

const digest=(input:unknown)=>createHash('sha256').update(JSON.stringify(input)).digest('hex');
const changed='The booking or profile changed. Search again before saving.';
export function canReassign(user:Actor,venue?:string){
  return ['super-admin','venue-manager','box-office-manager'].includes(staffAuthority(user)?.role??'')
    &&canStaff(user,'bookings:manage',venue);
}
const option=(person:Customer)=>({id:person.id,name:person.name,email:person.email,mobile:person.mobile,
  stamp:digest([person.id,person.name,person.email,person.mobile,person.revision,person.location,person.archived])});
export type CustomerChoices={revision:string;current:string;matches:ReturnType<typeof option>[];more:boolean};

// The source identity is part of imported evidence and signed agreements.
// Only the current CRM association follows this change. Booking recipients never do.
export function reassignCustomer(access:Access,input:unknown){
  const {user}=access;
  expectInput(canReassign(user),'Management permission is required.',403);
  expectInput(input&&typeof input==='object'&&!Array.isArray(input),'Check this change.');
  const {ref,editor,lockId,action,query,revision,customer,stamp,request,reason}=input as Record<string,unknown>;
  expectInput(typeof ref==='string'&&ref.length<=64&&(action==='search'||action==='save'),'Check this change.');
  const holder=requiredHolder(editor,lockId);
  return atomic(()=>{
    const store=db();
    installCustomers();
    const row=store.prepare(`SELECT b.id,b.archived,b.customer_id,s.venue,l.customer_id linked,
      p.venue profile_venue,coalesce(json_extract(p.data,'$.name'),c.name) name,
      (SELECT max(event_id) FROM booking_customer_changes WHERE booking_id=b.id) last
      FROM bookings b JOIN shows s ON s.id=b.show_id JOIN crm_booking_owner l ON l.booking_id=b.id
      JOIN customers c ON c.id=l.customer_id LEFT JOIN customer_profiles p ON p.customer=c.id
      WHERE b.ref=?`).get(ref);
    expectInput(row&&canReassign(user,String(row.venue)),'Management permission is required for this venue.',403);
    expectInput(!row.archived,'Restore the booking before editing.',409);
    const venue=String(row.venue),booking=Number(row.id);
    assertBookingEditor(user,ref,booking,holder,3*60_000);
    const version=digest([row,readBookingContact(user,ref).revision]);
    if(action==='search'){
      expectInput(typeof query==='string'&&query.trim().length>=2&&query.length<=120,'Enter a name, email or mobile.');
      const result=customerDirectory(user,'customers',{venue,search:query.trim()},25);
      const current=row.profile_venue&&!canStaff(user,'bookings:manage',String(row.profile_venue))?'Restricted profile':String(row.name);
      return {revision:version,current,matches:result.customers.filter(c=>c.id!==row.linked).map(option),
        more:result.pages>1} satisfies CustomerChoices;
    }
    expectInput(typeof customer==='number'&&Number.isSafeInteger(customer)&&customer>0&&
      typeof revision==='string'&&typeof stamp==='string'&&typeof request==='string'&&/^[\da-f-]{36}$/i.test(request)
      &&typeof reason==='string'&&reason.trim().length>=5&&reason.length<=1000&&!/\p{Cc}/u.test(reason),
    'Choose a customer and enter a reason of at least five characters.');
    const candidate=scopedPerson([venue],customer);
    expectInput(!candidate.archived&&option(candidate).stamp===stamp,changed,409);
    const fingerprint=digest([user.id,editor,ref,revision,customer,stamp,reason.trim()]);
    const prior=store.prepare('SELECT event_id,fingerprint FROM booking_customer_changes WHERE request=?').get(request);
    if(prior){
      expectInput(prior.fingerprint===fingerprint&&prior.event_id===row.last&&row.linked===customer,changed,409);
      return {ref,customer};
    }
    expectInput(version===revision,changed,409);
    if(row.linked===customer)return {ref,customer};
    audit(user.id,'booking.customer-reassigned',ref,{from:row.linked,to:customer});
    store.prepare(`INSERT INTO booking_customer_changes(event_id,booking_id,previous,current,before_name,after_name,reason,request,fingerprint)
      VALUES(last_insert_rowid(),?,?,?,?,?,?,?,?)`).run(booking,row.linked,customer,row.name,candidate.name,reason.trim(),request,fingerprint);
    assertBookingEditor(user,ref,booking,holder,3*60_000);
    return {ref,customer};
  },access.check);
}
