import {staffRequestAccess} from '../../../../lib/auth';
import {zoneChoices} from '../../../../lib/floor-zone';
import {expectInput,failure} from '../../../../lib/access';
import {FloorError} from '../../../../lib/floor-store';

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  const headers={'Cache-Control':'private, no-store'};
  if(!access)return new Response(null,{status:401,headers});
  try{
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json'&&
      Number(request.headers.get('content-length'))<=4096,'Check your selection.');
    return Response.json(zoneChoices(access,await request.json().catch(()=>null)),{headers});
  }catch(error){
    if(error instanceof FloorError)return Response.json({error:error.message},{status:error.status,headers});
    return failure(error);
  }
}
