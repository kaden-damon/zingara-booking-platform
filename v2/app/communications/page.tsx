import {Detail,DetailPanel} from '../bookings/detail';
import {venueCopy} from '../../lib/show-wording';
import {Pagination} from '../pagination';
import {ShowField} from '../picker';
import {FilterPanel} from '../filter-panel';
import {Inbox,Settings2} from 'lucide-react';
import {FilterChips} from '../filter-chips';
import c from './mail.module.css';
import {privateMessageLink} from '../../lib/guest-copy';
import {IssueInbox} from './issue-inbox';
import {venues,showDate} from '../../lib/common';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../lib/auth';
import {mailbox,schedulePreview,topics,type MessageKind} from '../../lib/communications';
import {canStaff,staffAuthority} from '../../lib/staff';
import grid from '../settings/settings.module.css';
import {MessageAction,ScheduleCheck,NotificationRules} from './action';
import s from '../desk.module.css';

const stamp=(n:number)=>new Date(n).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'});
const labels={delivered:'Filed',failed:'Failed',suppressed:'Suppressed'};
function Message({text,kind}:{text:string;kind:string}){
  const origin='http://localhost:4270';
  return <div className={s.copy}>{text.split('\n').map((line,i)=>{
    const link=privateMessageLink(kind,line);
    if(link)return kind==='balance-link'?<a className={s.link} key={i} href={link.href}>{link.label}</a>:
      <Link key={i} className={s.link} prefetch={false} href={link.href}>{link.label} ↗</Link>;
    const plain=['booking-feedback-reply','review-reply','custom-message'].includes(kind);
    const action=!plain&&line.match(/^(.*?): (http:\/\/localhost:4270\/book\?[A-Za-z0-9_=&%-]+)$/);
    return <div key={i}>{action?<Link className={s.link} prefetch={false} href={action[2].slice(origin.length)}>{action[1]} ↗</Link>:plain?line||<br/>:venueCopy(line)||<br/>}</div>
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
  if(manager&&params.preferences==='1'){
    const schedule=schedulePreview(user);
    const config=schedule.config.filter(r=>!r.topic.startsWith('secret-'));
    const internal=(r:typeof config[number])=>r.topic.endsWith('-staff')||r.topic==='daily-waitlist';
    return <section className={s.wrap}>
      <div className={s.top}><h1>Notification settings</h1>
        <Link href="/communications" className="secondary">Communication history</Link></div>
      <div className={grid.modules}>
        <NotificationRules rules={config.filter(r=>!internal(r))}/>
        <NotificationRules rules={config.filter(internal)} staff/>
        <ScheduleCheck reminders={schedule.due} reviews={schedule.reviews}
          key={config.filter(r=>r.timingOffsetDays).map(r=>r.revision).join('-')}/>
      </div>
    </section>;
  }
  const get=(key:string)=>typeof params[key]==='string'?params[key].trim().slice(0,90):'';
  const filter={q:get('q'),search:get('search'),show:get('show'),state:personal?'':get('state'),topic:get('topic'),page:get('page'),id:get('id')};
  const {rows,count,pages,page,body,shows,pending}=mailbox(user,filter,personal);
  const link=(p=page,id='')=>'/communications?'+new URLSearchParams({...filter,page:String(p),id,mine:personal?'1':'0'});
  const allowedTopics=Object.entries(topics).filter(([key])=>key!=='daily-waitlist'&&(!personal||!key.endsWith('-staff')));
  const show=shows.find(option=>String(option.id)===filter.show);
  const schedule=manager?schedulePreview(user):null;
  const kind=String(rows.find(row=>String(row.id)===filter.id)?.topic);
  const message=body&&<>
    <p className={s.sub}>From {venueCopy(body.from.name)} &lt;{body.from.address}&gt;<br/>To {body.to}
      {'replyTo' in body&&typeof body.replyTo==='string'&&<><br/>Reply to {body.replyTo}</>}</p>
    <div className={c.content}><Message text={body.message} kind={kind}/></div>
  </>;
  return <div className={s.wrap}>
    <div className={s.top}><div>{!personal&&<p className="eyebrow">Box Office</p>}<h1>{personal?'My messages':'Communications'}</h1></div>
      {manager&&<div className={s.actions}>
        <Link href="/communications?preferences=1" className="secondary"><Settings2 size={15} aria-hidden/>Notification settings</Link>
        <MessageAction body={{action:'dispatch'}} label="Process queue"/>
      </div>}
      {personal&&staff&&<Link href="/communications?issues=1" className={s.link}>Issue resolutions</Link>}
    </div>
    {!personal&&schedule&&<>
      <div className={s.tiles}><div className={s.tile}><span>Queued</span><strong>{pending}</strong></div>
        <div className={s.tile}><span>Reminders due</span><strong>{schedule.due}</strong></div>
        <div className={s.tile}><span>Next three calendar days</span><strong>{schedule.count} eligible</strong></div>
        <div className={s.tile}><span>Review invitations due</span><strong>{schedule.reviews}</strong></div></div>
    </>}
    {!personal&&<div className={c.head}><h2>Communication history</h2><span>{count.toLocaleString('en-ZA')} {count===1?'message':'messages'}</span></div>}
    <FilterPanel>
      <form className={c.tools} action="/communications" key={link(1)}>
        {personal&&<input type="hidden" name="mine" value="1"/>}
        <input className="field" type="search" name="q" placeholder="Booking reference" aria-label="Booking reference" defaultValue={filter.q} maxLength={90}/>
        <input className="field" type="search" name="search" placeholder={personal?'Search inbox':'Subject or message'} aria-label="Message search" defaultValue={filter.search} maxLength={90}/>
        <ShowField className="field" name="show" defaultValue={filter.show} aria-label="Show">
          <option value="">All shows</option>
          {shows.map(show=><option data-day={show.date} key={show.id} value={show.id}>{showDate(show.date)} · {venues[show.venue]} · {show.time}</option>)}
        </ShowField>
        <select className="field" name="topic" defaultValue={filter.topic} aria-label="Notification type"><option value="">All types</option>
          {allowedTopics.map(([key,name])=><option key={key} value={key}>{name}</option>)}</select>
        {!personal&&<select name="state" aria-label="Message status" defaultValue={filter.state} className="field"><option value="">All statuses</option>
          {Object.entries(labels).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select>}
        <button className="secondary">Search</button>
        <Link href={personal?'/communications?mine=1':'/communications'} className={s.link}>Clear</Link>
      </form>
    </FilterPanel>
    <FilterChips path="/communications" params={new URLSearchParams({...filter,page:'',id:'',...(personal?{mine:'1'}:{})})}
      labels={{q:'Reference',search:'Search',show:'Show',topic:'Type',state:'Status'}}
      values={{show:show?showDate(show.date)+' · '+show.time:undefined,topic:allowedTopics.find(([key])=>key===filter.topic)?.[1],state:labels[filter.state as keyof typeof labels]}}/>
    <div className={body&&!personal?s.grid+' '+c.split+' '+c.mailbox:c.mailbox}><div className={s.list}>
      {personal&&<div className={c.inboxHead}><Inbox size={16} aria-hidden/><h2>Inbox</h2><span>{count.toLocaleString('en-ZA')} {count===1?'message':'messages'}</span></div>}
      {!count&&<p className={c.empty}><Inbox size={24} aria-hidden/>No messages found.</p>}
      {rows.map(r=>{
        const id=String(r.id),selected=id===filter.id&&!!body;
        return <div key={id} id={'delivery-'+id} tabIndex={-1} className={s.row+' '+c.entry} data-selected={selected}><div>
          {personal?<div className={c.messageSummary}>
            <b id={'subject-'+id}>{String(r.subject||topics[r.topic as MessageKind])}</b>
            <time>{stamp(Number(r.processed))}</time>
            <small>{String(r.ref)} · {topics[r.topic as MessageKind]}{r.attendance&&r.topic==='pre-show'?' · '+String(r.attendance).split('.')[1]:''}</small>
            <small data-state={String(r.state)}>{labels[r.state as keyof typeof labels]}</small>
          </div>:<>
          <b id={'subject-'+id}>{String(r.ref)} · {topics[r.topic as MessageKind]}</b>
          <small>{stamp(Number(r.processed))} · <span data-state={String(r.state)}>{labels[r.state as keyof typeof labels]}</span>{r.attendance&&r.topic==='pre-show'?' · '+String(r.attendance).split('.')[1]:''}</small>
          {r.subject?<small>{String(r.subject)}</small>:null}</>}
          {r.reason?<p>{String(r.reason)}</p>:null}
        </div>
          {r.state==='failed'&&manager?<MessageAction label="Retry" body={{action:'retry',id:r.id}}/>:null}
          {r.state==='delivered'&&<Link scroll={!personal} prefetch={false} aria-describedby={'subject-'+id}
            href={selected?link()+'#delivery-'+id:link(page,id)+'#message'} className="secondary">{selected?'Close':'Open'}</Link>}
        </div>})}
      <Pagination label="Message pages" page={page} pages={pages} total={count} href={n=>link(n)}/>
    </div>
    {body&&(personal?
      <Detail id="message" label="Message" back={link()} heading={<h2>{body.subject}</h2>}>
        <DetailPanel name="Message"><div className={c.letter}>{message}</div></DetailPanel>
      </Detail>:
      <article id="message" className={s.card} tabIndex={-1}><h2>{body.subject}</h2>
        {message}<Link href={link()+'#delivery-'+filter.id} className="secondary">Close message</Link>
      </article>)}
    </div>
  </div>
}
