import {failure} from '../../../../lib/access';
import {passiveRequestAccess} from '../../../../lib/auth';
import {staffMaintenance} from '../../../../lib/maintenance';

const headers={'Cache-Control':'private, no-store'};
export async function GET(){
  const access=await passiveRequestAccess();
  if(!access)return Response.json({error:'Sign in again.'},{status:401,headers});
  try{
    const status=staffMaintenance(access.user);
    if(!status)return Response.json({error:'No staff notice available.'},{status:403,headers});
    return Response.json(status,{headers});
  }catch(error){return failure(error);}
}
