import {SettingsModule} from '../settings/module';
import grid from '../settings/settings.module.css';
import {Surface} from '../settings/surface';
import {IssuePanel} from './action';
import {Plus,Bell,MessagesSquare,ChevronRight} from 'lucide-react';
import c from './issues.module.css';
import Link from 'next/link';
import {notFound,redirect} from 'next/navigation';
import {getStaffIssuePriorityLabel,getStaffIssueStatusLabel,staffIssueStatuses,getStaffIssueCategoryLabel} from '@/lib/staffIssues';
import {requireActor} from '../../lib/auth';
import {staffAuthority} from '../../lib/staff';
import {issueDesk} from '../../lib/issues';
import {RequestError} from '../../lib/access';
import {venues,type Venue} from '../../lib/common';
import {IssueAction} from './action';
import {IssueAttachment} from './media';
import s from '../desk.module.css';

const stamp=(date:string)=>new Date(date).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'});
export default async function Issues({searchParams}:{searchParams:Promise<Record<string,string|undefined>>}){
  const user=await requireActor();
  if(!staffAuthority(user)?.venues.length)redirect('/');
  const query=await searchParams;
  let desk;
  try{desk=issueDesk(user,query)}catch(error){if(error instanceof RequestError)notFound();throw error}
  const {item,manager,history,evidence,subscription,notice}=desk;
  const mine=query.mine==='1'?'1':'';
  const url=(page:number,id='')=>'/issues?'+new URLSearchParams({page:String(page),venue:desk.venue,status:desk.status,mine,...id&&{id}});
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Operations</p><h1>Staff issues</h1></div>
    </div>
    <div className={grid.modules}>
      <SettingsModule title="Report an issue" key={item?.id??'new'} fragment={!item?'report':undefined} symbol={<Plus aria-hidden/>}
        summary={<><b>New report</b><span>Set priority and attach evidence</span></>}>
        <section className={c.workspace} id="report"><IssueAction venues={desk.venues}/></section>
      </SettingsModule>
      <SettingsModule title="Notifications" symbol={<Bell aria-hidden/>} enabled={subscription.enabled}
        summary={<><b>My issues</b><span>Resolution updates</span></>}>
        <IssueAction key={'subscription'+subscription.revision} subscription={subscription} venues={desk.venues}/>
      </SettingsModule>
      <Surface title="Issue resolutions" icon={<MessagesSquare aria-hidden/>}
        action={<Link href="/communications?issues=1" className={s.link}>View messages <ChevronRight size={14} aria-hidden/></Link>}/>
    </div>
    <form className={s.tools} method="get">
      <select className="field" aria-label="Venue filter" name="venue" defaultValue={desk.venue}>
        <option value="">All venues</option>{desk.venues.map(v=><option key={v} value={v}>{venues[v as Venue]}</option>)}
      </select>
      <select className="field" aria-label="Status filter" name="status" defaultValue={desk.status}>
        <option value="">All statuses</option>{staffIssueStatuses.map(v=><option key={v.value} value={v.value}>{v.label}</option>)}
      </select>
      {manager&&<label><input type="checkbox" name="mine" value="1" defaultChecked={!!mine}/> My reports</label>}
      <button className="secondary">Filter</button>
    </form>
    <section className={c.queue}>
      <div className={s.list}><div className={s.row}><h2>Reports</h2></div>
      {!desk.items.length&&<p className={s.row}>No matching issues.</p>}
      {desk.items.map(r=><Link href={url(desk.page,String(r.id))+'#report'} aria-current={String(r.id)===item?.id?'true':undefined} key={String(r.id)} className={s.row} prefetch={false}>
        <div><strong>{String(r.title)}</strong><small>{String(r.reference)} · {venues[r.venue as Venue]} · {getStaffIssuePriorityLabel(String(r.priority))}</small></div><span className={s.pill}>{getStaffIssueStatusLabel(String(r.status))}</span>
      </Link>)}
      </div>
      {(desk.page>1||desk.more)&&<nav className={s.bar} aria-label="Issue pages">{desk.page>1&&<Link href={url(desk.page-1)}>Previous</Link>}<span>Page {desk.page}</span>{desk.more&&<Link href={url(desk.page+1)}>Next</Link>}</nav>}
    </section>
    {item&&<IssuePanel title={item.title} back={url(desk.page)}>
      <section className={c.workspace} id="report">
        <small>{item.reference} · {getStaffIssueCategoryLabel(item.category)} · {venues[item.venue as Venue]} · {getStaffIssueStatusLabel(item.status)}</small>
        <p className={s.copy}>{item.description}</p>
        <small>Logged by {item.reporter} · {stamp(item.created)}</small>
        {item.scheduledAt&&<p>Scheduled for {item.scheduledAt.replace('T',' ')} SAST</p>}
        {item.elapsed&&<p>{item.elapsed} · Verified by {item.verifiedBy}</p>}
        {item.status==='completed'&&<p>{item.resolutionNotes}</p>}
        {evidence.map(file=><IssueAttachment key={file.id} id={item.id} file={file}/>)}
        {notice&&<details className={s.copy}><summary>Resolution notice · {String(notice.outcome)}</summary>
          <small>{stamp(String(notice.at))} · {String(notice.recipient)}{notice.cc?' · CC '+String(notice.cc):''}</small>
          <p>{String(notice.subject)}</p><p>{String(notice.message)}</p>
        </details>}
        <IssueAction key={item.id+':'+item.revision+':'+evidence.length} item={item} manager={manager} venues={desk.venues}/>
        <h3>History</h3><div className={s.list}>{history.map((row,i)=><div className={s.row} key={i}><div>{getStaffIssueStatusLabel(row.status)}<small>{stamp(row.at)} · {row.actor}</small></div></div>)}</div>
      </section>
    </IssuePanel>}
  </div>;
}
