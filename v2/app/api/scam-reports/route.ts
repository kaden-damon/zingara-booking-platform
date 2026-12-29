import {guestSupport,checkGuestPost} from '../../../lib/guest-support';
import {intake} from '../../../lib/scam-intake';
import {guestReporter} from '../../../lib/scam-reports';

export function POST(request:Request){
  if(!guestSupport())return Response.json({error:'Reporting is not available yet. Please contact Box Office.'},
    {status:503,headers:{'Cache-Control':'private, no-store'}});
  return intake(request,async()=>{checkGuestPost(request);return guestReporter});
}
