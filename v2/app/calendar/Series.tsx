'use client';

import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {DateField} from '../picker';
import {showDate,venues,type Venue} from '../../lib/common';
import s from '../desk.module.css';
import w from '../bookings/workspace.module.css';

type Plan={version:string;candidates:{date:string;status:string;existing:boolean}[];body:Record<string,unknown>};
export function Series({choices,busy,setBusy}:{choices:Venue[];busy:boolean;setBusy:(value:boolean)=>void}){
  const router=useRouter();
  const [plan,save]=useState<Plan>();
  const [error,warn]=useState('');
  async function submit(data:FormData){
    if(busy)return;
    setBusy(true);warn('');
    const body=plan?.body??{...Object.fromEntries(data),action:'review-series',open:data.get('open')==='yes',
      days:data.getAll('days').map(Number),closedTuesday:data.has('closedTuesday')};
    try{
      const response=await fetch('/api/calendar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      const result=await response.json();
      if(!response.ok)warn(result.error||'Refresh and check the schedule.');
      else if(plan){
        router.push('/calendar?show='+String(result.show));
        return;
      }else save({...result,body:{...body,version:result.version,request:crypto.randomUUID(),action:'create-series'}});
    }catch{warn('Could not confirm the result. Check the calendar or retry this exact request.')}
    setBusy(false);
  }
  const missing=plan?.candidates.filter(row=>!row.existing)??[];
  const active=missing.filter(row=>row.status==='active').length;
  return <form className={s.form} onSubmit={e=>{e.preventDefault();void submit(new FormData(e.currentTarget))}}>
    <div hidden={!!plan}>
      <fieldset className={s.form} disabled={busy||!!plan}>
        <div className={w.fields}>
          <label>Venue<select name="venue" className="field">{choices.map(v=><option key={v} value={v}>{venues[v]}</option>)}</select></label>
          <label>Local time<input className="field" type="time" name="time" required/></label>
          <label>From<DateField className="field" type="date" name="start" required/></label>
          <label>Until<DateField className="field" type="date" name="end" required/></label>
        </div>
        <div className={s.actions} role="group" aria-label="Weekdays">
          {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((day,index)=>
            <label key={day}><input type="checkbox" name="days" value={index} defaultChecked={index!==1}/>{day}</label>)}
        </div>
        <label>Public sales<select name="open" className="field">
          <option value="no">Start closed</option><option value="yes">Open on creation</option>
        </select></label>
        <label><input type="checkbox" name="closedTuesday" defaultChecked/>Keep Tuesdays closed</label>
        <label>Show title<input className="field" name="title" maxLength={250} required/></label>
        <label>Venue address<input className="field" name="address" maxLength={250}/></label>
        <label>Tagline<input className="field" name="tagline" maxLength={250}/></label>
        <label>Description<textarea className="field" name="description" rows={3} maxLength={2000}/></label>
        <div><button className="primary" disabled={busy}>Review schedule</button></div>
      </fieldset>
    </div>
    {error&&<p role="alert" className={s.error}>{error}</p>}
    {plan&&<>
      <b>{venues[plan.body.venue as Venue]} · {String(plan.body.time)} · {String(plan.body.title)}</b>
      <p>{active} open · {missing.length-active} closed · {plan.candidates.length-missing.length} existing shows skipped</p>
      <div className={s.actions}>
        <button className="primary" disabled={!missing.length||busy}>{busy?'Saving…':'Create missing shows'}</button>
        <button type="button" className="secondary" disabled={busy} onClick={()=>{save(undefined);warn('')}}>Back</button>
      </div>
      <div className={s.list}>{plan.candidates.map(row=><div key={row.date} className={s.row}>
        {showDate(row.date)}<span className={s.pill}>{row.existing?'Existing':row.status==='active'?'Open':'Closed'}</span>
      </div>)}</div>
    </>}
  </form>;
}
