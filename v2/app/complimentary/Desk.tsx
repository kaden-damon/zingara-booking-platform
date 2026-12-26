'use client';

import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useRef,useState,useTransition,type FormEvent} from 'react';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {getComplimentaryInternalValue} from '@/lib/internalComplimentaryBooking';
import type {CompDesk} from '../../lib/comp-desk';
import {money,showDate,venues,zones} from '../../lib/common';
import s from '../desk.module.css';

const categories={standard:'Standard',media:'Media',tradex:'Tradex'} as const;
export function Desk({data,fresh}:{data:CompDesk;fresh:boolean}){
  const router=useRouter();
  const [pending,transition]=useTransition();
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [cancel,setCancel]=useState('');
  const retry=useRef({payload:'',request:''});
  const form=useRef<HTMLFormElement>(null);
  const {selected:show,bookings,totals,guests,cashUp}=data;
  const busy=saving||pending;
  async function run(action:string,input:Record<string,unknown>){
    if(!show||busy)return;
    const body={action,show:show.id,...input};
    const payload=JSON.stringify(body);
    if(retry.current.payload!==payload)retry.current={payload,request:crypto.randomUUID()};
    setError('');setMessage('');setSaving(true);
    try{
      const response=await fetch('/api/complimentary',{method:'POST',headers:{'Content-Type':'application/json'},
        body:action==='download'?payload:JSON.stringify({...body,version:show.version,request:retry.current.request})});
      if(!response.ok){
        const data=await response.json();
        setError(data.error||'Reopen this booking before trying again.');
        return;
      }
      if(action==='download'){
        const file=await response.blob();
        const a=document.createElement('a');
        a.href=URL.createObjectURL(file);
        a.download=String(input.ref)+(file.type==='application/zip'?'.zip':'.pdf');
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),30000);
        return;
      }
      const {ref}=await response.json();
      setMessage(ref+(action==='create'?' confirmed.':action==='cancel'?' cancelled.':' updated.'));
      retry.current={payload:'',request:''};
      setCancel('');
      if(action==='create')form.current?.reset();
      transition(()=>router.refresh());
    }catch{setError('The request could not be confirmed. Retry to check the saved result.')}
    finally{setSaving(false)}
  }
  function create(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    void run('create',{...Object.fromEntries(fields),guests:Number(fields.get('guests')),
      consent:fields.has('consent'),ageVersion:ageRestrictionPolicy.version});
  }
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Box Office</p><h1>Complimentary bookings</h1></div>
      <Link href="/bookings" className="secondary">Booking register</Link></div>
    {show&&bookings&&totals?<>

      <form className={s.tools} action="/complimentary" method="get">
        <select className="field" name="show" aria-label="Performance" defaultValue={show.id}>
          {data.choices.map(item=><option key={item.id} value={item.id}>{showDate(item.date)} · {item.time.slice(0,5)} · {venues[item.venue]}</option>)}
        </select>
        <button className="secondary" disabled={busy}>Open performance</button>
      </form>
      <section className={s.tiles} aria-label="Internal cash-up">
        {Object.entries(totals).map(([key,count])=><div className={s.tile} key={key}>
          <span>{categories[key as keyof typeof categories]} · {count}</span>
          <strong>{money(getComplimentaryInternalValue(count)*100)}</strong></div>)}
        <div className={s.tile}><span>Internal cash-up · {guests}</span><strong>{money(cashUp)}</strong></div>
      </section>
      {message&&<p role="status" className={s.ok}>{message}</p>}
      {error&&<p role="alert" className={s.error}>{error}</p>}
      {!fresh&&<Link className={s.link} href={'/login?reauth=1&next='+encodeURIComponent('/complimentary?show='+show.id)}>Sign in again to manage bookings</Link>}
      <div className={s.grid}>
        <section className={s.card}><div className={s.bar}><h2>New booking</h2><span className={s.pill}>Guest payable {money(0)}</span></div>
          {!show.eligible?<p>This performance is unavailable for new bookings.</p>:fresh&&
          <form className={s.form} onSubmit={create} ref={form}>
            <div className={s.grid}>
              <label>Category<select name="category" className="field" required defaultValue="">
                <option value="" disabled>Choose category</option>
                {Object.entries(categories).map(([key,value])=><option key={key} value={key}>{value}</option>)}
              </select></label>
              <label>Guests<input className="field" name="guests" type="number" required min="1" max="19" defaultValue="2"/></label>
            </div>
            <label>Section<select name="zone" className="field" required>
              {show.sections.map(area=><option key={area.zone} value={area.zone} disabled={area.remaining<area.min}>
                {zones[area.zone]} · {area.remaining} available</option>)}
            </select></label>
            <div className={s.grid}>
              <label>First name<input className="field" name="first" required maxLength={120}/></label>
              <label>Last name<input className="field" name="last" required maxLength={120}/></label>
            </div>
            <label>Email<input type="email" className="field" name="email" maxLength={254}/></label>
            <label>Mobile<input type="tel" className="field" name="phone" maxLength={40}/></label>
            <label><span><input name="consent" type="checkbox" required/> {ageRestrictionPolicy.acknowledgement} I accept the <a href="/book?policy=booking-terms" target="_blank" rel="noreferrer">booking terms</a> and consent to Zingara processing these details for this booking. <a href="/book?policy=privacy-policy" target="_blank" rel="noreferrer">Privacy policy</a></span></label>
            <button className="primary" disabled={busy||!show.sections.some(a=>a.remaining>=a.min)}>Create complimentary booking</button>
          </form>}
        </section>
        <section className={s.card}><h2>Reservations</h2>
          {!bookings.length&&<p className={s.sub}>No internal complimentary bookings for this performance.</p>}
          {bookings.map(b=>{
            const identity={ref:b.ref,revision:b.revision};
            return <article key={b.ref+'-'+b.revision} className={s.card}>
              <div className={s.bar}><Link href={'/bookings?selected='+b.ref} className={s.link}>{b.ref}</Link>
                <span className={s.pill}>{b.status.replace('_',' ')}</span></div>
              <div><b>{b.name}</b><p className={s.sub}>{categories[b.category]} · {zones[b.zone]} · {b.guests} guests</p></div>
              {fresh&&b.editable&&<>
                {!b.assigned?<form className={s.tools} onSubmit={e=>{
                  e.preventDefault();
                  void run('amend',{...identity,guests:Number(new FormData(e.currentTarget).get('guests'))});
                }}>
                  <input type="number" className="field" aria-label={'Guest count for '+b.ref} required min={1} max={19} name="guests" defaultValue={b.guests}/>
                  <button className="secondary" disabled={busy}>Update guests</button>
                </form>:<p className={s.sub}>Release the table in Floor Studio to change guest numbers.</p>}
                <div className={s.actions}>
                  <button className="secondary" disabled={busy} onClick={()=>run('download',identity)}>Tickets</button>
                  {cancel===b.ref?<><button className="secondary" disabled={busy} onClick={()=>setCancel('')}>Keep booking</button>
                    <button className="primary" disabled={busy} onClick={()=>run('cancel',identity)}>Confirm cancellation</button></>:
                    <button className="secondary" disabled={busy} onClick={()=>setCancel(b.ref)}>Cancel booking</button>}
                </div>
              </>}
            </article>;
          })}
        </section>
      </div>
    </>:<p>No performances available.</p>}
  </div>;
}
