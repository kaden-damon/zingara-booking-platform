'use client';

import {useState} from 'react';
import {Bell,History,CheckCheck} from 'lucide-react';
import {SettingsModule} from '../../settings/module';
import {Surface} from '../../settings/surface';
import grid from '../../settings/settings.module.css';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {venues} from '../../../lib/common';
import type {activityDesk} from '../../../lib/communications-activity';
import s from '../../desk.module.css';

type Activity=NonNullable<ReturnType<typeof activityDesk>>;
export function ActivityCentre({value}:{value:Activity}){
  const router=useRouter();
  const [origin,source]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function save(action:string,change:Record<string,unknown>){
    if(busy)return;
    source(action);setBusy(true);setError('');
    try{
      const response=await fetch('/api/communications/staff',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action,...change})});
      if(!response.ok)setError(response.status===401||response.status===403?'Sign in again.':(await response.json()).error);
    }catch{setError('Check your notifications before retrying.')}
    finally{router.refresh();setBusy(false)}
  }
  const feedback=error&&<p role="alert" className={s.error}>{error}</p>;
  return <section className={grid.modules} aria-label="Activity">
    <Surface title="Notifications" icon={<CheckCheck aria-hidden/>} status={<small>{value.unread} unread</small>}
      action={<button className="secondary" disabled={busy||!value.unread} onClick={()=>save('mark-all-read',{version:value.version})}>Mark all read</button>}>
      {origin==='mark-all-read'&&feedback}
    </Surface>
    <SettingsModule title="My notification preferences" icon={Bell} busy={busy} onDismiss={()=>setError('')}
      summary={<b>{value.preferences.filter(item=>item.enabled).length} of {value.preferences.length} enabled</b>}>
      {origin==='activity-preference'&&feedback}
      <div className={s.list}>
      {value.preferences.map(item=><div className={s.row} key={item.topic}>
        <b>{item.label}</b>
        <button className="secondary" role="switch" aria-label={item.label} aria-checked={item.enabled} disabled={busy}
          onClick={()=>save('activity-preference',{topic:item.topic,enabled:!item.enabled,revision:value.revision})}>
          {item.enabled?'On':'Off'}
        </button>
      </div>)}
      </div>
    </SettingsModule>
    <SettingsModule title="Recent activity" icon={History} busy={busy} onDismiss={()=>setError('')}
      summary={<b>{value.items.length} events</b>}>
      {origin==='mark-read'&&feedback}
      {!value.items.length&&<p>No activity.</p>}
      <div className={s.list}>
      {value.items.map(item=><div className={s.row} key={item.id}>
        <div>
          <b>{item.title}</b>
          <small>{venues[item.venue]} · {new Date(item.at).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'})} SAST</small>
          {item.link?<Link className={s.link} href={item.link} prefetch={false}>{item.message}</Link>:<p>{item.message}</p>}
        </div>
        {!item.read&&<button className="secondary" disabled={busy} onClick={()=>save('mark-read',{id:item.id})}>Mark read</button>}
      </div>)}
      </div>
    </SettingsModule>
  </section>
}
