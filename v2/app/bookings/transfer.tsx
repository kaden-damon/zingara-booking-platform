'use client';

import {ShowField} from '../picker';
import {useRef,useState,useTransition,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {showDate,venues} from '../../lib/common';
import type {TransferOptions} from '../../lib/register-transfer';
import s from './register.module.css';

export function Transfer({reference,show}:{reference:string;show:number}){
  const [options,setOptions]=useState<TransferOptions>();
  const [selected,setSelected]=useState('');
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [refreshing,refresh]=useTransition();
  const router=useRouter();
  const key=useRef('');
  const busy=useRef(false);
  const choice=options?.shows.find(d=>d.id===Number(selected));

  async function load(){
    if(busy.current)return;
    busy.current=true;
    setPending(true);setMessage('');setError('');setSelected('');key.current='';
    try{
      const r=await fetch('/api/bookings/transfer?ref='+encodeURIComponent(reference),{cache:'no-store'});
      const result=await r.json();
      if(!r.ok){setError(result.error||'Could not load shows.');return}
      if(result.source!==show){
        refresh(()=>router.refresh());
        setError('The booking moved. Check its new show.');
        return;
      }
      setOptions(result);
    }catch{setError('Could not load shows. Try again.')}
    finally{busy.current=false;setPending(false)}
  }

  async function move(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const dest=choice;
    if(!dest||!options||busy.current)return;
    const form=new FormData(event.currentTarget);
    busy.current=true;
    setPending(true);setError('');
    key.current ||= crypto.randomUUID();
    try{
      const r=await fetch('/api/bookings/transfer',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ref:reference,revision:options.revision,request:key.current,destination:dest.id,signature:dest.signature,
          restrictedShowApprovalReason:dest.restricted&&!options.directSave?form.get('approval'):undefined,
          twoSeaterOverrideReason:dest.twoSeaterOverride&&!options.directSave?form.get('override'):undefined})});
      const result=await r.json();
      if(!r.ok){setError(result.error||'Check the saved booking before retrying.');return}
      if(result.ref!==reference||result.show!==dest.id)throw new Error();
      setMessage('Moved to '+venues[dest.venue]+' · '+showDate(dest.date)+(result.table?' · Table '+result.table:' · Awaiting a table'));
      setOptions(undefined);
      refresh(()=>router.refresh());
    }catch{setError('The move could not be confirmed. Retry to check the outcome.')}
    finally{busy.current=false;setPending(false)}
  }

  return <section className={s.transfer}>
    {options?<form className={s.editor} aria-label="Move booking" onSubmit={move}>
      {options.shows.length?<label>Destination show
        <ShowField className="field" value={selected} required disabled={pending} onChange={e=>{
          setSelected(e.target.value);setError('');key.current='';
        }}>
          <option value="">Choose a show</option>
          {options.shows.map(d=><option data-day={d.date} key={d.id} value={d.id}>{showDate(d.date)} · {d.time} · {venues[d.venue]}{d.restricted?' · Special event':''}</option>)}
        </ShowField></label>:<p>No eligible shows.</p>}
      {choice?.restricted&&!options.directSave&&<label key={'approval'+selected}>Management approval reason
        <input name="approval" required minLength={3} maxLength={500} disabled={pending} className="field"
          onChange={()=>{key.current='';setError('')}}/></label>}
      {choice?.twoSeaterOverride&&!options.directSave&&<label key={'override'+selected}>Two-guest override reason
        <input name="override" required minLength={3} maxLength={500} disabled={pending} className="field"
          onChange={()=>{key.current='';setError('')}}/></label>}
      {!!options.shows.length&&<p>{options.unissued?'Payment required. This move issues no tickets.':'Keep the tickets and price.'} The table carries over only if the same table fits and is free.</p>}
      <div className={s.actions}>
        {!!options.shows.length&&<button className="primary" disabled={!selected||pending}>{pending?'Moving…':'Move booking'}</button>}
        <button type="button" className="secondary" disabled={pending} onClick={()=>{setOptions(undefined);setError('')}}>Cancel</button>
      </div>
    </form>:<button className="secondary" disabled={pending||refreshing} onClick={load}>{pending?'Loading…':'Change show'}</button>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert">{error} {error==='Sign in again to continue.'&&<a href={'/login?reauth=1&next='+encodeURIComponent('/bookings?selected='+reference)}>Sign in again</a>}</p>}
  </section>;
}
