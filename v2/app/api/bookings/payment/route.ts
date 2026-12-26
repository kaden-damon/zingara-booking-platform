import {staffRequestAccess} from '../../../../lib/auth';
import {failure,owner,expectInput} from '../../../../lib/access';
import {recordEft,correctEft} from '../../../../lib/payments';

export async function POST(req:Request){
  const access=await staffRequestAccess(req);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    owner(access.user);
    access.checkFresh();
    const body=await req.json().catch(()=>null);
    expectInput(body&&typeof body==='object','Check the payment details.');
    if(body.action==='correct')return Response.json(correctEft(access,body));
    expectInput(body.action===undefined,'Check the payment action.');
    return Response.json(recordEft(access,body));
  }catch(error){return failure(error)}
}
