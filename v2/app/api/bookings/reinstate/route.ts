import {staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {reinstate} from '../../../../lib/reinstate';

export async function POST(request:Request){
  try{
    const access=await staffRequestAccess(request);
    if(access instanceof Response)return access;
    if(!access)return new Response(null,{status:401});
    const input=await request.json().catch(()=>null);
    expectInput(input&&typeof input==='object'&&!Array.isArray(input),'Check the booking.');
    return Response.json(reinstate(access,input),{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return failure(error)}
}
