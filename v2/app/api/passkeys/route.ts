import { cookies } from 'next/headers';
import { localAuth, sessionCookie, challengeCookie } from '../../../lib/auth-local';
import { AuthError } from '../../../lib/auth-store';
import { beginPasskey, passkeyOrigin, passkeyTTL, registerPasskey, removePasskey, verifyPasskey } from '../../../lib/passkeys';

const requestCookie=challengeCookie+'-passkey';
const options={httpOnly:true,sameSite:'strict',path:'/api/passkeys'} as const;
const reply=(body:object,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const fail=(status:number)=>reply({error:'Passkey request unsuccessful.'},status);

export async function POST(request:Request) {
  if (request.headers.get('origin')!==passkeyOrigin || request.headers.get('host')!=='localhost:4270') return fail(403);
  const length=Number(request.headers.get('content-length'));
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')??'') ||
    !Number.isSafeInteger(length) || length<2 || length>131072) return fail(400);
  const body=await request.json().catch(()=>null);
  const action=body?.action;
  const jar=await cookies();
  const session=jar.get(sessionCookie)?.value??'';
  const token=jar.get(requestCookie)?.value??'';
  try {
    localAuth.limit('passkeys',48);
    if (action==='register-options' || action==='sign-in-options') {
      const start=await beginPasskey(action,session);
      jar.set(requestCookie,start.token,{...options,maxAge:passkeyTTL});
      return reply(start.options);
    }
    if (action==='remove' && typeof body.id==='string') {
      removePasskey(session,body.id);
      return reply({step:'removed'});
    }
    if (action!=='register' && action!=='sign-in') return fail(400);
    jar.set(requestCookie,'',{...options,maxAge:0});
    if (action==='register') {
      await registerPasskey(token,session,body.response);
      return reply({step:'added'});
    }
    const next=await verifyPasskey(token,body.response);
    jar.set(challengeCookie,next.ticket,{...options,path:'/',maxAge:300});
    return reply({step:'challenge'});
  } catch (error) {
    return fail(error instanceof AuthError ? error.status : 401);
  }
}
