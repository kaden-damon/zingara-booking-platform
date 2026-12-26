import {expectInput,failure} from '../../../lib/access';
import {requestAccess} from '../../../lib/auth';
import {maintenanceDesk,saveMaintenance,updateMaintenanceEnquiry} from '../../../lib/maintenance';
import {requireGrantOwner} from '../../../lib/scam-access';

const headers={'Cache-Control':'private, no-store'};
async function handle(request:Request){
  const access=await requestAccess();
  if(!access)return Response.json({error:'Sign in again.'},{status:401,headers});
  try{
    requireGrantOwner(access.user);
    if(request.method==='GET'){
      const page=Number(new URL(request.url).searchParams.get('page')??1);
      return Response.json(maintenanceDesk(access,page),{headers});
    }
    access.checkFresh();
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Use a JSON request.',415);
    expectInput(Number(request.headers.get('content-length'))<=65536,'Check the maintenance fields.',413);
    const body=await request.json().catch(()=>null);
    if(body?.action==='save')return Response.json(saveMaintenance(access,body),{headers});
    expectInput(body?.action==='status','Check the maintenance action.');
    return Response.json(updateMaintenanceEnquiry(access,body),{headers});
  }catch(error){return failure(error);}
}
export {handle as GET,handle as POST};
