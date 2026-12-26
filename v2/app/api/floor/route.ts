import { AuthError, staffRequestAccess } from '../../../lib/auth';
import { FloorError, readFloor, saveFloor } from '../../../lib/floor-store';

import {manageFloor} from '../../../lib/floor-operations';
import {floorReview} from '../../../lib/floor-planning';
import {requiredHolder} from '../../../lib/booking-locks';
import {RequestError} from '../../../lib/access';
const reply = (body: unknown, status = 200) =>
  Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});

async function handle(request: Request) {
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if (!access) return reply({error:'Sign in again to save your floor.'},401);
  const {user:staff,check} = access;
  try {
    if (request.method==='GET') {
      const show = Number(new URL(request.url).searchParams.get('show'));
      if (!Number.isSafeInteger(show)) throw new FloorError('Choose a performance.');
      if(new URL(request.url).searchParams.get('review')==='1')return reply(floorReview(staff,show));
      return reply(readFloor(staff,show));
    }
    if (request.headers.get('content-type')?.split(';')[0]!=='application/json') {
      return reply({error:'Use a JSON floor change.'},415);
    }
    if (Number(request.headers.get('content-length'))>128*1024) return reply({error:'Save fewer notes at once.'},413);
    const data = await request.json().catch(()=>null);
    check();
    if(['seats','table-set','release-set','zone-tables','release-zone','seat-note','move-zone'].includes(data?.action)){
      const {editor,lockId,...command}=data;
      const financial=command.action==='move-zone'&&['charge','reduce'].includes(command.decision);
      return reply(manageFloor(staff,command,financial?access.checkFresh:check,requiredHolder(editor,lockId)));
    }
    if(data?.action==='configure'||data?.action==='adopt')return reply(manageFloor(staff,data,access.checkFresh));
    if(data?.action!==undefined)return reply(manageFloor(staff,data,check));
    return reply(saveFloor(staff,data,check));
  } catch (error) {
    if (error instanceof AuthError || error instanceof FloorError || error instanceof RequestError) return reply({error:error.message},error.status);
    return reply({error:'The floor is unavailable. Your draft is still here.'},503);
  }
}
export { handle as GET, handle as POST };
