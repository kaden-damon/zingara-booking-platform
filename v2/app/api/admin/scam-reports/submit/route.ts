import {scamEvidenceMaxBytes} from '@/lib/scamEvidence';
import {failure} from '../../../../../lib/access';
import {boundedBytes,caseAccess,caseInput} from '../../../../../lib/scam-http';
import {limitSubmission,submitCase,uploadEvidence} from '../../../../../lib/scam-reports';

export async function POST(request:Request){
  try{
    const access=await caseAccess(request);
    limitSubmission(access);
    if(new URL(request.url).searchParams.get('upload')==='true'){
      const h=request.headers;
      const bytes=await boundedBytes(request,scamEvidenceMaxBytes);
      return Response.json(await uploadEvidence(access,h.get('x-report-id')??'',h.get('x-submission-key')??'',bytes,
        h.get('content-type')??'',h.get('x-file-name')??'evidence'));
    }
    return Response.json(submitCase(access,await caseInput(request,32000)));
  }catch(error){
    const response=failure(error);
    if(response.status===429)response.headers.set('Retry-After','300');
    return response;
  }
}
