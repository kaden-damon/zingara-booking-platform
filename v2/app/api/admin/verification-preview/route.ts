import {cookies} from 'next/headers';
import {unableToVerify} from '@/lib/bookingVerification';
import {RequestError,expectInput} from '../../../../lib/access';
import {sessionCookie} from '../../../../lib/auth-local';
import {AuthError} from '../../../../lib/auth-store';
import {caseAccess,caseInput} from '../../../../lib/scam-http';
import {verifyPreview,verificationTtl} from '../../../../lib/verification';

const name=sessionCookie+'-verification';
const path='/api/admin/verification-preview';
function reply(body:object,status:number) {
  const response=Response.json(body,{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
  if (status===429) response.headers.set('Retry-After','300');
  return response;
}
export async function POST(request:Request) {
  try {
    expectInput(request.headers.get('origin')==='http://localhost:4270' && request.headers.get('host')==='localhost:4270',unableToVerify,403);
    const access=await caseAccess(request);
    const body=await caseInput(request,4096);
    const jar=await cookies();
    const result=verifyPreview(access,jar.get(sessionCookie)?.value??'',jar.get(name)?.value??'',body);
    if (result.cookie!==undefined) jar.set(name,result.cookie,{httpOnly:true,path,secure:true,sameSite:'strict',
      maxAge:result.cookie?verificationTtl/1000:0});
    return reply(result.body,result.status);
  } catch (error) {
    if (error instanceof RequestError || error instanceof AuthError) return reply({error:unableToVerify},error.status);
    return reply({error:'Verification is temporarily unavailable. Please contact Box Office.'},503);
  }
}
