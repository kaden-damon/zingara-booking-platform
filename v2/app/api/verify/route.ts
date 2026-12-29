import {randomBytes} from 'node:crypto';
import {cookies} from 'next/headers';
import {unableToVerify} from '@/lib/bookingVerification';
import {RequestError} from '../../../lib/access';
import {guestSupport,checkGuestPost} from '../../../lib/guest-support';
import {caseInput} from '../../../lib/scam-http';
import {verifyGuest,verificationTtl} from '../../../lib/verification';

function reply(body:object,status:number){
  const response=Response.json(body,{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer',
    'X-Robots-Tag':'noindex, nofollow, noarchive'}});
  if(status===429)response.headers.set('Retry-After','300');
  return response;
}
export function GET(){
  return reply({error:'Verification is not available yet. Please contact Box Office.'},503);
}
const scope='z2-guest-challenge',proof='z2-guest-proof';
const options={path:'/api/verify',secure:true,httpOnly:true,sameSite:'strict'} as const;
export async function POST(request:Request){
  if(!guestSupport())return GET();
  try{
    checkGuestPost(request);
    const body=await caseInput(request,4096);
    const jar=await cookies();
    let session=jar.get(scope)?.value??'';
    if(body.action==='request-code'){
      if(!/^[A-Za-z0-9_-]{43}$/.test(session))session=randomBytes(32).toString('base64url');
      jar.set(scope,session,{...options,maxAge:3600});
    }
    const result=verifyGuest(session,jar.get(proof)?.value??'',body);
    if(result.cookie!==undefined)jar.set(proof,result.cookie,{...options,maxAge:result.cookie?verificationTtl/1000:0});
    if(result.body.cleared)jar.set(scope,'',{...options,maxAge:0});
    return reply(result.body,result.status);
  }catch(error){
    return reply({error:unableToVerify},error instanceof RequestError?error.status:503);
  }
}
