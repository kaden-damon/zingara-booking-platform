'use client';
import {useState,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {venues} from '../../lib/common';
import type {venueSales,familyRate} from '../../lib/settings';
import c from './settings.module.css';
import s from '../desk.module.css';

function useSave(){
  const router=useRouter();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const save=async(body:Record<string,unknown>)=>{
    if(busy)return;
    setBusy(true);setError('');setNotice('');
    try{
      const response=await fetch('/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if([401,403].includes(response.status)){setError('reauth');return}
      const result=await response.json();
      if(!response.ok){setError(result.error);return}
      setNotice(body.action==='sign-out'?'Sessions ended.':'Changes saved.');
      router.refresh();
      return result;
    }catch{setError('Couldn’t confirm this change. Reload to check it.')}
    finally{setBusy(false)}
  };
  const feedback=error==='reauth'?<a className={s.link} target="_blank" rel="noopener" href="/login?reauth=1">Sign in again to save ↗</a>:
    error?<p role="alert" className={s.error}>{error}</p>:notice?<p role="status" className={s.ok}>{notice}</p>:null;
  return {save,feedback,busy,clear:()=>setNotice('')};
}

export function VenueForm({initial}:{initial:ReturnType<typeof venueSales>}){
  const {save,busy,feedback,clear}=useSave();
  const [version,setVersion]=useState(initial.version);
  const submit=async(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault();
    const fields=new FormData(e.currentTarget);
    const result=await save({action:'sales',venue:initial.venue,version,enabled:fields.has('enabled'),sameDay:fields.has('sameDay'),
      opensAt:fields.get('opensAt'),cutoff:fields.get('cutoff')});
    if(result)setVersion(result.version);
  };
  return <form aria-label={venues[initial.venue]} className={s.form+' '+s.card+' '+c.venue} onSubmit={submit} onChange={clear}>
    <div className={s.bar}>
      <h3>{venues[initial.venue]}</h3>
    <label><span><input name="enabled" type="checkbox" defaultChecked={initial.enabled}/> Online bookings</span></label>
    </div>
    <label>Open from (SAST)<input aria-describedby={initial.venue+'-hint'} name="opensAt" className="field" type="datetime-local" defaultValue={initial.opensAt}/></label>
    <p id={initial.venue+'-hint'} className={s.sub}>Leave blank to open immediately when enabled.</p>
    <label><span><input name="sameDay" type="checkbox" defaultChecked={initial.sameDay}/> Close on the day of the show</span></label>
    <label>Cutoff time (SAST)<input type="time" name="cutoff" className="field" required defaultValue={initial.cutoff}/></label>
    {feedback}<button className="primary" disabled={busy}>{busy?'Saving…':'Save changes'}</button>
  </form>
}

export function FamilyRateForm({initial}:{initial:ReturnType<typeof familyRate>}){
  const {save,busy,feedback,clear}=useSave();
  const [version,setVersion]=useState(initial.version);
  const [enabled,setEnabled]=useState(initial.enabled);
  const [rate,setRate]=useState(initial.ratePerPerson?String(initial.ratePerPerson):'');
  const submit=async(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault();
    const saved=await save({action:'family-rate',venue:initial.venue,enabled,version,ratePerPerson:enabled?rate:'0'});
    if(saved){
      setVersion(saved.version);
      setRate(saved.ratePerPerson?String(saved.ratePerPerson):'');
    }
  };
  return <form role="group" aria-label={'Friends & Family · '+venues[initial.venue]} className={s.form+' '+s.card+' '+c.venue} onSubmit={submit} onChange={clear}>
    <div className={s.bar}>
      <h3>{venues[initial.venue]}</h3>
    <label><span><input type="checkbox" checked={enabled} disabled={busy} onChange={e=>setEnabled(e.target.checked)}/> Enabled</span></label>
    </div>
    <label>Rate per person (R)<input className="field" type="number" inputMode="decimal" min="0.01" max="99999999.99" step="0.01"
      disabled={busy||!enabled} required value={rate} onChange={e=>setRate(e.target.value)}/></label>
    {feedback}<button className="primary" disabled={busy}>{busy?'Saving…':'Save rate'}</button>
  </form>
}

export function EndSessions({target}:{target:string}){
  const {save,feedback,busy}=useSave();
  return <div className={s.actions}>{feedback}
    <button type="button" className="secondary" disabled={busy} onClick={()=>save({action:'sign-out',target})}>End sessions</button>
  </div>
}
