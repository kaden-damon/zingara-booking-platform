'use client';
import {useState,useTransition,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {Bell,Share2} from 'lucide-react';
import Link from 'next/link';
import s from '../../desk.module.css';

export function ShareReview({id}:{id:string}){
  const [notice,setNotice]=useState('');
  async function share(){
    setNotice('');
    const url=new URL('/communications/reviews',location.origin);
    url.searchParams.set('id',id);
    const native=typeof navigator.share==='function';
    try{
      if(native)await navigator.share({title:'Zingara Review',url:url.href});
      else await navigator.clipboard.writeText(url.href);
      setNotice(native?'Shared':'Link copied');
    }catch(error){
      if(!(error instanceof DOMException&&error.name==='AbortError'))setNotice(native?'Share failed':'Copy failed');
    }
  }
  return <>
    {notice&&<small role="status">{notice}</small>}
    <button type="button" className="secondary" onClick={share} title="Share staff link" aria-label="Share review"><Share2 size={15} aria-hidden/></button>
  </>;
}

type Input=Record<string,unknown>;
export function useReview(target:'reviews'|'feedback'='reviews'){
  const router=useRouter();
  const [saving,setSaving]=useState(false),[refreshing,transition]=useTransition();
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[url,setUrl]=useState('');
  async function save(body:Input){
    if(saving||refreshing)return;
    setSaving(true);setNotice('');setError('');setUrl('');
    try{
      const response=await fetch('/api/communications/'+target,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if([401,403].includes(response.status)){setError('reauth');return}
      const data=await response.json();
      if(!response.ok){setError(data.error);return}
      if(body.action==='link')setUrl('/communications/reviews/guest?invitation='+data.invitation);
      else if(body.action!=='submit')setNotice(body.action==='preview'?'Preview filed':body.action==='reply'?'Reply filed':data.invitation?'Invitation filed':'Saved');
      transition(()=>router.refresh());
      return true;
    }catch{setError('Could not confirm the saved record. Refresh before retrying.')}
    finally{setSaving(false)}
  }
  const feedback=<>
    {notice&&<span role="status" className={s.ok}>{notice}</span>}
    {url&&<label>Account-bound link<input className="field" value={location.origin+url} readOnly onFocus={e=>e.target.select()}/></label>}
    {error==='reauth'?<Link className={s.link} href="/login?reauth=1" target="_blank" rel="noopener">Sign in again before continuing ↗</Link>:
      error&&<span role="alert" className={s.error}>{error}</span>}
  </>;
  return {save,busy:saving||refreshing,feedback};
}
export function Preference({enabled,revision}:{enabled:boolean;revision:number}){
  const {save,busy,feedback}=useReview();
  return <section className={s.card}>
    <div className={s.bar}>
      <h2 className={s.actions}><Bell size={16} aria-hidden/>Review invitations</h2>
      <button role="switch" aria-checked={enabled} aria-label="Review invitations" className="secondary" disabled={busy}
        onClick={()=>save({action:'preference',enabled:!enabled,revision})}>{enabled?'On':'Off'}</button>
    </div>{feedback}
  </section>
}
export function Invite(){
  const {save,busy,feedback}=useReview();
  return <form aria-busy={busy} className={s.form} onSubmit={e=>{
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    void save({ref:form.get('ref'),action:form.get('kind')});
  }}>
    <label>Booking reference<input className="field" required maxLength={90} name="ref" aria-label="Completed booking reference"/></label>
    <label>Invitation type<select className="field" name="kind">
        <option value="invite">File in guest inbox</option><option value="link">Create private link</option>
    </select></label>
    <button className="primary" disabled={busy}>Create invitation</button>
    {feedback}
  </form>
}
const ratings=[['rating','Your rating'],['foodRating','Food'],['valueRating','Value'],['serviceRating','Service'],['ambienceRating','Ambience']];
export function Submission({id}:{id:string}){
  const [overall,setOverall]=useState(0),[draft,setDraft]=useState<Input|null>(null);
  const {save,busy,feedback}=useReview();
  function confirm(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    setDraft({id,action:'submit',reviewText:form.get('reviewText'),privacyRequested:form.has('private'),
      contactRequested:overall<=3&&form.get('contact')==='yes',
      ...Object.fromEntries(ratings.map(([key])=>[key,Number(form.get(key))]))});
  }
  return <>
    <form className={s.form} onSubmit={confirm}>
      <fieldset className={s.form} hidden={!!draft} disabled={!!draft}>
        <legend>Rate each part of your experience</legend>
        <div className={s.tiles}>
          {ratings.map(([key,label])=><label key={key}>{label}
            <select name={key} defaultValue="" required className="field" onChange={key==='rating'?e=>setOverall(Number(e.target.value)):undefined}>
              <option value="" disabled>Choose</option>{[5,4,3,2,1].map(n=><option value={n} key={n}>{n} ★</option>)}
            </select>
          </label>)}
        </div>
        <label>Your review<textarea name="reviewText" className="field" required rows={5} minLength={20} maxLength={2000}
          placeholder="Tell us what stood out about your Zingara experience."/></label>
        <div><label><span><input type="checkbox" name="private"/> Keep my review private</span></label></div>
        {overall>0&&overall<=3&&<label>Would you like a member of our team to contact you?
          <select name="contact" defaultValue="no" className="field"><option value="no">No</option><option value="yes">Yes</option></select>
        </label>}
        <button className="primary">Submit review</button>
      </fieldset>
    </form>
    {draft&&<div className={s.card} role="group" aria-labelledby="review-confirm-title">
      <h2 id="review-confirm-title">Submit these ratings?</h2>
      {ratings.map(([key,label])=><p key={key}>{key==='rating'?'Overall':label} · {String(draft[key])} / 5</p>)}
      <div className={s.actions}>
        <button className="secondary" disabled={busy} onClick={()=>setDraft(null)}>Edit Rating</button>
        <button className="primary" disabled={busy} onClick={()=>save(draft)}>Yes, Submit</button>
      </div>{feedback}
    </div>}
  </>
}
export function Moderate({id,revision,actions}:{id:string;revision:number;actions:string[][]}){
  const {save,busy,feedback}=useReview();
  return <div className={s.form}>
    <form className={s.form} onSubmit={e=>{
      e.preventDefault();
      const form=new FormData(e.currentTarget);
      void save({id,revision,action:form.get('action'),note:form.get('note')});
    }}>
      <label>Internal note<textarea className="field" name="note" maxLength={1000} rows={2}/></label>
      <div className={s.actions}>
        <select className="field" aria-label="Review action" required name="action" defaultValue="">
          <option value="" disabled>Choose action</option>
          {actions.map(([value,label])=><option value={value} key={value}>{label}</option>)}
        </select>
        <button className="secondary" disabled={busy}>Save action</button>
      </div>
    </form>
    <form className={s.form} onSubmit={e=>{
      e.preventDefault();
      const form=new FormData(e.currentTarget);
      void save({id,revision,action:'reply',message:form.get('message')});
    }}>
      <label>Reply to guest<textarea className="field" maxLength={4000} name="message" required rows={4}/></label>
      <button className="primary" disabled={busy}>File reply in guest inbox</button>
    </form>{feedback}
  </div>
}
export function Bulk(){
  const {save,busy,feedback}=useReview();
  return <form className={s.actions} id="bulk-publish" onSubmit={e=>{
    e.preventDefault();
    const items=new FormData(e.currentTarget).getAll('selected').map(value=>JSON.parse(String(value)));
    void save({action:'bulk',items});
  }}>
    <button className="secondary" disabled={busy}>Publish selected</button>{feedback}
  </form>
}
