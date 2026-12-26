import {FilterPanel} from '../../filter-panel';
import {ReportNav} from '../navigation';
import r from '../reports.module.css';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {bookingFailureReasonLabels} from '@/lib/bookingFailureRecovery';
import {RequestError} from '../../../lib/access';
import {AuthError,requestAccess} from '../../../lib/auth';
import {money,venues,zones,type Venue} from '../../../lib/common';
import {failureReport} from '../../../lib/failure-report';
import s from '../../desk.module.css';

const path='/reports/failures';
const title='Booking Failures & Recovery';
const cash=(rands:number)=>money(Math.round(100*rands));
const time=new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeStyle:'medium',timeZone:'Africa/Johannesburg'});
const sast=(at:string)=>time.format(new Date(at));

export default async function BookingFailures({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const access=await requestAccess();
  if(!access)redirect('/login?next='+path);
  let data:ReturnType<typeof failureReport>;
  try{
    data=failureReport(access.user,await searchParams);
    access.check();
  }catch(error){
    if(error instanceof AuthError)redirect('/');
    if(!(error instanceof RequestError))throw error;
    return <div className={s.wrap}><h1>{title}</h1><p role="alert">{error.message}</p>
      <Link className={s.link} href={path} prefetch={false}>Reset report</Link></div>;
  }
  const {report,filters,permitted}=data;
  const {summary,page,pageSize,rows}=report;
  const link=(index:number)=>path+'?'+new URLSearchParams({...filters,page:String(index)});
  return <div className={s.wrap}>
    <div className={s.top}>
      <div><p className="eyebrow">Reports</p><h1>{title}</h1></div>
    </div>
    <ReportNav/>
    <FilterPanel label="Report filters" summary={filters.from+' – '+filters.to}>
      <form className={s.form+' '+r.filters} key={link(page)} action={path} method="get">
        <div className={s.tools}>
          <label>From<input name="from" className="field" type="date" required defaultValue={filters.from}/></label>
          <label>To<input name="to" className="field" type="date" required defaultValue={filters.to}/></label>
          <label>Venue<select name="venue" className="field" defaultValue={filters.venue}>
            {permitted.length>1&&<option value="all">All venues</option>}
            {permitted.map(venue=><option key={venue} value={venue}>{venues[venue]}</option>)}
          </select></label>
          <label>Performance Date<input name="performanceDate" className="field" type="date" defaultValue={filters.performanceDate}/></label>
          <label>Seating Zone<select name="zone" className="field" defaultValue={filters.zone}>
            <option value="all">All zones</option>
            {Object.entries(zones).map(([key,name])=><option key={key} value={key}>{name}</option>)}
          </select></label>
          <label>Failure Reason<select name="reason" className="field" defaultValue={filters.reason}>
            <option value="all">All reasons</option>
            {Object.entries(bookingFailureReasonLabels).map(([key,name])=><option key={key} value={key}>{name}</option>)}
          </select></label>
        </div>
        <div className={s.actions}>
          <button type="submit" className="primary">Apply Filters</button>
          <Link className="secondary" href={path} prefetch={false}>Reset report</Link>
        </div>
      </form>
    </FilterPanel>
    <div className={s.tiles}>{[
      ['Failed Journeys',summary.failed_journeys],['Total Attempts',summary.total_attempts],
      ['Recovered',summary.recovered_journeys],['Abandoned',summary.abandoned_journeys],
      ['Unresolved',summary.unresolved_journeys],['Requested Guests',summary.requested_guests],
      ['Potential Value',cash(summary.potential_value)]
    ].map(([label,value])=><div className={s.tile} key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <p className={s.sub}>Dates and times use SAST. Each journey contributes its highest guest count and highest saved quote in the period.
      Potential value is an estimate. Actual revenue and confirmed losses require separate evidence.</p>
    {!rows.length?<p className={r.empty}>No tracked failures match these filters.</p>:
      <div className={s.list+' '+s.tabular}><table aria-label="Booking failures">
        <thead><tr>{['Last Failure','Venue / Performance','Zone','Reason','Attempts','Guests','Potential','Outcome','Booking']
          .map(heading=><th key={heading}>{heading}</th>)}</tr></thead>
        <tbody>{rows.map((row,index)=><tr key={index}>
          <td>{sast(row.lastFailedAt)}
            <details className={r.attempts}><summary>View attempts</summary>
              {row.failedAttempts>row.timeline.length&&<p>Showing the latest {row.timeline.length} attempts.</p>}
              {row.timeline.map((entry,n)=><p className={s.sub} key={n}>
                {sast(entry.at)} · {bookingFailureReasonLabels[entry.failureReason]} ({entry.statusCode}) · {entry.performanceDate}
                {' · '}{entry.seatingZone??'Zone unavailable'} · {entry.requestedGuests||'—'} guests · {entry.hasQuote?cash(entry.quotedValue):'—'}
              </p>)}
            </details>
          </td>
          <td>{venues[row.venue as Venue]}<br/>{row.performanceDate}</td><td>{row.seatingZone??'—'}</td>
          <td>{bookingFailureReasonLabels[row.latestFailureReason]}</td><td>{row.failedAttempts}</td><td>{row.requestedGuests||'—'}</td>
          <td>{row.hasQuote?cash(row.potentialValue):'—'}</td><td><span className={s.pill}>{row.outcome}</span></td>
          <td>{row.successfulBookingReference??'—'}{row.paymentStatus&&<><br/><small>
            {row.paymentStatus.replaceAll('_',' ')} · {cash(row.amountPaid)}</small></>}</td>
        </tr>)}</tbody>
      </table></div>}
    <nav className={s.bar} aria-label="Booking failure pages">
      {page>0&&<Link className="secondary" href={link(page-1)} prefetch={false}>Previous</Link>}
      <span>Page {page+1}</span>
      {(page+1)*pageSize<summary.failed_journeys&&<Link className="secondary" href={link(page+1)} prefetch={false}>Next</Link>}
    </nav>
  </div>;
}
