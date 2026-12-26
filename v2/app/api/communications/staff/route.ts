import {requestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {saveNotice} from '../../../../lib/communications-staff';

export async function POST(request:Request){
  const access=await requestAccess();
  if(!access)return new Response(null,{status:401});
  try{
    const input=await request.json().catch(()=>null);
    expectInput(input&&typeof input==='object','Choose a staff notification.');
    saveNotice(access,input);
    return Response.json({saved:true});
  }catch(error){return failure(error)}
}
