import {AuthError,passiveRequestAccess,staffRequestAccess} from '../../../../lib/auth';
import {RequestError} from '../../../../lib/access';
import {changeBookingLock} from '../../../../lib/booking-locks';
import {boundedBytes} from '../../../../lib/request-size';
import {assertStaff} from '../../../../lib/staff';

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const denied=()=>reply({error:'Sign in again to edit this booking.'},401);

export async function POST(request:Request){
  try{
    // Authentication must not refresh idle time before we know whether this
    // is a background heartbeat, a pagehide cleanup or a staff action.
    const original=await passiveRequestAccess();
    if(!original)return denied();
    assertStaff(original.user,'bookings:manage');
    if(request.headers.get('content-type')?.split(';')[0]!=='application/json')return reply({error:'Invalid request.'},415);
    const bytes=await boundedBytes(request,2048);
    let input;
    try{input=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes))}catch{return reply({error:'Invalid request.'},400)}
    const passive=input?.action==='heartbeat'||input?.action==='release';
    const access=passive?original:await staffRequestAccess(request);
    if(access instanceof Response)return access;
    if(!access||access.user.id!==original.user.id)return denied();
    original.check();
    return reply(changeBookingLock(access,input));
  }catch(error){
    if(error instanceof AuthError||error instanceof RequestError)return reply({error:error.message},error.status);
    return reply({error:'Editing access could not be confirmed. Try again.'},503);
  }
}
