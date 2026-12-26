import Link from 'next/link';
import {notFound,redirect} from 'next/navigation';
import {getStaffIssuePriorityLabel,getStaffIssueStatusLabel,staffIssueStatuses,getStaffIssueCategoryLabel} from '@/lib/staffIssues';
import {requireActor} from '../../lib/auth';
import {staffAuthority} from '../../lib/staff';
import {issueDesk} from '../../lib/issues';
import {RequestError} from '../../lib/access';
import {venues,type Venue} from '../../lib/common';
import {IssueAction} from './action';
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
      <Link href="/issues" className="primary">Report an issue</Link></div>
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
    <div className={s.grid}><section className={s.card}><h2>Reports</h2>
      {!desk.items.length&&<p className={s.sub}>No matching issues.</p>}
      {desk.items.map(r=><Link href={url(desk.page,String(r.id))} key={String(r.id)} className={s.row} prefetch={false}>
        <div><strong>{String(r.title)}</strong><small>{String(r.reference)} · {venues[r.venue as Venue]} · {getStaffIssuePriorityLabel(String(r.priority))} · {getStaffIssueStatusLabel(String(r.status))}</small></div>
      </Link>)}
      <div className={s.actions}>{desk.page>1&&<Link href={url(desk.page-1)}>Previous</Link>}{desk.more&&<Link href={url(desk.page+1)}>Next</Link>}</div>
      <IssueAction key={'subscription'+subscription.revision} subscription={subscription} venues={desk.venues}/>
    </section>
    <section className={s.card} id="report">
      {item?<><h2>{item.title}</h2>
        <small>{item.reference} · {getStaffIssueCategoryLabel(item.category)} · {venues[item.venue as Venue]} · {getStaffIssueStatusLabel(item.status)}</small>
        <p className={s.copy}>{item.description}</p>
        <small>Logged by {item.reporter} · {stamp(item.created)}</small>
        {item.scheduledAt&&<p>Scheduled for {item.scheduledAt.replace('T',' ')} SAST</p>}
        {item.elapsed&&<p>{item.elapsed} · Verified by {item.verifiedBy}</p>}
        {item.status==='completed'&&<p>{item.resolutionNotes}</p>}
        {evidence.map((id,i)=><a className={s.link} key={id} href={'/api/admin/issues?id='+item.id+'&image='+id}>Download image {i+1}</a>)}
        {notice&&<details className={s.copy}><summary>Resolution notice · {String(notice.outcome)}</summary>
          <small>{stamp(String(notice.at))} · {String(notice.recipient)}{notice.cc?' · CC '+String(notice.cc):''}</small>
          <p>{String(notice.subject)}</p><p>{String(notice.message)}</p>
        </details>}
        <IssueAction key={item.id+':'+item.revision+':'+evidence.length} item={item} manager={manager} venues={desk.venues}/>
        <h2>History</h2>{history.map((row,i)=><div className={s.row} key={i}><div>{getStaffIssueStatusLabel(row.status)}<small>{stamp(row.at)} · {row.actor}</small></div></div>)}
      </>:<><h2>New issue</h2><IssueAction venues={desk.venues}/></>}
    </section></div>
  </div>;
}
