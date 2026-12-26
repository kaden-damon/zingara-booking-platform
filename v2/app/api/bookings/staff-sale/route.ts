import {toBuffer} from 'qrcode';
import {AuthError,staffRequestAccess,requestAccess} from '../../../../lib/auth';
import {assertStaff} from '../../../../lib/staff';
import {expectInput,RequestError} from '../../../../lib/access';
import {changeStaffSale,staffTicketCode} from '../../../../lib/staff-sale';
import {limitPromo} from '../../../../lib/promotions';
import {boundedBytes} from '../../../../lib/request-size';

export async function GET(request:Request){
  try{
    const access=await requestAccess();
    if(!access)return reply({error:'Sign in again.'},401);
    const params=new URL(request.url).searchParams;
    const ref=params.get('ref'),ticket=params.get('ticket');
    expectInput(params.size===2&&ref&&/^ZNG-(?:[A-Z0-9]{6}|[A-F0-9]{8})$/.test(ref)&&
      ticket&&/^[1-9]\d*$/.test(ticket)&&Number.isSafeInteger(Number(ticket)),'Check the ticket.');
    const pass=staffTicketCode(access,ref,Number(ticket));
    const image=await toBuffer(pass,{width:400,margin:4});
    expectInput(pass===staffTicketCode(access,ref,Number(ticket)),'Ticket changed.',409);
    return new Response(new Uint8Array(image),{headers:{'Cache-Control':'private, no-store','Content-Type':'image/png',
      'Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin'}});
  }catch(error){
    if(error instanceof AuthError||error instanceof RequestError)return reply({error:error.message},error.status);
    return reply({error:'Ticket unavailable.'},503);
  }
}

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(request:Request){
  try{
    const access=await staffRequestAccess(request);
    if(access instanceof Response)return access;
    if(!access)return reply({error:'Sign in again to create the booking.'},401);
    assertStaff(access.user,'bookings:manage');
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Invalid request.',415);
    const bytes=await boundedBytes(request,8192);
    let input;
    try{input=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes))}catch{return reply({error:'Invalid request.'},400)}
    if(input?.promoCode&&input?.action==='review')limitPromo(access.user.id);
    return reply(changeStaffSale(access,input));
  }catch(error){
    if(error instanceof AuthError||error instanceof RequestError)
      return reply({error:error.message},error.status);
    return reply({error:'The sale could not be confirmed. Check the booking before retrying.'},503);
  }
}
