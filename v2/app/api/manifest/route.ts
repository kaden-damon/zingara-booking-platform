import {staffRequestAccess} from '../../../lib/auth';
import {failure} from '../../../lib/access';
import {manifestWorkbook} from '../../../lib/manifest-workbook';

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  const headers={'Cache-Control':'private, no-store'};
  if(!access)return new Response(null,{status:401,headers});
  try{
    const {name,bytes}=await manifestWorkbook(access,await request.json().catch(()=>null));
    return new Response(bytes,{headers:{...headers,
      'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition':'attachment; filename="'+name+'"'}});
  }catch(error){return failure(error);}
}
