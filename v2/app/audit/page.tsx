import {DateField} from '../picker';
import {FilterPanel} from '../filter-panel';
import {FilterChips} from '../filter-chips';
import {activityName} from './activity';
import {EventDetails} from './event';
import c from './events.module.css';
import r from '../reports/reports.module.css';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../lib/auth';
import {auditVenues} from '../../lib/staff';
import {auditLog,type EventFilters} from '../../lib/audit';
import {venues,money} from '../../lib/common';
import {Acknowledge} from './acknowledge';
import s from '../desk.module.css';
const when=(created:string)=>new Date(created.replace(' ','T')+'Z').toLocaleString('en-ZA',{
  timeZone:'Africa/Johannesburg',year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'
});
export default async function Audit({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const actor=await requireActor();
  if(!auditVenues(actor).length)redirect('/');
  const params=await searchParams,filters:EventFilters={};
  for(const key of ['actor','action','category','reference','from','to','venue','outcome','q','older'] as const){
    const value=params[key];
    if(typeof value==='string'&&value.trim())filters[key]=value.trim().slice(0,100);
  }
  const {rows,scope,older,platform}=auditLog(actor,filters);
  const search=new URLSearchParams(filters);search.delete('older');
  return <section className={s.wrap}>
    <div className={s.top}><h1>Audit Trail</h1><Link href="/audit" className={s.link} prefetch={false}>Clear filters</Link></div>
    <FilterPanel>
      <form className={s.form+' '+r.filters} key={search.toString()} action="/audit">
        <div className={s.tools}>
          <input className="field" name="q" type="search" aria-label="Search activity" placeholder="Search activity" defaultValue={filters.q}/>
          <select className="field" name="venue" aria-label="Venue" defaultValue={filters.venue}>
            <option value="">All permitted locations</option>{Object.entries(venues).filter(([k])=>scope.includes(k)).map(([k,v])=><option key={k} value={k}>{v}</option>)}
          </select>
          <select className="field" name="outcome" aria-label="Outcome" defaultValue={filters.outcome}>
            <option value="">All outcomes</option><option value="success">Success</option><option value="blocked">Blocked</option><option value="failed">Failed</option>
          </select>
          <button className="primary">Apply</button>
        </div>
        <details open={!!(filters.actor||filters.from||filters.to||filters.reference||filters.category||filters.action)}>
          <summary>More filters</summary>
          <div className={s.tools}>
            {(['actor','category','action','reference','from','to'] as const).map(key=><label key={key}>
              {key[0].toUpperCase()+key.slice(1)}{key==='from'||key==='to'?<DateField className="field" type="date" name={key} defaultValue={filters[key]}/>:<input className="field" name={key} defaultValue={filters[key]}/>}
            </label>)}
          </div>
        </details>
      </form>
    </FilterPanel>
    <FilterChips path="/audit" params={search} labels={{actor:'Actor',action:'Action',category:'Category',reference:'Reference',from:'From',to:'To',venue:'Venue',outcome:'Outcome',q:'Search'}} values={{venue:venues[filters.venue as keyof typeof venues]}}/>
    <div className={c.events}>
      {!rows.length&&<p className={s.row}>No matching activity.</p>}
      {!!rows.length&&<table aria-label="Audit events">
        <thead><tr>{['Activity','User','Date and time · SAST','Location','Outcome'].map(title=>
          <th key={title} scope="col">{title}</th>)}</tr></thead>
        <tbody>{rows.map(row=><tr key={row.id}>
          <td><EventDetails label={activityName(row.action)} id={row.id}>
            <dl>
              <dt>Event</dt><dd>#{row.id}</dd>
              <dt>Action</dt><dd><code>{row.action}</code></dd>
              <dt>Category</dt><dd>{row.category}</dd>
              <dt>Target</dt><dd>{row.target||'—'}</dd>
              <dt>User</dt><dd>{row.actor||'Unknown actor'}</dd>
              <dt>Location</dt><dd>{row.venue?venues[row.venue]:'Platform'}</dd>
              <dt>Recorded</dt><dd>{row.created} UTC</dd>
              <dt>Outcome</dt><dd>{row.outcome}</dd>
            </dl>
          {row.amount!==null&&<p>Payment <span className="money">{money(row.amount)}</span> · Fee <span className="money">{money(row.fee??0)}</span></p>}
          {row.beforeBalance!==null&&row.afterBalance!==null&&<p>Balance <span className="money">{money(row.beforeBalance)}</span> → <span className="money">{money(row.afterBalance)}</span></p>}
          {row.refund!==null&&<p>Refundable <span className="money">{money(row.refund)}</span> · Forfeited <span className="money">{money(row.forfeited??0)}</span></p>}
          </EventDetails></td>
          <td>{row.actor||'Unknown actor'}</td>
          <td><time title={row.created+' UTC'} dateTime={row.created.replace(' ','T')+'Z'}>{when(row.created)}</time></td>
          <td>{row.venue?venues[row.venue]:'Platform'}</td>
          <td><div className={c.result}><span className={s.pill} data-outcome={row.outcome}>{row.outcome}</span>
            {platform&&!!row.alert&&!row.ack&&<Acknowledge id={row.id}/>}
          </div>
          {row.ack&&<small>Acknowledged by {row.ack} · {when(row.acknowledged!)} SAST</small>}</td>
        </tr>)}</tbody>
      </table>}
    </div>
    <nav className={s.bar} aria-label="Activity pages">
      {filters.older&&<Link className="secondary" prefetch={false} href={'/audit?'+search}>Latest activity</Link>}
      {older&&<Link className="secondary" prefetch={false} href={'/audit?'+new URLSearchParams({...filters,older})}>Older activity</Link>}
    </nav>
  </section>;
}
