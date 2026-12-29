import {EditorAction} from '../settings/editor';
import {FilePenLine} from 'lucide-react';
import {ArrowLeft} from 'lucide-react';
import c from './finance.module.css';
import {notFound,redirect} from 'next/navigation';
import Link from 'next/link';
import {requestAccess,requireActor,signInPath} from '../../lib/auth';
import {RequestError,todaySA} from '../../lib/access';
import {money,showDate} from '../../lib/common';
import {accountVenues} from '../../lib/accounts';
import {canStaff,operationalProfile} from '../../lib/staff';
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
  if(!access)redirect(await signInPath());
  const directSave=!!operationalProfile(access.user);
  if(!directSave&&(!canStaff(access.user,'bookings:reconcile')||!canStaff(access.user,'bookings:manage')))redirect('/');
  const privateView=access.user.role==='owner';
  const {ref}=await searchParams;
  if(typeof ref!=='string')notFound();
  let record;
  try{record=collectionRecord(access.user,ref)}catch(e){if(e instanceof RequestError||e instanceof AuthError)notFound();throw e}
  const {booking:b,receipts,eligible,version}=record;
  const corporate=b.source==='corporate-direct';
  const hasControls=!!(record.gratuity||record.correctable||eligible||record.unpaidOverride||record.lateEft);
  const links=b.source!=='online'?null:linkPanel(access.user,ref);
  const reduction=!privateView?null:reductionReviews(access.user,ref)[0];
  const cancelled=privateView&&b.status==='cancelled'?cancellations(access.user,ref)[0]:undefined;
  let fresh=true;
  try{access.checkFresh()}catch{fresh=false}
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">{ref}</p><h1>Payments</h1></div>
      <Link className="secondary" href={(corporate?'/corporate?ref=':'/bookings?selected=')+encodeURIComponent(ref)}><ArrowLeft size={16} aria-hidden/>Back to booking</Link></div>
    <div className={s.tiles}>{[['Booking total',b.total],['Amount paid',b.paid],[b.status==='cancelled'?'Original balance':'Outstanding',b.balance],
      ['Transaction fees',receipts.reduce((sum,r)=>sum+Number(r.fee),0)]].map(([label,value])=>
      <div key={String(label)} className={s.tile}><span>{String(label)}</span><strong>{money(Number(value))}</strong></div>)}</div>
    {Number(b.paid)>Number(b.total)&&<p>Unallocated payment · <span className="money">{money(Number(b.paid)-Number(b.total))}</span></p>}
    <div className={hasControls?s.grid:undefined}>
      <div className={c.ledger}>
        <div className={s.list}>
          <div className={s.row}><h2>Receipts</h2><span className={s.pill}>{b.status==='cancelled'?'Cancelled':Number(b.balance)===0?'Paid in full':'Balance due'}</span></div>
          {!receipts.length&&<p className={s.row}>No receipts recorded.</p>}
          {receipts.map(r=><div key={Number(r.id)} className={s.row}><div><b>{r.bank?'EFT · '+r.bank:r.received?'EFT':Number(r.amount)===0?'No payment required':'Online payment'}</b>
            {r.received?<small>{showDate(String(r.received))}{r.actor&&' · '+String(r.actor)}</small>:null}
            {r.note?<small>{String(r.note)}</small>:null}</div><div className={c.amount}><strong>{money(Number(r.amount))}</strong>
            {Number(r.fee)>0&&<small>Fee {money(Number(r.fee))}</small>}</div></div>)}
        </div>
        {record.corrections.length>0&&<div className={s.list}><div className={s.row}><h2>EFT corrections</h2></div>
          {record.corrections.map((c,i)=><div className={s.row} key={i}>
            <div><b>Receipt {String(c.receipt)}</b><small>{String(c.actor)} · {String(c.recorded)} UTC</small></div>
            <strong><span className="money">{money(Number(c.before_amount))}</span> → <span className="money">{money(Number(c.after_amount))}</span></strong>
          </div>)}</div>}
        {links&&<Links panel={links} fresh={fresh}/>}
        {!b.allocated&&!record.displaced&&accountVenues(access.user).length>0&&b.status!=='cancelled'&&!record.unpaidOverride&&Number(b.total)>0&&<Link href={'/payments/accounts?booking='+encodeURIComponent(ref)} prefetch={false} className={s.link}>Review invoice lines</Link>}
      </div>
      {hasControls&&<div className={c.ledger}>
        {!!record.unpaidOverride&&<p className={s.sub}>Required before ticket issue · {money(record.unpaidOverride)}</p>}
        {record.lateEft&&<p className={s.sub}>Recording an EFT leaves this booking cancelled.
          {' '}<Link className={s.link} href={'/corporate?ref='+encodeURIComponent(ref)}>Review reinstatement</Link></p>}
        {eligible&&<Eft directSave={directSave} reference={ref} version={version} fresh={fresh} today={todaySA()}/>}
        {record.gratuity&&<Gratuity key={version} reference={ref} version={version} fresh={fresh} {...record.gratuity}/>}
        {record.correctable&&<EditorAction title="Correct Payment Details" icon={<FilePenLine size={15} aria-hidden/>} compact>
          <Eft reference={ref} version={version} fresh={fresh} today={todaySA()} entry={record.correctable}/>
        </EditorAction>}
      </div>}
    </div>
    <div className={c.related}>
    {b.status==='confirmed'&&fresh&&record.manageable&&<ManageBooking reference={ref} staff/>}
    {b.status==='confirmed'&&!fresh&&record.manageable&&<Link className={s.link} href={'/login?reauth=1&next='+encodeURIComponent('/payments?ref='+ref)}>Sign in again to manage cancellation</Link>}
    </div>
    {record.displaced&&<p role="status">This show has a Full Show Buyout. Review the existing agreement before collecting payment.</p>}
    {reduction&&<section className={s.card}><h2>Allocation review</h2><strong>Refund review · {money(reduction.amount)}</strong>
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
