'use client';

import {useState} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {venues} from '../../../lib/common';
import type {activityDesk} from '../../../lib/communications-activity';
import s from '../../desk.module.css';

type Activity=NonNullable<ReturnType<typeof activityDesk>>;
export function ActivityCentre({value}:{value:Activity}){
  const router=useRouter();
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function save(action:string,change:Record<string,unknown>){
    if(busy)return;
    setBusy(true);setError('');
    try{
      const response=await fetch('/api/communications/staff',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action,...change})});
      if(!response.ok)setError(response.status===401||response.status===403?'Sign in again.':(await response.json()).error);
    }catch{setError('Check your notifications before retrying.')}
    finally{router.refresh();setBusy(false)}
  }
  return <section className={s.list} aria-label="Activity">
    <div className={s.row}>
      <h2>Notifications · {value.unread} unread</h2>
      <button className="secondary" disabled={busy||!value.unread} onClick={()=>save('mark-all-read',{version:value.version})}>Mark all read</button>
    </div>
    <details className={s.row}>
      <summary>My notification preferences</summary>
      {value.preferences.map(item=><div className={s.row} key={item.topic}>
        <b>{item.label}</b>
        <button className="secondary" role="switch" aria-label={item.label} aria-checked={item.enabled} disabled={busy}
          onClick={()=>save('activity-preference',{topic:item.topic,enabled:!item.enabled,revision:value.revision})}>
          {item.enabled?'On':'Off'}
        </button>
      </div>)}
    </details>
    {error&&<p role="alert" className={s.error}>{error}</p>}
    {!value.items.length&&<p className={s.row}>No activity.</p>}
    <details className={s.row}>
      <summary>Recent activity · {value.items.length}</summary>
      {value.items.map(item=><div className={s.row} key={item.id}>
        <div>
          <b>{item.title}</b>
          <small>{venues[item.venue]} · {new Date(item.at).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'})} SAST</small>
          {item.link?<Link className={s.link} href={item.link} prefetch={false}>{item.message}</Link>:<p>{item.message}</p>}
        </div>
        {!item.read&&<button className="secondary" disabled={busy} onClick={()=>save('mark-read',{id:item.id})}>Mark read</button>}
      </div>)}
    </details>
  </section>
}
