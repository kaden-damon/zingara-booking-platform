import { redirect } from 'next/navigation';
import { requireActor } from '../../lib/auth';
import { canPreview } from '../../lib/scam-access';
import { ReportForm } from './report-form';

export const metadata={title:'Report a Scam · Zingara'};

export default async function ReportAScam() {
  const user=await requireActor();
  if (!canPreview(user)) redirect('/book');
  return <ReportForm/>;
}
