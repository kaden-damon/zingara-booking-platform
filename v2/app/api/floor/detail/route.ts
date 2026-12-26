import {RequestError} from '../../../../lib/access';
import {AuthError,staffRequestAccess} from '../../../../lib/auth';
import {floorDetails} from '../../../../lib/floor-details';
import {FloorError} from '../../../../lib/floor-store';

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});

export async function GET(request:Request){
  try{
    const access=await staffRequestAccess(request);
    if(access instanceof Response)return access;
    if(!access)return reply({error:'Sign in again to review this booking.'},401);
    return reply(floorDetails(access,new URL(request.url).searchParams));
  }catch(error){
    if(error instanceof AuthError||error instanceof RequestError||error instanceof FloorError)
      return reply({error:error.message},error.status);
    return reply({error:'Booking details are temporarily unavailable.'},503);
  }
}
