import {staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {boundedBytes} from '../../../../lib/request-size';
import {quoteByteLimit} from '../../../../lib/quote-size';
import {saveInvoice} from '../../../../lib/accounts';

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    access.checkFresh();
    const bytes=await boundedBytes(request,quoteByteLimit);
    let input;
    try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{input=null}
    expectInput(input&&typeof input==='object'&&!Array.isArray(input),'Check the invoice.');
    return Response.json(saveInvoice(access,input),{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return failure(error)}
}
