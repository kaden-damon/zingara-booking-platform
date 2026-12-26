import {requestAccess} from '../../../lib/auth';
import {expectInput,owner,failure} from '../../../lib/access';
import {saveVenue,revokeSessions} from '../../../lib/settings';

export async function POST(request:Request){
  const access=await requestAccess();
  if(!access)return new Response(null,{status:401});
  try{
    owner(access.user);
    access.checkFresh();
    const body=await request.json().catch(()=>null);
    if(body?.action==='sign-out')return Response.json(revokeSessions(access,body.target));
    expectInput(body?.action==='sales','Choose a valid setting.');
    return Response.json(saveVenue(access,body));
  }catch(error){return failure(error)}
}
