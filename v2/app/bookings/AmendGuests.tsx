'use client';

import {useEffect,useRef,useState,useTransition,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {corporatePartySizeThreshold} from '@/lib/bookingClassification';
import {money} from '../../lib/common';
import type {AmendmentPreview} from '../../lib/amend';
import {useEditorAccess} from './editor-access';
import s from './register.module.css';

export function AmendGuests({reference,guests,directSave}:{reference:string;guests:number;directSave:boolean}){
  const router=useRouter();
  const access=useEditorAccess(reference);
  const [open,show]=useState(false),[count,setCount]=useState(String(guests));
  const [disposition,select]=useState('review-refund');
  const [preview,setPreview]=useState<AmendmentPreview>();
  const [error,warn]=useState(''),[attempt,retry]=useState(0);
  const [saving,wait]=useState(false),[refreshing,refresh]=useTransition();
  const [saved,confirm]=useState(false);
  const request=useRef(''),busy=useRef(false);
  const change=Number(count);
  const valid=Number.isSafeInteger(change)&&change>0&&change<corporatePartySizeThreshold&&change!==guests;
  const reducing=change<guests;
  const lock=access.identity();
  const ready=valid&&access.enabled&&open&&!!lock?.lockId;
  const command=JSON.stringify({...lock,previous:guests,guests:change,...(reducing?{disposition}:{})});
  const lost=useRef(access.lost);
  useEffect(()=>{lost.current=access.lost});
  useEffect(()=>{
    if(!ready)return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try{
        const result=await fetch('/api/bookings/amend',{method:'POST',headers:{'Content-Type':'application/json'},
          signal:controller.signal,body:JSON.stringify({...JSON.parse(command),action:'preview'})});
        const body=await result.json();
        if(controller.signal.aborted)return;
        if(!result.ok){
          if(body.lockLost)lost.current();
          warn(body.error||'Check this guest change.');
          return;
        }
        setPreview(body);
        warn('');
      }catch{if(!controller.signal.aborted)warn('The guest change could not be checked. Try again.')}
    },250);
    return ()=>{clearTimeout(timer);controller.abort()};
  },[command,ready,attempt]);

  function reset(){
    setPreview(undefined);
    warn('');
    request.current='';
  }
  function close(){
    access.dispose();
    show(false);
    reset();
  }
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!ready||busy.current||!preview||preview.guests!==change||preview.previous!==guests||preview.ref!==reference)return;
    const data=new FormData(event.currentTarget);
    const reason=String(data.get('reason')||'').trim();
    const override=String(data.get('twoSeaterOverrideReason')||'').trim();
    if(!directSave&&!reason){warn('Reason for change is required.');return}
    if(!directSave&&preview.twoSeaterOverride&&override.length<3){warn('Enter the authorised two-guest override reason.');return}
    busy.current=true;
    wait(true);
    request.current ||= crypto.randomUUID();
    try{
      const response=await fetch('/api/bookings/amend',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...JSON.parse(command),action:'save',revision:preview.revision,request:request.current,
          reason,...(!directSave&&preview.twoSeaterOverride?{twoSeaterOverrideReason:override}:{})})});
      const result=await response.json();
      if(!response.ok){
        if(result.lockLost)access.lost();
        warn(result.error||'Check the booking before retrying.');
        if(response.status===409)setPreview(undefined);
        return;
      }
      if(result.ref!==reference||result.guests!==change)throw Error();
      close();
      confirm(true);
      refresh(()=>router.refresh());
    }catch{warn('Save could not be confirmed. Retry to check this change.')}
    finally{busy.current=false;wait(false)}
  }
  if(!open)return <div className={s.editButton}>
    <button className="secondary" disabled={refreshing} onClick={()=>{
      setCount(String(guests));select('review-refund');confirm(false);show(true);access.begin();
    }}>Edit guest count</button>
    {saved&&<span role="status">Guest count saved</span>}
  </div>;
  return <form className={s.editor} onSubmit={save} aria-label="Edit guest count">
    <h3>Edit guest count</h3>
    {!saving&&access.controls}
    <fieldset disabled={saving||!access.enabled}>
      <label>Guests<input className="field" type="number" inputMode="numeric" min={1} max={corporatePartySizeThreshold-1}
        required value={count} onChange={e=>{reset();setCount(e.target.value)}}/></label>
      {valid&&reducing&&<label>Released payment<select className="field" value={disposition}
        onChange={e=>{reset();select(e.target.value)}}>
        <option value="review-refund">Review refund</option>
        <option value="bar-credit">Bar credit</option>
        <option value="outstanding-balance">Apply to outstanding balance</option>
      </select></label>}
      {!directSave&&<label>Reason for change<input className="field" name="reason" maxLength={500} required
        onChange={()=>{request.current=''}}/></label>}
      {!directSave&&preview?.twoSeaterOverride&&<div className={s.conflict} key={preview.revision}>
        <p>{preview.twoSeaterOverride.pairs} two-guest bookings · Limit {preview.twoSeaterOverride.limit}</p>
        <label>Two-guest override reason<input className="field" name="twoSeaterOverrideReason"
          required minLength={3} maxLength={500} onChange={()=>{request.current=''}}/></label>
      </div>}
    </fieldset>
    {preview&&ready&&<div className={s.conflict} role="status">
      <div>{guests} → {preview.guests} guests · {money(preview.unit)} per guest</div>
      {preview.additional>0&&<div>Added tickets · {money(preview.additional)}</div>}
      {preview.released>0&&<div>Unpaid balance released · {money(preview.released)}</div>}
      {preview.forfeited>0&&<div>Forfeited · {money(preview.forfeited)}</div>}
      {preview.refundReview>0&&<div>Refund review · {money(preview.refundReview)}. No refund has been issued.</div>}
      {preview.barCredit>0&&<div>Bar credit · {money(preview.barCredit)}</div>}
      {preview.applied>0&&<div>Applied to balance · {money(preview.applied)}</div>}
      <div>Total · {money(preview.original)} → {money(preview.total)}</div>
      <div>Paid · {money(preview.paid)} · Balance · {money(preview.balance)}</div>
      {preview.depositDue>0&&<div>Deposit due before admission · {money(preview.depositDue)}</div>}
      {reducing&&<div>The last {guests-change===1?'ticket':(guests-change)+' tickets'} will be cancelled.</div>}
    </div>}
    {error&&<p role="alert">{error}</p>}
    <div className={s.actions}>
      {error&&ready&&!preview&&<button type="button" className="secondary" disabled={saving}
        onClick={()=>{reset();retry(n=>n+1)}}>Review again</button>}
      <button className="primary" disabled={!ready||!preview||saving}>{saving?'Saving…':'Save guest count'}</button>
      <button type="button" className="secondary" disabled={saving} onClick={()=>{close();if(error)refresh(()=>router.refresh())}}>Cancel</button>
    </div>
  </form>;
}
