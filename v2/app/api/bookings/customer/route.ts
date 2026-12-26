import {AuthError,staffRequestAccess} from '../../../../lib/auth';
import {assertStaff} from '../../../../lib/staff';
import {expectInput,RequestError} from '../../../../lib/access';
import {reassignCustomer} from '../../../../lib/reassign-customer';
import {BookingLockError} from '../../../../lib/booking-locks';
import {boundedBytes} from '../../../../lib/request-size';

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(request:Request){
  try{
    const access=await staffRequestAccess(request);
    if(access instanceof Response)return access;
    if(!access)return reply({error:'Sign in again to change the linked customer.'},401);
    assertStaff(access.user,'bookings:manage');
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Invalid request.',415);
    const bytes=await boundedBytes(request,8192);
    let input;
    try{input=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes))}catch{return reply({error:'Invalid request.'},400)}
    return reply(reassignCustomer(access,input));
  }catch(error){
    if(error instanceof AuthError||error instanceof RequestError)
      return reply({error:error.message,lockLost:error instanceof BookingLockError},error.status);
    return reply({error:'The customer change could not be confirmed. Check the booking before retrying.'},503);
  }
}
