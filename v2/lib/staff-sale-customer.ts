import {createHash} from 'node:crypto';
import {normalizeBookingCustomer,validateBookingCreate,getFirstBookingCreateError} from '@/lib/bookingCreateValidation';
import {findBookingCustomer} from '@/lib/bookingCustomerIdentity';
import {getPhoneLookupVariants,normalizePhoneForComparison} from '@/lib/phone';
import {atomic,db} from './db';
import {assertShow,assertStaff} from './staff';
import {assertStaffAvailable} from './maintenance';
import {installCustomers,scopedPerson} from './customers';
import {expectInput,RequestError,type Access} from './access';
import type {Actor} from './common';

type Contact=ReturnType<typeof normalizeBookingCustomer>;
type Link={id:number;stamp:string;match:'selected'|'email'|'mobile'};
const stale='This customer profile has changed or is no longer available. Search again before continuing.';
const invalid='Enter a name, email address or mobile number.';
const digest=(input:unknown)=>createHash('sha256').update(JSON.stringify(input)).digest('hex');
function authority(user:Actor,show:number){
  assertStaffAvailable(user);
  assertStaff(user,'bookings:manage');
  assertShow(user,'bookings:manage',show);
  const row=db().prepare(`SELECT s.venue,a.version FROM shows s JOIN auth_accounts a ON a.id=?
    WHERE s.id=? AND a.enabled=1 AND a.factor IS NOT NULL AND a.role=?`).get(user.id,show,user.role);
  expectInput(row,'Sign in again to select a customer.',403);
  const grant=user.role==='owner'?0:db().prepare('SELECT revision FROM staff_grants WHERE actor=?').get(user.id)?.revision;
  return {actor:user.id,show,venue:String(row.venue),version:Number(row.version),grant};
}
type Scope=ReturnType<typeof authority>;

// The contact projection matches scopedPerson: explicit CRM fields first, then
// the earliest native purchaser at this venue. Imported names, notes and
// reassigned bookings supply no contact authority. Recheck the selected ID
// through the CRM reader so archived or merged records cannot be revived.
const contacts=`WITH candidates AS (
    SELECT customer id FROM customer_profiles WHERE archived=0 AND (venue=$venue OR venue IS NULL)
    UNION SELECT b.customer_id FROM bookings b JOIN shows s ON s.id=b.show_id WHERE b.imported=0 AND s.venue=$venue
  ), people AS (
    SELECT c.id,coalesce(json_extract(p.data,'$.name'),c.name) name,
      lower(trim(coalesce(json_extract(p.data,'$.email'),json_extract(b.details,'$.customer.email'),''))) email,
      coalesce(json_extract(p.data,'$.mobile'),json_extract(b.details,'$.customer.phone'),'') mobile
    FROM candidates k JOIN customers c ON c.id=k.id LEFT JOIN customer_profiles p ON p.customer=c.id
    LEFT JOIN bookings b ON b.id=(SELECT first.id FROM bookings first JOIN shows s ON s.id=first.show_id
      WHERE first.customer_id=c.id AND first.imported=0 AND s.venue=$venue ORDER BY first.id LIMIT 1)
    WHERE coalesce(p.archived,0)=0 AND json_extract(p.data,'$.mergedInto') IS NULL
      AND (p.venue=$venue OR (p.venue IS NULL AND (b.id IS NOT NULL OR
        (p.customer IS NOT NULL AND EXISTS(SELECT 1 FROM crm_booking_owner l JOIN bookings v ON v.id=l.booking_id
          JOIN shows s ON s.id=v.show_id WHERE l.customer_id=c.id AND s.venue=$venue)))))
  ) SELECT id,name,email,mobile FROM people WHERE (email<>'' OR mobile<>'') AND `;

function profile(scope:Scope,id:number,forSelection=true){
  let person;
  try{person=scopedPerson([scope.venue],id)}
  catch(error){if(error instanceof RequestError&&error.status===404)return null;throw error}
  if(person.archived||!person.email&&!person.mobile)return null;
  const buyer=normalizeBookingCustomer({name:person.name,email:person.email,phone:person.mobile});
  const [first,...parts]=buyer.name.split(/\s+/),last=parts.join(' ');
  if(forSelection&&(!first||!last||first.length>120||last.length>120||buyer.email.length>254||buyer.phone.length>40||
    [buyer.name,buyer.email,buyer.phone].some(v=>/\p{Cc}/u.test(v))||
    getFirstBookingCreateError(validateBookingCreate({customer:buyer,bookingSource:'admin',isTrustedStaff:true,isCreate:true,partySize:1}))))return null;
  const stamp=digest([scope,id,person.location,person.revision,first,last,buyer.email,buyer.phone]);
  return {id,stamp,first,last,email:buyer.email,phone:buyer.phone};
}
export type SaleCustomer=NonNullable<ReturnType<typeof profile>>;

export function searchSaleCustomers(access:Access,input:unknown){
  expectInput(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).length===2,invalid);
  const {show,lookup}=input as Record<string,unknown>;
  expectInput(typeof show==='number'&&Number.isSafeInteger(show)&&show>0&&typeof lookup==='string'&&
    lookup.length<=254&&!/\p{Cc}/u.test(lookup),invalid);
  const term=lookup.trim().toLowerCase();
  const digits=(normalizePhoneForComparison(term)||term).replace(/\D/g,'');
  const name=term.replace(/[^\p{L}' -]/gu,' ').trim();
  const email=term.includes('@');
  expectInput(!email||/^[^\s@]+@[^\s@]+$/.test(term),invalid);
  expectInput(email||digits.length>=7||name.length>=2,invalid);
  const guard=()=>{access.checkFresh();assertStaffAvailable(access.user);assertShow(access.user,'bookings:manage',show)};
  return atomic(()=>{
    const scope=authority(access.user,show);
    installCustomers();
    const where=email?'email=$term':digits.length>=7?"instr(mobile,$term)>0":'instr(lower(name),$term)>0';
    const rows=db().prepare(contacts+where+' ORDER BY name COLLATE NOCASE,id LIMIT 6')
      .all({venue:scope.venue,term:email?term:digits.length>=7?digits:name});
    const matches=rows.slice(0,5).flatMap(row=>{
      const result=profile(scope,Number(row.id));
      return result?[result]:[];
    });
    return {matches,more:rows.length>5};
  },guard);
}

// Both review and settlement call this inside the booking transaction. The
// application retains its own purchaser snapshot, never mutating the CRM row
// or giving the linked customer account access to this private staff order.
export function resolveSaleCustomer(user:Actor,show:number,buyer:Contact,id?:unknown,stamp?:unknown):Link|null{
  expectInput(db().isTransaction,'Open a booking transaction first.',409);
  const scope=authority(user,show);
  installCustomers();
  const explicit=id!==undefined||stamp!==undefined;
  if(explicit){
    expectInput(typeof id==='number'&&Number.isSafeInteger(id)&&id>0&&typeof stamp==='string'&&/^[a-f0-9]{64}$/.test(stamp),stale,409);
    const current=profile(scope,id);
    expectInput(current&&current.stamp===stamp&&current.first+' '+current.last===buyer.name&&
      current.email===buyer.email&&current.phone===buyer.phone,stale,409);
    return {id,stamp,match:'selected'};
  }
  const variants=getPhoneLookupVariants(buyer.phone);
  if(!buyer.email&&!variants.length)return null;
  const rows=db().prepare(contacts+`((email<>'' AND email=$email) OR mobile IN (SELECT value FROM json_each($mobile)))
    ORDER BY (email=$email) DESC,id LIMIT 51`).all({venue:scope.venue,email:buyer.email,mobile:JSON.stringify(variants)})
    .map(row=>({id:Number(row.id),email:String(row.email),mobile:String(row.mobile),first_name:String(row.name)}));
  const exact=rows.filter(row=>row.email&&row.email===buyer.email);
  expectInput(exact.length<=1&&(exact.length===1||rows.length<=50),'Choose the matching customer before continuing.',409);
  const match=findBookingCustomer(rows,buyer);
  if(!match)return null;
  const current=profile(scope,match.id,false);
  expectInput(current,stale,409);
  return {id:match.id,stamp:current.stamp,match:exact.length?'email':'mobile'};
}

// A native profile without a CRM edit normally projects its earliest booking's
// contact. Retain that exact baseline before the first staff sale can be edited.
// Existing CRM profiles and customers shared with other venues remain untouched.
export function freezeSaleCustomer(user:Actor,show:number,id:number){
  const store=db();
  expectInput(store.isTransaction,'Open a booking transaction first.',409);
  const scope=authority(user,show);
  expectInput(store.prepare(`SELECT 1 FROM bookings b WHERE b.customer_id=? AND b.show_id=?
    AND b.imported=0 AND b.source='admin' AND b.status='confirmed'
    AND json_extract(b.details,'$.createdByStaffId')=? AND json_extract(b.details,'$.customerMatch') IS NOT NULL`)
    .get(id,show,user.id),stale,409);
  if(store.prepare('SELECT 1 FROM customer_profiles WHERE customer=?').get(id))return;
  const person=scopedPerson([scope.venue],id);
  if(person.restricted)return;
  const {name,email,mobile}=person;
  store.prepare(`INSERT INTO customer_profiles(customer,venue,data,revision,archived,created)
    VALUES(?,?,?,0,0,NULL)`).run(id,person.location,JSON.stringify({name,email,mobile}));
}
