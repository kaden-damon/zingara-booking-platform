import Link from 'next/link';
import {ArrowLeft} from 'lucide-react';
import {normalizeShowLocation} from '@/lib/zingaraDemo';
import {requireActor} from '../../lib/auth';
import {guestJourneyScope} from '../../lib/guest';
import {BookingSearch} from '../book/journey';
import s from '../book/book.module.css';

export const metadata={title:'Find My Booking · Zingara'};

export default async function FindBooking({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const user=await requireActor();
  const query=await searchParams;
  const venue=normalizeShowLocation(typeof query.location==='string'?query.location:null);
  const reference=typeof query.reference==='string'&&/^ZNG-[A-Z0-9]{6}$/i.test(query.reference.trim())?
    query.reference.trim().toUpperCase():'';
  return <article className={s.document+' '+s.lookup}>
    <div className={s.nav}><h1>Find a booking</h1><Link className={s.back} href={venue?'/book?venue='+venue:'/book'}><ArrowLeft size={16}/> Book</Link></div>
    <div className={s.surface}>
      <BookingSearch key={reference+':'+venue} missing={reference} venue={venue} lookupScope={guestJourneyScope(user.id)}/>
    </div>
  </article>;
}
