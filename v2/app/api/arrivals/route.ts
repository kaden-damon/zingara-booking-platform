import {staffRequestAccess} from '../../../lib/auth';
import {assertStaff} from '../../../lib/staff';
import {expectInput,failure} from '../../../lib/access';
import {processAdmission} from '../../../lib/admission';

export async function POST(request:Request) {
  try{
    const access=await staffRequestAccess(request);
    if(access instanceof Response)return access;
    expectInput(access,'Sign in again to check tickets.',401);
    assertStaff(access.user,'tickets:validate');
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Use a JSON ticket request.',415);
    const body=await request.json().catch(()=>null);
    expectInput(body&&typeof body==='object'&&!Array.isArray(body),'Check the ticket and try again.');
    return Response.json(processAdmission(access,body),{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return failure(error);}
}
