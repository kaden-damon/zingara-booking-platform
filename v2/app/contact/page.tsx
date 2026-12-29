import {notFound} from 'next/navigation';
import {LifeBuoy,Mail,Phone,TicketCheck,ShieldAlert,ChevronRight} from 'lucide-react';
import {officialBoxOffice} from '@/lib/bookingVerification';
import {guestSupport} from '../../lib/guest-support';
import {LegalCentre} from '../book/policies';
import d from '../desk.module.css';
import s from '../verification/verify.module.css';

export const metadata={title:'Contact Box Office · Zingara'};

export default async function Contact({searchParams}:{searchParams:Promise<{policy?:string|string[]}>}){
  if(!guestSupport())notFound();
  const {policy}=await searchParams;
  if(policy!==undefined)return <LegalCentre slug={policy} support/>;
  const {email,phone}=officialBoxOffice;
  return <article className={d.wrap+' '+s.wrap+' '+s.assistance}>
    <div className={d.top}><div>
      <p className="eyebrow"><LifeBuoy size={15} aria-hidden/>Guest support</p>
      <h1>Contact Box Office</h1>
    </div></div>
    <section className={d.card} aria-label="Official contact details">
      <p className={d.sub}>For help with a booking, contact Zingara directly. Never share passwords, verification codes or card details.</p>
      <div className={s.contacts}>
        <a className="primary" href={'tel:'+phone.replace(/^0/,'+27').replaceAll(' ','')}><Phone size={16} aria-hidden/>{phone}</a>
        <a className="secondary" href={'mailto:'+email}><Mail size={16} aria-hidden/>{email}</a>
      </div>
    </section>
    <nav className={d.card+' '+s.help} aria-label="Booking safety">
      <a href="/verify"><TicketCheck aria-hidden/>Verify a booking<ChevronRight aria-hidden/></a>
      <a href="/report-a-scam"><ShieldAlert aria-hidden/>Report a Scam<ChevronRight aria-hidden/></a>
      <p className={d.sub}>Private preview · Use fictional details and images only. These forms do not contact staff.</p>
    </nav>
    <a className={d.link} href="/contact?policy=all">Legal Centre</a>
  </article>;
}
