import {guestSupport} from '../../lib/guest-support';
import { redirect } from 'next/navigation';
import { requireActor } from '../../lib/auth';
import { canPreview } from '../../lib/scam-access';
import { ReportForm } from './report-form';

export const metadata={title:'Report a Scam · Zingara'};

export default async function ReportAScam({searchParams}:{searchParams:Promise<{staff?:string}>}) {
  if(guestSupport()&&(await searchParams).staff!=='1')return <ReportForm guest/>;
  const user=await requireActor();
  if (!canPreview(user)) redirect('/book');
  return <ReportForm/>;
}
