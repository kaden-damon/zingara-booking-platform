import {notFound} from 'next/navigation';
import {officialBoxOffice} from '@/lib/bookingVerification';
import {guestSupport} from '../../lib/guest-support';
import {Verify} from '../verification/verify';

export const metadata={title:'Verify a booking · Zingara'};

export default function GuestVerification(){
  if(!guestSupport())notFound();
  return <Verify guest fixtures={[]} office={officialBoxOffice}/>;
}
