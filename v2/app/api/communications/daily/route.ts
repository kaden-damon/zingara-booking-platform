import {staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {updateDaily} from '../../../../lib/communications-daily';

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    const body=await request.json().catch(()=>null);
    expectInput(body&&typeof body==='object','Choose a daily review action.');
    updateDaily(access,body);
    return Response.json({saved:true});
  }catch(error){return failure(error)}
}
