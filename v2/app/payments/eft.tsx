'use client';

import {EditorAction} from '../settings/editor';
import {Receipt} from 'lucide-react';
import {useRef,useState,type FormEvent} from 'react';
import {EftFields} from './eft-fields';
import {money} from '../../lib/common';
import {useRouter} from 'next/navigation';
import s from '../desk.module.css';

export function Eft({reference,version,today,fresh,entry,directSave}:{reference:string,directSave?:boolean,version:string,today:string,fresh:boolean,entry?:{id:number;amount:number;bank:string}}){
  const router=useRouter();
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [stale,setStale]=useState(!fresh),[saved,setSaved]=useState('');
  const attempt=useRef('');
  const lock=useRef(false);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(lock.current)return;
    const form=event.currentTarget;
    const data=Object.fromEntries(new FormData(form));
    const extra=entry?{action:'correct',receipt:entry.id}:{confirmed:data.confirmed==='on'};
    lock.current=true;
    setBusy(true);setError('');setSaved('');
    try{
      attempt.current ||=crypto.randomUUID();
      const result=await fetch('/api/bookings/payment',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...data,...extra,ref:reference,version,request:attempt.current})});
      if(result.status===401||result.status===403){setStale(true);return}
      const response=await result.json();
      if(!result.ok){setError(response.error);return}
      form.reset();attempt.current='';setStale(false);setSaved(entry?'Correction recorded.':'Payment recorded.');
      router.refresh();
    }catch{setError('Payment could not be confirmed. Retry with the same details to check the saved receipt.')}
    finally{lock.current=false;setBusy(false)}
  }
  return <form aria-busy={busy} className={entry?s.form:s.card+' '+s.form} onSubmit={save} onChange={()=>{attempt.current='';setError('')}}>
    {entry?<>
      <p>{entry.bank} · {money(entry.amount)}</p>
      <label>Corrected EFT amount (R)<input name="amount" className="field" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" placeholder="0.00"/></label>
      <p className={s.sub}>The original bank evidence stays on file. No refund is issued.</p></>:<>
    <h2>Record an EFT</h2>
    <EftFields today={today} directSave={directSave}/></>}
    {stale&&<p role="alert">Sign in again in a new tab, then return here to save. <a target="_blank" rel="noopener" className={s.link} href="/login?reauth=1">Sign in again ↗</a></p>}
    {error&&<p className={s.error} role="alert">{error}</p>}
    {saved&&<p className={s.ok} role="status">{saved}</p>}
    <button className="primary" disabled={busy}>{busy?'Saving…':entry?'Save correction':'Record payment'}</button>
  </form>;
}

export function Gratuity({reference,version,fresh,amount,accepted}:{
  reference:string;version:string;fresh:boolean;amount:number;accepted:boolean|null;
}){
  const router=useRouter();
  const [selected,choose]=useState(accepted),[busy,setBusy]=useState(false),[error,warn]=useState('');
  const request=useRef('');
  async function save(){
    if(busy||!fresh||selected===accepted)return;
    setBusy(true);warn('');
    request.current ||=crypto.randomUUID();
    try{
      const response=await fetch('/api/bookings/payment',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ref:reference,action:'gratuity',accepted:selected,version,request:request.current})});
      if(!response.ok){warn((await response.json()).error||'Check the saved agreement.');return}
      router.refresh();
    }catch{warn('Unable to confirm the agreement. Retry to check the saved record.')}
    finally{setBusy(false)}
  }
  return <EditorAction title={'Show gratuity · '+money(amount)} icon={<Receipt size={15} aria-hidden/>} busy={busy} compact reset={()=>{choose(accepted);warn('')}}>
    <label><input type="checkbox" disabled={busy||!fresh} checked={!!selected}
      onChange={event=>{request.current='';choose(event.target.checked)}}/> Guest has agreed to the recorded gratuity</label>
    {fresh?<button className="secondary" disabled={busy||selected===accepted} onClick={save}>Save agreement</button>:
      <a className={s.link} href={'/login?reauth=1&next='+encodeURIComponent('/payments?ref='+reference)}>Sign in again to record agreement</a>}
    {error&&<p role="alert">{error}</p>}
  </EditorAction>;
}
