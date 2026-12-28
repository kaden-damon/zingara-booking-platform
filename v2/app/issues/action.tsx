'use client';
import {Editor} from '../settings/editor';
import grid from '../settings/settings.module.css';
import {DateField} from '../picker';
import {useState,useRef,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import Link from 'next/link';
import {staffIssueCategories,staffIssueStatuses,staffIssuePriorities} from '@/lib/staffIssues';
import type {issueDesk} from '../../lib/issues';
import {venues as labels,type Venue} from '../../lib/common';
import s from '../desk.module.css';
import {IssuePicker,sendAttachments} from './media';
type Desk=ReturnType<typeof issueDesk>;
type Props={venues:string[];item?:Desk['item'];subscription?:Desk['subscription'];manager?:boolean};
const route='/api/admin/issues';
export function IssuePanel({title,back,children}:{title:string;back:string;children:React.ReactNode}){
  const router=useRouter();
  return <Editor title={title} busy={false} onDismiss={()=>router.replace(back,{scroll:false})}>
    <div className={grid.body}>{children}</div>
  </Editor>;
}
export function IssueAction({item,manager,subscription,venues}:Props){
  const router=useRouter(),prior=useRef({key:'',request:''});
  const [pending,wait]=useState(false),[error,fail]=useState(''),[status,select]=useState(item?.status??'');
  const [files,choose]=useState<File[]>([]),[saved,setSaved]=useState('');
  async function upload(id:string){
    const failures=await sendAttachments(route,id,item?.revision??1,files);
    if(failures.length){
      setSaved(id);
      choose(failures.map(f=>f.file));
      fail('Issue saved. Check '+failures.map(f=>f.file.name+' · '+f.message).join(' '));
      return;
    }
    setSaved('');choose([]);
    if(item)router.refresh();
    else router.push('/issues?id='+id+'#report');
  }
  async function send(event:FormEvent<HTMLFormElement>,attachments=false){
    event.preventDefault();
    if(pending)return;
    const data=new FormData(event.currentTarget);
    wait(true);fail('');
    try{
      if(saved||attachments&&item){await upload(saved||item!.id);return}
      const input=subscription?{action:'preference',enabled:data.has('enabled'),revision:subscription.revision}:{
        ...Object.fromEntries(data),...item&&{id:item.id,revision:item.revision,resolutionVerified:data.has('resolutionVerified')}};
      const key=JSON.stringify(input);
      if(prior.current.key!==key)prior.current={key,request:crypto.randomUUID()};
      const response=await fetch(route,{method:item?'PATCH':'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...input,request:prior.current.request})});
      const result=await response.json().catch(()=>null);
      if(!response.ok||!result){fail(result?.error||'Sign in again and check the saved issue.');return}
      if(!item&&!subscription)await upload(result.id);
      else router.refresh();
    }catch{fail('Check the issue before retrying.')}finally{wait(false)}
  }
  const alert=error&&<p role="alert">{error}</p>;
  if(subscription)return <form aria-busy={pending} className={s.form} onSubmit={e=>send(e)}>
    <label><span><input type="checkbox" name="enabled" defaultChecked={subscription.enabled}/> Notify me when my issues are resolved</span></label>
    <button className="secondary" disabled={pending}>Save notification preference</button>{alert}</form>;
  const picker=<IssuePicker files={files} item={item} disabled={pending} change={choose}/>;
  if(saved)return <form aria-busy={pending} className={s.form} onSubmit={e=>send(e,true)}>
    {alert}{picker}
    <button className="secondary" disabled={pending||!files.length}>Retry attachments</button>
    <Link className={s.link} prefetch={false} href={'/issues?id='+saved+'#report'}
      onClick={()=>{if(item){setSaved('');choose([]);fail('');router.refresh()}}}>Open saved issue</Link>
  </form>;
  return <>
    {item?.allowUpload&&<form aria-busy={pending} className={s.form} onSubmit={e=>send(e,true)}>
      {picker}
      <button className="secondary" disabled={pending||!files.length}>Attach files</button>
    </form>}
    {(!item||manager)&&<form aria-busy={pending} className={s.form} onSubmit={e=>send(e)}>
      {!item&&<>
        <label>Venue<select name="venue" className="field" required>{venues.map(v=><option value={v} key={v}>{labels[v as Venue]}</option>)}</select></label>
        <label>Category<select name="category" className="field" required>{staffIssueCategories.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
        <label>Title<input className="field" required name="title" maxLength={180}/></label>
        <label>Description<textarea className="field" name="description" rows={4} required maxLength={5000}/></label>
        {picker}
      </>}
      <label>Priority<select name="priority" className="field" required defaultValue={item?.priority??'normal'}>{staffIssuePriorities.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
      {item&&<>
        <label>Status<select className="field" name="status" defaultValue={item.status} onChange={e=>select(e.target.value)}>{staffIssueStatuses.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
        <label>Scheduled time · SAST<DateField className="field" type="datetime-local" name="scheduledAt" defaultValue={item.scheduledAt}/></label>
        <label>Internal notes<textarea name="adminNotes" className="field" maxLength={5000} defaultValue={item.adminNotes}/></label>
        <label>Resolution for reporter<textarea name="resolutionNotes" className="field" required={status==='completed'} maxLength={300} defaultValue={item.resolutionNotes}/></label>
        {status==='completed'&&item.status!=='completed'&&<label><span><input type="checkbox" name="resolutionVerified" required/> I verified the fix</span></label>}
      </>}
      <button className="primary" disabled={pending}>{item?'Save issue':'Submit issue'}</button>
    </form>}
    {alert}
  </>;
}
