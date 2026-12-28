import {EditorAction} from '../../settings/editor';
import {Info} from 'lucide-react';
import r from '../reports.module.css';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {RequestError} from '../../../lib/access';
import {AuthError,requestAccess,signInPath} from '../../../lib/auth';
import {dailyAnalytics} from '../../../lib/daily-analytics';
import {money} from '../../../lib/common';
import {Filters} from './filters';
import s from '../../desk.module.css';

const cash=(value:number)=>money(Math.round(value*100));
function Totals({rows}:{rows:[string,string|number][]}){
  return <div className={s.tiles}>{rows.map(([label,value])=><div key={label} className={s.tile}>
    <span>{label}</span><strong>{value}</strong></div>)}</div>;
}

export default async function Daily({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const access=await requestAccess();
  if(!access)redirect(await signInPath());
  let data:Awaited<ReturnType<typeof dailyAnalytics>>;
  try{data=await dailyAnalytics(access,await searchParams)}
  catch(error){
    if(error instanceof AuthError){
      if(error.message==='Sign in again to continue.')redirect(await signInPath(true));
      redirect('/');
    }
    if(!(error instanceof RequestError))throw error;
    return <section className={s.wrap}><h1>Daily Analytics</h1><p role="alert">{error.message}</p>
      <Link className={s.link} href="/reports/daily" prefetch={false}>Reset report</Link>
      <Link className={s.link} href="/reports" prefetch={false}>Reports</Link></section>;
  }
  const {report,...filters}=data;
  const {summary,payments,operations,excluded,strongestPerformance:show,strongestSeating:seating}=report;
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Reports</p><h1>Daily Analytics</h1></div>
    </div>
    <p className={s.sub}>Public online bookings created on a completed SAST day. Isolated records only. Imported history is excluded.</p>
    <Filters key={report.filename} {...filters}>
      <h2>Day {report.dayNumber} · Online bookings</h2>
      {!summary.totalBookings&&<p className={r.empty}>No qualifying bookings for this day.</p>}
      <Totals rows={[[ 'Bookings',summary.totalBookings],['Guests',summary.guests],['Gross value',cash(summary.grossValue)],
        ['Applied by cutoff',cash(payments.successfulApplied)],['Confirmed',summary.confirmed],['Pending payment',summary.pending],
        ['Cancelled',summary.cancelled],['Outstanding',cash(summary.outstanding)]]}/>
      {show&&seating&&<div className={s.tiles}>
        <div className={s.tile}><span>Highest value show</span><strong>{show.performanceDate} · {show.performanceTime}</strong>
          <span>{show.location} · {cash(show.grossValue)}</span></div>
        <div className={s.tile}><span>Highest value seating</span><strong>{seating.zone}</strong>
          <span>{seating.pax} guests · {cash(seating.grossValue)}</span></div>
      </div>}
      <h2>Payments on these bookings</h2>
      <Totals rows={[[ 'Successful',payments.successfulPayments],['Deposits',payments.depositPayments],
        ['Full payments',payments.fullPayments],['Pending attempts',payments.pendingAttempts],['Transaction fees',cash(payments.transactionFees)],
        ['Checkout gross',cash(payments.providerGross)]]}/>
      <p className={s.sub}>{payments.paymentsReceivedOnReportDate} receipts across all local bookings that day.
        {' '}{payments.olderBookingPaymentsReceived} on older bookings ({cash(payments.olderBookingPaymentsReceivedValue)}).</p>
      <EditorAction title="Coverage and exclusions" compact icon={<Info size={15} aria-hidden/>}>
        <p>{operations.tickets} ticket records · {operations.queued} local queue entries. Wallet registrations and external delivery are unavailable.</p>
        <p>{excluded.checkoutResidues} archived checkouts · {excluded.synthetic} test entries · {excluded.otherActivity} other bookings excluded.</p>
        <p>Each local checkout creates a customer record. EFT uses the recorded receipt day. No live settlement or refund data is included.</p>
      </EditorAction>
    </Filters>
  </div>;
}
