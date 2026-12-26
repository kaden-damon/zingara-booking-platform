import Link from 'next/link';
import {issueNotifications,issueOutcomes} from '../../lib/communications-issues';
import {venues,type Actor} from '../../lib/common';
import {canStaff} from '../../lib/staff';
import s from '../desk.module.css';

const path='/communications?issues=1';
export function IssueInbox({user,params}:{user:Actor;params:Record<string,string|string[]|undefined>}){
  const read=(field:string)=>typeof params[field]==='string'?params[field]:'';
  const history=issueNotifications(user,{q:read('q'),venue:read('venue'),outcome:read('outcome'),page:read('page')});
  const {filters,page,more,notices}=history;
  const pageLink=(n:number)=>path+'&'+new URLSearchParams({...filters,page:String(n)});
  return <div className={s.wrap}>
    <div className={s.top}>
      <div><p className="eyebrow">Communications</p><h1>Issue resolutions</h1></div>
      <div className={s.actions}>
        <Link className="secondary" href={canStaff(user,'communications:manage')?'/communications':'/communications?mine=1'}>Messages</Link>
        <Link className="secondary" href="/issues">Staff issues</Link>
      </div>
    </div>
    <form className={s.tools} action="/communications" key={pageLink(page)}>
      <input name="issues" value="1" type="hidden"/>
      <input className="field" name="q" type="search" aria-label="Search resolutions" maxLength={100} placeholder="Reference or title" defaultValue={filters.q}/>
      <select name="venue" aria-label="Issue venue" defaultValue={filters.venue} className="field">
        <option value="">All venues</option>
        {history.venues.map(key=><option key={key} value={key}>{venues[key]}</option>)}
      </select>
      <select name="outcome" aria-label="Delivery outcome" defaultValue={filters.outcome} className="field">
        <option value="">All outcomes</option>
        {Object.entries(issueOutcomes).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
      <button className="secondary">Search</button>
      <Link className={s.link} href={path}>Clear</Link>
    </form>
    <section className={s.list}>
      {!notices.length&&<p className={s.row}>No matching resolution notices.</p>}
      {notices.map(notice=><div className={s.row} key={notice.issue}>
        <details>
          <summary><b>{notice.subject}</b> · {issueOutcomes[notice.outcome]}</summary>
          <p>{notice.summary}</p>
          <small>{venues[notice.venue]} · {new Date(notice.at).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})} SAST</small>
          <small>To {notice.recipient}{notice.cc?' · CC '+notice.cc:''}{notice.elapsed?' · '+notice.elapsed:''}</small>
          {notice.message&&<p className={s.copy}>{notice.message}</p>}
        </details>
        <Link prefetch={false} className="secondary" href={'/issues?id='+encodeURIComponent(notice.issue)+'#report'}>Open issue</Link>
      </div>)}
      {(page>1||more)&&<div className={s.row}>
        {page>1&&<Link className={s.link} href={pageLink(page-1)}>Previous</Link>}
        <span>Page {page}</span>
        {more&&<Link className={s.link} href={pageLink(page+1)}>Next</Link>}
      </div>}
    </section>
  </div>
}
