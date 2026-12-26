import Link from 'next/link';
import {notFound} from 'next/navigation';
import {requireActor} from '../../../lib/auth';
import MaintenanceFallback from '../../operations/maintenance/MaintenanceFallback';
import {publicMaintenance} from '../../../lib/maintenance';
import {ownBalance} from '../../../lib/balance-links';
import {money,showDate} from '../../../lib/common';
import {ownOrder} from '../../../lib/guest';
import {PayBalance} from './controls';
import s from '../../desk.module.css';

export default async function Balance({searchParams}:{searchParams:Promise<{link?:string}>}){
  const user=await requireActor();
  const {link}=await searchParams;
  const item=typeof link==='string'&&ownBalance(user,link);
  if(!item)notFound();
  const order=ownOrder(user.id,item.ref);
  return <article className={s.wrap}>
    <p className="eyebrow">{item.ref} · {showDate(item.date)}</p><h1>Booking balance</h1>
    {item.status==='active'?<MaintenanceFallback initial={publicMaintenance()} action="payment"><section className={s.card}>
      <div className={s.bar}><span>Balance due</span><strong>{money(item.amount)}</strong></div>
      <div className={s.bar}><span>Transaction fee</span><strong>{money(item.fee)}</strong></div>
      <p className={s.copy}>{order.notice}</p>
      <p className={s.sub}>Isolated checkout. No money will be taken.</p>
      <PayBalance reference={item.ref} id={item.id} gross={item.amount+item.fee}/>
    </section></MaintenanceFallback>:<p>{item.status==='used'?'Payment received.':'This payment link is no longer available.'}</p>}
    <Link href={'/book?ref='+item.ref} className={s.link}>Booking details</Link>
  </article>
}
