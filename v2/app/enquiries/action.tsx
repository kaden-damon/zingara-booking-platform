'use client';
import {DateField} from '../picker';
import {useState,useRef,useTransition,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import s from './enquiries.module.css';

import {corporateStatuses} from '../../lib/enquiry-labels';
type Props={
  reference:string;revision:number;wait:boolean;status:string;archived:boolean;assigned:boolean;release:boolean;follow:boolean;
};
export function EnquiryAction({reference,revision,wait,status,archived,assigned,release,follow}:Props){
  const {refresh}=useRouter();
  const [action,select]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [transitioning,start]=useTransition();
  const key=useRef<string|null>(null);
  const active=!archived&&status!=='removed'&&status!=='cancelled';
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy||transitioning)return;
    setBusy(true);setError('');
    const request=key.current??=crypto.randomUUID();
    const fields=Object.fromEntries(new FormData(event.currentTarget));
    try{
      const response=await fetch('/api/enquiries',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...fields,ref:reference,revision,request})});
      if([401,403].includes(response.status)){setError('reauth');return}
      if(!response.ok){setError((await response.json()).error);return}
      start(()=>refresh());
    }catch{setError('Could not confirm the saved action. Retry with the same details or refresh to check the history.')}
    finally{setBusy(false)}
  }
  if(status==='converted')return null;
  return <form className={s.action} onSubmit={save}>
    <label>Enquiry action<select className="field" required value={action} name="action" onChange={e=>select(e.target.value)}>
      <option value="" disabled>Choose action</option>
      {!archived&&<option value="note">Add internal note</option>}
      {active&&<>
        {!assigned&&<option value="claim">Assign to me</option>}
        {release&&<option value="release">Release assignment</option>}
        <option value="contact">Record contact</option>
        <option value="follow">{follow?'Reschedule follow-up':'Schedule follow-up'}</option>
        {follow&&<option value="complete">Complete follow-up</option>}
        {wait&&status==='waiting'&&<option value="promote">Promote</option>}
        {wait&&status==='promoted'&&<option value="convert">Link confirmed booking</option>}
        {wait&&<option value="remove">Remove</option>}
        {!wait&&<option value="status">Change enquiry status</option>}
      </>}
      {!wait&&<option value={archived?'restore':'archive'}>{archived?'Restore':'Archive'}</option>}
    </select></label>
    {action==='status'&&<label>Corporate enquiry status<select className="field" required name="status" defaultValue="">
      <option value="" disabled>Choose status</option>
      {Object.entries(corporateStatuses).filter(([key])=>key!==status).map(([key,label])=><option value={key} key={key}>{label}</option>)}
    </select></label>}
    {action==='follow'&&<label>Follow-up · SAST<DateField className="field" required type="datetime-local" name="due"/></label>}
    {action==='convert'&&<label>Confirmed booking reference<input className="field" required name="booking" maxLength={10}/></label>}
    {action&&<label>Internal note<textarea name="note" className="field" maxLength={2000} rows={2}
      required={['complete','contact','note','status','archive','restore'].includes(action)}/></label>}
    {action==='status'&&<small>Changing an enquiry status leaves bookings and payments unchanged.</small>}
    {action==='promote'&&<small>File a promotion in the guest inbox. Seats remain unreserved.</small>}
    {action&&<button className="secondary" disabled={busy||transitioning}>{busy||transitioning?'Saving…':action==='remove'?'Confirm removal':'Save enquiry'}</button>}
    {error==='reauth'?<a href="/login?reauth=1" target="_blank" rel="noopener">Sign in again before continuing ↗</a>:
      error&&<span role="alert" className={s.error}>{error}</span>}
  </form>
}
