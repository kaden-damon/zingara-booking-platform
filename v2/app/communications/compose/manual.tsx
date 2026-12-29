'use client';
import {useRouter} from 'next/navigation';
import {useState,type FormEvent} from 'react';
import {FileText} from 'lucide-react';
import {EditorAction} from '../../settings/editor';
import {ShowField} from '../../picker';
import {venues,showDate,type Venue} from '../../../lib/common';
import type {composeOptions} from '../../../lib/communications-compose';
import s from '../../desk.module.css';

type Props=Pick<ReturnType<typeof composeOptions>,'templates'|'edits'|'variables'|'shows'|'venues'>;
type Sample={subject:string;message:string;active:number;guests:number;sample?:string;sender?:string;notice:string};

function TemplateForm({templates,edits,variables,shows,venues:scope}:Props){
  const [venue,setVenue]=useState<Venue>(scope[0]),[id,setId]=useState(templates[0].id);
  const [revision,choose]=useState<number|null>(null);
  const original=templates.find(t=>t.id===id)!;
  const automatic=['show-reminder','post-show-review'].includes(original.trigger);
  const versions=edits.filter(t=>t.venue===venue&&t.template===id);
  const latest=versions[0]?.revision??0;
  const selected=versions.find(t=>t.revision===(revision??latest))??original;
  const [sample,setSample]=useState<Sample|null>(null),[busy,setBusy]=useState(false);
  const [error,setError]=useState(''),[saved,setSaved]=useState(false);
  const router=useRouter();
  function clear(){setError('');setSample(null);setSaved(false)}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const save=(event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='save';
    const data=new FormData(event.currentTarget);
    clear();setBusy(true);
    try{
      const response=await fetch('/api/communications/compose',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:save?'manual-template':'audience-template',template:id,venue,revision:latest,
          channel:data.get('channel')??original.channel,show:Number(data.get('show')),subject:data.get('subject'),message:data.get('message')})});
      if([401,403].includes(response.status)){setError('reauth');return}
      const result=await response.json();
      if(!response.ok){setError(result.error);return}
      if(save){setSaved(true);choose(null);router.refresh()}else setSample(result);
    }catch{setError('Check the saved version before retrying.')}
    finally{setBusy(false)}
  }
  return <form className={s.form} aria-busy={busy} onSubmit={submit} onChange={clear}>
    <label>Venue<select className="field" value={venue} disabled={busy} onChange={e=>{setVenue(e.target.value as Venue);choose(null)}}>
      {scope.map(v=><option key={v} value={v}>{venues[v]}</option>)}
    </select></label>
    <label>Message template<select className="field" value={id} disabled={busy} onChange={e=>{setId(e.target.value);choose(null)}}>
      {templates.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
    </select></label>
    {versions.length>0&&<label>Version<select className="field" disabled={busy} value={revision??latest} onChange={e=>choose(Number(e.target.value))}>
      {versions.map(v=><option key={v.revision} value={v.revision}>v{v.revision}</option>)}<option value="0">Original</option>
    </select></label>}
    <p className={s.sub}>{automatic?'Scheduled copy is managed separately. Preview the audience and current wording below.':
      'Manual versions stay separate from automatic messages. Bulk delivery is off.'}</p>
    <div className={s.form} key={venue+id+(revision??latest)}>
      <label>Channel<select className="field" name="channel" disabled={busy||automatic} defaultValue={selected.channel}>
        <option value="email">Email</option><option value="push">Push</option><option value="sms">SMS</option>
      </select></label>
      <label>Subject<input className="field" name="subject" maxLength={180} required readOnly={automatic||busy} defaultValue={selected.subject}/></label>
      <label>{automatic?'Fallback wording':'Message'}<textarea className="field" name="message" rows={5} maxLength={4000}
        readOnly={automatic||busy} required defaultValue={selected.body}/></label>
      {!automatic&&<details><summary>Message fields</summary><p className={s.sub}>{variables.map(key=>'{{'+key+'}}').join(' · ')}</p></details>}
    </div>
    <label>Show<ShowField key={venue} name="show" className="field" defaultValue="" required disabled={busy} onChange={clear}>
      <option value="">Choose a show</option>
      {shows.filter(show=>show.venue===venue).map(show=><option key={show.id} value={show.id} data-day={show.date}>{showDate(show.date)} · {show.time}</option>)}
    </ShowField></label>
    <div className={s.actions}>
      <button className="secondary" value="preview" disabled={busy}>Preview audience</button>
      {!automatic&&<button className="primary" formNoValidate value="save" disabled={busy}>Save version</button>}
    </div>
    {error==='reauth'?<a href="/login?reauth=1" target="_blank" rel="noopener" className={s.link}>Sign in again ↗</a>:
      error&&<p className={s.error} role="alert">{error}</p>}
    {saved&&<p role="status" className={s.ok}>Version saved</p>}
    {sample&&<article className={s.card} role="status">
      <h2>{sample.active} active bookings · {sample.guests} guests</h2>
      {sample.sample&&<small>{sample.sample}</small>}
      {sample.sender&&<p className={s.sub}>From {sample.sender}</p>}
      <b>{sample.subject}</b><p className={s.copy}>{sample.message}</p><small>{sample.notice}</small>
    </article>}
  </form>
}
export function ShowTemplates(props:Props){
  return <EditorAction title="Show templates" icon={<FileText size={15} aria-hidden/>} compact>
    <TemplateForm {...props}/>
  </EditorAction>;
}
