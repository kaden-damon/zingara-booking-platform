'use client';

import {useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {zones,type Zone} from '../../lib/common';
import s from '../desk.module.css';

export function Sales({show,zone,open,revision}:{show:number;zone:Zone;open:boolean;revision:number}){
  const router=useRouter();
  const [confirm,setConfirm]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const retry=useRef<{request:string;reason:string}|null>(null);
  const action=open?'Close public sales':'Reopen public sales';
  async function submit(reason:string){
    if(busy)return;
    if(retry.current?.reason!==reason)retry.current={request:crypto.randomUUID(),reason};
    setBusy(true);setError('');
    try{
      const response=await fetch('/api/calendar',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({show,zone,open:!open,revision,...retry.current})});
      const result=await response.json();
      if(!response.ok){setError(result.error||'Review the sales control.');setBusy(false);return;}
      router.refresh();
    }catch{setBusy(false);setError('Save could not be confirmed. Retry or refresh this performance.');}
  }
  return confirm?<form className={s.form} onSubmit={e=>{
    e.preventDefault();void submit(String(new FormData(e.currentTarget).get('reason')));
  }}>
    <p>{action} for {zones[zone]}? Existing bookings stay unchanged.</p>
    <label>Reason (optional)<input className="field" name="reason" maxLength={500} disabled={busy}/></label>
    <div className={s.actions}>
      <button className="primary" disabled={busy}>{busy?'Saving…':'Confirm change'}</button>
      <button className="secondary" type="button" disabled={busy} onClick={()=>{setConfirm(false);setError('');}}>Cancel</button>
    </div>
    {error && <><p className={s.error} role="alert">{error}</p>
      <button type="button" className="secondary" onClick={()=>window.location.reload()}>Refresh performance</button></>}
  </form>:<button className="secondary" aria-label={action+' for '+zones[zone]} onClick={()=>setConfirm(true)}>{action}</button>;
}
