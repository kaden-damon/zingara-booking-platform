import {requestAccess,staffRequestAccess} from '../../../lib/auth';
import {expectInput,failure} from '../../../lib/access';
import {updateEnquiry} from '../../../lib/enquiry-actions';
import {printWaitlist} from '../../../lib/enquiries';

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    const body=await request.json().catch(()=>null);
    expectInput(body&&typeof body==='object','Choose an enquiry action.');
    return Response.json(updateEnquiry(access,body));
  }catch(error){return failure(error)}
}
export async function GET(request:Request){
  const access=await requestAccess();
  if(!access)return new Response(null,{status:401});
  try{
    access.check();
    const query=new URL(request.url).searchParams;
    expectInput(query.get('kind')==='waitlist'&&[...query.keys()].every(key=>['q','kind','source','venue','show','status','size','owner','follow','archive','view','page'].includes(key)),
      'Choose the Waitlist to print.');
    const html=printWaitlist(access.user,Object.fromEntries(query));
    access.check();
    return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store'}});
  }catch(error){return failure(error)}
}
