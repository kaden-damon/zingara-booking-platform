import {requestAccess,staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {manageBooking} from '../../../../lib/management';
import {FloorError} from '../../../../lib/floor-store';

export async function POST(request:Request){
  try{
    const access=await requestAccess();
    expectInput(access,'Sign in again to continue.',401);
    const body=await request.json().catch(()=>null);
    expectInput(body&&typeof body==='object'&&!Array.isArray(body),'Invalid request.');
    const current=body.staff===true?await staffRequestAccess(request):access;
    if(current instanceof Response)return current;
    expectInput(current&&current.user.id===access.user.id,'Sign in again to continue.',401);
    current.check();
    return Response.json(manageBooking(current,body,body.staff===true),{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){
    if(error instanceof FloorError)return Response.json({error:error.message},{status:error.status});
    return failure(error);
  }
}
