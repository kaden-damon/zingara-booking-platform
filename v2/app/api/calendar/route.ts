import {configurePerformance} from '../../../lib/calendar-configuration';
import {requestAccess,staffRequestAccess} from '../../../lib/auth';
import {expectInput,failure} from '../../../lib/access';
import {calendar,changePublicZone} from '../../../lib/calendar';

const reply=(data:unknown)=>Response.json(data,{headers:{'Cache-Control':'private, no-store'}});

export async function GET(request:Request){
  const access=await requestAccess();
  if(!access)return Response.json({error:'Sign in again.'},{status:401});
  try{
    const params=new URL(request.url).searchParams;
    access.check();
    return reply(calendar(access.user,Object.fromEntries(params)));
  }catch(error){return failure(error);}
}

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return Response.json({error:'Sign in again.'},{status:401});
  try{
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Use a JSON request.',415);
    expectInput(Number(request.headers.get('content-length'))<=8192,'Check the length of the reason.',413);
    const input=await request.json().catch(()=>null);
    expectInput(input&&typeof input==='object'&&!Array.isArray(input),'Review the sales control.');
    return reply(input.action?configurePerformance(access,input):changePublicZone(access,input));
  }catch(error){return failure(error);}
}
