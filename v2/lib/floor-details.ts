import {getBookingDietaryAddonId} from '@/lib/bookingAddons';
import {getDietaryRequirementsProjection} from '@/lib/bookingMetadataDraft';
import {expectInput,type Access} from './access';
import {db} from './db';
import {floorVenue,readFloorInTransaction} from './floor-store';
import {states,statuses} from './register';
import {readBookingContact} from './register-edits';
import {assertShow} from './staff';

const stale='This booking or floor changed. Review the latest floor.';
const selectionError='Choose a booking on this floor.';

function selection(params:URLSearchParams){
  const fields=['show','revision','party','reference'];
  expectInput(params.size===fields.length&&fields.every(k=>params.has(k)),selectionError);
  function id(key:string){
    const text=params.get(key)??'';
    const value=Number(text);
    expectInput(/^(?:0|[1-9]\d*)$/.test(text)&&Number.isSafeInteger(value)&&(key==='revision'||value>0),selectionError);
    return value;
  }
  const reference=params.get('reference')??'';
  expectInput(/^ZNG-[A-Z0-9]{6}$/.test(reference),selectionError);
  return {show:id('show'),revision:id('revision'),party:id('party'),reference};
}

const text=(value:unknown)=>typeof value==='string'?value.trim():'';
function attendee(value:unknown){
  const name=text(value);
  return /^(guest\s*\d+|unnamed guest(\s*\d+)?)$/i.test(name)?'':name;
}

function namedTicket(party:number,ref:string){
  const store=db();
  if(!store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='guest_ticket_names'").get())return '';
  // Checkout labels the lead ticket with the purchaser by default. Only a
  // deliberate name edit is independent evidence of an attending guest.
  const labels=store.prepare(`SELECT n.name FROM tickets t JOIN guest_ticket_names n ON n.id=t.id
    WHERE t.booking_id=? AND t.status IN ('valid','checked_in')
      AND EXISTS(SELECT 1 FROM events e WHERE e.target=? AND e.action='ticket.name-edited'
        AND json_extract(e.data,'$.id')=t.id) ORDER BY t.id`).all(party,ref);
  return labels.map(row=>attendee(row.name)).find(Boolean)??'';
}

function orders(addons:unknown){
  if(!Array.isArray(addons))return null;
  const meals:{name:string;quantity:number}[]=[];
  for(const item of addons){
    const name=text(item?.name);
    if(!name||!getBookingDietaryAddonId({id:text(item?.id),name}))continue;
    if(!Number.isSafeInteger(item.quantity)||item.quantity<=0)return null;
    meals.push({name,quantity:item.quantity});
  }
  return meals;
}

export type PartyDetails=ReturnType<typeof floorDetails>;
export function floorDetails(access:Access,params:URLSearchParams){
  const selected=selection(params);
  const {show,revision,party,reference}=selected;
  const store=db();
  store.exec('BEGIN');
  try{
    access.check();
    assertShow(access.user,'tables:manage',show);
    assertShow(access.user,'bookings:manage',show);
    floorVenue(show);
    // Only a plan already opened in Floor Studio is eligible. Never install
    // operational tables, take a lease, or change a claim while reading.
    expectInput(store.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='floor_changes'").get(),stale,409);
    const plan=readFloorInTransaction(access.user,show);
    expectInput(plan.canSeat&&plan.revision===revision&&plan.parties.some(p=>p.id===party&&p.ref===reference),stale,409);
    const row=store.prepare(`SELECT status,payment,imported,
      CASE WHEN imported=0 AND json_type(details,'$.addons')='array' THEN json_extract(details,'$.addons') END addons
      FROM bookings WHERE id=? AND show_id=? AND ref=?`).get(party,show,reference);
    expectInput(row,stale,409);
    // Booking-specific corrections overlay immutable imports. No customer
    // profile, contact, fee, payment amount or ticket data leaves the server.
    const {values}=readBookingContact(access.user,reference);
    const notes=text(values.notes);
    const dietary=getDietaryRequirementsProjection(notes);
    const status=String(row.status),payment=String(row.payment);
    const result={
      ...selected,
      bookingStatus:Object.hasOwn(statuses,status)?statuses[status as keyof typeof statuses]:'Unavailable',
      paymentStatus:Object.hasOwn(states,payment)?states[payment as keyof typeof states]:'Unavailable',
      attending:attendee(values.attending)||(!row.imported?namedTicket(party,reference):''),
      meals:row.addons?orders(JSON.parse(String(row.addons))):null,
      dietary:dietary??'',requests:text(values.requests),
      notes:dietary?notes.replace(/^Dietary: (.+)$/m,'').trim():notes,
      imported:!!row.imported,
    };
    store.exec('COMMIT');
    access.check();
    return result;
  }catch(error){
    if(store.isTransaction)store.exec('ROLLBACK');
    throw error;
  }
}
