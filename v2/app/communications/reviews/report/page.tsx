import {CalendarDays,MapPin,Send,MessagesSquare} from 'lucide-react';
import {SettingsModule} from '../../../settings/module';
import grid from '../../../settings/settings.module.css';
import {DateField} from '../../../picker';
import c from '../../mail.module.css';
import r from '../../../reports/reports.module.css';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {showWording} from '../../../../lib/show-wording';
import {reviewCategories,reviewReportBasisLabel} from '@/lib/reviews/reviewRatingFilters';
import {reviewScoreLabel} from '@/lib/reviews/monthlyGuestReviewReport';
import {RequestError,todaySA} from '../../../../lib/access';
import {requireActor} from '../../../../lib/auth';
import {staffVenues,canStaff} from '../../../../lib/staff';
import {showDate,venues,type Venue} from '../../../../lib/common';
import {installCommunications} from '../../../../lib/communications';
import {monthlyReviews} from '../../../../lib/communications-report';
import s from '../../../desk.module.css';

const path='/communications/reviews/report';
const rate=(n:number|null)=>n===null?'Not available':(n*100).toFixed(1)+'%';
export default async function Report({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const user=await requireActor(),scope=staffVenues(user,'analytics:read');
  if(!scope.length)redirect('/');
  installCommunications();
  const query=new URLSearchParams(),params=await searchParams;
  for(const key of ['month','basis','venue','category','stars']){
    const values=params[key];
    if(typeof values==='string')query.set(key,values);
    else if(values)for(const v of values)query.append(key,v);
  }
  if(!query.has('month'))query.set('month',todaySA().slice(0,7));
  let result;
  try{result=monthlyReviews(user,query)}
  catch(error){
    if(error instanceof RequestError)return <div className={s.wrap}><p role="alert">{error.message}</p><Link href={path}>Clear filters</Link></div>;
    throw error;
  }
  const {report,analytics,reviews}=result;
  const pdf=new URLSearchParams(query);
  pdf.set('format','pdf');pdf.set('asOf',report.asOf);
  const detail=analytics.performance.filter(p=>p.reviewsReceived||p.responseRate!==null);
  const pages=Math.max(1,Math.ceil(reviews.length/10)),page=Math.min(pages,Math.max(1,Math.trunc(Number(params.page)||1)));
  const manage=canStaff(user,'communications:manage');
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Guest reviews</p><h1>Monthly report</h1></div>
      <div className={s.actions}><Link href={manage?'/communications/reviews':'/reports'} className="secondary">{manage?'Guest reviews':'Reports'}</Link>
        <a className="primary" href={'/api/communications/reviews?'+pdf} download>Download PDF</a>
      </div>
    </div>
    <form action={path} className={s.form+' '+r.filters}>
      <div className={s.tools}>
        <DateField type="month" name="month" aria-label="Review month" defaultValue={report.month} required className="field"/>
        <select name="venue" className="field" aria-label="Venue" defaultValue={report.venue}>
          <option value="all">All venues</option>{scope.map(v=><option value={v} key={v}>{venues[v as Venue]}</option>)}
        </select>
        <select name="basis" className="field" aria-label="Date basis" defaultValue={report.basis}>
          {(['performance','submission'] as const).map(key=><option value={key} key={key}>{showWording(reviewReportBasisLabel(key))}</option>)}
        </select>
        <select name="category" className="field" aria-label="Rating category" defaultValue={report.category}>
          {Object.entries(reviewCategories).map(([key,label])=><option value={key} key={key}>{label}</option>)}
        </select>
      </div>
      <div className={s.actions}>
        <div className={c.ratings}>
        {[5,4,3,2,1].map(n=><span className={c.stars} key={n}><input id={'star-'+n} type="checkbox" name="stars" value={n} defaultChecked={report.stars.includes(n)}/>
          <label htmlFor={'star-'+n}>{n} ★</label></span>)}
        </div>
        <button className="secondary">Apply filters</button><Link href={path}>Clear</Link>
      </div>
    </form>
    <h2>{report.monthLabel} · {showWording(reviewReportBasisLabel(report.basis))}</h2>
    <div className={s.tiles}>
      <div className={s.tile}><span>Reviews received</span><strong>{report.total}</strong></div>
      <div className={s.tile}><span>{reviewCategories[report.category]} average</span><strong>{reviewScoreLabel(report.average)}</strong></div>
      <div className={s.tile}><span>Response rate</span><strong>{rate(report.responseRate)}</strong>
        <small>{report.matchedResponses} / {report.invitedBookings} invited bookings</small></div>
    </div>
    <div className={s.grid}>
      <div className={s.card}><h2>Category ratings</h2>
        {report.categories.map(c=><p key={c.label}>{c.label} · {reviewScoreLabel(c.average)} · {c.count}</p>)}
      </div>
      <div className={s.card}><h2>Star ratings</h2>
        {report.distribution.map(r=><p key={r.rating}>{r.rating} ★ · {r.count} · {rate(r.percentage)}</p>)}
      </div>
      {(['positives','complaints'] as const).map(key=><div className={s.card} key={key}><h2>Recurring {key}</h2>
        {report[key].length?report[key].map(t=><p key={t.label}>{t.label} · {t.count} reviews</p>):<p>No theme repeated in at least two reviews.</p>}
      </div>)}
    </div>
    <div className={grid.modules}>
    <SettingsModule title="Show breakdown" symbol={<CalendarDays aria-hidden/>} summary={<b>{detail.length} shows</b>}>
      <div className={s.list}>
      {!detail.length&&<p className={s.row}>No reviews or invitations.</p>}
      {detail.map(row=><p className={s.row} key={row.id}>{showDate(row.date)} · {row.time} · {venues[row.venue]} · {row.reviewsReceived} reviews · {reviewScoreLabel(row.guestRating)} · {rate(row.responseRate)}</p>)}
      </div>
    </SettingsModule>
    <SettingsModule title="Venue comparison" symbol={<MapPin aria-hidden/>} summary={<b>{report.byVenue.filter(v=>scope.includes(v.venue)).length} venues</b>}>
      <div className={s.list}>
      {report.byVenue.filter(v=>scope.includes(v.venue)).map(row=><p className={s.row} key={row.venue}>{venues[row.venue]} · {row.total} reviews · {reviewScoreLabel(row.average)} · {rate(row.responseRate)}</p>)}
      </div>
    </SettingsModule>
    <SettingsModule title="Review invitation statistics" symbol={<Send aria-hidden/>} summary={<b>{analytics.funnel.invitationCreated} invitations filed</b>}>
      <div className={s.list}>
      <p className={s.row}>Attended {analytics.funnel.attended} · Automated invitations filed {analytics.funnel.invitationCreated} · Automated responses {analytics.kpis.automatedReviews} · Manual responses {analytics.kpis.manualReviews}</p>
      <p className={s.row}>Needs review {analytics.moderation.needsReview} · Published {analytics.moderation.published} · Not published {analytics.moderation.notPublished}</p>
      </div>
    </SettingsModule>
    <SettingsModule title="Recent feedback" key={page} symbol={<MessagesSquare aria-hidden/>} fragment="feedback" initialOpen={!!params.page}
      summary={<b>{reviews.filter(r=>r.rating<=3).length} low-rated reviews</b>}>
      <div className={s.list} id="feedback">
      <p className={s.row}>Low ratings · {reviews.filter(r=>r.rating<=3).length}</p>
      {reviews.slice((page-1)*10,page*10).map(r=><div key={r.id} className={s.row}>
        <p>{r.rating} ★ · {venues[r.venue]} · {showDate(r.performanceDate)}</p><p>{r.reviewText}</p>
      </div>)}
      {pages>1&&<div className={s.row}>
        {page>1&&<Link href={path+'?'+query+'&page='+(page-1)+'#feedback'}>Previous</Link>}
        <span>{page} of {pages}</span>
        {page<pages&&<Link href={path+'?'+query+'&page='+(page+1)+'#feedback'}>Next</Link>}
      </div>}
      </div>
    </SettingsModule>
    </div>
  </div>
}
