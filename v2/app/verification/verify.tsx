'use client';

import {usePrivateView} from './use-private-view';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {ArrowLeft,CircleAlert,CircleCheck,CircleX,LockKeyhole,ShieldAlert,Ticket} from 'lucide-react';
import {money,venues} from '../../lib/common';
import type {verificationFixtures,verificationResult} from '../../lib/verification-records';
import d from '../desk.module.css';
import s from './verify.module.css';

type Result=NonNullable<ReturnType<typeof verificationResult>>;
type Action='request-code'|'confirm-code'|'verify'|'clear';
const fallback='Please try again shortly.';
const icons={notice:CircleAlert,check:CircleCheck,cross:CircleX};
const display=(value:number|null)=>value===null?'Requires review':money(Math.round(value*100));
async function post<T>(endpoint:string,action:Action,fields:Record<string,string>):Promise<T> {
  const res=await fetch(endpoint,{method:'POST',mode:'same-origin',redirect:'error',cache:'no-store',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...fields}),keepalive:action==='clear'}).catch(()=>null);
  const data=await res?.json().catch(()=>null);
  if (!res?.ok || !data) throw new Error(typeof data?.error==='string'?data.error:fallback);
  return data;
}

export function Verify({fixtures,office,guest=false}:{guest?:boolean;fixtures:typeof verificationFixtures;office:{email:string;phone:string}}) {
  usePrivateView();
  const endpoint=guest?'/api/verify':'/api/admin/verification-preview';
  const router=useRouter();
  const [reference,setReference]=useState(''),[email,setEmail]=useState(''),[ticket,setTicket]=useState('');
  const [challenge,setChallenge]=useState(''),[previewCode,setPreviewCode]=useState(''),[code,setCode]=useState('');
  const [verified,setVerified]=useState(false),[result,setResult]=useState<Result|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const request=useRef(''),active=useRef('');
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    function leave() {
      if (active.current) void post(endpoint,'clear',{challengeId:active.current}).catch(()=>{});
      active.current='';
    }
    window.addEventListener('pagehide',leave);
    return ()=>{window.removeEventListener('pagehide',leave);leave();};
  },[endpoint]);
  async function act(action:Action,event?:FormEvent,report=false) {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);setError('');setMessage('');
    if (action==='verify' || action==='clear') setResult(null);
    try {
      if (action==='clear') {
        if (challenge) await post(endpoint,'clear',{challengeId:challenge});
        request.current='';active.current='';
        setReference('');setEmail('');setCode('');setTicket('');setPreviewCode('');setChallenge('');setVerified(false);
        if (report) router.push(guest?'/report-a-scam':'/report-a-scam?staff=1');
      } else if (action==='request-code') {
        request.current ||= crypto.randomUUID();
        const data=await post<{challengeId:string;message:string;previewCode?:string}>(endpoint,action,{requestId:request.current,reference,email});
        active.current=data.challengeId;
        setChallenge(data.challengeId);setPreviewCode(data.previewCode??'');setMessage(data.message);
      } else {
        if (action==='confirm-code') {
          await post(endpoint,action,{challengeId:challenge,code});
          setVerified(true);setCode('');setPreviewCode('');
        }
        setResult(await post<Result>(endpoint,'verify',{challengeId:challenge,ticket}));
      }
    } catch (err) {setError(err instanceof Error?err.message:fallback);}
    finally {setBusy(false);requestAnimationFrame(()=>heading.current?.focus());}
  }
  const presentation=result?.presentation;
  const title=error?'Unable to Verify':presentation?.heading??(challenge?'Enter Verification Code':guest?'Verify a booking':'Verify Your Booking');
  const Icon=icons[error?'notice':presentation?.icon??'notice'];
  return <article className={d.wrap+' '+s.wrap+' '+s.assistance}>
    <div className={d.top}><div>
      <p className="eyebrow"><LockKeyhole size={14} aria-hidden/>{guest?'Preview · Fictional details only':'Private preview · Fictional information only'}</p>
      <h1 ref={heading} tabIndex={-1}>{(error||presentation)&&<Icon className={s[presentation?.tone??'amber']} size={26} aria-hidden/>}{title}</h1>
    </div></div>
    <div className={d.card}>
      {!verified && <form className={d.form} autoComplete="off" method="post" action={endpoint} onSubmit={e=>void act(challenge?'confirm-code':'request-code',e)}>
        {!challenge ? <>
          {guest?<p className={d.sub}>Try <b>PREVIEW-PAID-CPT</b> with <b>guest@example.invalid</b>. Only fictional bookings can be verified here.</p>:
          <details className={s.fixture}><summary>Fictional booking</summary>
            <label>Fictional booking<select aria-label="Fictional booking" className="field" disabled={busy} value={fixtures.some(f=>f.reference===reference)?reference:''}
              onChange={e=>{
                const selected=fixtures.find(f=>f.reference===e.currentTarget.value);
                request.current='';setReference(selected?.reference??'');setEmail(selected?.email??'');setTicket(selected?.ticket??'');setError('');
              }}>
              <option value="">Select a booking</option>
              {fixtures.map(f=><option key={f.reference} value={f.reference}>{venues[f.venue]} · {f.scenario}-{f.venue}</option>)}
            </select></label>
          </details>}
          <label>Booking reference<input className="field" required disabled={busy} maxLength={100} value={reference}
            onChange={e=>{request.current='';setReference(e.target.value);setTicket('');setError('');}}/></label>
          <label>Booking email<input className="field" required disabled={busy} type="email" maxLength={254} value={email} aria-describedby="email-hint"
            onChange={e=>{request.current='';setEmail(e.target.value);setError('');}}/></label>
          <p className={d.sub+' '+s.hint} id="email-hint">Use the email saved on your booking.</p>
        </> : <>
          <label>Verification code<input className={'field '+s.pin} type="text" disabled={busy} required autoComplete="off" inputMode="numeric" pattern="[0-9]{6}" maxLength={6}
            value={code} onChange={e=>{setCode(e.target.value);setError('');}}/></label>
          {previewCode ? <p className={d.sub}>Private preview code: <strong>{previewCode}</strong>. No email was sent.</p>:
            message && <p role="status" className={d.sub}>{message}</p>}
        </>}
        <button className="primary" disabled={busy}>{busy?'Checking...':challenge?'Verify':'Send code'}</button>
      </form>}
      {error && <p className={d.error} role="alert">{error}</p>}
      {verified && !result && <button type="button" className="primary" disabled={busy} onClick={()=>void act('verify')}>{busy?'Checking...':'Retry verification'}</button>}
      {result && <section className={d.form} aria-live="polite">
        <div className={d.actions}>{result.badges.filter(b=>b.label!==title).map(b=>{
          const Mark=icons[b.icon];
          return <span key={b.label} className={s.badge+' '+s[b.tone]}><Mark size={15} aria-hidden/>{b.label}</span>;
        })}</div>
        {!guest&&<><div><h2>{result.reference}</h2><p className={d.sub}>{venues[result.venue]} · {result.date} · {result.time}</p></div>
        {result.complimentary && <p>Complimentary booking.</p>}
        <dl className={s.totals}><div><dt>Paid</dt><dd>{display(result.recordedPaid)}</dd></div>
          <div><dt>Balance Due</dt><dd>{display(result.outstanding)}</dd></div></dl></>}
        <p>{result.presentation.guidance}</p>
        <details><summary><Ticket size={17} aria-hidden/>{result.ticketChecked?'Check another ticket':'Check a ticket'}</summary>
          <form autoComplete="off" action={endpoint} method="post" className={d.form} onSubmit={e=>void act('verify',e)}>
            <label>Ticket code<input className="field" value={ticket} disabled={busy} maxLength={500} required onChange={e=>setTicket(e.target.value)}/></label>
            <button className="primary" disabled={busy}>Check ticket</button>
          </form>
        </details>
      </section>}
      <div className={d.actions+' '+s.actions}>
        {challenge && <button className="secondary" disabled={busy} onClick={()=>void act('clear')}><ArrowLeft size={16} aria-hidden/>Back</button>}
        <button className={d.link} disabled={busy} onClick={()=>void act('clear',undefined,true)}><ShieldAlert size={16} aria-hidden/>Report a Scam</button>
      </div>
    </div>
    <footer className={guest?d.sub+' '+s.links:d.sub}>
      <a className={d.link} href={guest?'/contact?policy=all':'/book?policy=all'} target="_blank" rel="noreferrer">Legal Centre</a>
      {guest?<a className={d.link} href="/contact">Contact Box Office</a>:<p>{office.email} · <span className="nowrap">{office.phone}</span></p>}
    </footer>
  </article>;
}
