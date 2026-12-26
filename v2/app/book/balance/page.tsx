import Link from 'next/link';
import {ArrowLeft} from 'lucide-react';
import {notFound} from 'next/navigation';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {requireActor} from '../../../lib/auth';
import MaintenanceFallback from '../../operations/maintenance/MaintenanceFallback';
import {publicMaintenance} from '../../../lib/maintenance';
import {ownBalance} from '../../../lib/balance-links';
import {money,showDate,venues} from '../../../lib/common';
import {ownOrder} from '../../../lib/guest';
import {PayBalance} from './controls';
import {CancellationTerms,Evening,PaymentTerms} from '../disclosures';
import book from '../book.module.css';
import s from '../../desk.module.css';

export default async function Balance({searchParams}:{searchParams:Promise<{link?:string}>}){
  const user=await requireActor();
  const {link}=await searchParams;
  const item=typeof link==='string'&&ownBalance(user,link);
  if(!item)notFound();
  const order=ownOrder(user.id,item.ref);
  return <article className={s.wrap+' '+book.balance}>
    <Link href={'/book?ref='+item.ref} className={book.back}><ArrowLeft size={16} aria-hidden/>Booking details</Link>
    <header><p className="eyebrow">{item.ref} · {showDate(item.date)}</p><h1>Booking balance</h1></header>
    {item.status==='active'?<MaintenanceFallback initial={publicMaintenance()} action="payment"><section className={s.card}>
      <p>{venues[order.venue]} · {order.section} · {order.guests} {order.guests===1?'guest':'guests'}</p>
      <div className={s.bar}><span>{item.deposit?'Deposit due':'Balance due'}</span><strong>{money(item.amount)}</strong></div>
      <div className={s.bar}><span>Transaction fee</span><strong>{money(item.fee)}</strong></div>
      <PaymentTerms heading={order.paymentHeading} lines={order.notice.split('\n')} className={book.terms}/>
      <details className={book.fold}>
        <summary>Your evening</summary>
        <Evening schedule={order.schedule} inclusions={order.inclusions}/>
      </details>
      <CancellationTerms className={book.fold} link={book.legal}/>
      <p className={s.sub}>{ageRestrictionPolicy.policy}</p>
      <details className={book.fold}>
        <summary>{ageRestrictionPolicy.explanationHeading}</summary>
        <p>{ageRestrictionPolicy.explanation}</p>
      </details>
      <p className={s.sub}>Isolated checkout. No money will be taken.</p>
      <PayBalance reference={item.ref} id={item.id} gross={item.amount+item.fee}/>
    </section></MaintenanceFallback>:<p>{item.status==='used'?'Payment received.':'This payment link is no longer available.'}</p>}
  </article>
}
