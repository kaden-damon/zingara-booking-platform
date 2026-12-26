'use client';

import {useRef,useState,useTransition,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {useEditorAccess} from './editor-access';
import {Pencil} from 'lucide-react';
import {changesBetween,contactKeys,contactLabels,type BookingContact,type ContactKey,type ContactSnapshot} from '../../lib/register-fields';
import s from './register.module.css';

export function EditBooking({initial}:{initial:ContactSnapshot}){
  const router=useRouter();
  const access=useEditorAccess(initial.ref);
  const [base,setBase]=useState(initial);
  const [draft,setDraft]=useState<BookingContact|null>(null);
  const [conflict,setConflict]=useState<ContactSnapshot>();
  const [error,setError]=useState('');
  const [saved,setSaved]=useState(false);
  const [pending,setPending]=useState(false);
  const [refreshing,refresh]=useTransition();
  const busy=useRef(false);
  const request=useRef('');
  const panel=useRef<HTMLFormElement>(null);
  const heading=useRef<HTMLParagraphElement>(null);

  function begin(){
    access.begin();
    setBase(initial);
    setDraft(initial.values);
    setSaved(false);
    setError('');
    setConflict(undefined);
    request.current='';
  }
  if(!draft)return <div className={s.editButton}>
    <button className="secondary" disabled={refreshing} onClick={begin}><Pencil size={15}/> Edit details</button>
    {saved&&<span role="status">Changes saved</span>}
  </div>;

  const values=draft;
  function change(key:ContactKey,value:string){
    request.current='';
    setDraft({...values,[key]:value});
    setError('');
  }

  function review(latest:ContactSnapshot){
    // Replay only the fields the operator actually edited. Never restore an
    // untouched field over a colleague's change, even after a lost response.
    const merged={...latest.values};
    for(const {key,after} of changesBetween(base.values,values))merged[key]=after;
    setBase(latest);
    setDraft(merged);
    setError('');
    setConflict(undefined);
    request.current='';
    panel.current?.scrollIntoView({block:'start'});
  }

  async function save(event:FormEvent){
    event.preventDefault();
    const lock=access.identity();
    if(busy.current||conflict||!access.enabled||!lock?.lockId)return;
    busy.current=true;
    setPending(true);
    setError('');
    request.current ||= crypto.randomUUID();
    try{
      const res=await fetch('/api/bookings',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...lock,revision:base.revision,request:request.current,values})});
      const result=await res.json();
      if(!res.ok){
        if(result.lockLost)access.lost();
        if(result.latest?.ref===base.ref)setConflict(result.latest);
        setError(result.error||'Save could not be confirmed. Retry to check this change.');
        requestAnimationFrame(()=>heading.current?.focus());
        return;
      }
      if(result.ref!==base.ref||!result.revision)throw new Error();
      access.dispose();
      setDraft(null);
      setSaved(true);
      refresh(()=>router.refresh());
    }catch{
      setError('Save could not be confirmed. Retry to check this change.');
    }finally{
      busy.current=false;
      setPending(false);
    }
  }

  return <form ref={panel} className={s.editor} onSubmit={save} aria-label="Edit booking details" autoComplete="off">
    <h3>Edit details</h3>
    {!pending&&access.controls}
    <fieldset disabled={pending||!!conflict||!access.enabled}>
      {contactKeys.map(key=><label key={key}>{contactLabels[key]}
        {key==='requests'||key==='notes'?
          <textarea className="field" rows={3} maxLength={2000} value={draft[key]} onChange={e=>change(key,e.target.value)}/>:
          <input className="field" type={key==='phone'?'tel':key==='email'?'email':'text'}
            required={key==='name'} maxLength={key==='attending'?120:key==='name'?510:254}
            value={draft[key]} onChange={e=>change(key,e.target.value)}/>}
      </label>)}
    </fieldset>
    {error&&<p role="alert" ref={heading} tabIndex={-1}>{error}</p>}
    {conflict&&<section aria-label="Review saved changes" className={s.conflict}>
      {changesBetween(base.values,conflict.values).map(({key,after})=><div key={key}>
        <b>{contactLabels[key]}</b>
        <p>Saved · {after||'Empty'}</p>
        {values[key]!==base.values[key]&&values[key]!==after&&<p>Your draft · {values[key]||'Empty'}</p>}
      </div>)}
      <button type="button" className="secondary" onClick={()=>review(conflict)}>Review my changes</button>
    </section>}
    <div className={s.actions}>
      {!conflict&&<button className="primary" disabled={pending||!access.enabled||!changesBetween(base.values,values).length}>
        {pending?'Saving…':'Save changes'}
      </button>}
      <button type="button" className="secondary" disabled={pending} onClick={()=>{
        access.dispose();
        setDraft(null);if(conflict||base.revision!==initial.revision)refresh(()=>router.refresh());
      }}>{conflict?'Use saved details':'Cancel'}</button>
    </div>
  </form>
}
