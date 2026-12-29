import r from '../reports.module.css';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {RequestError} from '../../../lib/access';
import {AuthError,requestAccess,signInPath} from '../../../lib/auth';
import {managementAnalytics} from '../../../lib/management-analytics';
import {money,venues} from '../../../lib/common';
import {Filters} from '../forecast/filters';
import s from '../../desk.module.css';

type Cell=string|number;
function Results({title,labels,rows}:{title:string;labels:string[];rows:Cell[][]}){
  return <section className={s.card}><h2>{title}</h2>
    {rows.length?<div className={s.list+' '+s.tabular} role="region" aria-label={title} tabIndex={0}>
      <table aria-label={title}><thead><tr>{labels.map(label=><th key={label}>{label}</th>)}</tr></thead>
        <tbody>{rows.map((cells,i)=><tr key={i}>{cells.map((cell,j)=><td key={j}>{cell}</td>)}</tr>)}</tbody>
      </table></div>:<p className={r.empty}>No matching records.</p>}</section>;
}

const currency=(n:number)=>money(Math.round(n*100));
const percent=(n:number)=>n.toFixed(1)+'%';

function Conversion({data}:{data:ReturnType<typeof managementAnalytics>['conversion']}){
  const title='Website & Booking Conversion';
  const {report}=data;
  if(!report)return <section className={s.card}><h2>{title}</h2><p>{data.error}</p></section>;
  const {totals:t,holdAbandonment:rate,denominator,daily}=report;
  const conversion=(n:number|null)=>n===null?'Unavailable':n.toFixed(2)+'%';
  return <section className={s.card}>
    <h2>{title}</h2>
    <p className={s.sub}>{report.from} – {report.to} SAST · Public online bookings only. Excludes test profiles and imports.</p>
    <dl className={r.metrics}>{([['Completed online bookings',t.completed_bookings],['Guests booked',t.completed_guests],
      ['Online booking value',currency(t.completed_booking_value)],['Other incomplete',t.active_incomplete_bookings],
      ['Abandoned holds',t.abandoned_holds],['Hold abandonment',rate===null?'Not available':
        rate.toFixed(2)+'% · '+t.abandoned_holds+' / '+denominator]] as const)
      .map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <p className={s.sub}>Completed includes deposits and full payments, even after cancellation. Hold abandonment compares expired unpaid holds with all recorded online bookings.</p>
    {report.trafficScope==='fictional-qa'?
      <details><summary>Anonymous booking activity · Fictional QA only</summary>
        <p className={s.sub}>Consented events retained for up to 31 days. Only measured sessions and eligible checkouts in this period count towards conversion.</p>
        <p>Session starts by device · {report.devices?.map(d=>d.label+' '+d.value).join(' · ')}</p>
        {report.sources&&<p>Traffic sources · {report.sources.map(d=>d.label+' '+d.value).join(' · ')}</p>}
        {t.payment_started!==null&&<>
          <p>Payment starts · {t.payment_started} · Completed {t.payment_completed} · {conversion(report.paymentCompletion)}</p>
          <p>Bookings per visitor · {conversion(report.visitorConversion)} · Per session · {conversion(report.sessionConversion)}</p>
        </>}
        {report.campaigns&&<Results title="Tagged campaigns" labels={['Anonymous code','Sessions','Payment starts','Completed']}
          rows={report.campaigns.map(c=>[c.tag,c.sessions,c.starts,c.completed])}/>}
        <Results title="Recorded booking events" labels={['Period','Visitors','Session starts','Views','Journey starts','Show selections','Seating selections','Validated details']}
          rows={[['Total',t.visitors??'—',t.sessions??'—',t.site_views??'—',t.recorded_journey_starts??'—',t.performance_selected??'—',t.seating_selected??'—',t.guest_details_reached??'—'],
            ...daily.filter(d=>d.visitors!==null).map(d=>[d.report_date,d.visitors??'—',d.sessions??'—',d.site_views??'—',
              d.recorded_journey_starts??'—',d.performance_selected??'—',d.seating_selected??'—',d.guest_details_reached??'—'])]}/>
      </details>:<p className={s.sub}>Visitor and session data are unavailable for this period.</p>}
    {t.payment_started===null&&<p className={s.sub}>Payment-start and visitor conversion are unavailable.</p>}
    <details><summary>Daily online bookings</summary>
      <Results title="Online bookings by day" labels={['Date','Completed','Guests','Booking value','Other incomplete','Abandoned holds']}
        rows={daily.map(d=>[d.report_date,d.completed_bookings,d.completed_guests,currency(d.completed_booking_value),
          d.active_incomplete_bookings,d.abandoned_holds])}/>
    </details>
  </section>;
}

export default async function Management({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const access=await requestAccess();
  if(!access)redirect(await signInPath());
  let report:ReturnType<typeof managementAnalytics>;
  try{report=managementAnalytics(access,await searchParams)}
  catch(error){
    if(error instanceof AuthError)redirect('/');
    if(!(error instanceof RequestError))throw error;
    return <section className={s.wrap}><h1>Management Analytics</h1><p role="alert">{error.message}</p>
      <Link className={s.link} href="/reports/management" prefetch={false}>Reset report</Link></section>;
  }
  const {core:c,payments:p,selected,activity,permitted,options,leadTime,highlights:h}=report;
  const sources={public:'Public online',corporate:'Corporate',staff:'Staff / Manual',imported:'Imported legacy'};
  const matching=report.performanceDemand.filter(row=>row.bookings>0);
  const peak=h.strongestPerformance;
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Reports</p><h1>Management Analytics</h1></div>
    </div>
    <p className={s.sub}>Booking dates filter sales and receipts by their own dates in SAST. Website conversion uses booking dates and venue only.</p>
    <Filters key={JSON.stringify([selected,activity])} selected={selected} options={options} permitted={permitted} activity={activity}>
      <section className={s.card}>
        <h2>Booking activity</h2>
        <p className={s.sub}>Includes cancelled and archived records. Select Imported legacy to include that source on its own.</p>
        <dl className={r.metrics}>{([['Bookings',c.bookings],['Guests',c.guests],['Confirmed',c.confirmed],['Cancelled',c.cancelled],
          ['Pending payment',c.pendingPayment],['Complimentary',c.complimentaryBookings],['Corporate',c.corporateBookings],
          ['Booking value',currency(c.bookingValue)],['Active value',currency(c.activeBookingValue)],
          ['Amount paid',currency(c.amountPaid)],['Outstanding',currency(c.outstanding)],
          ['Average booking',currency(c.averageBookingValue)],['Average party',c.averagePartySize.toFixed(1)]] as const)
          .map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {report.snapshot>0&&<p className={s.sub}>{report.snapshot} bookings from the snapshot have no verified receipt dates.</p>}
      </section>
      <Results title="Receipts" labels={['Payment','Count','Value']} rows={[
        ['Deposits',p.deposits,currency(p.depositValue)],['Full payments',p.fullPayments,currency(p.fullPaymentValue)],
        ['All successful',p.successfulPaymentCount,currency(p.successfullyPaid)]]}/>
      <p className={s.sub}>Verified local receipts only · Average {currency(p.averageSuccessfulPayment)} · Fees {currency(p.transactionFees)} · Provider gross {currency(p.providerGross)}</p>
      <section className={s.card}><h2>Customers</h2>
        <p>Dated profiles · {c.newCustomers} new · {c.returningCustomers} returning · {c.completeContactCustomers} with full name, email and mobile</p>
        {report.unknown>0&&<p className={s.sub}>{report.unknown} bookings have no dated profile in this scope.</p>}
      </section>
      <Conversion data={report.conversion}/>
      <h2>Show demand</h2>
      <p className={s.sub}>Includes historical demand. Archived bookings are excluded. Seating groups use the primary section.</p>
      {matching.length>0&&peak&&<p>Most guests · {peak.date} · {peak.showTime} · {venues[peak.venue]} · {peak.guests} guests</p>}
      <Results title="Booking sources" labels={['Source','Bookings','Guests','Value','Paid','Outstanding']}
        rows={report.sourceAnalysis.map(r=>[sources[r.source],r.bookings,r.guests,currency(r.bookingValue),currency(r.amountPaid),currency(r.outstanding)])}/>
      <Results title="Seating demand" labels={['Section','Bookings','Guests','Share','Value','Average party']}
        rows={report.seatingDemand.map(r=>[r.zone,r.bookings,r.guests,percent(r.demandShare*100),currency(r.bookingValue),r.averagePartySize.toFixed(1)])}/>
      <Results title="Days of the week" labels={['Day','Shows','Bookings','Guests','Value','Average occupancy']}
        rows={[...report.dayOfWeek.map(r=>[r.day,r.performances,r.bookings,r.guests,currency(r.bookingValue),percent(r.averageOccupancy)]),
          ...report.midweekVsWeekend.map(r=>[r.definition,r.performances,r.bookings,r.guests,currency(r.bookingValue),percent(r.averageOccupancy)])]}/>
      <Results title="Monthly demand" labels={['Month','Shows','Bookings','Guests','Value','Average occupancy','Inventory']}
        rows={report.performanceMonths.map(r=>[r.month,r.performances,r.bookings,r.guests,currency(r.bookingValue),percent(r.averageOccupancy),r.inventoryState])}/>
      <Results title="Booking lead time" labels={['Days ahead','Bookings']} rows={leadTime.buckets.map(r=>[r.label,r.bookings])}/>
      {leadTime.includedBookings>0&&<p className={s.sub}>{leadTime.includedBookings} bookings · Average {leadTime.averageDaysAhead.toFixed(1)} days · Median {leadTime.medianDaysAhead} days</p>}
      <Link className="secondary" prefetch={false} href={'/reports/forecast?'+new URLSearchParams(selected)}>Open show forecast</Link>
    </Filters>
  </div>;
}
