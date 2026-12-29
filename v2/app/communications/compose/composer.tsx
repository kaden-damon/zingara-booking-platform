'use client';
import {ShowField} from '../../picker';
import {useState,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import Link from 'next/link';
import type {composeOptions} from '../../../lib/communications-compose';
import {venues,showDate} from '../../../lib/common';
import c from '../mail.module.css';
import s from '../../desk.module.css';

type Options=Omit<ReturnType<typeof composeOptions>,'templates'|'edits'|'variables'>;
type Preview={subject:string;message:string;recipient?:string;venue?:string;version?:string;reason?:string;broadcast?:boolean;active?:number;guests?:number;notice?:string};
export function Composer({manage,versions,venues:scope,shows,resendVenues}:Options){
  const router=useRouter();
  const [venue,setVenue]=useState(scope[0]),[mode,setMode]=useState('guest');
  const [subject,setSubject]=useState(''),[message,setMessage]=useState(''),[name,setName]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[state,setState]=useState('');
  const [review,preview]=useState<Preview|null>(null),[request,key]=useState('');
  const [reference,setRef]=useState('');
  const [version,setVersion]=useState('');
  const templates=versions.filter(v=>v.venue===venue);
  const latest=templates.find(v=>v.name.toLowerCase()===name.trim().toLowerCase());
  const broadcast=mode==='broadcast',editing=mode==='template';
  const resend=mode==='ticket-resend'||mode==='confirmation-resend';
  function clear(){setError('');setState('');preview(null);key('')}
  function reset(){clear();setSubject('');setMessage('');setName('');setVersion('');setRef('')}
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    const data=new FormData(e.currentTarget);
    const action=editing?'template':broadcast?'broadcast-preview':review?.version?'file':'preview';
    const payload=resend?{action,venue,ref:reference,kind:mode,version:review?.version,request}:
      {action,venue,ref:reference,version:review?.version,request,subject,message,name,revision:latest?.revision??0,
      show:Number(data.get('show')),channel:data.get('channel')};
    setBusy(true);setState('');setError('');
    try{
      const response=await fetch('/api/communications/compose',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      if(response.status===401||response.status===403){setError('reauth');return}
      const result=await response.json();
      if(!response.ok){setError(result.error);preview(null);return}
      if(action==='template'){setState('Custom template saved.');router.refresh();return}
      if(action==='file'){
        preview(null);
        if(result.reason)setError(result.reason);
        else setState(result.replay?'Already filed.':'Filed in guest inbox.');
        return;
      }
      preview(result);key(crypto.randomUUID());
    }catch{setError('Check the saved state before trying again.')}
    finally{setBusy(false)}
  }
  return <div className={c.compose}>
    <form className={s.card} onSubmit={submit}>
      <fieldset className={s.form} disabled={busy}>
        <label>Message type<select className="field" value={mode} onChange={event=>{reset();setMode(event.target.value)}}>
          <option value="guest">Custom Guest Message</option>
          {resendVenues.includes(venue)&&<><option value="ticket-resend">Resend Ticket</option>
            <option value="confirmation-resend">Resend Confirmation</option></>}
          {manage&&<option value="template">Custom templates</option>}
          <option value="broadcast">Operational Broadcast</option>
        </select></label>
        <label>Venue<select className="field" value={venue} onChange={event=>{
          reset();if(resend&&!resendVenues.includes(event.target.value))setMode('guest');
          setVenue(event.target.value as typeof venue);
        }}>
          {scope.map(id=><option value={id} key={id}>{venues[id]}</option>)}
        </select></label>
        {broadcast?<><label>Show<ShowField className="field" name="show" onChange={clear} required defaultValue="">
          <option value="">Choose a show</option>
          {shows.filter(item=>item.venue===venue).map(item=><option data-day={item.date} key={item.id} value={item.id}>{showDate(item.date)} · {item.time}</option>)}
        </ShowField></label>
        <label>Channel<select className="field" name="channel" onChange={clear}>
          <option value="email">Email</option><option value="push">Push</option><option value="sms">SMS</option>
        </select></label></>:<>
          {!editing&&<label>Booking reference<input className="field" value={reference} maxLength={10} required onChange={event=>{clear();setRef(event.target.value)}}/></label>}
          {!resend&&<label>Template version<select className="field" value={version} onChange={event=>{
            const id=event.target.value;clear();setVersion(id);
            const picked=templates.find(v=>v.name+'#'+v.revision===id);
            setSubject(picked?.subject??'');setMessage(picked?.message??'');setName(picked?.name??'');
          }}>
            <option value="">New message</option>
            {templates.map(v=><option key={v.name+v.revision} value={v.name+'#'+v.revision}>{v.name} · v{v.revision}</option>)}
          </select></label>}
          {editing&&<label>Template name<input className="field" value={name} required maxLength={70} onChange={event=>{clear();setName(event.target.value)}}/></label>}
        </>}
        {!resend&&<><label>Subject<input className="field" value={subject} maxLength={180} placeholder="Zingara guest message" onChange={event=>{clear();setSubject(event.target.value)}}/></label>
        <label>Message<textarea className="field" rows={6} value={message} maxLength={4000} required onChange={event=>{clear();setMessage(event.target.value)}}/></label>
        {!broadcast&&<small>{'{{customerName}} · {{bookingRef}} · {{partySize}} · {{showDate}} · {{showTime}}'}</small>}</>}
        {!review?.version&&<button className="primary">{editing?latest?'Save next version':'Save custom template':broadcast?'Preview audience':'Preview message'}</button>}
      </fieldset>
      {state&&<p className={s.ok} role="status">{state} {!editing&&<Link className={s.link} href={'/communications?topic='+(resend?mode:'custom-message')+'&q='+encodeURIComponent(reference)}>History</Link>}</p>}
      {error==='reauth'?<a className={s.link} href="/login?reauth=1" target="_blank" rel="noopener">Sign in again ↗</a>:
        error&&<p role="alert" className={s.error}>{error}</p>}
      {review&&<section className={s.form}>
        <h2>{review.subject}</h2>
        {review.broadcast?<p>{review.active} active bookings · {review.guests} guests</p>:<p>{review.recipient} · {review.venue}</p>}
        <p className={s.copy}>{review.message}</p>
        {review.notice&&<p className={s.sub}>{review.notice}</p>}
        {review.reason&&<p className={s.error}>{review.reason}</p>}
        {review.version&&!review.reason&&<button className="primary" disabled={busy}>File in guest inbox</button>}
        <button type="button" className="secondary" disabled={busy} onClick={clear}>Close preview</button>
      </section>}
    </form>
    <aside className={s.card}>
      <h2>{broadcast?'Operational Broadcast':editing?'Custom templates':'Guest inbox'}</h2>
      <p className={s.sub}>{broadcast?'Preview active bookings only. Bulk delivery is unavailable.':editing?
        'Save custom messages separately from approved booking emails. Choose any previous version to restore it as a new version.':
        'Use a confirmed local booking. The message stays in the signed-in guest inbox.'}</p>
      {editing&&<p className={s.copy}>{subject}{'\n\n'}{message}</p>}
    </aside>
  </div>
}
