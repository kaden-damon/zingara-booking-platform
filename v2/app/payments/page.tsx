import {notFound,redirect} from 'next/navigation';
import Link from 'next/link';
import {requestAccess,requireActor} from '../../lib/auth';
import {RequestError,todaySA} from '../../lib/access';
import {money,showDate} from '../../lib/common';
import {paymentRecord} from '../../lib/payments';
import {Eft} from './eft';
import s from '../desk.module.css';

export default async function Payments({searchParams}:{searchParams:Promise<{ref?:string}>}){
  await requireActor();
  const access=await requestAccess();
  if(!access)redirect('/login');
  if(access.user.role!=='owner')redirect('/');
  const {ref}=await searchParams;
  if(typeof ref!=='string')notFound();
  let record;
  try{record=paymentRecord(access.user,ref)}catch(e){if(e instanceof RequestError)notFound();throw e}
  const {booking:b,receipts,eligible,version}=record;
  let fresh=true;
  try{access.checkFresh()}catch{fresh=false}
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">{ref}</p><h1>Payments</h1></div>
      <Link className="secondary" href={'/bookings?selected='+encodeURIComponent(ref)}>Back to booking</Link></div>
    <div className={s.tiles}>{[['Booking total',b.total],['Amount paid',b.paid],['Outstanding',b.balance],
      ['Transaction fees',receipts.reduce((sum,r)=>sum+Number(r.fee),0)]].map(([label,value])=>
      <div key={String(label)} className={s.tile}><span>{String(label)}</span><strong>{money(Number(value))}</strong></div>)}</div>
    <div className={s.grid}><div className={s.list}>
      <div className={s.row}><h2>Receipts</h2><span className={s.pill}>{Number(b.balance)===0?'Paid in full':'Balance due'}</span></div>
      {receipts.map(r=><div key={Number(r.id)} className={s.row}><div><b>{r.bank?'EFT · '+r.bank:'Online payment'}</b>
        {r.received?<small>{showDate(String(r.received))} · {String(r.actor)}</small>:null}
        {r.note?<small>{String(r.note)}</small>:null}</div><div><strong>{money(Number(r.amount))}</strong>
        {Number(r.fee)>0&&<small>Fee {money(Number(r.fee))}</small>}</div></div>)}
    </div>
    {eligible&&<Eft reference={ref} version={version} fresh={fresh} today={todaySA()}/>}
    </div>
  </div>
}
