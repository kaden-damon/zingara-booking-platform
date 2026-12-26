import {privateMessageLink} from '../../lib/guest-copy';
import {operationalAccess} from '../../lib/communications-operational';
import {IssueInbox} from './issue-inbox';
import {noticeScope} from '../../lib/communications-staff';
import {venues,showDate} from '../../lib/common';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../lib/auth';
import {mailbox,schedulePreview,topics,type MessageKind} from '../../lib/communications';
import {canStaff,staffAuthority} from '../../lib/staff';
import {MessageAction,ScheduleCheck} from './action';
import s from '../desk.module.css';

const stamp=(n:number)=>new Date(n).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'});
const labels={delivered:'Filed',failed:'Failed',suppressed:'Suppressed'};
function Message({text,kind}:{text:string;kind:string}){
  const origin='http://localhost:4270';
  return <div className={s.copy}>{text.split('\n').map((line,i)=>{
    const link=privateMessageLink(kind,line);
    if(link)return kind==='balance-link'?<a className={s.link} key={i} href={link.href}>{link.label}</a>:
      <Link key={i} className={s.link} prefetch={false} href={link.href}>{link.label} ↗</Link>;
    const action=kind!=='review-reply'&&kind!=='custom-message'&&line.match(/^(.*?): (http:\/\/localhost:4270\/book\?[A-Za-z0-9_=&%-]+)$/);
    return <div key={i}>{action?<Link className={s.link} prefetch={false} href={action[2].slice(origin.length)}>{action[1]} ↗</Link>:line||<br/>}</div>
  })}</div>
}
export default async function Communications({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const user=await requireActor();
  const params=await searchParams;
  const staff=!!staffAuthority(user)?.venues.length;
  if(params.issues==='1'){
    if(!staff)redirect('/');
    return <IssueInbox user={user} params={params}/>;
  }
  const personal=params.mine==='1';
  const manager=!personal&&user.role==='owner';
  if(!personal&&!canStaff(user,'communications:manage'))redirect('/');
  const get=(key:string)=>typeof params[key]==='string'?params[key].trim().slice(0,90):'';
  const filter={q:get('q'),search:get('search'),show:get('show'),state:personal?'':get('state'),topic:get('topic'),page:get('page'),id:get('id')};
  const {rows,count,pages,page,body,shows,pending}=mailbox(user,filter,personal);
  const link=(p=page,id='')=>'/communications?'+new URLSearchParams({...filter,page:String(p),id,mine:personal?'1':'0'});
  const schedule=manager?schedulePreview(user):null;
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">{personal?'Guest booking':'Box Office'}</p><h1>{personal?'My messages':'Communications'}</h1></div>
      <div className={s.actions}>{personal?<><Link href="/book?mine=1" className="secondary">My bookings</Link>
        <Link href="/communications/reviews/guest" className="secondary">My reviews</Link></>:
        <Link href="/communications/reviews" className="secondary">Guest reviews</Link>}
        {staff&&<Link href="/communications?issues=1" className="secondary">Issue resolutions</Link>}
        {!personal&&operationalAccess(user)&&<Link href="/communications/operations" className="secondary">Operational notices</Link>}
        {!personal&&!!noticeScope(user).length&&<Link href="/communications/staff" className="secondary">Staff emails</Link>}
        {!personal&&<Link href="/communications/compose" className="secondary">Guest messages</Link>}
        {!personal&&canStaff(user,'bookings:manage')&&<Link href="/communications/daily" className="secondary">Daily Booking Review</Link>}
        {manager&&<MessageAction body={{action:'dispatch'}} label="Process queue"/>}</div></div>
    {!personal&&schedule&&<>
      <div className={s.tiles}><div className={s.tile}><span>Queued</span><strong>{pending}</strong></div>
        <div className={s.tile}><span>Reminders due</span><strong>{schedule.due}</strong></div>
        <div className={s.tile}><span>Next three calendar days</span><strong>{schedule.count} eligible</strong></div>
        <div className={s.tile}><span>Review invitations due</span><strong>{schedule.reviews}</strong></div></div>
      <ScheduleCheck key={schedule.config.filter(r=>r.timingOffsetDays).map(r=>r.revision).join('-')}/>
      <details className={s.list}><summary className={s.row}><b>Notification settings</b><span className={s.link}>Manage ⌄</span></summary>
        {schedule.config.filter(r=>!r.topic.startsWith('secret-')).map(r=><div key={r.topic} className={s.row}><div><b>{r.label}</b><small>{r.enabled?'On':'Off'}
          {r.topic==='pre-show'?' · 24 hours before show start · 20-minute window':r.topic==='post-show-review'?' · '+r.timingOffsetDays! * 24+' hours after show start · 24-hour window':r.topic==='daily-waitlist'?' · 08:00–09:00 SAST':''}</small></div>
          <MessageAction key={r.topic==='post-show-review'?r.revision:r.topic} review={r.topic==='post-show-review'?{days:r.timingOffsetDays!,enabled:r.enabled}:undefined}
            label={(r.enabled?'Turn off ':'Turn on ')+r.label.toLowerCase()} body={{action:'configure',topic:r.topic,enabled:!r.enabled,revision:r.revision}}/></div>)}
      </details>
    </>}
    <form className={s.tools} action="/communications">
      {personal&&<input type="hidden" name="mine" value="1"/>}
      <input className="field" type="search" name="q" placeholder="Booking reference" aria-label="Booking reference" defaultValue={filter.q} maxLength={90}/>
      <input className="field" type="search" name="search" placeholder="Subject or message" aria-label="Message search" defaultValue={filter.search} maxLength={90}/>
      <select className="field" name="show" defaultValue={filter.show} aria-label="Performance">
        <option value="">All performances</option>
        {shows.map(show=><option key={show.id} value={show.id}>{showDate(show.date)} · {venues[show.venue]} · {show.time}</option>)}
      </select>
      <select className="field" name="topic" defaultValue={filter.topic} aria-label="Notification type"><option value="">All types</option>
        {Object.entries(topics).filter(([key])=>key!=='daily-waitlist'&&(!personal||!key.endsWith('-staff'))).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select>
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
          <Link prefetch={false} className={s.link} href={link(page,selected?'':id)+(!selected&&r.state==='delivered'?'#message':'')}>{String(r.ref)} · {topics[r.topic as MessageKind]}</Link>
          <small>{stamp(Number(r.processed))} · {labels[r.state as keyof typeof labels]}{r.attendance&&r.topic==='pre-show'?' · '+String(r.attendance).split('.')[1]:''}</small>
          {r.subject?<small>{String(r.subject)}</small>:null}
          {r.reason?<p>{String(r.reason)}</p>:null}
        </div>
          {r.state==='failed'&&manager?<MessageAction label="Retry" body={{action:'retry',id:r.id}}/>:null}
          {r.state==='delivered'&&<Link prefetch={false} href={link(page,selected?'':id)+(!selected&&r.state==='delivered'?'#message':'')} className="secondary">{selected?'Close':'Open'}</Link>}
        </div>})}
      {pages>1&&<div className={s.row}>{page>1&&<Link href={link(page-1)}>Previous</Link>}<span>{page} of {pages}</span>{page<pages&&<Link href={link(page+1)}>Next</Link>}</div>}
    </div>
    {body&&<article id="message" className={s.card}><h2>{body.subject}</h2>
      <p className={s.sub}>From {body.from.name} &lt;{body.from.address}&gt;<br/>To {body.to}</p>
      <Message text={body.message} kind={String(rows.find(row=>String(row.id)===filter.id)?.topic)}/><Link href={link()} className="secondary">Close message</Link></article>}
    </div>
  </div>
}
