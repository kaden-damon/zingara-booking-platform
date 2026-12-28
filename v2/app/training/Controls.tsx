'use client';

import {EditorAction} from '../settings/editor';
import {ClipboardPenLine} from 'lucide-react';
import {DateField} from '../picker';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useRef,useState,useTransition} from 'react';
import type {Academy,RegisterEntry} from '../../lib/training';
import {venues} from '../../lib/common';
import c from './academy.module.css';
import s from '../desk.module.css';

function useAction(){
  const router=useRouter();
  const retry=useRef<{payload:string;request:string}|null>(null);
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const [pending,start]=useTransition();
  async function send(input:Record<string,unknown>,done?:()=>void){
    if(saving||pending)return;
    const payload=JSON.stringify(input);
    if(payload!==retry.current?.payload)retry.current={payload,request:crypto.randomUUID()};
    setError('');setSaving(true);
    try{
      const exportFile=input.action==='export';
      const response=await fetch('/api/training',{method:'POST',headers:{'content-type':'application/json'},
        body:exportFile?payload:JSON.stringify({...input,request:retry.current.request})});
      if(!response.ok){
        const result=await response.json().catch(()=>null);
        setError(response.status===401?'reauth':result?.error||'Could not save training. Refresh and try again.');return;
      }
      if(exportFile){
        const link=document.createElement('a');
        link.href=URL.createObjectURL(await response.blob());
        link.download=response.headers.get('content-disposition')?.split('"')[1]||'Training.xlsx';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      }else{
        done?.();
        retry.current=null;
        start(()=>router.refresh());
      }
    }catch{setError('Could not confirm the result. Retry or refresh to check.');}
    finally{setSaving(false);}
  }
  const alert=error==='reauth'?<a className={s.link} href="/login?reauth=1" target="_blank" rel="noopener">Sign in again</a>:
    error&&<p className={s.error} role="alert">{error}</p>;
  return {busy:saving||pending,alert,send};
}

export function Exercise({lesson}:{lesson:Academy['modules'][number]}){
  const {busy,alert,send}=useAction();
  const {id,title,count,cursor,revision,version,step}=lesson;
  const [hint,setHint]=useState(false);
  const command={module:id,revision,version};
  return <section className={s.card+' '+c.exercise} aria-label="Guided training">
    <div className={s.bar}><h2>{title}</h2><Link href="/training" prefetch={false} className={s.link}>Exit</Link></div>
    {step?<form className={s.form} onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      const value=step.kind==='details'?Object.fromEntries(data):step.kind==='action'?'continue':data.get('value');
      void send({...command,action:'next',control:step.id,value});
    }}>
      <p className="eyebrow">Step {cursor+1} of {count}</p>
      <progress aria-label="Step" max={count} value={cursor+1}/>
      <p>{step.instruction}</p>
      {step.context&&<p className={s.sub}>{step.context}</p>}
      {step.kind==='choice'&&<label>Selection<select className="field" required id={step.id} name="value" defaultValue="" disabled={busy}>
        <option value="" disabled>Choose</option>
        {step.choices.map(v=><option key={v.value} value={v.value}>{v.label}</option>)}
      </select></label>}
      {step.kind==='text'&&<label>Expected guests<input className="field" type="number" min="1" id={step.id} name="value" required disabled={busy}/></label>}
      {step.kind==='details'&&step.example&&<>
        <p className={s.sub}>Use only the supplied contact · {step.hint}</p>
        {Object.keys(step.example).map(key=><label key={key}>{({company:'Company',name:'Name',email:'Email',phone:'Phone'} as Record<string,string>)[key]}
          <input className="field" name={key} autoComplete="off" type={key==='email'?'email':'text'} maxLength={120} required disabled={busy}/>
        </label>)}
      </>}
      {step.kind==='check'&&<div><label><span><input id={step.id} name="value" value="checked" type="checkbox" required disabled={busy}/> Accept terms for the exercise</span></label></div>}
      <div className={s.actions}>
        <button className="primary" id={step.kind==='action'?step.id:undefined} disabled={busy}>{step.label}</button>
        {cursor>0&&<button className="secondary" type="button" disabled={busy} onClick={()=>send({...command,action:'back'})}>Back</button>}
        {id!=='welcome'&&<button className="secondary" type="button" aria-expanded={hint} onClick={()=>setHint(!hint)}>Show me</button>}
        {id==='welcome'&&<button className="secondary" type="button" disabled={busy} onClick={()=>send({...command,action:'skip'})}>Skip</button>}
      </div>
      {hint&&<p className={s.notice} role="status">{step.hint}</p>}
    </form>:<>
      <h3>{lesson.skipped?'Introduction skipped':'Exercise complete'}</h3>
      <p className={s.sub}>Your progress is saved. Independent demonstration is recorded separately.</p>
    </>}
    {alert}
    {(cursor>0||lesson.skipped)&&<button className="secondary" disabled={busy}
      onClick={()=>send({...command,action:'restart'})}>{lesson.completed?'Retake':'Restart'}</button>}
  </section>;
}

export function RecordTraining({people,me,previous,today}:{people:Academy['people'];me:string;previous?:RegisterEntry;today:string}){
  const {busy,alert,send}=useAction();
  const [subject,setSubject]=useState(previous?.subject??people[0]?.id);
  const [message,setMessage]=useState('');
  const allowed=people.find(p=>p.id===subject)?.venues??[];
  if(!allowed.length)return null;
  return <EditorAction title={previous?'Correct record':'Record training'} busy={busy} icon={<ClipboardPenLine size={15} aria-hidden/>}>
    <form className={s.form} onSubmit={e=>{
      e.preventDefault();setMessage('');
      const form=e.currentTarget;
      const fields=new FormData(form);
      void send({action:'record',staffId:subject,venue:previous?.venue??fields.get('venue'),title:fields.get('title'),
        date:fields.get('date'),start:fields.get('start'),minutes:Number(fields.get('minutes')),
        demonstrated:fields.has('demonstrated'),description:fields.get('description'),
        competencies:String(fields.get('skills')).split('\n').map(t=>t.trim()).filter(Boolean),
        ...(previous?{previous:previous.id,reason:fields.get('reason')}:{})},()=>{
          form.reset();setSubject(people[0].id);setMessage('Training saved.');
        });
    }}>
      <div className={s.tools}>
        <label>Staff member<select className="field" value={subject} disabled={busy||!!previous}
          onChange={e=>setSubject(e.currentTarget.value)}>
          {people.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
        <label>Venue<select className="field" key={subject} defaultValue={previous?.venue} name="venue" disabled={busy||!!previous}>
          {allowed.map(v=><option key={v} value={v}>{venues[v]}</option>)}
        </select></label>
      </div>
      <label>Training topic<input className="field" name="title" minLength={3} maxLength={160} defaultValue={previous?.title} required/></label>
      <div className={s.tools}>
        <label>Training date<DateField className="field" type="date" name="date" defaultValue={previous?.date??today} required/></label>
        <label>Start time<input className="field" type="time" name="start" defaultValue={previous?.start} required/></label>
        <label>Minutes<input className="field" type="number" name="minutes" min={1} max={1440} defaultValue={previous?.minutes} required/></label>
      </div>
      <div className={s.grid}><label>Description<textarea className="field" name="description" minLength={3} maxLength={4000} defaultValue={previous?.description} required/></label>
      <label>Competencies, one per line<textarea className="field" name="skills" defaultValue={previous?.competencies.join('\n')}/></label></div>
      {subject!==me&&<label><span><input type="checkbox" name="demonstrated" defaultChecked={previous?.demonstrated}/> Demonstrated independently</span></label>}
      {previous&&<label>Correction reason<input className="field" name="reason" minLength={3} maxLength={1000} required/></label>}
      <button className="primary" disabled={busy}>{previous?'Save correction':'Save training'}</button>
      {message&&<p role="status">{message}</p>}{alert}
    </form>
  </EditorAction>;
}

export function Respond({id}:{id:string}){
  const {busy,alert,send}=useAction();
  return <div className={s.actions}>
    <button className="primary" disabled={busy} onClick={()=>send({action:'acknowledge',id,choice:'understood'})}>I understand and confirm</button>
    <button className="secondary" disabled={busy} onClick={()=>send({action:'acknowledge',id,choice:'further_training'})}>I need further training</button>
    {alert}
  </div>;
}

export function DownloadTraining({query}:{query:Academy['query']}){
  const {busy,alert,send}=useAction();
  const {staffId,status,search}=query;
  return <><button className="secondary" disabled={busy} onClick={()=>send({action:'export',filters:{staffId,status,search}})}>
    Training register (XLSX)</button>{alert}</>;
}
