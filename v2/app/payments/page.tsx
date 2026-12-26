import {notFound,redirect} from 'next/navigation';
import Link from 'next/link';
import {requestAccess,requireActor} from '../../lib/auth';
import {RequestError,todaySA} from '../../lib/access';
import {money,showDate} from '../../lib/common';
import {accountVenues} from '../../lib/accounts';
import {canStaff} from '../../lib/staff';
import {AuthError} from '../../lib/auth-store';
import {collectionRecord} from '../../lib/payments';
import {Links} from '../book/balance/controls';
import {linkPanel} from '../../lib/balance-links';
import {reductionReviews} from '../../lib/refund-review';
import {ManageBooking,Settlement,ReviewNote,RefundCheck} from '../book/manage';
import {cancellations} from '../../lib/management';
import {Eft,Gratuity} from './eft';
import s from '../desk.module.css';

export default async function Payments({searchParams}:{searchParams:Promise<{ref?:string}>}){
  await requireActor();
  const access=await requestAccess();
  if(!access)redirect('/login');
  if(!canStaff(access.user,'bookings:reconcile')||!canStaff(access.user,'bookings:manage'))redirect('/');
  const privateView=access.user.role==='owner';
  const {ref}=await searchParams;
  if(typeof ref!=='string')notFound();
  let record;
  try{record=collectionRecord(access.user,ref)}catch(e){if(e instanceof RequestError||e instanceof AuthError)notFound();throw e}
  const {booking:b,receipts,eligible,version}=record;
  const corporate=b.source==='corporate-direct';
  const links=b.source!=='online'?null:linkPanel(access.user,ref);
  const reduction=corporate||!privateView?null:reductionReviews(access.user,ref)[0];
  const cancelled=!corporate&&privateView&&b.status==='cancelled'?cancellations(access.user,ref)[0]:undefined;
  let fresh=true;
  try{access.checkFresh()}catch{fresh=false}
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">{ref}</p><h1>Payments</h1></div>
      <Link className="secondary" href={(corporate?'/corporate?ref=':'/bookings?selected=')+encodeURIComponent(ref)}>Back to booking</Link></div>
    <div className={s.tiles}>{[['Booking total',b.total],['Amount paid',b.paid],[b.status==='cancelled'?'Original balance':'Outstanding',b.balance],
      ['Transaction fees',receipts.reduce((sum,r)=>sum+Number(r.fee),0)]].map(([label,value])=>
      <div key={String(label)} className={s.tile}><span>{String(label)}</span><strong>{money(Number(value))}</strong></div>)}</div>
    <div className={s.grid}><div className={s.list}>
      <div className={s.row}><h2>Receipts</h2><span className={s.pill}>{b.status==='cancelled'?'Cancelled':Number(b.balance)===0?'Paid in full':'Balance due'}</span></div>
      {receipts.map(r=><div key={Number(r.id)} className={s.row}><div><b>{r.bank?'EFT · '+r.bank:r.received?'EFT':Number(r.amount)===0?'No payment required':'Online payment'}</b>
        {r.received?<small>{showDate(String(r.received))}{r.actor&&' · '+String(r.actor)}</small>:null}
        {r.note?<small>{String(r.note)}</small>:null}</div><div><strong>{money(Number(r.amount))}</strong>
        {Number(r.fee)>0&&<small>Fee {money(Number(r.fee))}</small>}</div></div>)}
    </div>
    {record.gratuity&&<Gratuity key={version} reference={ref} version={version} fresh={fresh} {...record.gratuity}/>}
    {record.corrections.length>0&&<div className={s.list}><div className={s.row}><h2>EFT corrections</h2></div>
      {record.corrections.map((c,i)=><div className={s.row} key={i}>
        <div><b>Receipt {String(c.receipt)}</b><small>{String(c.actor)} · {String(c.recorded)} UTC</small></div>
        <strong>{money(Number(c.before_amount))} → {money(Number(c.after_amount))}</strong>
      </div>)}</div>}
    {record.correctable&&<details className={s.card}><summary>Correct Payment Details</summary>
      <Eft reference={ref} version={version} fresh={fresh} today={todaySA()} entry={record.correctable}/>
    </details>}
    {!!record.unpaidOverride&&<p className={s.sub}>Required before ticket issue · {money(record.unpaidOverride)}</p>}
    {corporate&&b.status==='cancelled'&&<p className={s.sub}>Recording an EFT leaves this booking cancelled.
      {' '}<Link className={s.link} href={'/corporate?ref='+encodeURIComponent(ref)}>Review reinstatement</Link></p>}
    {eligible&&<Eft reference={ref} version={version} fresh={fresh} today={todaySA()}/>}
    </div>
    {links&&<Links panel={links} fresh={fresh}/>}
    {b.status==='confirmed'&&fresh&&record.manageable&&<ManageBooking reference={ref} staff/>}
    {b.status==='confirmed'&&!fresh&&record.manageable&&<Link className={s.link} href={'/login?reauth=1&next='+encodeURIComponent('/payments?ref='+ref)}>Sign in again to manage cancellation</Link>}
    {record.displaced&&<p role="status">This show has a Full Show Buyout. Review the existing agreement before collecting payment.</p>}
    {!record.displaced&&accountVenues(access.user).length>0&&b.status!=='cancelled'&&!record.unpaidOverride&&Number(b.total)>0&&<Link href={'/payments/accounts?booking='+encodeURIComponent(ref)} prefetch={false} className={s.link}>Review invoice lines</Link>}
    {reduction&&<section className={s.card}><h2>Guest reduction</h2><strong>Refund review · {money(reduction.amount)}</strong>
      {reduction.notes.map((n,i)=><p key={i}>{String(n.note)} · {String(n.actor)} · {String(n.created)} UTC</p>)}
      {fresh?<><RefundCheck reference={ref}/><ReviewNote reference={ref} version={reduction.version} reduction/></>:
        <Link href={'/login?reauth=1&next='+encodeURIComponent('/payments?ref='+ref)}>Sign in again to record a review</Link>}
    </section>}
    {cancelled&&<section className={s.card}>
      <h2>Booking cancelled</h2>
      <p>{cancelled.reason} · {cancelled.origin} · {cancelled.created} UTC</p>
      <Settlement policy={cancelled.policy}/>
      {cancelled.notes.map((n,i)=><p key={i}>{String(n.note)} · {String(n.actor)} · {String(n.created)} UTC</p>)}
      {cancelled.policy.manualRefundRequired&&(fresh?<><RefundCheck reference={ref}/><ReviewNote reference={ref} version={cancelled.version}/></>:
        <Link href={'/login?reauth=1&next='+encodeURIComponent('/payments?ref='+ref)}>Sign in again to record a review</Link>)}
    </section>}
  </div>
}
