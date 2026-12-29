import {AuthError,staffRequestAccess} from '../../../../lib/auth';
import {assertStaff,operationalProfile} from '../../../../lib/staff';
import {expectInput,RequestError} from '../../../../lib/access';
import {amendGuests} from '../../../../lib/amend';
import {BookingLockError} from '../../../../lib/booking-locks';
import {FloorError} from '../../../../lib/floor-store';
import {boundedBytes} from '../../../../lib/request-size';

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(request:Request){
  try{
    const access=await staffRequestAccess(request);
    if(access instanceof Response)return access;
    if(!access)return reply({error:'Sign in again to change guest numbers.'},401);
    if(!operationalProfile(access.user))assertStaff(access.user,'bookings:reconcile');
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Invalid request.',415);
    const bytes=await boundedBytes(request,8192);
    let input;
    try{input=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes))}catch{return reply({error:'Invalid request.'},400)}
    return reply(amendGuests(access,input));
  }catch(error){
    if(error instanceof AuthError||error instanceof RequestError||error instanceof FloorError)
      return reply({error:error.message,lockLost:error instanceof BookingLockError},error.status);
    return reply({error:'The guest change could not be confirmed. Check the booking before retrying.'},503);
  }
}
