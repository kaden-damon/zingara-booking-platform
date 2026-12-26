import {failure} from '../../../../../lib/access';
import {caseAccess} from '../../../../../lib/scam-http';
import {exportCase} from '../../../../../lib/scam-reports';

export async function GET(request:Request){
  try{
    const access=await caseAccess(request);
    const {reference,bytes}=await exportCase(access,new URL(request.url).searchParams.get('id')??'');
    return new Response(bytes,{headers:{'Content-Type':'application/zip','Cache-Control':'private, no-store',
      'Content-Disposition':'attachment; filename="'+reference+'.zip"','X-Content-Type-Options':'nosniff'}});
  }catch(error){return failure(error)}
}

// Next otherwise executes GET for HEAD, creating false download events.
export async function HEAD(request:Request){
  try{
    await caseAccess(request);
    return new Response(null,{status:405,headers:{Allow:'GET','Cache-Control':'private, no-store'}});
  }catch(error){return failure(error)}
}
