import {expectInput,failure} from '../../../../lib/access';
import {caseAccess,caseInput} from '../../../../lib/scam-http';
import {clearExpiredVerification} from '../../../../lib/verification';
import {changePreview,requirePreview} from '../../../../lib/scam-access';
import {heldAlert,listCases,openCase,saveCase} from '../../../../lib/scam-reports';

export async function POST(request:Request){
  try{
    const access=await caseAccess(request,true);
    const input=await caseInput(request);
    if(input.action==='clear-expired-sessions')return Response.json(clearExpiredVerification(access));
    if(input.action==='grant')return Response.json(changePreview(access,input));
    requirePreview(access);
    if(input.action==='list')return Response.json(listCases(access,input));
    expectInput(typeof input.id==='string','Select a report.');
    if(input.action==='open')return Response.json(openCase(access,input.id));
    if(input.action==='alert')return Response.json(heldAlert(access,input.id));
    return Response.json(saveCase(access,input));
  }catch(error){return failure(error)}
}
