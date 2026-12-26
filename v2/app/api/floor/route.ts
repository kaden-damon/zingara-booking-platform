import { AuthError, requestAccess } from '../../../lib/auth';
import { FloorError, readFloor, saveFloor } from '../../../lib/floor-store';

const reply = (body: unknown, status = 200) =>
  Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});

async function handle(request: Request) {
  const access = await requestAccess();
  if (!access) return reply({error:'Sign in again to save your floor.'},401);
  const {user:staff,check} = access;
  if (staff.role!=='owner') return reply({error:'Floor access is restricted.'},403);
  try {
    if (request.method==='GET') {
      const show = Number(new URL(request.url).searchParams.get('show'));
      if (!Number.isSafeInteger(show)) throw new FloorError('Choose a performance.');
      return reply(readFloor(staff,show));
    }
    if (request.headers.get('content-type')?.split(';')[0]!=='application/json') {
      return reply({error:'Use a JSON floor change.'},415);
    }
    if (Number(request.headers.get('content-length'))>128*1024) return reply({error:'Save fewer notes at once.'},413);
    const data = await request.json().catch(()=>null);
    check();
    return reply(saveFloor(staff,data,check));
  } catch (error) {
    if (error instanceof AuthError || error instanceof FloorError) return reply({error:error.message},error.status);
    return reply({error:'The floor is unavailable. Your draft is still here.'},503);
  }
}
export { handle as GET, handle as POST };
