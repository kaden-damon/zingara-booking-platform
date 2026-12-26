'use client';

import {useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {useEditorAccess} from './editor-access';
import type {Reinstatement} from '../../lib/reinstate';
import {money,showDate} from '../../lib/common';
import s from './register.module.css';

export function Reinstate({reference}:{reference:string}){
  const editor=useEditorAccess(reference),router=useRouter(),request=useRef('');
  const [open,show]=useState(false),[saving,busy]=useState(false),[error,warn]=useState('');
  const [preview,review]=useState<Reinstatement>();
  function close(){editor.dispose();show(false);review(undefined);warn('');request.current=''}
  async function submit(){
    if(saving||!editor.enabled)return;
    busy(true);warn('');
    try{
      if(preview)request.current||=crypto.randomUUID();
      const response=await fetch('/api/bookings/reinstate',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...editor.identity(),...(preview?{action:'reinstate',request:request.current,revision:preview.revision}:{action:'preview'})})});
      const data=await response.json();
      if(!response.ok){
        if(response.status===409){review(undefined);request.current=''}
        warn(data.error||'Sign in again to continue.');return;
      }
      if(preview){close();router.refresh()}else review(data);
    }catch{warn('Retry to check the saved booking.')}finally{busy(false)}
  }
  if(!open)return <button className="secondary" onClick={()=>{show(true);editor.begin()}}>Reinstate Booking</button>;
  return <section className={s.editor}><h3>Reinstate Booking</h3>
    {editor.controls}
    {preview&&<div className={s.conflict}>
      <div>{showDate(preview.date)} · {preview.section} · {preview.guests} of {preview.available} available seats</div>
      <div>Paid {money(preview.paid)} · Balance {money(preview.balance)}</div>
      <p>{preview.historical?'Historical performance. ':''}{preview.unpaid?'Restore the reservation without payment or tickets.':'Restore the original tickets.'} Table assignment required.</p>
      {!!preview.reviews&&<p>Accounts review notes on file · {preview.reviews}</p>}
    </div>}
    {error&&<p role="alert">{error}</p>}
    <div className={s.actions}>
      <button className="primary" disabled={saving||!editor.enabled} onClick={submit}>{preview?'Confirm reinstatement':'Check payment and capacity'}</button>
      <button className="secondary" disabled={saving} onClick={close}>Cancel</button>
    </div>
  </section>;
}
