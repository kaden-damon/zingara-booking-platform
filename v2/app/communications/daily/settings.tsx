'use client';
import {useRouter} from 'next/navigation';
import {useState,type FormEvent} from 'react';
import type {dailyReviews} from '../../../lib/communications-daily';
import s from '../../desk.module.css';

type View=ReturnType<typeof dailyReviews>;
export function DailySettings({settings,subscription,copies}:Pick<View,'settings'|'subscription'|'copies'>){
  const [error,setError]=useState(''),[saving,busy]=useState(false),[saved,setSaved]=useState(false);
  const router=useRouter();
  async function submit(event:FormEvent<HTMLFormElement>,personal?:View['subscription']&{key?:string}){
    event.preventDefault();
    if(saving)return;
    const data=new FormData(event.currentTarget);
    const body={action:personal?'subscription':'daily',topic:personal?.key,revision:personal?.revision??settings?.revision,
      enabled:data.has('enabled'),time:data.get('time'),subject:data.get('subject')};
    busy(true);setError('');setSaved(false);
    try{
      const result=await fetch('/api/communications/daily',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if(result.ok)setSaved(true);
      else setError([401,403].includes(result.status)?'reauth':(await result.json()).error);
    }catch{setError('Check the saved state before retrying.')}
    finally{busy(false);router.refresh()}
  }
  return <div aria-busy={saving} className={s.form}>
    {settings&&<form key={'daily'+settings.revision} className={s.form} onSubmit={event=>submit(event)}>
      <h2>Daily schedule</h2>
      <label>Time · SAST<input className="field" name="time" type="time" required defaultValue={settings.time}/></label>
      <label>Subject<input className="field" name="subject" required maxLength={180} defaultValue={settings.subject}/></label>
      <div><label><span><input type="checkbox" name="enabled" defaultChecked={settings.enabled}/> File daily in staff inboxes</span></label></div>
      <button className="primary" disabled={saving}>Save schedule</button>
    </form>}
    <form key={'me'+subscription.revision} className={s.form} onSubmit={event=>submit(event,subscription)}>
      <h2>My subscription</h2>
      <label><span><input type="checkbox" name="enabled" defaultChecked={subscription.enabled}/> Receive my daily booking review</span></label>
      <button className="secondary" disabled={saving}>Save my preference</button>
    </form>
    {!!copies.length&&<h2>Management copies</h2>}
    {copies.map(copy=><form key={copy.key+copy.revision} className={s.form} onSubmit={event=>submit(event,copy)}>
      <label><span><input type="checkbox" name="enabled" defaultChecked={copy.enabled}/> {copy.label}</span></label>
      <button className="secondary" disabled={saving}>Save {copy.label}</button>
    </form>)}
    {saved&&<p className={s.ok} role="status">Saved</p>}
    {error==='reauth'?<a className={s.link} href="/login?reauth=1" target="_blank" rel="noopener">Sign in again ↗</a>:
      error&&<p role="alert" className={s.error}>{error}</p>}
  </div>
}
