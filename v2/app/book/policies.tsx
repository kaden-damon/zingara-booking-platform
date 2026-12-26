import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { getRoyalDecree, royalDecrees } from '@/lib/royalDecrees';
import PaymentBrandMarks from '@/app/components/PaymentBrandMarks';
import s from './book.module.css';

// The release catalogue stays on the server. Only the requested document
// and the checkout's verified links are sent to the signed-in guest.
function policyLink(slug:string) {
  const policy=getRoyalDecree(slug);
  if (!policy) notFound();
  return <a href={'/book?policy='+policy.slug} target="_blank" rel="noreferrer">{policy.title}</a>;
}

export function BookingAgreement() {
  return <span>I have read and agree to the {policyLink('terms-and-conditions')}, {policyLink('booking-terms')} and {policyLink('booking-and-cancellation-policy')}.</span>;
}

export function LegalCentre({slug}:{slug:string|string[]}) {
  const policy=typeof slug==='string' ? getRoyalDecree(slug) : null;
  if (!policy && slug!=='all') notFound();
  return <article className={s.document+' '+s.decree}>
    <Link className={s.back} href={policy?'/book?policy=all':'/book'} prefetch={false}>
      <ArrowLeft size={16}/>{policy?'Back To Royal Decrees':'Book your evening'}
    </Link>
    <header>
      <span className="eyebrow">Royal Decrees</span>
      <h1>{policy?.title??'Legal Centre'}</h1>
      <p>{policy?.summary??'The official policies, terms and information governing your experience with The Royal Countess.'}</p>
    </header>
    {policy ? policy.sections.map(section=><section key={section.heading}>
      <h2>{section.heading}</h2>
      {section.body.map((text,i)=><p key={i}>{text}</p>)}
      {section.items?.length ? <ul>{section.items.map((item,i)=><li key={i}>{item}</li>)}</ul> : null}
    </section>) : <nav aria-label="Royal Decrees">
      {royalDecrees.map(item=><Link key={item.slug} className={s.choice} prefetch={false}
        aria-label={item.title} href={'/book?policy='+item.slug}>
        <span><b>{item.title}</b><small>{item.summary}</small></span>
        <ChevronRight aria-hidden size={16}/>
      </Link>)}
    </nav>}
    {(!policy || policy.slug==='payment-terms') && <footer className={s.brands}>
      <b>{policy?'PayFast-Approved Payment Branding':'Accepted Online Payment Methods'}</b>
      <PaymentBrandMarks compact/>
    </footer>}
  </article>;
}
