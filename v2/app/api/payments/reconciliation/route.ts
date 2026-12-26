import {requestAccess,staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {importHistory,reviewHistory,sampleHistory} from '../../../../lib/reconciliation';

const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
export async function GET(request:Request){
  const access=await requestAccess();
  if(!access)return Response.json({error:'Sign in again.'},{status:401});
  try{
    const params=new URL(request.url).searchParams;
    expectInput(params.get('sample')==='1','Choose the fictional source file.');
    return new Response(sampleHistory(access,params.get('venue')),{headers:{...headers,
      'Content-Type':'text/csv;charset=utf-8','Content-Disposition':'attachment; filename="fictional-history.csv"'}});
  }catch(error){return failure(error)}
}
export async function POST(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return Response.json({error:'Sign in again.'},{status:401});
  try{
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Use a JSON request.',415);
    const length=Number(request.headers.get('content-length'));
    expectInput(Number.isSafeInteger(length)&&length>1&&length<=131072,'This source file is too large.',413);
    const data=await request.json().catch(()=>null);
    const fields=data?.action==='import'?['action','venue','fictional','csv']:
      data?.action==='review'?['action','venue','row','request','revision','decision','note']:[];
    expectInput(fields.length&&fields.every(k=>Object.hasOwn(data,k))&&Object.keys(data).length===fields.length,
      'Choose a reconciliation action.');
    return Response.json(data.action==='import'?await importHistory(access,data):reviewHistory(access,data),{headers});
  }catch(error){return failure(error)}
}
