'use client';
import {useRouter} from 'next/navigation';
import {useState,type FormEvent} from 'react';
import {operationalPauseDurations,operationalPauseReasons} from '@/lib/customerCommunicationPreferences';
import type {pauses} from '../../lib/communications-pauses';
import s from '../desk.module.css';

type View=ReturnType<typeof pauses>;
function Channel({customer,row,manage}:{customer:number;row:View['channels'][number];manage:boolean}){
  const router=useRouter();
  const [busy,setBusy]=useState(false),[other,setOther]=useState(false),[error,setError]=useState('');
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    const data=new FormData(e.currentTarget);
    setBusy(true);setError('');
    try{
      const result=await fetch('/api/communications/pauses',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({customer,revision:row.revision,request:crypto.randomUUID(),action:row.current?'resume':'pause',
          channel:row.channel,reason:data.get('reason'),duration:data.get('duration'),otherReason:data.get('otherReason')})});
      if(!result.ok)setError([401,403].includes(result.status)?'reauth':(await result.json()).error);
    }catch{setError('Check the saved status before retrying.')}
    finally{router.refresh();setBusy(false)}
  }
  const title=row.channel==='email'?'Email':'Push';
  return <details data-channel={row.channel} data-paused={row.current?'yes':'no'}>
    <summary>{title} · {row.current?'Paused until '+row.current.expiresLabel:'No active pause'}</summary>
    {row.current&&<p>{row.current.reason} · {row.current.staff}</p>}
    {manage&&<form className={s.form} onSubmit={submit}>
      {!row.current&&<>
        <label>Duration<select className="field" name="duration">
          {operationalPauseDurations.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}
        </select></label>
        <label>Reason<select className="field" name="reason" onChange={e=>setOther(e.target.value==='Other')}>
          {operationalPauseReasons.map(item=><option key={item}>{item}</option>)}
        </select></label>
        {other&&<label>Other reason<input className="field" name="otherReason" minLength={3} maxLength={240} required/></label>}
      </>}
      <button type="submit" className="secondary" disabled={busy}>{row.current?'Resume':'Pause'} {title.toLowerCase()}</button>
    </form>}
    {error==='reauth'?<a className={s.link} href="/login?reauth=1" target="_blank" rel="noopener">Sign in again ↗</a>:
      error&&<p role="alert" className={s.error}>{error}</p>}
  </details>
}

export function Pauses({customer,data}:{customer:number;data:View}){
  return <section className={s.form}>
    <h3>Operational communications</h3>
    <small>Payment updates, cancellations, refunds and ticket resends continue during a pause. Push delivery is offline.</small>
    {data.channels.map(row=><Channel key={row.channel+row.revision+!!row.current} row={row} manage={data.manage} customer={customer}/>)}
    {!!data.rows.length&&<details><summary>Recent changes</summary>
      {data.rows.map(r=><p key={r.channel+r.revision}>{r.atLabel} · {r.staff}<br/>{r.channel} · {r.reason}</p>)}
    </details>}
  </section>
}
