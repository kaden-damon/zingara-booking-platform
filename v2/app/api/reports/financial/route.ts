import {requestAccess,staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {financialReport,successfulPayments} from '../../../../lib/calendar-financial';

const headers={'Cache-Control':'private, no-store'};
export async function GET(request:Request){
  const access=await requestAccess();
  if(!access)return new Response(null,{status:401,headers});
  try{
    const params=new URL(request.url).searchParams;
    expectInput(new Set(params.keys()).size===params.size,'Check the report filters.');
    return Response.json(financialReport(access,Object.fromEntries(params)),{headers});
  }catch(error){return failure(error);}
}
export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401,headers});
  try{
    const {name,bytes}=await successfulPayments(access,await request.json().catch(()=>null));
    return new Response(bytes,{headers:{...headers,
      'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition':'attachment; filename="'+name+'"'}});
  }catch(error){return failure(error);}
}
