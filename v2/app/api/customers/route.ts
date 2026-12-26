import {staffRequestAccess} from '../../../lib/auth';
import {expectInput,failure} from '../../../lib/access';
import {changeCustomer} from '../../../lib/customers';
import {customerFile} from '../../../lib/customer-export';

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    const body=await request.json().catch(()=>null);
    expectInput(body&&typeof body.action==='string','Choose a customer action.');
    if(body.action!=='export')return Response.json(changeCustomer(access,body));
    const {bytes,format}=await customerFile(access,body);
    return new Response(bytes,{headers:{
      'Content-Type':format==='csv'?'text/csv; charset=utf-8':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition':'attachment; filename="Zingara_Customers.'+format+'"','Cache-Control':'private, no-store',
    }});
  }catch(error){return failure(error)}
}
