import {requestAccess} from '../../../lib/auth';
import {expectInput,failure,owner} from '../../../lib/access';
import {processAdmission} from '../../../lib/admission';

export async function POST(request:Request) {
  try{
    const access=await requestAccess();
    expectInput(access,'Sign in again to check tickets.',401);
    owner(access.user);
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Use a JSON ticket request.',415);
    const body=await request.json().catch(()=>null);
    expectInput(body&&typeof body==='object'&&!Array.isArray(body),'Check the ticket and try again.');
    return Response.json(processAdmission(access,body),{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return failure(error);}
}
