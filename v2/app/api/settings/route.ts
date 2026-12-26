import {savePhrase} from '../../../lib/experience-phrase';
import {savePrivacy} from '../../../lib/privacy';
import {acknowledge} from '../../../lib/audit';
import {changeStaff} from '../../../lib/staff';
import {staffRequestAccess} from '../../../lib/auth';
import {expectInput,owner,failure} from '../../../lib/access';
import {saveVenue,revokeSessions} from '../../../lib/settings';

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    owner(access.user);
    access.checkFresh();
    const body=await request.json().catch(()=>null);
    if(body?.action==='phrase')return Response.json(savePhrase(access,body));
    if(body?.action==='privacy')return Response.json(savePrivacy(access,body));
    if(body?.action==='acknowledge')return Response.json(acknowledge(access,body.id));
    if(body?.action==='staff')return Response.json(changeStaff(access,body));
    if(body?.action==='sign-out')return Response.json(revokeSessions(access,body.target));
    expectInput(body?.action==='sales','Choose a valid setting.');
    return Response.json(saveVenue(access,body));
  }catch(error){return failure(error)}
}
