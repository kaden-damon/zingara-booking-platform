'use client';
import {ShowField} from '../picker';
import {showWording} from '../../lib/show-wording';

import {useRef,useState} from 'react';
import type {BookingCancellationPolicy} from '@/lib/bookingManagementPolicy';
import {money,showDate,venues} from '../../lib/common';
import type {TransferOptions} from '../../lib/register-transfer';
import s from '../desk.module.css';

async function post(data:Record<string,unknown>){
  const response=await fetch('/api/book/manage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const body=await response.json();
  if(!response.ok)throw Error(body.error||'Check the booking and try again.');
  return body;
}
export function Settlement({policy:p}:{policy:BookingCancellationPolicy&{unallocatedAmount?:number}}){
  return <div className={s.form}>
    <p>{showWording(p.policySummary)}</p>
    {([['Paid',p.paidAmount],['Refundable',p.refundableAmount],['Forfeited',p.forfeitedAmount]] as const).map(([label,value])=>
      <div className={s.bar} key={label}><span>{label}</span><strong>{money(Math.round(value*100))}</strong></div>)}
    {!!p.unallocatedAmount&&<div className={s.bar}><span>Unallocated payment</span><strong>{money(Math.round(p.unallocatedAmount*100))}</strong></div>}
    <div className={s.bar}><span>Refund Handling</span><strong>{p.manualRefundRequired?'Accounts review':p.refundState.replaceAll('-',' ')}</strong></div>
  </div>
}
export function RefundCheck({reference}:{reference:string}){
  const [data,setData]=useState<import('../../lib/refund-review').RefundEvidence>();
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  return <div className={s.form}>
    <button className="secondary" disabled={busy} onClick={async()=>{
      setBusy(true);setData(undefined);setError('');
      try{setData(await post({action:'refund-evidence',staff:true,ref:reference}))}
      catch(e){setError((e as Error).message)}finally{setBusy(false)}
    }}>Check refund evidence</button>
    {error&&<p role="alert">{error}</p>}
    {data&&<><div>Receipts {data.receipts} · Received {money(data.paid)} · Fees {money(data.fees)}</div>
      <div>Online gross {money(data.onlineGross)} · EFT {money(data.manual)}</div>
      <strong>For review {money(data.review)}</strong><p role="status">{data.reason}</p></>}
  </div>;
}
export function ReviewNote({reference,version,reduction=false}:{reference:string;version:number;reduction?:boolean}){
  const [note,setNote]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const request=useRef('');
  return <form className={s.form} onSubmit={async e=>{
    e.preventDefault();setBusy(true);setError('');
    try{
      request.current||=crypto.randomUUID();
      await post({action:reduction?'review-reduction':'review',staff:true,ref:reference,note,request:request.current,version});
      location.reload();
    }catch(err){setError((err as Error).message);setBusy(false)}
  }}>
    <label>Accounts review note<textarea disabled={busy} className="field" maxLength={500} value={note}
      onChange={e=>{request.current='';setNote(e.target.value)}}/></label>
    {error&&<p role="alert">{error}</p>}
    <button className="secondary" disabled={busy||note.trim().length<3}>Save review</button>
  </form>;
}

export function ManageBooking({reference,staff=false,register=false,guests=0,section,total=0}:{
  reference:string;staff?:boolean;register?:boolean;guests?:number;section?:string;total?:number;
}){
  const [mobile,setMobile]=useState(''),[reason,setReason]=useState(''),[selected,setSelected]=useState('');
  const [preview,setPreview]=useState<{revision:string;directSave?:boolean;policy?:BookingCancellationPolicy;shows?:TransferOptions['shows']}>();
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const request=useRef('');
  const destination=preview?.shows?.find(show=>String(show.id)===selected);
  function reset(){
    setPreview(undefined);setSelected('');setReason('');setError('');request.current='';
  }
  async function submit(action:string){
    if(busy)return;
    setBusy(true);setError('');
    try{
      const data={action,staff,ref:reference,mobile};
      if(action==='cancel'||action==='move-confirm'){
        request.current||=crypto.randomUUID();
        await post({...data,request:request.current,revision:preview?.revision,reason,destination:destination?.id,signature:destination?.signature});
        location.replace((register?'/bookings?selected=':staff?'/payments?ref=':'/book?ref=')+encodeURIComponent(reference));
        return;
      }
      reset();
      setPreview(await post(data));
    }catch(err){setError((err as Error).message)}
    setBusy(false);
  }
  return <section className={s.card} aria-label="Manage Booking">
    <h3>Manage Booking</h3>
    {!staff&&<label>Confirm the mobile number used for this booking before making a change.
      <input type="tel" className="field" aria-label="Booking mobile" maxLength={32} disabled={busy} value={mobile} onChange={e=>{reset();setMobile(e.target.value)}}/>
    </label>}
    {!preview&&<div className={s.actions}>
      {!staff&&<button className="secondary" disabled={busy||!mobile} onClick={()=>submit('move-options')}>Move Booking</button>}
      <button className="secondary" disabled={busy||!staff&&!mobile} onClick={()=>submit('cancellation-preview')}>Cancel Booking</button>
    </div>}
    {preview?.policy&&<>
      <h4>Review Cancellation</h4>
      <Settlement policy={preview.policy}/>
      {!staff&&!preview.policy.fullRefundWindow&&<button className="secondary" disabled={busy} onClick={()=>submit('move-options')}>Move to another date</button>}
      {!preview.directSave&&<label>Cancellation reason<textarea rows={2} disabled={busy} maxLength={255} className="field" value={reason}
        onChange={e=>{request.current='';setReason(e.target.value)}}/></label>}
      <div className={s.actions}>
        <button className="secondary" disabled={busy} onClick={reset}>Keep Booking</button>
        <button className="primary" disabled={busy||!preview.directSave&&reason.trim().length<3} onClick={()=>submit('cancel')}>Confirm Cancellation</button>
      </div>
    </>}
    {preview?.shows&&<>
      <h4>Move Booking</h4>
      {preview.shows.length?<label>New Show
        <ShowField data-guest-transfer={!staff} className="field" disabled={busy} value={selected} onChange={e=>{request.current='';setSelected(e.target.value)}}>
          <option value="">Select a date</option>
          {preview.shows.map(show=><option data-day={show.date} value={show.id} key={show.id}>{showDate(show.date)} · {show.time} · {venues[show.venue]}</option>)}
        </ShowField>
      </label>:<p>No publicly available show currently has enough capacity for this booking in the same seating zone.</p>}
      {destination&&<div><p>{guests} {guests===1?'guest':'guests'} · {section}</p>
        <p>Current value {money(total)} · New value {money(total)} · Difference {money(0)}</p></div>}
      <div className={s.actions}>
        <button className="secondary" disabled={busy} onClick={reset}>Back</button>
        <button className="primary" disabled={busy||!destination} onClick={()=>submit('move-confirm')}>Confirm Move</button>
      </div>
    </>}
    {error&&<p role="alert">{error}</p>}
  </section>
}
