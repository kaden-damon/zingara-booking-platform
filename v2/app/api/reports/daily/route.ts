import {staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {dailyAnalytics,dailyExport} from '../../../../lib/daily-analytics';

const headers={'Cache-Control':'private, no-store'};
async function handle(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401,headers});
  try{
    const params=new URL(request.url).searchParams;
    if(request.method==='GET'){
      expectInput(new Set(params.keys()).size===params.size,'Check the report filters.');
      return Response.json(await dailyAnalytics(access,Object.fromEntries(params)),{headers});
    }
    expectInput(!params.size&&request.headers.get('content-type')?.split(';')[0]==='application/json','Use report filters only.');
    const {name,bytes}=await dailyExport(access,await request.json().catch(()=>null));
    return new Response(new Uint8Array(bytes),{headers:{...headers,'Content-Disposition':'attachment; filename="'+name+'"',
      'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}});
  }catch(error){
    const result=failure(error);
    result.headers.set('Cache-Control','private, no-store');
    return result;
  }
}
export {handle as GET,handle as POST};
