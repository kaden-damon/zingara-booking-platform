'use client';
import {DateField} from '../picker';
import {useState,useTransition,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {CalendarClock,TicketPercent} from 'lucide-react';
import {SettingsModule} from './module';
import {money,venues} from '../../lib/common';
import type {venueSales,familyRate} from '../../lib/settings';
import c from './settings.module.css';
import s from '../desk.module.css';

function useSave(){
  const router=useRouter();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [refreshing,transition]=useTransition();
  const save=async(body:Record<string,unknown>)=>{
    if(busy)return;
    setBusy(true);setError('');setNotice('');
    try{
      const response=await fetch('/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if([401,403].includes(response.status)){setError('reauth');return}
      const result=await response.json();
      if(!response.ok){setError(result.error);return}
      setNotice(body.action==='sign-out'?'Sessions ended.':'Changes saved.');
      transition(()=>router.refresh());
      return result;
    }catch{setError('Couldn’t confirm this change. Reload to check it.')}
    finally{setBusy(false)}
  };
  const feedback=error==='reauth'?<a className={s.link} target="_blank" rel="noopener" href="/login?reauth=1">Sign in again to save ↗</a>:
    error?<p role="alert" className={s.error}>{error}</p>:notice?<p role="status" className={s.ok}>{notice}</p>:null;
  return {save,feedback,busy:busy||refreshing,clear:()=>{setNotice('');setError('')}};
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
  const date=initial.opensAt&&new Date(initial.opensAt+'+02:00').toLocaleString('en-GB',{
    timeZone:'Africa/Johannesburg',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
  return <SettingsModule icon={CalendarClock} title={venues[initial.venue]} context="Online bookings"
    enabled={initial.enabled} summary={<><b>{date?'From '+date+' SAST':'Immediate opening'}</b>
      <span>{initial.sameDay?'Show-day cutoff · '+initial.cutoff+' SAST':'Show-day cutoff off'}</span></>}
    busy={busy} onDismiss={clear}>
    <form aria-label={venues[initial.venue]} className={s.form} onSubmit={submit} onChange={clear}>
    <label><span><input name="enabled" type="checkbox" defaultChecked={initial.enabled}/> Online bookings</span></label>
    <label>Open from (SAST)<DateField aria-describedby={initial.venue+'-hint'} name="opensAt" className="field" type="datetime-local" defaultValue={initial.opensAt}/></label>
    <p id={initial.venue+'-hint'} className={s.sub}>Leave blank to open immediately when enabled.</p>
    <label><span><input name="sameDay" type="checkbox" defaultChecked={initial.sameDay}/> Close on the day of the show</span></label>
    <label>Cutoff time (SAST)<input type="time" name="cutoff" className="field" required defaultValue={initial.cutoff}/></label>
    <div className={c.footer}>{feedback}<button className="primary" disabled={busy}>{busy?'Saving…':'Save changes'}</button></div>
    </form>
  </SettingsModule>;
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
  return <SettingsModule icon={TicketPercent} title={venues[initial.venue]} context="Friends & Family"
    summary={<><b className="money">{initial.ratePerPerson?money(Math.round(initial.ratePerPerson*100)):'No rate set'}</b><span>Per guest</span></>}
    enabled={initial.enabled} busy={busy} onDismiss={()=>{
      clear();setEnabled(initial.enabled);setRate(initial.ratePerPerson?String(initial.ratePerPerson):'');
    }}>
    <form role="group" aria-label={'Friends & Family · '+venues[initial.venue]} className={s.form} onSubmit={submit} onChange={clear}>
    <label><span><input type="checkbox" checked={enabled} disabled={busy} onChange={e=>setEnabled(e.target.checked)}/> Enabled</span></label>
    <label>Rate per person (R)<input className="field" type="number" inputMode="decimal" min="0.01" max="99999999.99" step="0.01"
      disabled={busy||!enabled} required value={rate} onChange={e=>setRate(e.target.value)}/></label>
    <div className={c.footer}>{feedback}<button className="primary" disabled={busy}>{busy?'Saving…':'Save rate'}</button></div>
    </form>
  </SettingsModule>;
}

export function EndSessions({target}:{target:string}){
  const {save,feedback,busy}=useSave();
  return <div className={s.actions}>{feedback}
    <button type="button" className="secondary" disabled={busy} onClick={()=>save({action:'sign-out',target})}>End sessions</button>
  </div>
}
