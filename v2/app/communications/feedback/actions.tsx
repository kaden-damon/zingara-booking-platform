'use client';
import {useRef,useState,type FormEvent} from 'react';
import {platformFeedbackMessage} from '@/lib/platformFeedback';
import type {bookingFeedback} from '../../../lib/communications-feedback';
import {useReview} from '../reviews/actions';
import {confidence,devices,scores} from './labels';
import s from '../../desk.module.css';

type View=ReturnType<typeof bookingFeedback>;
type Approval=NonNullable<View['approval']>;
type Selection=NonNullable<View['items'][number]['detail']>;
export function Template({template,revision}:Pick<View,'template'|'revision'>){
  const {save,busy,feedback}=useReview('feedback');
  const [draft,edit]=useState(template);
  return <form className={s.form} aria-busy={busy} onSubmit={event=>{event.preventDefault();void save({action:'template',template:draft,revision})}}>
    {(['subject','heading','body','cta'] as const).map((field,index)=>{
      const props={className:'field',name:field,required:true,value:draft[field],maxLength:[200,200,5000,80][index]};
      return <label key={field}>{['Subject','Heading','Message','Button label'][index]}
        {field==='body'?<textarea {...props} rows={8} onChange={e=>edit({...draft,body:e.target.value})}/>:
          <input {...props} onChange={e=>edit({...draft,[field]:e.target.value})}/>}
      </label>
    })}
    <small>Keep the secure {'{{feedback_url}}'} link. Use {'{{first_name}}'} for the guest’s name.</small>
    <details><summary>Preview wording</summary>
      <div className={s.card}><b>{draft.subject}</b><h2>{draft.heading}</h2>
        <p className={s.copy}>{platformFeedbackMessage('Sam','['+draft.cta+']',draft.body)}</p></div>
    </details>
    <div className={s.actions}><button className="primary" disabled={busy}>Save template</button>{feedback}</div>
  </form>
}
export function Preview({approvers,revision}:{approvers:Approval['approvers'];revision:number}){
  const {save,busy,feedback}=useReview('feedback'),key=useRef('');
  const [filed,setFiled]=useState(false);
  async function send(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const recipients=new FormData(e.currentTarget).getAll('recipient');
    key.current||=crypto.randomUUID();
    if(await save({action:'preview',revision,recipients,request:key.current}))setFiled(true);
  }
  return <form className={s.form} aria-busy={busy} onSubmit={send}>
    <p>Choose up to ten private staff inboxes. The preview appears in My messages for 14 days. It cannot activate the campaign or create customer feedback.</p>
    {approvers.map(person=><label key={person.id}><input type="checkbox" name="recipient" disabled={busy}
      value={person.id} onChange={()=>{key.current='';setFiled(false)}}/>{person.name}</label>)}
    <div className={s.actions}><button className="primary" disabled={busy||filed||!approvers.length}>File preview</button>{feedback}</div>
  </form>
}
export function FollowUp({id,revision,contacted,canReply}:Pick<Selection,'id'|'revision'|'contacted'>&{canReply:boolean}){
  const {save,busy,feedback}=useReview('feedback'),key=useRef('');
  const [message,setMessage]=useState('');
  async function reply(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    key.current||=crypto.randomUUID();
    if(await save({id,revision,action:'reply',message,request:key.current})){key.current='';setMessage('')}
  }
  return <div className={s.form} aria-busy={busy}>
    {contacted!=='email'&&<div><button type="button" className="secondary" disabled={busy}
      onClick={()=>save({id,revision,action:contacted?'undo':'mark'})}>{contacted?'Undo contact mark':'Mark contacted'}</button></div>}
    {canReply&&<form className={s.form} onSubmit={reply}>
      <label>Reply to Guest<textarea className="field" rows={4} maxLength={4000} required
        value={message} onChange={e=>{key.current='';setMessage(e.target.value)}} disabled={busy}/></label>
      <div><button className="primary" disabled={busy||!message.trim()}>File reply</button></div>
    </form>}
    {feedback}
  </div>
}
export function Questionnaire({id,preview}:{id:string;preview:boolean}){
  const {save,busy,feedback}=useReview('feedback');
  const [rating,setRating]=useState(0),[answers,confirm]=useState<Record<string,FormDataEntryValue>|null>(null),[done,complete]=useState(false);
  async function submit(){
    if(!answers)return;
    const ratings=Object.fromEntries(Object.keys(scores).map(key=>[key,Number(answers[key])]));
    if(await save({...answers,...ratings,action:'submit',id,contactRequested:answers.contactRequested==='on'}))complete(true);
  }
  if(done)return <p role="status">{preview?'Preview complete. No customer feedback was created.':'Thank you for sharing your thoughts.'}</p>;
  return <>
    <form onSubmit={e=>{e.preventDefault();confirm(Object.fromEntries(new FormData(e.currentTarget)))}}>
      <fieldset className={s.form} hidden={!!answers} disabled={!!answers}>
        <legend>Rate your experience from 1 (very poor) to 5 (excellent)</legend>
        <div className={s.tiles}>
          {Object.entries(scores).map(([key,label])=><label key={key}>{label}
            <select className="field" required name={key} defaultValue="" onChange={key==='rating'?e=>setRating(Number(e.target.value)):undefined}>
              <option value="" disabled>Choose</option>{[5,4,3,2,1].map(n=><option key={n} value={n}>{n} ★</option>)}
            </select>
          </label>)}
        </div>
        <label>What could we make better? (optional)<textarea className="field" rows={4} maxLength={2000} name="comment"/></label>
        <label>Did you feel safe paying online?
          <select name="paymentConfidence" className="field" required defaultValue=""><option value="" disabled>Choose</option>
            {Object.entries(confidence).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select>
        </label>
        <label>Which device did you use to book?
          <select name="bookingDevice" className="field" required defaultValue=""><option value="" disabled>Choose</option>
            {Object.entries(devices).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select>
        </label>
        {rating>0&&rating<=3&&<label><input type="checkbox" name="contactRequested"/>Please contact me about my booking experience.</label>}
        <button className="primary">Review answers</button>
      </fieldset>
    </form>
    {answers&&<section className={s.form}><h2>Confirm your answers</h2>
      {Object.entries(scores).map(([key,label])=><p key={key}>{label} · {String(answers[key])} / 5</p>)}
      <p>Payment confidence · {confidence[answers.paymentConfidence as keyof typeof confidence]}</p>
      <p>Booking device · {devices[answers.bookingDevice as keyof typeof devices]}</p>
      {answers.comment&&<p className={s.copy}>{String(answers.comment)}</p>}
      {answers.contactRequested&&<p>Contact requested</p>}
      <div className={s.actions}><button className="secondary" disabled={busy} onClick={()=>confirm(null)}>Edit answers</button>
        <button className="primary" disabled={busy} onClick={submit}>{preview?'Complete preview':'Share your thoughts'}</button></div>
      {feedback}
    </section>}
  </>;
}
