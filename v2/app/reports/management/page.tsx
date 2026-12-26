import Link from 'next/link';
import {redirect} from 'next/navigation';
import {RequestError} from '../../../lib/access';
import {AuthError,requestAccess} from '../../../lib/auth';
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
      </table></div>:<p>No matching records.</p>}</section>;
}

const currency=(n:number)=>money(Math.round(n*100));
const percent=(n:number)=>n.toFixed(1)+'%';

export default async function Management({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const access=await requestAccess();
  if(!access)redirect('/login?next=/reports/management');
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
      <Link className="secondary" prefetch={false} href="/reports">Reports</Link></div>
    <p className={s.sub}>Booking dates filter sales and receipts by their own dates in SAST. Performance dates filter all sections.</p>
    <Filters key={JSON.stringify([selected,activity])} selected={selected} options={options} permitted={permitted} activity={activity}>
      <section className={s.card}>
        <h2>Booking activity</h2>
        <p className={s.sub}>Includes cancelled and archived records. Select Imported legacy to include that source on its own.</p>
        <dl>{([['Bookings',c.bookings],['Guests',c.guests],['Confirmed',c.confirmed],['Cancelled',c.cancelled],
          ['Pending payment',c.pendingPayment],['Complimentary',c.complimentaryBookings],['Corporate',c.corporateBookings],
          ['Booking value',currency(c.bookingValue)],['Active value',currency(c.activeBookingValue)],
          ['Amount paid',currency(c.amountPaid)],['Outstanding',currency(c.outstanding)],
          ['Average booking',currency(c.averageBookingValue)],['Average party',c.averagePartySize.toFixed(1)]] as const)
          .map(([label,value])=><div className={s.row} key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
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
      <h2>Performance demand</h2>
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
      <Link className="secondary" prefetch={false} href={'/reports/forecast?'+new URLSearchParams(selected)}>Open performance forecast</Link>
    </Filters>
  </div>;
}
