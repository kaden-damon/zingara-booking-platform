import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../lib/auth';
import {mailbox,rules,schedulePreview,topics} from '../../lib/communications';
import type {GuestMessageKind} from '../../lib/guest-copy';
import {MessageAction} from './action';
import s from '../desk.module.css';

const stamp=(n:number)=>new Date(n).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'});
const labels={delivered:'Filed',failed:'Failed',suppressed:'Suppressed'};
function Message({text}:{text:string}){
  const origin='http://localhost:4270';
  return <div className={s.copy}>{text.split('\n').map((line,i)=>{
    const action=line.match(/^(.*?): (http:\/\/localhost:4270\/book\?[A-Za-z0-9_=&%-]+)$/);
    return <div key={i}>{action?<Link className={s.link} prefetch={false} href={action[2].slice(origin.length)}>{action[1]} ↗</Link>:line||<br/>}</div>
  })}</div>
}
export default async function Communications({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const user=await requireActor();
  const params=await searchParams;
  const personal=params.mine==='1';
  if(!personal&&user.role!=='owner')redirect('/');
  const get=(key:string)=>typeof params[key]==='string'?params[key].trim().slice(0,90):'';
  const filter={q:get('q'),state:personal?'':get('state'),topic:get('topic'),page:get('page'),id:get('id')};
  const {rows,count,pages,page,body,pending}=mailbox(user,filter,personal);
  const link=(p=page,id='')=>'/communications?'+new URLSearchParams({...filter,page:String(p),id,mine:personal?'1':'0'});
  const schedule=personal?null:schedulePreview(user);
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">{personal?'Guest booking':'Box Office'}</p><h1>{personal?'My messages':'Communications'}</h1></div>
      {personal?<Link href="/book?mine=1" className="secondary">My bookings</Link>:
        <MessageAction body={{action:'dispatch'}} label="Process queue"/>}</div>
    {!personal&&schedule&&<>
      <div className={s.tiles}><div className={s.tile}><span>Queued</span><strong>{pending}</strong></div>
        <div className={s.tile}><span>Reminders due</span><strong>{schedule.due}</strong></div>
        <div className={s.tile}><span>Next three calendar days</span><strong>{schedule.count} eligible</strong></div></div>
      <details className={s.list}><summary className={s.row}><b>Notification settings</b><span className={s.link}>Manage ⌄</span></summary>
        {rules().map(r=><div key={r.topic} className={s.row}><div><b>{r.label}</b><small>{r.enabled?'On':'Off'}
          {r.topic==='pre-show'?' · 24 hours before show start · 20-minute window':''}</small></div>
          <MessageAction label={(r.enabled?'Turn off ':'Turn on ')+r.label.toLowerCase()} body={{action:'configure',topic:r.topic,enabled:!r.enabled,revision:r.revision}}/></div>)}
      </details>
    </>}
    <form className={s.tools} action="/communications">
      {personal&&<input type="hidden" name="mine" value="1"/>}
      <input className="field" type="search" name="q" placeholder="Booking reference" aria-label="Booking reference" defaultValue={filter.q} maxLength={90}/>
      <select className="field" name="topic" defaultValue={filter.topic} aria-label="Notification type"><option value="">All types</option>
        {Object.entries(topics).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select>
      {!personal&&<select name="state" aria-label="Message status" defaultValue={filter.state} className="field"><option value="">All statuses</option>
        {Object.entries(labels).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select>}
      <button className="secondary">Search</button>
      <Link href={personal?'/communications?mine=1':'/communications'} className={s.link}>Clear</Link>
    </form>
    <div className={body?s.grid:undefined}><div className={s.list}>
      {!count&&<p className={s.row}>No messages found.</p>}
      {rows.map(r=>{
        const id=String(r.id),selected=id===filter.id;
        return <div key={id} className={s.row}><div>
          <Link prefetch={false} className={s.link} href={link(page,selected?'':id)+(!selected&&r.state==='delivered'?'#message':'')}>{String(r.ref)} · {topics[r.topic as GuestMessageKind]}</Link>
          <small>{stamp(Number(r.processed))} · {labels[r.state as keyof typeof labels]}{r.attendance&&r.topic==='pre-show'?' · '+String(r.attendance).split('.')[1]:''}</small>
          {r.reason?<p>{String(r.reason)}</p>:null}
        </div>
          {r.state==='failed'&&!personal?<MessageAction label="Retry" body={{action:'retry',id:r.id}}/>:null}
          {r.state==='delivered'&&<Link prefetch={false} href={link(page,selected?'':id)+(!selected&&r.state==='delivered'?'#message':'')} className="secondary">{selected?'Close':'Open'}</Link>}
        </div>})}
      {pages>1&&<div className={s.row}>{page>1&&<Link href={link(page-1)}>Previous</Link>}<span>{page} of {pages}</span>{page<pages&&<Link href={link(page+1)}>Next</Link>}</div>}
    </div>
    {body&&<article id="message" className={s.card}><h2>{body.subject}</h2>
      <p className={s.sub}>From {body.from.name} &lt;{body.from.address}&gt;<br/>To {body.to}</p>
      <Message text={body.message}/><Link href={link()} className="secondary">Close message</Link></article>}
    </div>
  </div>
}
