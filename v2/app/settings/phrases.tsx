'use client';
import {useRouter} from 'next/navigation';
import {useState,type FormEvent} from 'react';
import type {phraseDesk} from '../../lib/experience-phrase';
import {venues} from '../../lib/common';
import c from './settings.module.css';
import s from '../desk.module.css';

type Desk=ReturnType<typeof phraseDesk>;
type Schedule=Desk['schedules'][number];

export function Phrases({desk}:{desk:Desk}){
  const router=useRouter();
  const {config,venue,revision,schedules,shows}=desk;
  const [editing,edit]=useState<Schedule>();
  const [scope,choose]=useState('date');
  const [pending,wait]=useState(false),[error,fail]=useState('');
  const reset=(record?:Schedule)=>{choose(record?.scopeType??'date');edit(record);fail('')};
  async function change(operation:string,data:Record<string,unknown>){
    wait(true);fail('');
    try{
      const res=await fetch('/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'phrase',venue,revision,operation,...data})});
      if(!res.ok){fail((await res.json()).error||'Sign in again.');wait(false);return}
      router.refresh();
    }catch{fail('Refresh and check the saved schedule.');wait(false)}
  }
  function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const data=Object.fromEntries(new FormData(event.currentTarget));
    if(scope==='date')data.endDate=data.startDate;
    void change(editing?'edit':'create',{...data,id:editing?.id,scopeType:scope});
  }
  return <details className={s.card} name="experience">
    <summary>Secret Password · {venues[venue]} · {config.enabled?'On':'Off'}</summary>
    <form className={s.form} onSubmit={event=>{
      event.preventDefault();const data=new FormData(event.currentTarget);
      void change('config',{...Object.fromEntries(data),enabled:data.has('enabled'),includeInCommunications:data.has('includeInCommunications')});
    }}>
      <label><span><input name="enabled" type="checkbox" defaultChecked={config.enabled}/> Show on tickets</span></label>
      <label><span><input name="includeInCommunications" type="checkbox" defaultChecked={config.includeInCommunications}/> Include in ticket messages</span></label>
      <label>Heading<input className="field" name="heading" required maxLength={80} defaultValue={config.heading}/></label>
      <label>Instruction<input className="field" name="instruction" required maxLength={240} defaultValue={config.instruction}/></label>
      <button className="secondary" disabled={pending}>Save preferences</button>
    </form>
    {!!schedules.length&&<div className={s.list}>{schedules.map(item=><div className={s.row} key={item.id}>
      <div><b>{item.phrase}</b><small>{item.startDate}{item.scopeType==='range'?' – '+item.endDate:''}
        {item.showId?' · #'+item.showId:''}{item.startTime?' · '+item.startTime+'–'+item.endTime:''} · {item.status}</small></div>
      {item.status!=='expired'&&<div className={s.actions}>
        <button className="secondary" disabled={pending} onClick={()=>reset(item)}>Edit</button>
        <button className="secondary" disabled={pending} onClick={()=>change(item.enabled?'disable':'enable',{id:item.id})}>{item.enabled?'Disable':'Reactivate'}</button>
      </div>}
    </div>)}</div>}
    <h3 className={c.scheduleHeading}>{editing?'Edit schedule':'New schedule'}</h3>
    <form className={s.form} key={editing?.id??'new'} onSubmit={save}>
      <label>Phrase<input className="field" required name="phrase" minLength={2} maxLength={80} defaultValue={editing?.phrase}/></label>
      <label>Applies to<select className="field" value={scope} onChange={e=>choose(e.target.value)}>
        <option value="date">Single day</option><option value="range">Date range</option><option value="show">Performance override</option>
      </select></label>
      {scope==='show'?<label>Performance<select className="field" required name="showId" defaultValue={editing?.showId??''}>
        <option value="">Select a performance</option>{shows.map(row=><option key={row.id} value={row.id}>{row.label}</option>)}
      </select></label>:<>
        <label>{scope==='date'?'Date':'From date'}<input className="field" required name="startDate" type="date" defaultValue={editing?.startDate}/></label>
        {scope==='range'&&<label>To date<input className="field" required name="endDate" type="date" defaultValue={editing?.endDate}/></label>}
        <label>From time (optional)<input className="field" type="time" name="startTime" defaultValue={editing?.startTime??''}/></label>
        <label>To time (optional)<input className="field" type="time" name="endTime" defaultValue={editing?.endTime??''}/></label>
      </>}
      <div className={s.actions}>
        <button className="primary" disabled={pending}>{editing?'Save schedule':'Create schedule'}</button>
        {editing&&<button type="button" className="secondary" disabled={pending} onClick={()=>reset()}>Cancel</button>}
      </div>
    </form>
    {error&&<p role="alert">{error}</p>}
  </details>;
}
