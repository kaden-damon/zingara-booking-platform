import {expectInput,failure} from '../../../../lib/access';
import {requestAccess} from '../../../../lib/auth';
import {installCommunications} from '../../../../lib/communications';
import {actOnFeedback} from '../../../../lib/communications-feedback';

export async function POST(request:Request){
  const access=await requestAccess();
  if(!access)return new Response(null,{status:401});
  try{
    const input=await request.json().catch(()=>null);
    expectInput(input&&typeof input.action==='string','Choose a feedback action.');
    installCommunications();
    return Response.json(actOnFeedback(access,input),{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return failure(error)}
}
