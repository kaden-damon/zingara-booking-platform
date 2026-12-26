import {ReportNav} from '../navigation';
import r from '../reports.module.css';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import type {TicketSalesSummary} from '@/lib/ticketSalesReport';
import {AuthError,requestAccess} from '../../../lib/auth';
import {RequestError} from '../../../lib/access';
import {money,venues} from '../../../lib/common';
import {canStaff} from '../../../lib/staff';
import {ticketSales} from '../../../lib/ticket-sales';
import {SalesFilters} from './filters';
import s from '../../desk.module.css';

const path='/reports/tickets';
const cash=(rands:number)=>money(Math.round(100*rands));
const columns=<><th>Bookings</th><th>Tickets</th><th>Booking value</th><th>Current paid</th><th>Outstanding</th></>;
function Totals({row}:{row:TicketSalesSummary}){
  return <><td>{row.bookings}</td><td>{row.ticketsSold}</td><td>{cash(row.bookingValue)}</td>
    <td>{cash(row.amountPaid)}</td><td>{cash(row.outstanding)}</td></>;
}

export default async function TicketSales({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const access=await requestAccess();
  if(!access)redirect('/login?next=/reports/tickets');
  let data:ReturnType<typeof ticketSales>;
  try{data=ticketSales(access,await searchParams)}
  catch(error){
    if(error instanceof AuthError)redirect('/');
    if(!(error instanceof RequestError))throw error;
    return <section className={s.wrap}><h1>Ticket Sales</h1><p role="alert">{error.message}</p>
      <Link className={s.link} href={path} prefetch={false}>Reset report</Link>
      <Link className={s.link} href="/reports" prefetch={false}>Reports</Link></section>;
  }
  const {report,ranges,permitted}=data;
  const {summary,filters,performances,excluded,pagination:{page,totalPages,pageSize,totalRows}}=report;
  const link=(n:number)=>path+'?'+new URLSearchParams({...filters,page:String(n),pageSize:String(pageSize)});
  const manage=canStaff(access.user,'bookings:manage');
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Reports</p><h1>Ticket Sales</h1></div>
    </div>
    <ReportNav/>
    <p className={s.sub}>Ticket entitlements on paid and deposit-paid bookings by sale date in SAST. Amounts reflect current payments and balances.</p>
    <SalesFilters key={link(page)} filters={filters} performances={performances} ranges={ranges} permitted={permitted} pageSize={pageSize}>
      <div className={s.tiles}>{[['Tickets sold',summary.ticketsSold],['Bookings',summary.bookings],
        ['Booking value',cash(summary.bookingValue)],['Current paid',cash(summary.amountPaid)],
        ['Outstanding',cash(summary.outstanding)]].map(([k,v])=>
          <div key={k} className={s.tile}><span>{k}</span><strong>{v}</strong></div>)}</div>
      {report.mixed.complimentary>0&&<p className={s.sub}>Tickets sold include {report.mixed.paid} Paid and {report.mixed.complimentary} COMP tickets from mixed bookings.</p>}
      <p className={s.sub}>Excluded in this sale range and venue scope · {excluded.complimentary} complimentary bookings, {excluded.inactiveLifecycle} inactive,
        {' '}{excluded.importedUnreliableSaleDate} imports without a reliable sale time and {report.unsupportedBuyouts} buyouts without ticket evidence.
        {' '}Imported counts use the recorded day. Unpaid bookings contribute no sold tickets.</p>
      {!totalRows?<p className={r.empty}>No matching bookings.</p>:<>
        {report.venues.length>1&&<div className={s.list+' '+s.tabular}><table aria-label="Venue comparison">
          <thead><tr><th>Venue</th>{columns}</tr></thead>
          <tbody>{report.venues.map(row=><tr key={row.venue}><td>{venues[row.venue]}</td><Totals row={row}/></tr>)}</tbody>
        </table></div>}
        <h2>Daily breakdown</h2>
        <div className={s.list+' '+s.tabular}><table aria-label="Daily breakdown">
          <thead><tr><th>Sale date</th>{columns}</tr></thead>
          <tbody>{report.daily.map(row=><tr key={row.date}><td>{row.date}</td><Totals row={row}/></tr>)}</tbody>
          <tfoot><tr><th>Total</th><Totals row={summary}/></tr></tfoot>
        </table></div>
        <h2>Booking detail</h2>
        <div className={s.list+' '+s.tabular}><table aria-label="Booking detail">
          <thead><tr><th>Sale date</th><th>Booking</th><th>Customer / Company</th><th>Venue</th><th>Type</th>
            <th>Payment</th><th>Tickets</th><th>Value</th><th>Paid</th><th>Outstanding</th><th>Performance</th></tr></thead>
          <tbody>{report.rows.map(row=><tr key={row.bookingReference}>
            <td>{row.saleDate}</td><td>{manage?<Link prefetch={false} className={s.link}
              href={'/bookings?'+new URLSearchParams({q:row.bookingReference,selected:row.bookingReference})}>{row.bookingReference}</Link>:row.bookingReference}</td>
            <td>{row.customerName}</td><td>{venues[row.venue]}</td><td>{row.bookingType}</td><td>{row.paymentStatus.replaceAll('_',' ')}</td>
            <td>{row.ticketEntitlements}{row.allocation&&<small>{row.allocation}</small>}</td><td>{cash(row.bookingValue)}</td><td>{cash(row.amountPaid)}</td><td>{cash(row.outstanding)}</td>
            <td>{row.performanceDate} · {row.performance}</td>
          </tr>)}</tbody>
        </table></div>
        <nav className={s.bar} aria-label="Ticket sales pages">
          {page>1&&<Link prefetch={false} className="secondary" href={link(page-1)}>Previous</Link>}
          <span>{totalRows} matching {totalRows===1?'booking':'bookings'} · Page {page} of {totalPages}</span>
          {page<totalPages&&<Link prefetch={false} className="secondary" href={link(page+1)}>Next</Link>}
        </nav>
      </>}
    </SalesFilters>
  </div>;
}
