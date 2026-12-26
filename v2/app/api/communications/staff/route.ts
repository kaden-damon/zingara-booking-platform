import {staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {saveReviewWorkflow} from '../../../../lib/communications-review-notices';
import {saveNotice} from '../../../../lib/communications-staff';

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    const input=await request.json().catch(()=>null);
    expectInput(input&&typeof input==='object','Choose a staff notification.');
    if(input.action==='review-workflow')saveReviewWorkflow(access,input);
    else saveNotice(access,input);
    return Response.json({saved:true});
  }catch(error){return failure(error)}
}
