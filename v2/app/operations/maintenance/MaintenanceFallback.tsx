'use client';

import Link from 'next/link';
import {type FormEvent,type ReactNode,useEffect,useRef,useState} from 'react';
import MaintenanceCountdown from '@/components/MaintenanceCountdown';
import {startVisiblePolling} from '@/lib/visiblePolling';
import type {PublicMaintenanceAction} from '@/lib/platformMaintenance';
import type {PublicStatus} from '../../../lib/maintenance';
import s from '../../desk.module.css';

const paymentNotice='Secure online payments are temporarily unavailable. Existing bookings and tickets remain accessible.';

export default function MaintenanceFallback({initial,action='booking',children}:{
  initial:PublicStatus;action?:PublicMaintenanceAction;children:ReactNode;
}){
  const [status,setStatus]=useState(initial);
  const [expired,setExpired]=useState(false);
  const current=initial.revision>status.revision?initial:status;
  useEffect(()=>{
    if(!current.enabled||expired)return;
    let active=true;
    const stop=startVisiblePolling(async()=>{
      try{
        const response=await fetch('/api/maintenance/public',{cache:'no-store'});
        if(response.status===401&&active)setExpired(true);
        if(!response.ok)return;
        const next:PublicStatus=await response.json();
        if(active)setStatus(prev=>next.revision>prev.revision?next:prev);
      }catch{/* Mutation guards remain authoritative during an interrupted status read. */}
    },60000,{immediate:false});
    return ()=>{active=false;stop();};
  },[current.enabled,expired]);
  if(expired)return <div className={s.wrap}><a className="primary" href="/login">Sign in again</a></div>;
  if(!current.enabled||(action==='payment'&&current.scope==='bookings'))return children;
  if(action==='booking'&&current.scope==='payments')return <>
    <div role="status" className={s.wrap}><p className={s.notice}>{paymentNotice}</p></div>
    {children}
  </>;
  return <div className={s.wrap}>
    <section className={s.card}>
      <h1>{current.heading}</h1>
      {action==='payment'&&<p>{paymentNotice}</p>}
      <p className={s.copy}>{current.message}</p>
      <MaintenanceCountdown enabledAt={current.enabledAt}/>
      <p>{current.contactEmail}</p>
      <div className={s.actions}>
        <Link href="/book?mine=1" className="primary">Find My Booking</Link>
        <Link href="/book?policy=all" className="secondary">Legal Centre</Link>
      </div>
    </section>
    {action==='booking'&&current.enquiryFormEnabled&&<BookingEnquiry revision={current.revision}/>}
  </div>;
}

function BookingEnquiry({revision}:{revision:number}){
  const [error,setError]=useState('');
  const [receipt,setReceipt]=useState('');
  const [busy,setBusy]=useState(false);
  const request=useRef('');
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy||receipt)return;
    const fields=Object.fromEntries(new FormData(event.currentTarget));
    request.current ||= crypto.randomUUID();
    setBusy(true);setError('');
    try{
      const response=await fetch('/api/maintenance/public',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...fields,pax:Number(fields.pax),request:request.current,revision})});
      const result=await response.json();
      if(!response.ok||!result?.enquiry?.reference){
        setError(response.status===401?'reauth':result.error||'Enquiry could not be saved.');
        return;
      }
      setReceipt(result.enquiry.reference);
    }catch{setError('Your enquiry could not be saved. Please try again shortly.');}
    finally{setBusy(false);}
  }
  return <section className={s.card}>
    <h2>Booking Enquiry</h2>
    <p className={s.sub}>Private testing only. Use fictional details and an email ending in .invalid. No contact will be made.</p>
    {receipt?<p className={s.ok} role="status">Enquiry received · {receipt}. Our Box Office team will contact you.</p>:<>
      <p>Submitting this enquiry does not confirm a booking. Our Box Office team will contact you to assist.</p>
      <form className={s.form} onSubmit={submit} autoComplete="off">
        <div className={s.grid}>
          <label>Full Name *<input className="field" name="fullName" minLength={2} maxLength={160} required/></label>
          <label>Mobile Number *<input className="field" name="mobile" type="tel" minLength={7} maxLength={40} required/></label>
          <label>Email Address *<input className="field" name="email" type="email" maxLength={254} required/></label>
          <label>Preferred Show / Date<input className="field" name="preferredShowDate" maxLength={240}/></label>
          <label>Pax *<input className="field" name="pax" type="number" min={1} max={500} required/></label>
          <label>Seating Preference<input className="field" name="seatingPreference" maxLength={160}/></label>
          <label>Preferred City *<select className="field" name="preferredCity" required>
            <option value="">Select city</option>
            <option>Cape Town</option>
            <option value="Johannesburg">Joburg</option>
          </select></label>
        </div>
        <label>Notes<textarea className="field" rows={4} name="notes" maxLength={2000}/></label>
        {error==='reauth'?<a className={s.link} href="/login?reauth=1" target="_blank" rel="noopener">Sign in again</a>:
          error&&<p className={s.error} role="alert">{error}</p>}
        <div className={s.actions}><button className="primary" disabled={busy}>{busy?'Submitting...':'Submit Enquiry'}</button></div>
      </form>
    </>}
  </section>;
}
