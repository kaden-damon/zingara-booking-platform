import {staffRequestAccess} from '../../../../lib/auth';
import {failure,expectInput} from '../../../../lib/access';
import {assertStaff} from '../../../../lib/staff';
import {boundedBytes} from '../../../../lib/request-size';
import {FloorError} from '../../../../lib/floor-store';
import {transferBooking,transferOptions} from '../../../../lib/register-transfer';

async function handle(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    assertStaff(access.user,'bookings:manage');
    if(request.method==='GET'){
      const ref=new URL(request.url).searchParams.get('ref')??'';
      const result=transferOptions(access.user,ref);
      access.check();
      return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
    }
    access.checkFresh();
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Invalid request.',415);
    const bytes=await boundedBytes(request,8192);
    let body;
    try{body=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes))}catch{body=null}
    expectInput(body&&typeof body==='object'&&!Array.isArray(body),'Choose a performance.');
    return Response.json(transferBooking(access,body),{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){
    if(error instanceof FloorError)return Response.json({error:error.message},{status:error.status});
    return failure(error);
  }
}
export {handle as GET,handle as POST};
