'use client';
import {useState,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import type {reviewNoticeDesk} from '../../../lib/communications-review-notices';
import type {staffNotices} from '../../../lib/communications-staff';
import {Surface} from '../../settings/surface';
import {Users,Bell,CalendarClock,Mail} from 'lucide-react';
import {SettingsModule} from '../../settings/module';
import grid from '../../settings/settings.module.css';
import {venues} from '../../../lib/common';
import c from '../mail.module.css';
import s from '../../desk.module.css';

type Workflows=ReturnType<typeof reviewNoticeDesk>['settings'];
type Options=Pick<ReturnType<typeof staffNotices>,'subscriptions'|'routes'>&{workflows?:Workflows};
function label(topic:string){return topic==='review-alert'?'New Review Alerts':'Daily Review Summary'}
export function NoticeEditor({subscriptions,routes,workflows}:Options){
  const [error,setError]=useState(''),[saved,setSaved]=useState(''),[busy,setBusy]=useState(false);
  const router=useRouter();
  const [target,select]=useState('');
  const feedback=<>
    {saved&&<p role="status" className={s.ok}>{saved}</p>}
    {error==='reauth'?<a href="/login?reauth=1" target="_blank" rel="noopener" className={s.link}>Sign in again ↗</a>:
      error&&<p role="alert" className={s.error}>{error}</p>}
  </>;
  async function save(event:FormEvent<HTMLFormElement>,item:Options['routes'][number]|Options['subscriptions'][number]|Workflows[number]){
    event.preventDefault();
    if(busy)return;
    const data=new FormData(event.currentTarget);
    const changes='routes' in item?{action:'review-workflow',enabled:data.has('enabled'),routes:item.routes.map(route=>route.revision),
      ...(item.topic==='daily-review'?{time:data.get('time')}:{})}:'venue' in item?{action:'route',venue:item.venue,recipients:item.members.flatMap((member,index)=>{
      const copy=data.get('recipient'+index);
      return copy?[{copy,id:member.id,version:member.version}]:[];
    })}:{action:'subscription',enabled:!item.enabled};
    select('venue' in item?item.venue+item.topic:'routes' in item?item.topic:'');
    setError('');setSaved('');setBusy(true);
    try{
      const response=await fetch('/api/communications/staff',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...changes,topic:item.topic,revision:item.revision})});
      if(response.ok)setSaved(('label' in item?item.label:label(item.topic))+' saved.');
      else setError([401,403].includes(response.status)?'reauth':(await response.json()).error);
    }catch{setError('Check saved preferences before retrying.')}
    finally{router.refresh();setBusy(false)}
  }
  function dismiss(){select('');setError('');setSaved('')}
  return <>
    {(!!subscriptions.length||!!workflows?.length)&&<div className={c.noticeGroups}>
      {!!subscriptions.length&&<section className={c.noticeGroup}>
        <h2>My subscriptions</h2>
        <div className={grid.modules+' '+c.subscriptionGrid}>
          {subscriptions.map(item=><Surface icon={<Bell aria-hidden/>} title={item.label} key={item.topic}
            status={<form onSubmit={e=>save(e,item)}>
              <button role="switch" aria-label={item.label} aria-checked={item.enabled} className="secondary" disabled={busy}>{item.enabled?'On':'Off'}</button>
            </form>}>
            {workflows?'Copies require an active primary recipient.':item.enabled?'Subscribed to copies':'No personal copies'}
          </Surface>)}
        </div>
        {!target&&feedback}
      </section>}
      {!!workflows?.length&&<section className={c.noticeGroup}>
        <h2>Notification delivery</h2>
        <div className={grid.modules+' '+c.deliveryGrid}>
        {workflows.map(item=><SettingsModule key={item.topic} title={label(item.topic)}
          enabled={item.enabled} icon={item.topic==='daily-review'?CalendarClock:Mail}
          busy={busy} onDismiss={dismiss}
          summary={<>{item.topic==='daily-review'?item.time+' SAST':'On submission'}
            <br/>{item.routes.filter(row=>row.primary>0).length} of {item.routes.length} venues routed</>}>
          <form key={item.revision} className={s.form+' '+c.delivery} onSubmit={e=>save(e,item)}>
            <label><input type="checkbox" name="enabled" defaultChecked={item.enabled} disabled={busy}/>
              Enable {label(item.topic)}</label>
            {item.topic==='daily-review'&&<label>Summary time (SAST)
              <input type="time" className="field" required name="time" defaultValue={item.time} disabled={busy}/></label>}
            <section className={s.list} aria-label="Current recipients">
              {item.routes.map(row=><p className={s.row} key={row.venue}><b>{venues[row.venue]}</b><span>{row.primary} To · {row.copies} CC</span></p>)}
            </section>
            <p className={s.sub}>At least one venue needs an active primary recipient to enable delivery.</p>
            {target===item.topic&&feedback}
            <div className={grid.footer}><button className="primary" aria-label={'Save '+label(item.topic)} disabled={busy}>Save delivery</button></div>
          </form>
        </SettingsModule>)}
        </div>
      </section>}
    </div>}
    {!!routes.length&&<section className={c.noticeGroup}>
      <h2>Recipients</h2>
      <div className={grid.modules+' '+c.routing}>
      {routes.map(item=><SettingsModule key={item.venue+item.topic} title={item.label} context={venues[item.venue]}
        icon={Users} busy={busy} onDismiss={dismiss}
        summary={item.members.filter(m=>m.copy==='to').length+' To · '+item.members.filter(m=>m.copy==='cc').length+' CC'}>
        <form key={item.revision} className={s.form+' '+c.recipients} onSubmit={e=>save(e,item)}>
          <p className={s.sub}>Local staff inboxes only. Copies require an active primary recipient.</p>
          {!!item.unavailable&&<p>{item.unavailable} unavailable recipients will be removed on save.</p>}
          {item.members.map((person,index)=><label key={person.id}>{person.name}
            <select className="field" name={'recipient'+index} defaultValue={person.copy}>
              <option value="">Off</option><option value="to">To</option><option value="cc">CC</option>
            </select>
          </label>)}
          {target===item.venue+item.topic&&feedback}
          <div className={grid.footer}><button className="primary" disabled={busy}>Save recipients</button></div>
        </form>
      </SettingsModule>)}
      </div>
    </section>}
  </>
}
