'use client';
import {useState,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import type {operationalDesk} from '../../../lib/communications-operational';
import {CalendarClock} from 'lucide-react';
import {SettingsModule} from '../../settings/module';
import c from '../mail.module.css';
import {venues} from '../../../lib/common';
import s from '../../desk.module.css';

type Config=ReturnType<typeof operationalDesk>['configurations'][number];
export function ScheduleEditor({item}:{item:Config}){
  const {venue,corporate,invoice,attendance}=item;
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState('');
  const router=useRouter();
  async function submit(event:FormEvent<HTMLFormElement>,action:'invoice-route'|'corporate-reminder'|'attendance-route'){
    event.preventDefault();
    if(busy)return;
    const data=new FormData(event.currentTarget);
    const change=action==='attendance-route'?{route:item.attendanceRoute,revision:attendance.revision,
      confirmed:data.has('confirmed'),declined:data.has('declined')}:action==='invoice-route'?{route:item.route,revision:invoice.revision}:
      {revision:corporate.revision,durationDays:Number(data.get('durationDays')),reminderDaysBefore:Number(data.get('reminderDaysBefore'))};
    setBusy(true);setError('');setSaved('');
    try{
      const response=await fetch('/api/communications/staff',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action,venue,enabled:data.has('enabled'),...change})});
      if(response.ok)setSaved(action==='attendance-route'?'Attendance settings saved.':action==='invoice-route'?'Invoice schedule saved.':'Corporate schedule saved.');
      else setError([401,403].includes(response.status)?'reauth':(await response.json()).error);
    }catch{setError('Check saved settings before retrying.')}
    finally{setBusy(false);router.refresh()}
  }
  const count=[invoice,attendance,corporate].filter(rule=>rule.enabled).length;
  return <SettingsModule title={venues[venue]} context="Notice schedules" icon={CalendarClock}
    summary="Invoices, attendance and corporate follow-up" caption={count+' of 3 on'}
    onDismiss={()=>{setError('');setSaved('')}} busy={busy}>
    <section className={c.schedule} aria-label={venues[venue]}>
    <form key={'invoice'+invoice.revision+':'+item.route} className={s.form} onSubmit={event=>submit(event,'invoice-route')}>
      <label className={s.actions}>Invoice Request Reminders
        <input type="checkbox" name="enabled" defaultChecked={invoice.enabled} disabled={busy}/></label>
      <small>08:00 SAST · {item.primary} To · {item.copies} CC · New requests only</small>
      <button className="secondary" disabled={busy}>Save invoice schedule</button>
    </form>
    <form key={'attendance'+attendance.revision+':'+item.attendanceRoute} className={s.form} onSubmit={event=>submit(event,'attendance-route')}>
      <label className={s.actions}>Attendance Confirmations
        <input type="checkbox" name="enabled" defaultChecked={attendance.enabled} disabled={busy}/></label>
      <small>{item.to} To · {item.cc} CC · Declines keep their operational alerts.</small>
      <div className={s.actions}>
        <label>YES <input type="checkbox" name="confirmed" defaultChecked={attendance.confirmed} disabled={busy}/></label>
        <label>NO <input type="checkbox" name="declined" defaultChecked={attendance.declined} disabled={busy}/></label>
      </div>
      <button className="secondary" disabled={busy}>Save attendance settings</button>
    </form>
    <form key={'corporate'+corporate.revision} className={s.form} onSubmit={event=>submit(event,'corporate-reminder')}>
      <label className={s.actions}>Corporate payment follow-up
        <input type="checkbox" name="enabled" defaultChecked={corporate.enabled} disabled={busy}/></label>
      <small>New agreements only · Booking creator · No automatic cancellation</small>
      <label>Follow up after (days)
        <input className="field" type="number" min="1" max="90" name="durationDays" required defaultValue={corporate.durationDays} disabled={busy}/></label>
      <label>Remind before follow-up (days)
        <input className="field" type="number" min="0" max="89" name="reminderDaysBefore" required defaultValue={corporate.reminderDaysBefore} disabled={busy}/></label>
      <button className="secondary" disabled={busy}>Save Corporate schedule</button>
    </form>
    {saved&&<p role="status" className={s.ok}>{saved}</p>}
    {error==='reauth'?<a href="/login?reauth=1" target="_blank" rel="noopener" className={s.link}>Sign in again ↗</a>:
      error&&<p role="alert" className={s.error}>{error}</p>}
    </section>
  </SettingsModule>
}
