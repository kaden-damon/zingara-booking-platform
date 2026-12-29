'use client';
import {useEffect,useRef,useState,useTransition,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {useEditorAccess} from './editor-access';
import type {ExtrasView} from '../../lib/booking-extras';
import {money} from '../../lib/common';
import s from './register.module.css';

const send=(body:unknown,signal?:AbortSignal)=>fetch('/api/bookings/extras',{method:'POST',signal,
  headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
export function Extras({reference,guests}:{reference:string;guests:number}){
  const router=useRouter(),access=useEditorAccess(reference);
  const [open,show]=useState(false),[working,wait]=useState(false),[refreshing,refresh]=useTransition();
  const [view,load]=useState<ExtrasView>(),[amounts,edit]=useState<Record<string,number>>({});
  const [error,warn]=useState(''),[saved,confirm]=useState(false);
  const request=useRef(''),busy=useRef(false),lost=useRef(access.lost);
  useEffect(()=>{lost.current=access.lost});
  const identity=access.identity(),lock=identity?.lockId?JSON.stringify(identity):'';
  useEffect(()=>{
    if(!open||!lock)return;
    const controller=new AbortController();
    send({...JSON.parse(lock),action:'read',guests},controller.signal).then(async response=>{
      const result=await response.json();
      if(controller.signal.aborted)return;
      if(!response.ok){if(result.lockLost)lost.current();warn(result.error);return}
      load(result);edit(Object.fromEntries((result as ExtrasView).choices.map(c=>[c.id,c.quantity])));
    }).catch(()=>{if(!controller.signal.aborted)warn('Reopen to check the current add-ons.')});
    return ()=>controller.abort();
  },[open,lock,guests]);
  const amount=view?.choices.reduce((sum,c)=>sum+amounts[c.id]*c.unit,0);
  const changed=view?.choices.some(c=>c.quantity!==amounts[c.id]);
  function close(){access.dispose();show(false);load(undefined);request.current='';warn('')}
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!view||!changed||!view.canPrice&&amount!==view.amount||!access.enabled||!lock||busy.current)return;
    busy.current=true;wait(true);warn('');request.current ||= crypto.randomUUID();
    try{
      const quantities=Object.fromEntries(Object.entries(amounts).filter(([,n])=>n!==0));
      const response=await send({...JSON.parse(lock),action:'save',guests,quantities,revision:view.revision,request:request.current});
      const result=await response.json();
      if(!response.ok){if(result.lockLost)access.lost();warn(result.error);return}
      if(result.ref!==reference)throw Error();
      close();confirm(true);refresh(()=>router.refresh());
    }catch{warn('Could not confirm the result. Retry to check this change.')}
    finally{busy.current=false;wait(false)}
  }
  if(!open)return <div className={s.actions}>
    <button className="secondary" disabled={refreshing} onClick={()=>{confirm(false);show(true);access.begin()}}>Edit add-ons</button>
    {saved&&<span role="status">Add-ons saved</span>}
  </div>;
  return <form className={s.editor} aria-label="Edit add-ons" onSubmit={save}>
    <h3>Add-ons and dietary requests</h3>
    {!working&&access.controls}
    {view&&<fieldset disabled={working||!access.enabled}>
      {view.choices.filter(c=>view.canPrice||!c.unit||view.amount>=c.unit).map(c=><label key={c.id}>
        {c.name}{c.unit>0?' · '+money(c.unit):''}
        <input className="field" type="number" inputMode="numeric" min={0} max={10000} value={amounts[c.id]||''}
          placeholder="0" onChange={e=>{request.current='';warn('');edit({...amounts,[c.id]:Number(e.target.value)})}}/>
      </label>)}
      {view.canPrice?<div className={s.conflict} role="status">
        <div>Add-ons · {money(view.amount)} → {money(amount!)}</div>
        <div>Balance · {money(Math.max(0,view.total-view.amount+amount!-view.paid))}</div>
        {view.total-view.amount+amount!<view.paid&&<p>Refund review · {money(view.paid-view.total+view.amount-amount!)}. No refund is issued.</p>}
      </div>:<>
        {!!view.amount&&<div>Total · {money(amount!)} of {money(view.amount)}</div>}
        {amount!==view.amount&&<p>Keep the agreed total. Price changes require financial reconciliation.</p>}
      </>}
    </fieldset>}
    {error&&<p role="alert">{error}</p>}
    <div className={s.actions}>
      <button className="primary" disabled={working||!access.enabled||!changed||!view?.canPrice&&amount!==view?.amount}>Save add-ons</button>
      <button className="secondary" type="button" disabled={working} onClick={close}>Cancel</button>
    </div>
  </form>;
}
