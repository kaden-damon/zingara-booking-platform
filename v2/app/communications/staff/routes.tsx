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
    select('venue' in item?item.venue+item.topic:'');
    setError('');setSaved('');setBusy(true);
    try{
      const response=await fetch('/api/communications/staff',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...changes,topic:item.topic,revision:item.revision})});
      if(response.ok)setSaved(('label' in item?item.label:label(item.topic))+' saved.');
      else setError([401,403].includes(response.status)?'reauth':(await response.json()).error);
    }catch{setError('Check saved preferences before retrying.')}
    finally{router.refresh();setBusy(false)}
  }
  return <>
    {!!subscriptions.length&&<>
      <div className={s.bar}><h2>My subscriptions</h2><small className={s.sub}>Copies require a configured route and an active primary recipient.</small></div>
      <div className={grid.modules+' '+c.routing}>
      {subscriptions.map(item=><Surface icon={<Bell aria-hidden/>} title={item.label} key={item.topic}
        status={<form onSubmit={e=>save(e,item)}>
          <button role="switch" aria-label={item.label} aria-checked={item.enabled} className="secondary" disabled={busy}>{item.enabled?'On':'Off'}</button>
        </form>}/>)}
      </div>
    </>}
    {!!workflows?.length&&<>
      <div className={s.bar}><h2>Review delivery</h2><small className={s.sub}>Choose recipients below before enabling a notification.</small></div>
      <div className={grid.modules}>
      {workflows.map(item=><Surface key={item.topic+item.revision} title={label(item.topic)}
        icon={item.topic==='daily-review'?<CalendarClock aria-hidden/>:<Mail aria-hidden/>}
        status={<span data-enabled={item.enabled}>{item.enabled?'On':'Off'}</span>}>
        <form className={s.form} onSubmit={e=>save(e,item)}>
        <div>
          <label className={s.actions}><input type="checkbox" name="enabled" defaultChecked={item.enabled} disabled={busy}/>
            Enable {label(item.topic)}</label>
          {item.routes.map(row=><p key={row.venue}>{venues[row.venue]} · {row.primary} To · {row.copies} CC</p>)}
        </div>
        {item.topic==='daily-review'&&<label>Summary time (SAST)
          <input type="time" className="field" required name="time" defaultValue={item.time} disabled={busy}/></label>}
        <button className="secondary" disabled={busy}>Save {label(item.topic)}</button>
        </form>
      </Surface>)}
      </div>
    </>}
    {!target&&feedback}
    {!!routes.length&&<>
      <div className={s.bar}><h2>Recipient settings</h2><small className={s.sub}>Local staff inboxes only</small></div>
      <div className={grid.modules+' '+c.routing}>
      {routes.map(item=><SettingsModule key={item.venue+item.topic} title={item.label} context={venues[item.venue]}
        icon={Users} busy={busy} onDismiss={()=>{select('');setError('');setSaved('')}}
        summary={item.members.filter(m=>m.copy==='to').length+' To · '+item.members.filter(m=>m.copy==='cc').length+' CC'}>
        <form key={item.revision} className={s.form+' '+c.recipients} onSubmit={e=>save(e,item)}>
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
    </>}
  </>
}
