import Link from 'next/link';
import {publicMaintenance} from '../../lib/maintenance';
import { ArrowLeft, ArrowRight, ChevronRight, ClipboardList, Search, ShieldAlert, ShieldCheck, Ticket } from 'lucide-react';
import {canPreview} from '../../lib/scam-access';
import {guestQuotes} from '../../lib/quotes';
import { requireActor,requestAccess } from '../../lib/auth';
import { venues, showDate, money } from '../../lib/common';
import { guestInfo, guestJourneyScope, ownOrder, ownOrders, GuestError } from '../../lib/guest';
import { BookingAgreement, LegalCentre } from './policies';
import PaymentBrandMarks from '@/app/components/PaymentBrandMarks';
import { attendanceFor } from '../../lib/attendance';
import { normalizeShowLocation } from '@/lib/zingaraDemo';
import { Journey, Confirmation, Attendance, BookingSearch } from './journey';
import {qaFunnelVersion} from '../../lib/website-events';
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
    const access=await requestAccess();
    const quotations=access&&access.user.id===user.id?guestQuotes(access,typeof query.ref==='string'?query.ref.toUpperCase():undefined):[];
    const links=quotations.filter(q=>!query.ref||!venue||q.venue===venue).map(q=><Link className={s.choice} key={q.ref} prefetch={false}
      href={'/book/quotation?ref='+q.ref+'&version='+q.version}><span><b>Quotation {q.reference}</b>
        <small>{q.ref} · {q.status==='accepted'?'Accepted':'View quotation'}</small></span><ChevronRight size={16}/></Link>);
    if (typeof query.ref === 'string') {
      let order;
      try {
        order = ownOrder(user.id,query.ref.trim().toUpperCase());
      } catch (error) {
        if (!(error instanceof GuestError)) throw error;
      }
      if(order&&(!venue||order.venue===venue)){
        const version=[order.ref,order.showId,order.status,order.guests,order.payment,order.balance,order.fee,
          order.linkAmount,...order.tickets.map(t=>t.status)].join(':');
        return <Confirmation key={version} initial={order} quotations={links}/>;
      }
    }
    const orders = ownOrders(user.id);
    const empty=!orders.length&&!query.ref;
    const bookingLink=venue?'/book?venue='+venue:'/book';
    return <article className={s.document+' '+s.directory}>
      {!empty&&<Link className={s.back} href={bookingLink}><ArrowLeft size={16}/> Book your evening</Link>}
      <h1>My bookings</h1>
      <div className={s.library}>
        <div>
          <section className={s.surface}>
            <h2><Search size={18} aria-hidden/> Find a booking</h2>
            <BookingSearch key={String(query.ref)+':'+venue} missing={typeof query.ref==='string'?query.ref:''} venue={venue}/>
          </section>
          {canPreview(user)&&<nav className={s.safety} aria-label="Booking safety">
            <a href="/verification"><ShieldCheck size={17} aria-hidden/>Verify a booking</a>
            <a href="/report-a-scam"><ShieldAlert size={17} aria-hidden/>Report a Scam</a>
            <a href="/scam-reports"><ClipboardList size={17} aria-hidden/>Scam Reports</a>
          </nav>}
        </div>
        <div className={s.collection}>
          {links.length>0&&<section><h2>Quotations</h2>{links}</section>}
          {orders.length>0&&<h2>Booking history</h2>}
          {empty&&<div className={s.empty}>
            <Ticket size={28} aria-hidden/>
            <p>No bookings yet.</p>
            <Link className="secondary" href={bookingLink}>Book your evening <ArrowRight size={16} aria-hidden/></Link>
          </div>}
          {orders.map(({ref,summary,status}) => <Link className={s.choice} key={ref} prefetch={false} href={'/book?ref='+ref}>
            <span><b>{venues[summary.venue]} · <span className="nowrap">{showDate(summary.date)}</span></b>
              <small>{ref} · {summary.kind === 'booking' ? summary.section : summary.kind === 'waitlist' ? 'Waitlist' : 'Corporate enquiry'}</small>
              {summary.kind==='booking'&&(status==='cancelled'?<small>Booking cancelled</small>:
                status==='refunded'?<small>Refunded</small>:
                (status==='confirmed'||status==='checked_in')&&summary.total>0&&<small>
                  <span className="money">Paid {money(summary.payment)}</span> · <span className="money">Balance due {money(summary.balance)}</span>
                </small>)}</span>
            <ChevronRight size={16}/>
          </Link>)}
        </div>
      </div>
    </article>;
  }
  const scope = guestJourneyScope(user.id);
  return <Journey funnelVersion={qaFunnelVersion(user)} maintenance={publicMaintenance()} agreement={<BookingAgreement/>} brands={brands} key={scope+venue} scope={scope} info={guestInfo()} initial={venue}/>;
}
