import type {normalizeBookingCustomer} from '@/lib/bookingCreateValidation';
import type {Access} from './access';
import type {Zone} from './common';
import {activeClaim} from './checkout-holds';
import {readBookingContact} from './register-edits';
import {db} from './db';

export function duplicateReferences(user:Access['user'],show:number,guests:number,zone:Zone,total:number,
  customer:ReturnType<typeof normalizeBookingCustomer>){
  const email=customer.email?.trim().toLowerCase();
  const mobile=customer.phone?.replace(/\D/g,'').slice(-9);
  if(!email&&!mobile)return [];
  const active=activeClaim(Date.now());
  const candidates=db().prepare(`SELECT b.ref FROM bookings b WHERE b.show_id=? AND b.guests=? AND b.zone=?
    AND b.total=? AND b.archived=0 AND b.status IN ('new','confirmed','pending_payment','checked_in')${active.sql}
    ORDER BY b.created DESC,b.id DESC`).all(show,guests,zone,total,...active.args);
  const refs:string[]=[];
  for(const candidate of candidates){
    const ref=String(candidate.ref);
    const current=readBookingContact(user,ref).values;
    if(email?current.email.trim().toLowerCase()===email:current.phone.replace(/\D/g,'').endsWith(mobile!))refs.push(ref);
    if(refs.length===10)break;
  }
  return refs;
}
