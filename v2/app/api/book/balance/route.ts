import {requestAccess} from '../../../../lib/auth';
import {failure,expectInput} from '../../../../lib/access';
import {actOnLink} from '../../../../lib/balance-links';
export async function POST(request:Request){
  const access=await requestAccess();
  if(!access)return new Response(null,{status:401});
  try{
    const input=await request.json().catch(()=>null);
    expectInput(input&&typeof input==='object'&&!Array.isArray(input),'Check the payment link.');
    return Response.json(actOnLink(access,input));
  }catch(error){return failure(error)}
}
