import {requestAccess,staffRequestAccess} from '../../../lib/auth';
import {expectInput,failure} from '../../../lib/access';
import {quoteByteLimit} from '../../../lib/quote-size';
import {boundedBytes} from '../../../lib/request-size';
import {changeQuote,quotePdf} from '../../../lib/quotes';

const headers={'Cache-Control':'private, no-store'};
const denied=()=>new Response(null,{status:401,headers});

// A reference identifies the source enquiry only. The server resolves the actor,
// original account and current version on every read and every acceptance.
export async function GET(request:Request){
  const access=await requestAccess();
  if(!access)return denied();
  try{
    const p=new URL(request.url).searchParams;
    const ref=p.get('ref'),revision=p.get('version'),view=p.get('view');
    expectInput(p.size===3&&ref&&revision&&/^[1-9]\d{0,8}$/.test(revision)&&(view==='staff'||view==='guest'),'Check the quotation link.');
    const file=quotePdf(access,ref,Number(revision),view==='staff');
    access.check();
    return new Response(new Uint8Array(file.bytes),{headers:{...headers,'Content-Type':'application/pdf',
      'Content-Disposition':'attachment; filename="'+file.name.replace(/[^\w.-]/g,'_')+'"'}});
  }catch(error){return failure(error)}
}
export async function POST(request:Request){
  try{
    const signedIn=await requestAccess();
    if(!signedIn)return denied();
    const bytes=await boundedBytes(request,quoteByteLimit);
    let body;
    try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{body=null}
    expectInput(body&&typeof body==='object'&&!Array.isArray(body)&&['draft','issue','request-invoice','accept','record-acceptance'].includes(body.action),
      'Choose a quotation action.');
    const access=body.action==='accept'?signedIn:await staffRequestAccess(request);
    if(access instanceof Response)return access;
    if(!access)return denied();
    expectInput(signedIn.user.id===access.user.id,'Your account changed. Reopen the quotation.',409);
    signedIn.check();
    return Response.json(changeQuote(access,body),{headers});
  }catch(error){return failure(error)}
}
