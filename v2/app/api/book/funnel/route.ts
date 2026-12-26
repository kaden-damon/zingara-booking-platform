import {passiveRequestAccess} from '../../../../lib/auth';
import {qaFunnelEnabled,recordWebsiteEvent} from '../../../../lib/website-events';

export async function POST(request:Request){
  const headers={'Cache-Control':'private, no-store'};
  const reply=(status:number)=>new Response(null,{status,headers});
  if(!qaFunnelEnabled())return reply(404);
  try{
    if(request.headers.get('content-type')!=='application/json'||new URL(request.url).search||
      Number(request.headers.get('content-length'))>1024)return reply(400);
    const access=await passiveRequestAccess();
    if(!access)return reply(401);
    const payload=await request.text();
    if(payload.length>1024)return reply(400);
    const recorded=recordWebsiteEvent(access,JSON.parse(payload),request.headers.get('user-agent')??'');
    return reply(recorded?204:403);
  }catch{return reply(400)}
}
