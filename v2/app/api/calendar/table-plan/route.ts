import {staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {tablePlan} from '../../../../lib/calendar-report';

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    const body=await request.json().catch(()=>null);
    expectInput(body && typeof body.show==='number' && Object.keys(body).length===1,'Choose a performance.');
    const {name,bytes}=await tablePlan(access,body.show);
    return new Response(bytes,{headers:{'Cache-Control':'private, no-store',
      'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition':'attachment; filename="'+name+'"'}});
  }catch(error){return failure(error);}
}
