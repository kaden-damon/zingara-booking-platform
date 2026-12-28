'use client';
import {SettingsModule} from '../settings/module';
import c from './mail.module.css';
import {Bell,CalendarClock,Users} from 'lucide-react';
import {useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import type {dryRunSchedule,schedulePreview} from '../../lib/communications';
import s from '../desk.module.css';

export function MessageAction({body,label,review,lock}:{lock?:(active:boolean)=>void;body:Record<string,unknown>,label:string,review?:{days:number;enabled:boolean}}){
  const router=useRouter();
  const [days,setDays]=useState(review?.days);
  const [refreshing,transition]=useTransition();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  async function run(timingOnly=false){
    if(busy||refreshing)return;
    lock?.(true);setBusy(true);setError('');setMessage('');
    try{
      const payload=review?{...body,timingOffsetDays:days,enabled:timingOnly?review.enabled:body.enabled}:body;
      const response=await fetch('/api/communications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      if([401,403].includes(response.status)){setError('reauth');return}
      const result=await response.json();
      if(!response.ok)setError(result.error);
      else setMessage(result.saved?'Saved':result.delivered+' filed · '+result.failed+' failed · '+result.suppressed+' suppressed');
      transition(()=>router.refresh());
    }catch{setError('Could not check the queue. Refresh to check the saved state.')}
    finally{setBusy(false);lock?.(false)}
  }
  return <div className={s.actions}>
    {review&&<label className={s.sub}>Days after show
      <select className="field" value={days} disabled={busy||refreshing} onChange={e=>setDays(Number(e.target.value))}>
        {[1,2,3,4,5,6,7].map(n=><option key={n} value={n}>{n}</option>)}
      </select>
    </label>}
    {review&&days!==review.days&&<button className="secondary" onClick={()=>run(true)}
      disabled={busy||refreshing}>Save timing</button>}
    <button className={body.action==='dispatch'?'primary':'secondary'} onClick={()=>run()}
      aria-label={label} aria-pressed={lock?!body.enabled:undefined}
      disabled={busy||refreshing}>{busy||refreshing?'Updating…':lock?(body.enabled?'Off':'On'):label}</button>
    {message&&<span role="status" className={s.sub}>{message}</span>}
    {error==='reauth'?<a href="/login?reauth=1" className={s.link} target="_blank" rel="noopener">Sign in again before continuing ↗</a>:
      error&&<span role="alert" className={s.error}>{error}</span>}
  </div>
}

const clock=(value:number)=>new Date(value).toLocaleTimeString('en-ZA',{timeZone:'Africa/Johannesburg',hour:'2-digit',minute:'2-digit',hour12:false});

type Rules=ReturnType<typeof schedulePreview>['config'];
export function NotificationRules({staff=false,rules}:{staff?:boolean;rules:Rules}){
  const [pending,setPending]=useState(0);
  const lock=(active:boolean)=>setPending(count=>count+(active?1:-1));
  return <SettingsModule icon={staff?Users:Bell} title={staff?'Staff notifications':'Guest notifications'}
    caption={rules.filter(r=>r.enabled).length+' of '+rules.length+' on'} busy={pending>0}
    summary={staff?'Enquiries and daily Waitlist summary':'Booking updates, reminders and reviews'}>
    <div className={c.rules}>
      {rules.map(r=><div key={r.topic}><div><b>{r.label}</b>
        {r.topic==='pre-show'?<small>24 hours before show start · 20-minute window</small>:
          r.topic==='post-show-review'?<small>{r.enabled?'On':'Off'} · {r.timingOffsetDays! * 24} hours after show start · 24-hour window</small>:
          r.topic==='daily-waitlist'?<small>08:00–09:00 SAST</small>:null}</div>
        <MessageAction lock={lock} key={r.topic==='post-show-review'?r.revision:r.topic}
          review={r.topic==='post-show-review'?{days:r.timingOffsetDays!,enabled:r.enabled}:undefined}
          label={r.label}
          body={{action:'configure',topic:r.topic,enabled:!r.enabled,revision:r.revision}}/>
      </div>)}
    </div>
  </SettingsModule>;
}

export function ScheduleCheck({reminders,reviews}:{reminders:number;reviews:number}){
  const [report,setReport]=useState<ReturnType<typeof dryRunSchedule>|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function check(){
    if(busy)return;
    setBusy(true);setError('');setReport(null);
    try{
      const response=await fetch('/api/communications',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'dry-run'})});
      if([401,403].includes(response.status)){setError('reauth');return;}
      const data=await response.json();
      if(!response.ok)setError(data.error||'Could not check the schedule.');
      else setReport(data);
    }catch{setError('Could not check the schedule.');}
    finally{setBusy(false);}
  }
  return <SettingsModule icon={CalendarClock} title="Guest notification schedule" busy={busy}
    caption="Preview" summary={reminders+' reminders due · '+reviews+' reviews due'}>
    <div className={s.row}>
      <p className={s.sub}>Check the current reminder and review batches without filing messages.</p>
      <button className="secondary" disabled={busy} onClick={check}>{busy?'Checking…':'Preview batch'}</button>
    </div>
    {error==='reauth'?<a className={s.row} href="/login?reauth=1" target="_blank" rel="noopener">Sign in again</a>:
      error&&<p className={s.row} role="alert">{error}</p>}
    {report&&<div role="status">
      <p className={s.row}>Checked at {clock(report.asOf)} SAST</p>
      {report.workflows.map(row=><div className={s.row} key={row.topic}>
        <div>
          <b>{row.topic==='pre-show'?'Pre-show reminders':'Review invitations'}</b>
          <small>{row.enabled?'Next scheduled check at '+clock(row.next)+' SAST':'Off'}
            {row.topic==='post-show-review'&&' · '+row.timingOffsetDays+(row.timingOffsetDays===1?' day':' days')+' after show'}</small>
          {Object.entries(row.reasons).map(([reason,count])=><small key={reason}>{reason} · {count}</small>)}
        </div>
        {row.enabled&&<p>{row.eligible} eligible · {row.suppressed} suppressed · {row.failed} failed · {row.pending} remaining</p>}
      </div>)}
    </div>}
  </SettingsModule>;
}
