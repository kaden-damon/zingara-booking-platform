'use client';
import {useRef,useState,useSyncExternalStore} from 'react';
import {useRouter} from 'next/navigation';
import type {linkPanel} from '../../../lib/balance-links';
import {money} from '../../../lib/common';
import s from '../../desk.module.css';
import c from '../../payments/finance.module.css';

const url=(id:string)=>'/book/balance?link='+id;
function useChange(reference:string){
  const router=useRouter(),key=useRef({action:'',request:''});
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
  async function submit(action:string,value:string,guests?:number){
    if(busy)return;
    setError('');setMessage('');setBusy(true);
    try{
      if(action==='copy'){
        await navigator.clipboard.writeText(location.origin+url(value));setMessage('Link copied.');return;
      }
      const operation=JSON.stringify([action,value,guests]);
      if(key.current.action!==operation)key.current={action:operation,request:crypto.randomUUID()};
      const response=await fetch('/api/book/balance',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action,guests,ref:reference,request:key.current.request,...(action.startsWith('create')?{revision:value}:{id:value})})});
      if(response.status===401||response.status===403){setError('Please sign in again.');return}
      const result=await response.json();
      if(!response.ok){setError(result.error);return}
      if(action==='pay'){location.replace('/book?ref='+encodeURIComponent(reference));return}
      key.current={action:'',request:''};
      setMessage(action==='send'?'Queued for the guest inbox.':action==='revoke'?'Link revoked.':'Link created.');
      router.refresh();
    }catch{setError(action==='copy'?'Could not copy the link.':'Retry to check this change.')}
    finally{setBusy(false)}
  }
  return {busy,submit,feedback:<>{message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}</>};
}
function GuestDepositLinkControl({guestCount,busy,onCreate}:{guestCount:number;busy:boolean;onCreate:(count:number)=>void}){
  const [value,setValue]=useState('');
  const count=Number(value);
  return <form className={c.deposit} onSubmit={event=>{event.preventDefault();onCreate(count)}}>
    <label>Guests requiring deposit<input type="number" className="field" min={1} max={guestCount}
      required value={value} onChange={e=>setValue(e.target.value)}/></label>
    <button className="secondary" disabled={busy||!Number.isInteger(count)||count<1||count>guestCount}>Create Deposit Link</button>
  </form>;
}
const subscribe=()=>()=>{};
export function Links({panel,fresh}:{panel:NonNullable<ReturnType<typeof linkPanel>>;fresh:boolean}){
  const {busy,submit,feedback}=useChange(panel.ref);
  const origin=useSyncExternalStore(subscribe,()=>location.origin,()=>'');
  const active=panel.items.find(l=>l.status==='active');
  if(!panel.eligible&&!panel.items.length)return null;
  return <section className={s.card}>
    <h2>Payment links</h2>
    {!fresh&&<a className={s.link} href={'/login?reauth=1&next='+encodeURIComponent('/payments?ref='+panel.ref)}>Sign in again to manage links</a>}
    {fresh&&!active&&panel.eligible&&<div className={s.actions}>
    {panel.deposit>0&&<button disabled={busy} className="secondary" onClick={()=>submit('create-deposit',panel.revision)}>Create deposit link · {money(panel.deposit)}</button>}
    <button disabled={busy} className="secondary" onClick={()=>submit('create',panel.revision)}>Create balance link · {money(panel.amount)}</button>
    {panel.manual>0&&<button className="secondary" disabled={busy} onClick={()=>submit('create-manual',panel.revision)}>Saved checkout · {money(panel.manual)}</button>}
    </div>}
    {fresh&&panel.eligible&&panel.guests>0&&<div className={s.form}>
      <GuestDepositLinkControl key={panel.revision} busy={busy} guestCount={panel.guests} onCreate={guests=>void submit('create-guest-deposit',panel.revision,guests)}/>
    </div>}
    {active&&<div className={s.form}>
      <label>Guest sign-in required<input className="field" readOnly value={origin+url(active.id)}/></label>
      <div className={s.actions}>
        <button disabled={busy} className="secondary" onClick={()=>submit('copy',active.id)}>Copy link</button>
        {fresh&&<>
          {panel.canSend&&(!active.manual||panel.manual>0)&&<button disabled={busy} className="secondary" onClick={()=>submit('send',active.id)}>Send to guest inbox</button>}
          {panel.canRevoke&&<button disabled={busy} className="secondary" onClick={()=>submit('revoke',active.id)}>Revoke link</button>}
        </>}
      </div>
    </div>}
    {feedback}
    {panel.items.map(l=><div key={l.id} className={s.bar}><span>{money(l.amount)} · {l.manual?'Saved checkout · ':''}{l.status}</span>
      <small>Expiry · {new Date(l.expires).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})} SAST</small></div>)}
  </section>
}
export function PayBalance({reference,id,gross}:{reference:string;id:string;gross:number}){
  const {busy,submit,feedback}=useChange(reference);
  return <><button className="primary" disabled={busy} onClick={()=>submit('pay',id)}>Pay {money(gross)}</button>{feedback}</>;
}
