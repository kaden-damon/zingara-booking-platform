import {AuthError,staffRequestAccess} from '../../../../../lib/auth';
import {assertStaff} from '../../../../../lib/staff';
import {expectInput,RequestError} from '../../../../../lib/access';
import {searchSaleCustomers} from '../../../../../lib/staff-sale-customer';
import {boundedBytes} from '../../../../../lib/request-size';

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(request:Request){
  try{
    const access=await staffRequestAccess(request);
    if(access instanceof Response)return access;
    if(!access)return reply({error:'Sign in again to search for customers.'},401);
    assertStaff(access.user,'bookings:manage');
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Invalid request.',415);
    const bytes=await boundedBytes(request,2048);
    let input;
    try{input=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes))}
    catch{return reply({error:'Invalid request.'},400)}
    return reply(searchSaleCustomers(access,input));
  }catch(error){
    if(error instanceof AuthError||error instanceof RequestError)return reply({error:error.message},error.status);
    return reply({error:'Customer lookup is temporarily unavailable.'},503);
  }
}
