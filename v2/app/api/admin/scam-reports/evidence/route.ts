import {failure} from '../../../../../lib/access';
import {caseAccess} from '../../../../../lib/scam-http';
import {readEvidence} from '../../../../../lib/scam-reports';

export async function GET(request:Request){
  try{
    const access=await caseAccess(request);
    const params=new URL(request.url).searchParams,preview=params.get('preview')==='true';
    const bytes=readEvidence(access,params.get('id')??'',preview);
    return new Response(bytes,{headers:{'Content-Type':'image/png','Cache-Control':'private, no-store',
      'Content-Disposition':(preview?'inline':'attachment')+'; filename="evidence.png"',
      'Content-Security-Policy':"default-src 'none'; sandbox",'X-Content-Type-Options':'nosniff'}});
  }catch(error){return failure(error)}
}

// Next otherwise executes GET for HEAD, creating false download events.
export async function HEAD(request:Request){
  try{
    await caseAccess(request);
    return new Response(null,{status:405,headers:{Allow:'GET','Cache-Control':'private, no-store'}});
  }catch(error){return failure(error)}
}
