import {staffRequestAccess} from '../../../../lib/auth';
import {assertStaff,canStaff} from '../../../../lib/staff';
import {failure,todaySA} from '../../../../lib/access';
import {exportParameters,exportRows,csv} from '../../../../lib/reports';
import {atomic,audit} from '../../../../lib/db';

export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    if(!canStaff(access.user,'bookings:manage'))assertStaff(access.user,'tickets:validate');
    const {filters,format}=exportParameters(await request.json().catch(()=>null));
    access.checkFresh();
    const rows=exportRows(access.user,filters);
    const data=format==='csv'?csv(rows):await (await import('../../../../lib/report-workbook')).ledgerWorkbook(rows,filters,access.user.name);
    atomic(()=>audit(access.user.id,'bookings.export','register',{count:rows.length,format,filters:Object.keys(filters)}),access.checkFresh);
    return new Response(data,{headers:{'Content-Type':format==='xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'text/csv;charset=utf-8',
      'Content-Disposition':'attachment; filename="Zingara_Bookings_'+todaySA()+'.'+format+'"','Cache-Control':'private, no-store'}});
  }catch(error){return failure(error)}
}
