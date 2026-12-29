import {showWording} from '../../lib/show-wording';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { getRoyalDecree, royalDecrees } from '@/lib/royalDecrees';
import PaymentBrandMarks from '@/app/components/PaymentBrandMarks';
import s from './book.module.css';

export {BookingAgreement} from './agreement';

export function LegalCentre({slug,terms=false,support=false}:{slug:string|string[];terms?:boolean;support?:boolean}) {
  const base=support?'/contact':'/book';
  const policy=typeof slug==='string' ? getRoyalDecree(slug) : null;
  if (!policy && slug!=='all') notFound();
  return <article className={s.document+' '+s.decree}>
    <Link className={s.back} href={terms?'/terms':policy?base+'?policy=all':base} prefetch={false}>
      <ArrowLeft size={16}/>{terms?'Back to terms':policy?'Back To Royal Decrees':support?'Contact Box Office':'Book'}
    </Link>
    <header>
      <span className="eyebrow">Royal Decrees</span>
      <h1>{policy?.title??'Legal Centre'}</h1>
      <p>{policy?.summary??'The official policies, terms and information governing your experience with The Royal Countess.'}</p>
    </header>
    {policy ? policy.sections.map(section=><section key={section.heading}>
      <h2>{section.heading}</h2>
      {section.body.map((text,i)=><p key={i}>{showWording(text)}</p>)}
      {section.items?.length ? <ul>{section.items.map((item,i)=><li key={i}>{showWording(item)}</li>)}</ul> : null}
    </section>) : <nav aria-label="Royal Decrees">
      {royalDecrees.map(item=><Link key={item.slug} className={s.choice} prefetch={false}
        aria-label={item.title} href={base+'?policy='+item.slug}>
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
