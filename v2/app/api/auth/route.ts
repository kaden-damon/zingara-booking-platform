import { cookies } from 'next/headers';
import { toDataURL } from 'qrcode';
import { localAuth, sessionCookie, challengeCookie } from '../../../lib/auth-local';
import { authenticator, AuthError, sessionTtl } from '../../../lib/auth-store';

const origin = 'http://localhost:4270';
const options = { httpOnly:true, sameSite:'strict', path:'/' } as const;
function reply(body:object,status=200) {
  return Response.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}});
}

export async function POST(request:Request) {
  if (request.headers.get('origin')!==origin || request.headers.get('host')!=='localhost:4270')
    return reply({error:'Sign in from the local workspace.'},403);
  const length=Number(request.headers.get('content-length'));
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')??'') ||
      !Number.isSafeInteger(length) || length<2 || length>4096)
    return reply({error:'Invalid request.'},400);
  const body=await request.json().catch(()=>null);
  if (!body || typeof body!=='object' || Array.isArray(body)) return reply({error:'Invalid request.'},400);
  const {action}=body;
  const login=typeof body.login==='string' ? body.login : '';
  const password=typeof body.password==='string' ? body.password : '';
  const code=typeof body.code==='string' ? body.code.trim() : '';
  const jar=await cookies();
  const ticket=jar.get(challengeCookie)?.value??'';
  const session=jar.get(sessionCookie)?.value??'';
  try {
    if (action==='revoke-others') {
      localAuth.revokeOthers(session);
      return reply({step:'revoked'});
    }
    if (action==='logout') {
      localAuth.logout(session,ticket);
      jar.set(sessionCookie,'',{...options,maxAge:0});
      jar.set(challengeCookie,'',{...options,maxAge:0});
      return reply({step:'signed-out'});
    }
    if (action==='start' || action==='recover') {
      const next=action==='start' ? await localAuth.start(login,password) : localAuth.recover(ticket,code);
      const qr=next.secret ? await toDataURL(authenticator(next.id,next.secret).toString(),{width:220,margin:3}) : undefined;
      jar.set(challengeCookie,next.ticket,{...options,maxAge:300});
      return reply({step:next.secret?'enrol':'challenge',secret:next.secret,qr});
    }
    if (action==='verify') {
      const result=await localAuth.verify(ticket,code,password);
      if(session) localAuth.logout(session,'');
      jar.set(sessionCookie,result.session,{...options,maxAge:sessionTtl/1000});
      jar.set(challengeCookie,'',{...options,maxAge:0});
      return reply({step:'signed-in',recoveryCodes:result.recoveryCodes});
    }
    return reply({error:'Invalid request.'},400);
  } catch(error) {
    if (error instanceof AuthError) return reply({error:error.message},error.status);
    return reply({error:'Sign-in is temporarily unavailable.'},503);
  }
}
