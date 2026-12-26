'use client';
import {useState,useRef,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {staffIssueCategories,staffIssueStatuses,staffIssuePriorities} from '@/lib/staffIssues';
import type {issueDesk} from '../../lib/issues';
import {venues as labels,type Venue} from '../../lib/common';
import s from '../desk.module.css';
type Desk=ReturnType<typeof issueDesk>;
type Props={venues:string[];item?:Desk['item'];subscription?:Desk['subscription'];manager?:boolean};
const route='/api/admin/issues';
export function IssueAction({item,manager,subscription,venues}:Props){
  const router=useRouter(),prior=useRef({key:'',request:''});
  const [pending,wait]=useState(false),[error,fail]=useState(''),[status,select]=useState(item?.status??'');
  async function send(event:FormEvent<HTMLFormElement>,image=false){
    event.preventDefault();
    if(pending)return;
    const data=new FormData(event.currentTarget);
    wait(true);fail('');
    try{
      let response;
      if(image&&item){
        const file=data.get('image');
        if(!(file instanceof File)||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>4194304){
          fail('Choose a JPEG, PNG or WebP image up to 4 MB.');return;
        }
        response=await fetch(route+'?upload=true&id='+item.id,{method:'POST',body:file,headers:{'Content-Type':file.type}});
      }else{
        const input=subscription?{action:'preference',enabled:data.has('enabled'),revision:subscription.revision}:{
          ...Object.fromEntries(data),...item&&{id:item.id,revision:item.revision,resolutionVerified:data.has('resolutionVerified')}};
        const key=JSON.stringify(input);
        if(prior.current.key!==key)prior.current={key,request:crypto.randomUUID()};
        response=await fetch(route,{method:item?'PATCH':'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({...input,request:prior.current.request})});
      }
      const result=await response.json().catch(()=>null);
      if(!response.ok||!result){fail(result?.error||'Sign in again and check the saved issue.');return}
      if(!image&&!item&&!subscription)router.push('/issues?id='+result.id+'#report');
      else router.refresh();
    }catch{fail('Check the issue before retrying.')}finally{wait(false)}
  }
  const alert=error&&<p role="alert">{error}</p>;
  if(subscription)return <form className={s.form} onSubmit={e=>send(e)}>
    <label><span><input type="checkbox" name="enabled" defaultChecked={subscription.enabled}/> Notify me when my issues are resolved</span></label>
    <button className="secondary" disabled={pending}>Save notification preference</button>{alert}</form>;
  return <>
    {item?.allowUpload&&<form className={s.form} onSubmit={e=>send(e,true)}>
      <label>Private image<input name="image" className="field" type="file" required accept="image/png,image/jpeg,image/webp"/></label>
      <button className="secondary" disabled={pending}>Attach image</button>
    </form>}
    {(!item||manager)&&<form className={s.form} onSubmit={e=>send(e)}>
      {!item&&<>
        <label>Venue<select name="venue" className="field" required>{venues.map(v=><option value={v} key={v}>{labels[v as Venue]}</option>)}</select></label>
        <label>Category<select name="category" className="field" required>{staffIssueCategories.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
        <label>Title<input className="field" required name="title" maxLength={180}/></label>
        <label>Description<textarea className="field" name="description" rows={4} required maxLength={5000}/></label>
      </>}
      <label>Priority<select name="priority" className="field" required defaultValue={item?.priority??'normal'}>{staffIssuePriorities.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
      {item&&<>
        <label>Status<select className="field" name="status" defaultValue={item.status} onChange={e=>select(e.target.value)}>{staffIssueStatuses.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
        <label>Scheduled time · SAST<input className="field" type="datetime-local" name="scheduledAt" defaultValue={item.scheduledAt}/></label>
        <label>Internal notes<textarea name="adminNotes" className="field" maxLength={5000} defaultValue={item.adminNotes}/></label>
        <label>Resolution for reporter<textarea name="resolutionNotes" className="field" required={status==='completed'} maxLength={300} defaultValue={item.resolutionNotes}/></label>
        {status==='completed'&&item.status!=='completed'&&<label><span><input type="checkbox" name="resolutionVerified" required/> I verified the fix</span></label>}
      </>}
      <button className="primary" disabled={pending}>{item?'Save issue':'Submit issue'}</button>
    </form>}
    {alert}
  </>;
}
