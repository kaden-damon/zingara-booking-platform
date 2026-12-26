import {staffRequestAccess} from '../../../lib/auth';
import {expectInput,failure} from '../../../lib/access';
import {assertShow,assertStaff} from '../../../lib/staff';
import {saveComp} from '../../../lib/comp-booking';
import {compActor,verifyComplimentary} from '../../../lib/comp-proof';
import {db} from '../../../lib/db';
import {GuestError,ownOrder} from '../../../lib/guest';
import {ticketDocumentRequest} from '../../../lib/guest-types';

const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return reply({error:'Sign in again.'},401);
  try{
    assertStaff(access.user,'bookings:manage');
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Use a JSON request.',415);
    const length=Number(request.headers.get('content-length'));
    expectInput(Number.isSafeInteger(length)&&length>1&&length<=8192,'Check the request size.',413);
    const body=await request.json().catch(()=>null);
    expectInput(body&&typeof body==='object'&&!Array.isArray(body),'Review the request.');
    if(body.action==='download'){
      const {ref,show,revision}=body;
      expectInput(typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref)&&Number.isSafeInteger(show),'Select a booking.');
      const check=()=>{
        access.checkFresh();
        assertShow(access.user,'bookings:manage',show);
        const b=db().prepare("SELECT id FROM bookings WHERE ref=? AND show_id=? AND status='confirmed'").get(ref,show);
        expectInput(b&&verifyComplimentary(Number(b.id)).revision===revision,'Reopen this booking before downloading tickets.',409);
      };
      check();
      const actor=compActor(ref);
      const order=ownOrder(actor,ref);
      const {ticketDocument}=await import('../../../lib/guest-documents');
      const selection=ticketDocumentRequest(order,order.tickets.length===1?order.tickets[0].id:null);
      return await ticketDocument(actor,selection,check,request.signal);
    }
    return reply(saveComp(access,body));
  }catch(error){
    if(error instanceof GuestError)return reply({error:error.message},error.status);
    return failure(error);
  }
}
