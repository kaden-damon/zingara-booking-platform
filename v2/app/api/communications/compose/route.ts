import {staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {compose} from '../../../../lib/communications-compose';

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    expectInput(request.headers.get('content-type')?.startsWith('application/json'),'Check the message.');
    const input=await request.json().catch(()=>null);
    expectInput(input&&typeof input==='object','Choose a communication action.');
    return Response.json(compose(access,input),{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return failure(error)}
}
