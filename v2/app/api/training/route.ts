import {staffRequestAccess} from '../../../lib/auth';
import {expectInput,failure} from '../../../lib/access';
import {academy,saveTraining} from '../../../lib/training';
import {trainingWorkbook} from '../../../lib/training-workbook';

const headers={'Cache-Control':'private, no-store'};
async function handle(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return Response.json({error:'Sign in again.'},{status:401,headers});
  try{
    if(request.method==='GET'){
      const params=new URL(request.url).searchParams;
      return Response.json(academy(access,Object.fromEntries(params)),{headers});
    }
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Use a JSON request.',415);
    expectInput(Number(request.headers.get('content-length'))<=65536,'Check the training fields.',413);
    const body=await request.json().catch(()=>null);
    if(body?.action==='export'){
      const {name,bytes}=await trainingWorkbook(access,body.filters);
      return new Response(bytes,{headers:{...headers,
        'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition':'attachment; filename="'+name+'"'}});
    }
    return Response.json(saveTraining(access,body),{headers});
  }catch(error){return failure(error);}
}
export {handle as GET,handle as POST};
