'use client';

import {calendarSlot} from '../../../lib/calendar-launch';
import {ShowField} from '../../picker';
import {Extras} from './Extras';
import {Customer} from './Customer';
import type {StaffExtraChoice} from '../../../lib/staff-sale-extras';
import {saleSection,StaffPricing} from './StaffPricing';
import type {StaffPrice} from '../../../lib/staff-pricing';
import {StaffAgreement} from '../../book/agreement';
import {useRef,useState,useTransition,type FormEvent} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {validateBookingGuestAllocations,type BookingGuestAllocationDraft} from '@/lib/bookingGuestAllocations';
import {money,showDate,venues,zones,type Zone} from '../../../lib/common';
import type {CompDesk} from '../../../lib/comp-desk';
import s from '../../desk.module.css';
import w from '../workspace.module.css';

type Seating=BookingGuestAllocationDraft&{zoneId:Zone};
const initial=(zoneId:Zone):Seating=>({zoneId,paidPax:'1',complimentaryPax:'0',complimentaryCategory:'standard'});
type Review={revision:string;guests:number;paidGuests:number;compGuests:number;total:number;subtotal:number;discount:number;promoCode?:string;
  payment:number;balance:number;fee:number;addons:number;fullOnly:boolean;duplicates:string[]};
type Selection=NonNullable<CompDesk['selected']>;
type Props={rates:StaffPrice[];choices:CompDesk['choices'];show:Omit<Selection,'sections'>&{sections:(Selection['sections'][number]&{base:number})[]};fresh:boolean;fullOnly:boolean;restricted:boolean;directSave:boolean;canOverride:boolean;choicesOfExtras:StaffExtraChoice[]};

export function StaffSale({rates,choices,show,fresh,fullOnly,restricted,directSave,canOverride,choicesOfExtras}:Props){
  const router=useRouter();
  const [rateKey,setRate]=useState('');
  const sections=show.sections.map(a=>saleSection(a,rates,rateKey));
  const available=sections.filter(a=>a.remaining>0);
  const [rows,setRows]=useState<Seating[]>(()=>available.length?[initial(available[0].zone)]:[]);
  const [extras,setExtras]=useState<Record<string,number>>({});
  const [review,setReview]=useState<Review>();
  const [error,warn]=useState('');
  const [reauth,requireLogin]=useState(!fresh);
  const [waiting,setWaiting]=useState(false);
  const [pending,navigate]=useTransition();
  const [uncertain,setUncertain]=useState(false);
  const sending=useRef(false);
  const request=useRef('');
  const checked=useRef('');
  const busy=pending||waiting;
  const next=available.find(a=>!rows.some(row=>row.zoneId===a.zone));
  const allocations=rows.map(row=>({...row,paidPax:Number(row.paidPax),complimentaryPax:Number(row.complimentaryPax)}));
  const paid=allocations.reduce((sum,r)=>sum+r.paidPax,0);
  const guests=allocations.reduce((sum,r)=>sum+r.complimentaryPax,paid);
  const login='/login?reauth=1&next='+encodeURIComponent('/bookings/new?show='+show.id+'&slot='+calendarSlot(show));
  function clear(){
    setReview(undefined);warn('');request.current='';checked.current='';
  }
  function change(index:number,patch:Partial<Seating>){
    clear();setRate('');
    setRows(rows.map((row,i)=>index===i?{...row,...patch}:row));
  }
  async function post(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(sending.current||busy||reauth)return;
    const fields=new FormData(event.currentTarget);
    const text=(name:string)=>String(fields.get(name)??'').trim();
    const body={show:show.id,slot:calendarSlot(show),guests,allocations,...(rateKey?{rateKey}:{}),first:text('first'),last:text('last'),email:text('email'),
      ...(text('customerId')?{customerId:Number(text('customerId')),customerStamp:text('customerStamp')}:{}),
      ...(text('promoCode')?{promoCode:text('promoCode')}:{}),
      ...(Object.keys(extras).length?{extras}:{}),
      ...(restricted&&!directSave?{restrictedShowApprovalReason:text('approval')}:{}),
      ...(guests===2&&show.twoLimit&&!directSave?{twoSeaterOverrideReason:text('override')}:{}),
      phone:text('phone'),option:text('option'),consent:fields.has('consent'),ageVersion:ageRestrictionPolicy.version};
    const payload=JSON.stringify(body);
    const issue=validateBookingGuestAllocations(rows,guests);
    if(issue||guests>19||paid<1){
      warn(issue||(guests>19?'Standard bookings allow up to 19 guests.':'Use Complimentary for an entirely COMP party.'));
      return;
    }
    if(!body.first||!body.last){warn('Enter the guest’s first and last name.');return}
    if(review&&checked.current!==payload){
      clear();warn('Review the updated details before paying.');return;
    }
    if(review?.duplicates.length&&!uncertain&&!window.confirm(
      'Potential duplicate booking found.\n\nA '+guests+'-guest booking already exists for this customer and show ('+
      review.duplicates.join(', ')+').\n\nReview the existing booking before continuing. Select OK only if this is a legitimate separate booking.'
    )){warn('Booking creation stopped for duplicate review.');return}
    sending.current=true;setWaiting(true);warn('');
    if(review)request.current ||= crypto.randomUUID();
    try{
      const response=await fetch('/api/bookings/staff-sale',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(review?{...body,action:'pay',revision:review.revision,request:request.current,
          ...(review.duplicates.length?{allowPotentialDuplicate:true}:{})}:{...body,action:'review'})});
      const result=await response.json();
      if(!response.ok){
        if(response.status===401||response.status===403)requireLogin(true);
        if(response.status>=500)throw Error();
        clear();setUncertain(false);warn(result.error||'Review the current booking details.');return;
      }
      if(review){
        if(typeof result.ref!=='string'||!result.ref)throw Error();
        navigate(()=>router.replace('/bookings?selected='+encodeURIComponent(result.ref)));
      }else{
        if(!result.revision||!Array.isArray(result.duplicates)||result.guests!==guests||result.paidGuests!==paid||result.compGuests!==guests-paid||
          ![result.total,result.subtotal,result.discount,result.payment,result.fee,result.balance,result.addons].every(n=>Number.isSafeInteger(n)&&n>=0)||
          result.subtotal-result.discount!==result.total||!result.payment&&(!result.discount||result.total||result.fee)||
          result.total!==result.payment+result.balance||result.fullOnly&&result.balance)throw Error();
        checked.current=payload;
        setReview(result);
      }
    }catch{
      setUncertain(!!review);
      warn(review?'Payment could not be confirmed. Retry to check the same booking.':'Unable to review this booking. Try again.');
    }finally{sending.current=false;setWaiting(false)}
  }
  return <>
    <div className={s.tools}>
      <ShowField className="field" aria-label="Show" value={show.id} disabled={busy||uncertain}
        onChange={event=>{
          const id=Number(event.target.value);
          navigate(()=>router.replace('/bookings/new?show='+id));
        }}>
        {choices.map(item=><option data-day={item.date} key={item.id} value={item.id}>{showDate(item.date)} · {item.time.slice(0,5)} · {venues[item.venue]}</option>)}
      </ShowField>
      <Link href={'/complimentary?show='+show.id+'&slot='+calendarSlot(show)} className="secondary" prefetch={false}>Complimentary booking</Link>
    </div>
    {reauth?<div className={s.card}><h2>Confirm your identity</h2><Link className={s.link} href={login}>Sign in again to manage bookings</Link></div>:
      !show.eligible||!available.length?<p>This show is unavailable for new bookings.</p>:
    <form className={s.grid+' '+w.sale} method="post" onSubmit={post} onChange={clear} aria-busy={busy}>
      <div className={w.stack}>
      <section className={s.card} inert={busy||uncertain}>
        <div className={s.bar}><h2>Seating</h2><span className={s.pill} aria-live="polite">{guests} {guests===1?'guest':'guests'}</span></div>
        {rows.map((row,index)=>{
          const area=available.find(a=>a.zone===row.zoneId)!;
          return <div key={row.zoneId} className={s.form+' '+w.group}>
            <label>Section<select className="field" value={row.zoneId} onChange={e=>change(index,{zoneId:e.target.value as Zone})}>
              {sections.map(a=><option key={a.zone} value={a.zone}
                disabled={!a.remaining||rows.some((r,i)=>index!==i&&r.zoneId===a.zone)}>{zones[a.zone]} · {a.limit} available{a.hint}</option>)}
            </select></label>
            <div className={w.numbers}>
              <label>Paid<input type="number" className="field" required min="0" max={Math.min(19,area.limit)}
                value={row.paidPax} onChange={e=>change(index,{paidPax:e.target.value})}/></label>
              <label>COMP<input type="number" className="field" required min="0" max={Math.min(19,area.remaining)}
                value={row.complimentaryPax} onChange={e=>change(index,{complimentaryPax:e.target.value})}/></label>
            </div>
            {Number(row.complimentaryPax)>0&&<label>COMP category<select className="field" value={row.complimentaryCategory}
              onChange={e=>change(index,{complimentaryCategory:e.target.value as Seating['complimentaryCategory']})}>
              <option value="standard">Standard COMP</option><option value="media">Media</option><option value="tradex">Tradex</option>
            </select></label>}
            {rows.length>1&&<button className={s.link} type="button" onClick={()=>{clear();setRows(rows.filter(r=>r!==row))}}>Remove {zones[row.zoneId]}</button>}
          </div>;
        })}
        {rows.length===1&&guests===paid&&guests>0&&<StaffPricing choices={rates} zone={rows[0].zoneId} guests={guests}
          value={rateKey} change={key=>{clear();setRate(key)}}/>}
        {next&&guests<19&&<div><button className="secondary" type="button" onClick={()=>{clear();setRate('');setRows([...rows,initial(next.zone)])}}>Add section</button></div>}
      </section>
      <section className={s.card}>
        <div className={s.form} inert={busy||uncertain}>
          <h2>Guest details</h2>
          <Customer show={show.id} clear={clear}/>
        </div>
      </section>
      </div>
      <section className={s.card+' '+w.checkout}>
        <div className={s.form} inert={busy||uncertain}>
          <h2>Payment</h2>
          <Extras choices={choicesOfExtras} value={extras} onChange={value=>{clear();setExtras(value)}} disabled={busy||uncertain}/>
          {rateKey!=='friends-family'&&<label>Promo code<input className="field" name="promoCode" maxLength={80} autoComplete="off"/></label>}
          <label>Payment<select className="field" name="option" defaultValue={fullOnly?'full':'deposit'}>
            {!fullOnly&&<option value="deposit">Deposit</option>}<option value="full">Full payment</option>
          </select></label>
          {restricted&&!directSave&&<label>Management approval reason<input className="field" name="approval" required minLength={3} maxLength={500}/></label>}
          {guests===2&&show.twoLimit&&!(directSave&&canOverride)&&(canOverride?
            <label>Two-guest override reason<input className="field" name="override" required minLength={3} maxLength={500}/></label>:
            <p role="alert">This show has reached its two-guest limit.</p>)}
          <StaffAgreement age={ageRestrictionPolicy.acknowledgement}/>
        </div>
        {review&&<div className={s.list+' '+w.review} role="status">
          {review.duplicates.length>0&&<div><b>Potential duplicate booking found.</b>{review.duplicates.map(ref=>
            <a className={s.link} key={ref} href={'/bookings?selected='+encodeURIComponent(ref)} target="_blank" rel="noopener noreferrer"> {ref}</a>)}</div>}
          <div className={s.row}><b>{review.paidGuests} Paid · {review.compGuests} COMP</b><strong>{money(review.total)}</strong></div>
          {review.addons>0&&<div className={s.row}><span>Add-ons included</span><b>{money(review.addons)}</b></div>}
          {review.discount>0&&<div className={s.row}><span>Discount · {review.promoCode}</span><b>−{money(review.discount)}</b></div>}
          <div className={s.row}><span>{!review.total?'No payment required':review.balance?'Deposit':'Full payment'}</span><b>{money(review.payment)}</b></div>
          <div className={s.row}><span>Transaction fee</span><b>{money(review.fee)}</b></div>
          <div className={s.row}><strong>Due now</strong><strong>{money(review.payment+review.fee)}</strong></div>
          <div className={s.row}><span>Balance</span><b>{money(review.balance)}</b></div>
        </div>}
        <p className={s.sub}>Local checkout only. No money will be collected.</p>
        {error&&<p className={s.error} role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={busy||guests===2&&show.twoLimit&&!canOverride}>{busy?'Please wait…':uncertain?review?.total?'Retry payment':'Retry confirmation':review?review.total?'Pay now':'Confirm booking':'Review booking'}</button>
      </section>
    </form>}
  </>;
}
