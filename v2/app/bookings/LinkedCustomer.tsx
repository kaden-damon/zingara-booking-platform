'use client';
import {useState,useRef,useTransition,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {useEditorAccess} from './editor-access';
import type {CustomerChoices} from '../../lib/reassign-customer';
import s from './register.module.css';

export function LinkedCustomer({reference}:{reference:string}){
  const router=useRouter(),access=useEditorAccess(reference);
  const [open,show]=useState(false),[working,wait]=useState(false),[refreshing,refresh]=useTransition();
  const [found,setFound]=useState<CustomerChoices>(),[selection,select]=useState(0);
  const [query,search]=useState(''),[reason,describe]=useState(''),[error,warn]=useState(''),[saved,confirm]=useState('');
  const request=useRef(''),busy=useRef(false);
  const chosen=found?.matches.find(c=>c.id===selection);
  function reset(){setFound(undefined);select(0);describe('');request.current='';warn('')}
  function close(){access.dispose();show(false);reset();search('')}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const identity=access.identity();
    if(!identity?.lockId||!access.enabled||busy.current)return;
    busy.current=true;wait(true);warn('');
    try{
      if(chosen)request.current ||= crypto.randomUUID();
      const command=chosen?{action:'save',customer:chosen.id,stamp:chosen.stamp,revision:found?.revision,reason,
        request:request.current}:{action:'search',query};
      const result=await fetch('/api/bookings/customer',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...identity,...command})});
      const body=await result.json();
      if(!result.ok){
        if(body.lockLost)access.lost();
        if([403,404,409].includes(result.status))reset();
        warn(body.error||'Review the booking and try again.');return;
      }
      if(!chosen){setFound(body);return}
      if(body.ref!==reference||body.customer!==chosen.id)throw Error();
      close();confirm(chosen.name);refresh(()=>router.refresh());
    }catch{warn('Could not confirm the result. Retry to check this change.')}
    finally{busy.current=false;wait(false)}
  }
  if(!open)return <div className={s.actions}>
    <button className="secondary" disabled={refreshing} onClick={()=>{confirm('');show(true);access.begin()}}>Change linked customer</button>
    {saved&&<span role="status">Linked to {saved}</span>}
  </div>;
  return <form className={s.editor} aria-label="Change linked customer" onSubmit={submit}>
    <h3>Change linked customer</h3>
    {!working&&access.controls}
    <fieldset disabled={!access.enabled||working}>
      <label>Find customer<input type="search" className="field" value={query} minLength={2} maxLength={120} required
        onChange={e=>{reset();search(e.target.value)}}/></label>
      {found&&<>
        <p>Currently linked to {found.current}</p>
        {found.matches.length?<label>New customer<select className="field" value={selection}
          onChange={e=>{select(Number(e.target.value));request.current='';warn('')}}>
          <option value={0}>Choose a customer</option>
          {found.matches.map(c=><option key={c.id} value={c.id}>{[c.name,c.email,c.mobile,'#'+c.id].filter(Boolean).join(' · ')}</option>)}
        </select></label>:<p>No other customers found.</p>}
        {found.more&&<p>Refine your search to see more matches.</p>}
      </>}
      {chosen&&<>
        <p>Only the customer history moves. Booking contacts, tickets and payments stay unchanged.</p>
        <label>Reason for reassignment<input className="field" required minLength={5} maxLength={1000} value={reason}
          onChange={e=>{describe(e.target.value);request.current=''}}/></label>
      </>}
    </fieldset>
    {error&&<p role="alert">{error}</p>}
    <div className={s.actions}>
      <button className="primary" disabled={working||!access.enabled}>{chosen?'Save customer link':'Search customers'}</button>
      <button className="secondary" type="button" disabled={working} onClick={close}>Cancel</button>
    </div>
  </form>;
}
