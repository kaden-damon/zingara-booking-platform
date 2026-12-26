import {staffRequestAccess} from '../../../../lib/auth';
import {failure,expectInput} from '../../../../lib/access';
import {requireGrantOwner} from '../../../../lib/scam-access';
import {changePromotion,promotionsDesk} from '../../../../lib/promotions-settings';

const headers={'Cache-Control':'private, no-store'};
async function handle(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401,headers});
  try{
    requireGrantOwner(access.user);
    if(request.method==='GET')return Response.json(promotionsDesk(access.user),{headers});
    access.checkFresh();
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Use a JSON request.',415);
    const size=Number(request.headers.get('content-length'));
    expectInput(Number.isSafeInteger(size)&&size>=2&&size<=16000,'Check the promotion details.',413);
    const body=await request.json().catch(()=>null);
    expectInput(body&&typeof body==='object'&&!Array.isArray(body),'Check the promotion details.');
    const saved=changePromotion(access,body);
    return Response.json(saved,{headers});
  }catch(error){return failure(error)}
}
export {handle as GET,handle as POST};
