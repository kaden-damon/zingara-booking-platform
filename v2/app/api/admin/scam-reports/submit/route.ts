import {caseAccess} from '../../../../../lib/scam-http';
import {intake} from '../../../../../lib/scam-intake';

export function POST(request:Request){
  return intake(request,()=>caseAccess(request));
}
