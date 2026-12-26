import {staffRequestAccess} from '../../../../lib/auth';
import {failure,expectInput} from '../../../../lib/access';
import {changePause} from '../../../../lib/communications-pauses';

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    const input=await request.json().catch(()=>null);
    expectInput(input&&typeof input==='object','Choose a customer and action.');
    return Response.json(changePause(access,input),{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return failure(error)}
}
