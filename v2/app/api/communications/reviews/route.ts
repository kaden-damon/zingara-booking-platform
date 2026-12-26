import {createMonthlyGuestReviewPdf} from '@/lib/reviews/monthlyGuestReviewReport';
import {expectInput,failure} from '../../../../lib/access';
import {requestAccess} from '../../../../lib/auth';
import {installCommunications} from '../../../../lib/communications';
import {actOnReview} from '../../../../lib/communications-reviews';
import {monthlyReviews,publishedReviews} from '../../../../lib/communications-report';

export async function POST(request:Request){
  const access=await requestAccess();
  if(!access)return new Response(null,{status:401});
  try{
    const body=await request.json().catch(()=>null);
    expectInput(body&&typeof body.action==='string','Choose a review action.');
    installCommunications();
    return Response.json(actOnReview(access,body));
  }catch(error){return failure(error)}
}

export async function GET(request:Request){
  const access=await requestAccess();
  if(!access)return new Response(null,{status:401});
  try{
    const query=new URL(request.url).searchParams;
    installCommunications();
    access.check();
    if(!query.has('month'))return Response.json(publishedReviews(query));
    expectInput([...query.keys()].every(key=>['month','venue','basis','category','stars','asOf','format'].includes(key))&&
      ['json','pdf'].includes(query.get('format')??'json'),'Choose valid report filters.');
    const {report}=monthlyReviews(access.user,query);
    access.check();
    if(query.get('format')!=='pdf')return Response.json({report});
    return new Response(new Uint8Array(createMonthlyGuestReviewPdf(report)),{headers:{
      'Content-Type':'application/pdf','Cache-Control':'private, no-store',
      'Content-Disposition':'attachment; filename="Zingara_Guest_Reviews_'+report.month+'_'+report.venue+'.pdf"',
    }});
  }catch(error){return failure(error)}
}
