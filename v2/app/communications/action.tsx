'use client';
import {useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import s from '../desk.module.css';

export function MessageAction({body,label}:{body:Record<string,unknown>,label:string}){
  const router=useRouter();
  const [refreshing,transition]=useTransition();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  async function run(){
    if(busy||refreshing)return;
    setBusy(true);setError('');setMessage('');
    try{
      const response=await fetch('/api/communications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if([401,403].includes(response.status)){setError('reauth');return}
      const result=await response.json();
      if(!response.ok)setError(result.error);
      else setMessage(result.saved?'Saved':result.delivered+' filed · '+result.failed+' failed · '+result.suppressed+' suppressed');
      transition(()=>router.refresh());
    }catch{setError('Could not check the queue. Refresh to check the saved state.')}
    finally{setBusy(false)}
  }
  return <div className={s.actions}>
    <button className={body.action==='dispatch'?'primary':'secondary'} onClick={run} disabled={busy||refreshing}>{busy||refreshing?'Updating…':label}</button>
    {message&&<span role="status" className={s.sub}>{message}</span>}
    {error==='reauth'?<a href="/login?reauth=1" className={s.link} target="_blank" rel="noopener">Sign in again before continuing ↗</a>:
      error&&<span role="alert" className={s.error}>{error}</span>}
  </div>
}
