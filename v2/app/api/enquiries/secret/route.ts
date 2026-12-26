import {requestAccess,staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {changeSecret,secretSettings} from '../../../../lib/enquiry-secret';

export async function GET(){
  const access=await requestAccess();
  if(!access)return new Response(null,{status:401});
  try{
    access.check();
    return Response.json(secretSettings(access.user),{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return failure(error)}
}
export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    const input=await request.json().catch(()=>null);
    expectInput(input&&typeof input==='object','Choose a setting.');
    return Response.json(changeSecret(access,input),{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return failure(error)}
}
