'use client';
import {ShowField,DateField} from '../picker';
import {useRouter} from 'next/navigation';
import {KeyRound} from 'lucide-react';
import {SettingsModule} from './module';
import {useState,useTransition,type FormEvent} from 'react';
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
  const [saving,wait]=useState(false),[error,fail]=useState('');
  const [refreshing,refresh]=useTransition();
  const [scheduled,schedule]=useState(false),[saved,confirm]=useState(false);
  const pending=saving||refreshing;
  const reset=(record?:Schedule)=>{choose(record?.scopeType??'date');edit(record);fail('')};
  async function change(operation:string,data:Record<string,unknown>){
    if(pending)return;
    wait(true);fail('');confirm(false);
    try{
      const res=await fetch('/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'phrase',venue,revision,operation,...data})});
      if(!res.ok){fail((await res.json()).error||'Sign in again.');wait(false);return}
      reset();confirm(true);wait(false);refresh(()=>router.refresh());
    }catch{fail('Refresh and check the saved schedule.');wait(false)}
  }
  function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const data=Object.fromEntries(new FormData(event.currentTarget));
    if(scope==='date')data.endDate=data.startDate;
    void change(editing?'edit':'create',{...data,id:editing?.id,scopeType:scope});
  }
  const count=schedules.filter(item=>item.enabled&&item.status!=='expired').length;
  return <SettingsModule icon={KeyRound} title="Secret Password" context={venues[venue]} enabled={config.enabled}
    busy={pending} onDismiss={()=>{reset();schedule(false);confirm(false)}}
    summary={<><b>{count} enabled {count===1?'schedule':'schedules'}</b>
      <span>Ticket messages · {config.includeInCommunications?'On':'Off'}</span></>}>
    <div className={c.choice} role="group" aria-label="Secret Password settings">
      <button type="button" aria-pressed={!scheduled} onClick={()=>schedule(false)}>Preferences</button>
      <button type="button" aria-pressed={scheduled} onClick={()=>schedule(true)}>Schedules</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {saved&&!pending&&<p className={s.ok} role="status">Changes saved.</p>}
    <form hidden={scheduled} key={revision} className={s.form} onChange={()=>confirm(false)} onSubmit={event=>{
      event.preventDefault();const data=new FormData(event.currentTarget);
      void change('config',{...Object.fromEntries(data),enabled:data.has('enabled'),includeInCommunications:data.has('includeInCommunications')});
    }}>
      <label><span><input name="enabled" type="checkbox" defaultChecked={config.enabled}/> Show on tickets</span></label>
      <label><span><input name="includeInCommunications" type="checkbox" defaultChecked={config.includeInCommunications}/> Include in ticket messages</span></label>
      <label>Heading<input className="field" name="heading" required maxLength={80} defaultValue={config.heading}/></label>
      <label>Instruction<input className="field" name="instruction" required maxLength={240} defaultValue={config.instruction}/></label>
      <div className={c.footer}><button className="primary" disabled={pending}>Save preferences</button></div>
    </form>
    <div className={c.schedules} hidden={!scheduled}>
    {!!schedules.length&&<div className={s.list}>{schedules.map(item=><div className={s.row} key={item.id}>
      <div><b>{item.phrase}</b><small>{item.startDate}{item.scopeType==='range'?' – '+item.endDate:''}
        {item.showId?' · #'+item.showId:''}{item.startTime?' · '+item.startTime+'–'+item.endTime:''} · {item.status}</small></div>
      {item.status!=='expired'&&<div className={s.actions}>
        <button className="secondary" disabled={pending} onClick={()=>reset(item)}>Edit</button>
        <button className="secondary" disabled={pending} onClick={()=>change(item.enabled?'disable':'enable',{id:item.id})}>{item.enabled?'Disable':'Reactivate'}</button>
      </div>}
    </div>)}</div>}
    <h3>{editing?'Edit schedule':'New schedule'}</h3>
    <form className={s.form} key={revision+'-'+(editing?.id??'new')} onChange={()=>confirm(false)} onSubmit={save}>
      <label>Phrase<input className="field" required name="phrase" minLength={2} maxLength={80} defaultValue={editing?.phrase}/></label>
      <label>Applies to<select className="field" value={scope} onChange={e=>choose(e.target.value)}>
        <option value="date">Single day</option><option value="range">Date range</option><option value="show">Show override</option>
      </select></label>
      {scope==='show'?<label>Show<ShowField className="field" required name="showId" defaultValue={editing?.showId??''}>
        <option value="">Select a show</option>{shows.map(row=><option data-day={row.label.slice(0,10)} key={row.id} value={row.id}>{row.label}</option>)}
      </ShowField></label>:<>
        <label>{scope==='date'?'Date':'From date'}<DateField className="field" required name="startDate" type="date" defaultValue={editing?.startDate}/></label>
        {scope==='range'&&<label>To date<DateField className="field" required name="endDate" type="date" defaultValue={editing?.endDate}/></label>}
        <label>From time (optional)<input className="field" type="time" name="startTime" defaultValue={editing?.startTime??''}/></label>
        <label>To time (optional)<input className="field" type="time" name="endTime" defaultValue={editing?.endTime??''}/></label>
      </>}
      <div className={c.footer}>
        <button className="primary" disabled={pending}>{editing?'Save schedule':'Create schedule'}</button>
        {editing&&<button type="button" className="secondary" disabled={pending} onClick={()=>reset()}>Cancel</button>}
      </div>
    </form>
    </div>
  </SettingsModule>;
}
