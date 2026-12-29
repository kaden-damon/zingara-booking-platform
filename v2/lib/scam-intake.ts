import {scamEvidenceMaxBytes} from '@/lib/scamEvidence';
import {failure,type Access} from './access';
import {boundedBytes,caseInput} from './scam-http';
import {guestReporter,limitSubmission,submitCase,uploadEvidence} from './scam-reports';

export async function intake(request:Request,authorize:()=>Promise<Access|typeof guestReporter>){
  try{
    const access=await authorize();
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
