import {staffRequestAccess} from '../../../../lib/auth';
import {failure,owner,expectInput} from '../../../../lib/access';
import {FloorError} from '../../../../lib/floor-store';
import {transferBooking,transferOptions} from '../../../../lib/register-transfer';

async function handle(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    owner(access.user);
    if(request.method==='GET'){
      const ref=new URL(request.url).searchParams.get('ref')??'';
      return Response.json(transferOptions(access.user,ref),{headers:{'Cache-Control':'private, no-store'}});
    }
    const body=await request.json().catch(()=>null);
    access.checkFresh();
    expectInput(body&&typeof body==='object','Choose a performance.');
    return Response.json(transferBooking(access,body),{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){
    if(error instanceof FloorError)return Response.json({error:error.message},{status:error.status});
    return failure(error);
  }
}
export {handle as GET,handle as POST};
