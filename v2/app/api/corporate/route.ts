import {staffRequestAccess} from '../../../lib/auth';
import {failure,expectInput} from '../../../lib/access';
import {limitPromo} from '../../../lib/promotions';
import {assertStaff} from '../../../lib/staff';
import {boundedBytes} from '../../../lib/request-size';
import {CorporateDuplicate,changeCorporate,reviewAllocation} from '../../../lib/corporate-office';
import {BookingLockError} from '../../../lib/booking-locks';

const headers={'Cache-Control':'private, no-store'};
export async function POST(request:Request){
  try{
    const access=await staffRequestAccess(request);
    if(access instanceof Response)return access;
    if(!access)return new Response(null,{headers,status:401});
    assertStaff(access.user,'bookings:manage');
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Check the request type.',415);
    const bytes=await boundedBytes(request,256*1024);
    let input;
    try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}
    catch{expectInput(false,'Check the Corporate record.')}
    if(input?.action==='review-allocation'&&input?.promoCode)limitPromo(access.user.id);
    return Response.json(input?.action==='review-allocation'?reviewAllocation(access,input):changeCorporate(access,input),{headers});
  }catch(error){
    if(error instanceof CorporateDuplicate)return Response.json({error:error.message,duplicates:error.references,
      duplicateReview:error.review},{status:409,headers});
    if(error instanceof BookingLockError)return Response.json({error:error.message,lockLost:true},{headers,status:409});
    return failure(error);
  }
}
