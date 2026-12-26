import {staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {ticketSales,ticketSalesExport} from '../../../../lib/ticket-sales';

const headers={'Cache-Control':'private, no-store'};
export async function GET(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401,headers});
  try{
    const params=new URL(request.url).searchParams;
    expectInput(new Set(params.keys()).size===params.size,'Check the Ticket Sales filters.');
    return Response.json(ticketSales(access,Object.fromEntries(params)),{headers});
  }catch(error){return failure(error)}
}
// A workbook acquires a lease and writes an audit event, so it always uses a
// same-origin POST with staff-maintenance and fresh-session checks.
export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401,headers});
  try{
    const {name,bytes}=await ticketSalesExport(access,await request.json().catch(()=>null));
    return new Response(bytes,{headers:{...headers,
      'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition':'attachment; filename="'+name+'"'}});
  }catch(error){return failure(error)}
}
