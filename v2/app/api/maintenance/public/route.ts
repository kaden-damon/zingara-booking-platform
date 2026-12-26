import {expectInput,failure} from '../../../../lib/access';
import {passiveRequestAccess,requestAccess} from '../../../../lib/auth';
import {publicMaintenance,submitMaintenanceEnquiry} from '../../../../lib/maintenance';

const headers={'Cache-Control':'private, no-store'};
export async function GET(){
  const access=await passiveRequestAccess();
  if(!access)return Response.json({error:'Sign in again.'},{status:401,headers});
  try{return Response.json(publicMaintenance(),{headers});}
  catch(error){return failure(error);}
}

export async function POST(request:Request){
  const access=await requestAccess();
  if(!access)return Response.json({error:'Sign in again.'},{status:401,headers});
  try{
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Use a JSON request.',415);
    expectInput(Number(request.headers.get('content-length'))<=16384,'Check the enquiry fields.',413);
    const body=await request.json().catch(()=>null);
    return Response.json({enquiry:submitMaintenanceEnquiry(access,body)},{headers,status:201});
  }catch(error){return failure(error);}
}
