'use client';
import {useState,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import type {staffNotices} from '../../../lib/communications-staff';
import {venues} from '../../../lib/common';
import s from '../../desk.module.css';

type Options=Pick<ReturnType<typeof staffNotices>,'subscriptions'|'routes'>;
export function NoticeEditor({subscriptions,routes}:Options){
  const [error,setError]=useState(''),[saved,setSaved]=useState(''),[busy,setBusy]=useState(false);
  const router=useRouter();
  async function save(event:FormEvent<HTMLFormElement>,item:Options['routes'][number]|Options['subscriptions'][number]){
    event.preventDefault();
    if(busy)return;
    const data=new FormData(event.currentTarget);
    const changes='venue' in item?{action:'route',venue:item.venue,recipients:item.members.flatMap((member,index)=>{
      const copy=data.get('recipient'+index);
      return copy?[{copy,id:member.id,version:member.version}]:[];
    })}:{action:'subscription',enabled:!item.enabled};
    setError('');setSaved('');setBusy(true);
    try{
      const response=await fetch('/api/communications/staff',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...changes,topic:item.topic,revision:item.revision})});
      if(response.ok)setSaved(item.label+' saved.');
      else setError([401,403].includes(response.status)?'reauth':(await response.json()).error);
    }catch{setError('Check saved preferences before retrying.')}
    finally{router.refresh();setBusy(false)}
  }
  return <>
    <section className={s.list}>
      <div className={s.row}><div><h2>My subscriptions</h2><small>Copies require a configured route and an active primary recipient.</small></div></div>
      {subscriptions.map(item=><form className={s.row} key={item.topic} onSubmit={e=>save(e,item)}>
        <b>{item.label}</b>
        <button role="switch" aria-label={item.label} aria-checked={item.enabled} className="secondary" disabled={busy}>{item.enabled?'On':'Off'}</button>
      </form>)}
    </section>
    {saved&&<p role="status" className={s.ok}>{saved}</p>}
    {error==='reauth'?<a href="/login?reauth=1" target="_blank" rel="noopener" className={s.link}>Sign in again ↗</a>:
      error&&<p role="alert" className={s.error}>{error}</p>}
    {!!routes.length&&<section className={s.list}>
      <div className={s.row}><h2>Recipient settings</h2><small>Local staff inboxes only</small></div>
      {routes.map(item=><details key={item.venue+item.topic+item.revision} className={s.row}>
        <summary>{item.label} · {venues[item.venue]} · {item.members.filter(m=>m.copy).length} selected</summary>
        <form className={s.form} onSubmit={e=>save(e,item)}>
          {!!item.unavailable&&<p>{item.unavailable} unavailable recipients will be removed on save.</p>}
          {item.members.map((person,index)=><label key={person.id}>{person.name}
            <select className="field" name={'recipient'+index} defaultValue={person.copy}>
              <option value="">Off</option><option value="to">To</option><option value="cc">CC</option>
            </select>
          </label>)}
          <button className="secondary" disabled={busy}>Save recipients</button>
        </form>
      </details>)}
    </section>}
  </>
}
