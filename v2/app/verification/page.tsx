import {redirect} from 'next/navigation';
import {officialBoxOffice} from '@/lib/bookingVerification';
import {requireActor} from '../../lib/auth';
import {canPreview} from '../../lib/scam-access';
import {verificationFixtures} from '../../lib/verification-records';
import {Verify} from './verify';

export const metadata={title:'Verify Your Booking · Zingara'};

export default async function VerificationPage() {
  const user=await requireActor();
  if (!canPreview(user)) redirect('/book');
  return <Verify fixtures={verificationFixtures} office={officialBoxOffice}/>;
}
