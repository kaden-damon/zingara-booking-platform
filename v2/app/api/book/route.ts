import { AuthError, requestAccess } from '../../../lib/auth';
import { GuestError, guestJourneyScope, placeGuest, recoverGuest, renameTicket, reviewGuest } from '../../../lib/guest';

const reply = (payload: unknown, status = 200) => Response.json(payload, {
  status, headers: { 'Cache-Control': 'private, no-store' },
});

export async function POST(request: Request) {
  const access = await requestAccess();
  if (!access) return reply({error:'Sign in again to continue.'},401);
  const {user,check} = access;
  if (!request.headers.get('content-type')?.startsWith('application/json')) return reply({error:'Invalid request.'},415);
  try {
    const reader = request.body?.getReader();
    if (!reader) return reply({error:'Empty request.'},400);
    let length = 0;
    const decoder = new TextDecoder();
    let raw = '';
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.length;
      if (length > 24_000) {
        await reader.cancel();
        return reply({error:'Shorten your booking details.'},413);
      }
      raw += decoder.decode(part.value, {stream:true});
    }
    const body = JSON.parse(raw + decoder.decode());
    check();
    if ((body?.action==='place' || body?.action==='recover') && body.scope!==guestJourneyScope(user.id))
      return reply({error:'Your account changed. Reopen My bookings to continue.'},409);
    switch (body?.action) {
      case 'review': return reply({...reviewGuest(body.draft),qa:process.env.Z2_QA==='1'});
      case 'recover': return reply(recoverGuest(user.id,body.key));
      case 'place': return reply(placeGuest(user.id,body.draft,body.key,body.version,body.accepted,check));
      case 'name': return reply(renameTicket(user.id,body.ref,body.id,body.revision,body.name,check));
      default: return reply({error:'Invalid request.'},400);
    }
  } catch (error) {
    if (error instanceof AuthError || error instanceof GuestError) return reply({error:error.message},error.status);
    if (error instanceof SyntaxError) return reply({error:'Invalid request.'},400);
    return reply({error:'Unable to confirm. Check My bookings before retrying.'},503);
  }
}
