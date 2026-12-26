import Link from 'next/link';
import {publicMaintenance} from '../../lib/maintenance';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import {canPreview} from '../../lib/scam-access';
import { requireActor } from '../../lib/auth';
import { venues, showDate } from '../../lib/common';
import { guestInfo, guestJourneyScope, ownOrder, ownOrders, GuestError } from '../../lib/guest';
import { BookingAgreement, LegalCentre } from './policies';
import PaymentBrandMarks from '@/app/components/PaymentBrandMarks';
import { attendanceFor } from '../../lib/attendance';
import { normalizeShowLocation } from '@/lib/zingaraDemo';
import { Journey, Confirmation, Attendance, BookingSearch } from './journey';
import s from './book.module.css';

export const metadata = { title: 'Book your evening · Zingara' };

export default async function Book({searchParams}: {searchParams: Promise<Record<string,string | string[] | undefined>>}) {
  const user = await requireActor();
  const query = await searchParams;
  const venue = [query.expectedLocation,query.location,query.venue]
    .map(value=>normalizeShowLocation(typeof value==='string'?value:null)).find(Boolean)??null;
  const brands = <div className={s.brands}><PaymentBrandMarks compact/></div>;
  if (query.attendance!==undefined) {
    const {ref,show,attendance} = query;
    if (typeof ref==='string' && typeof show==='string' && /^\d+$/.test(show) &&
      (attendance==='confirmed' || attendance==='declined')) {
      const reply = attendanceFor(user.id,ref,Number(show));
      if (reply) return <Attendance key={[ref,show,attendance,reply.version].join(':')} current={reply} initial={attendance}/>;
    }
    return <article className={s.document}><h1>Link unavailable</h1>
      <Link href="/book?mine=1" className="secondary">My bookings</Link>
    </article>;
  }
  if (query.policy!==undefined) return <LegalCentre slug={query.policy}/>;
  if (query.mine || query.ref) {
    if (typeof query.ref === 'string') {
      let order;
      try {
        order = ownOrder(user.id,query.ref.trim().toUpperCase());
      } catch (error) {
        if (!(error instanceof GuestError)) throw error;
      }
      if(order) return <Confirmation key={order.ref} initial={order}/>;
    }
    const orders = ownOrders(user.id);
    return <article className={s.document}>
      <Link className={s.back} href={venue?'/book?venue='+venue:'/book'}><ArrowLeft size={16}/> Book your evening</Link>
      <h1>My bookings</h1>
      {canPreview(user)&&<div><a className="secondary" href="/verification">Verify a booking</a>{' '}
        <a className="secondary" href="/report-a-scam">Report a Scam</a>{' '}
        <a className="secondary" href="/scam-reports">Scam Reports</a></div>}
      <BookingSearch key={String(query.ref)} missing={typeof query.ref==='string'?query.ref:''} venue={venue}/>
      {!orders.length && !query.ref && <p>No bookings yet.</p>}
      {orders.map(({ref,summary}) => <Link className={s.choice} key={ref} prefetch={false} href={'/book?ref='+ref}>
        <span><b>{venues[summary.venue]} · {showDate(summary.date)}</b>
          <small>{ref} · {summary.kind === 'booking' ? summary.section : summary.kind === 'waitlist' ? 'Waitlist' : 'Corporate enquiry'}</small></span>
        <ChevronRight size={16}/>
      </Link>)}
    </article>;
  }
  const scope = guestJourneyScope(user.id);
  return <Journey maintenance={publicMaintenance()} agreement={<BookingAgreement/>} brands={brands} key={scope+venue} scope={scope} info={guestInfo()} initial={venue}/>;
}
