import { AuthError, staffRequestAccess } from '../../../lib/auth';
import {assertStaff} from '../../../lib/staff';
import {BookingLockError} from '../../../lib/booking-locks';
import { BookingEditError, saveLockedBookingContact } from '../../../lib/register-edits';

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return reply({error:'Sign in again to save this booking.'},401);
  try{
    assertStaff(access.user,'bookings:manage');
    if(request.headers.get('content-type')?.split(';')[0]!=='application/json')return reply({error:'Invalid request.'},415);
    const bytes=Number(request.headers.get('content-length'));
    if(!Number.isSafeInteger(bytes)||bytes<2||bytes>32*1024)return reply({error:'Check the length of your changes.'},413);
    const body=await request.json().catch(()=>null);
    access.check();
    return reply(saveLockedBookingContact(access.user,body,access.check));
  }catch(error){
    if(error instanceof AuthError)return reply({error:error.message},error.status);
    if(error instanceof BookingLockError)return reply({error:error.message,lockLost:true},error.status);
    if(error instanceof BookingEditError)return reply({error:error.message,latest:error.latest},error.status);
    return reply({error:'Save could not be confirmed. Retry to check this change.'},503);
  }
}
