import {staffRequestAccess} from '../../../lib/auth';
import {expectInput,failure,owner} from '../../../lib/access';
import {changeRule,dispatch,dryRunSchedule} from '../../../lib/communications';

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    owner(access.user);
    access.checkFresh();
    const body=await request.json().catch(()=>null);
    if(body?.action==='dry-run'){
      expectInput(Object.keys(body).length===1,'Use the current schedule.');
      return Response.json(dryRunSchedule(access),{headers:{'Cache-Control':'private, no-store'}});
    }
    if(body?.action==='configure'){
      changeRule(access,body);
      return Response.json({saved:true});
    }
    expectInput(body?.action==='dispatch'||(body?.action==='retry'&&Number.isSafeInteger(body.id)),'Choose a notification action.');
    return Response.json(dispatch(Date.now(),access,body.action==='retry'?body.id:undefined));
  }catch(error){return failure(error)}
}
