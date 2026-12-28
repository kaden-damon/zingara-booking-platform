import {ShowField,DateField} from '../../picker';
import {FilterPanel} from '../../filter-panel';
import {FilterChips} from '../../filter-chips';
import r from '../reports.module.css';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {AuthError,requestAccess,signInPath} from '../../../lib/auth';
import {RequestError} from '../../../lib/access';
import {money,venues} from '../../../lib/common';
import {financialReport} from '../../../lib/calendar-financial';
import {Download} from './Download';
import s from '../../desk.module.css';

const cash=(value:number)=>money(Math.round(value*100));
const when=(timestamp:string)=>timestamp.length===10?timestamp:new Date(timestamp).toLocaleString('en-ZA',{
  timeZone:'Africa/Johannesburg',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
const path='/reports/financial';
function Totals({rows}:{rows:[string,string|number][]}){
  return <div className={s.tiles}>{rows.map(([label,value])=><div className={s.tile} key={label}>
    <span>{label}</span><strong>{value}</strong></div>)}</div>;
}

export default async function Financial({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const access=await requestAccess();
  if(!access)redirect(await signInPath());
  const {page:requested,...params}=await searchParams;
  let data:ReturnType<typeof financialReport>;
  try{data=financialReport(access,params);}
  catch(error){
    if(error instanceof AuthError)redirect('/');
    if(!(error instanceof RequestError))throw error;
    return <section className={s.wrap}><h1>Box Office financials</h1><p role="alert">{error.message}</p>
      <Link className={s.link} href={path} prefetch={false}>Reset report</Link>
      <Link className={s.link} href="/reports" prefetch={false}>Reports</Link></section>;
  }
  const {filters,shows,permitted,report,coverage}=data;
  const {sales,cash:received,receipts,revenue,reconciliation,successfulPayments}=report;
  const pages=Math.max(1,Math.ceil(receipts.length/30));
  const page=Math.min(pages,Math.max(1,Math.trunc(Number(requested))||1));
  const link=(page:number)=>path+'?'+new URLSearchParams({...filters,page:String(page)});
  const performance=shows.find(show=>String(show.id)===filters.showId);
  const methods=new Map(receipts.map(r=>[r.id,r.method]));
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Reports</p><h1>Box Office financials</h1></div>
    </div>
    <FilterPanel label="Report filters" summary={filters.from+' – '+filters.to}>
      <form className={s.form+' '+r.filters} method="get" key={link(page)}>
        <div className={s.tools}>
          <label>From<DateField name="from" type="date" className="field" defaultValue={filters.from} required/></label>
          <label>To<DateField name="to" type="date" className="field" defaultValue={filters.to} required/></label>
          <label>Venue<select name="location" className="field" defaultValue={filters.location}>
            {permitted.length>1&&<option value="all">All venues</option>}
            {permitted.map(v=><option value={v} key={v}>{venues[v]}</option>)}
          </select></label>
          <label>Show<ShowField name="showId" className="field" defaultValue={filters.showId}>
            <option value="all">All shows</option>
            {shows.map(show=><option data-day={show.date} value={show.id} key={show.id}>{show.date} · {show.time} · {venues[show.venue]}</option>)}
          </ShowField></label>
        </div>
        <div className={s.tools}>
          <label>Booking type<select name="bookingType" className="field" defaultValue={filters.bookingType}>
            <option value="all">All types</option><option value="standard">Standard</option><option value="corporate">Corporate</option>
          </select></label>
          <label>Payment status<select name="paymentStatus" className="field" defaultValue={filters.paymentStatus}>
            <option value="all">All statuses</option><option value="deposit_paid">Deposit paid</option><option value="fully_paid">Fully paid</option>
          </select></label>
          <label>Reference or name<input type="search" name="search" className="field" maxLength={120} defaultValue={filters.search}/></label>
          <button className="primary">Apply</button><Link className={s.link} href={path} prefetch={false}>Reset</Link>
        </div>
      </form>
    </FilterPanel>
    <FilterChips path={path} params={new URLSearchParams(filters)}
      labels={{location:'Venue',bookingType:'Type',paymentStatus:'Payment',showId:'Show',search:'Search'}}
      skip={(['location','bookingType','paymentStatus','showId'] as const).filter(key=>filters[key]==='all'||key==='location'&&permitted.length<2)}
      values={{showId:performance?performance.date+' · '+performance.time:undefined,location:filters.location==='all'?undefined:venues[filters.location as keyof typeof venues],paymentStatus:filters.paymentStatus.replaceAll('_',' ')}}/>
    <p className={s.sub}>{coverage} All dates use South African time.</p>
    <div className={s.bar}><h2>Receipts by payment date</h2>
      {!!receipts.length&&!reconciliation.warning&&<Download filters={filters}/>}</div>
    <Totals rows={[[ 'Payments',successfulPayments.count],['Applied to bookings',cash(received.bookingAppliedReceipts)],
      ['Transaction fees',cash(received.transactionFees)],['Gross receipts',cash(received.grossCashReceived)],
      ['Settled refunds',cash(received.refunds)],['Net receipts',cash(received.netReceipts)]]}/>
    {reconciliation.warning?<p className={s.error} role="alert">Reconciliation difference · {cash(reconciliation.difference)}</p>:
      !!receipts.length&&<p className={s.sub}>Applied amounts and transaction fees reconcile to gross receipts. Cancellation reviews do not count as settled refunds.</p>}
    {!receipts.length?<p className={r.empty}>No matching payments.</p>:<>
      <div className={s.list+' '+s.tabular}><table aria-label="Successful payments">
        <thead><tr><th>Payment date</th><th>Customer</th><th>Reference</th><th>Venue</th><th>Guests</th>
          <th>Method</th><th>Payment type</th><th>Ticket sale</th><th>Show gratuity</th><th>Booking fee</th><th>Amount paid</th></tr></thead>
        <tbody>{successfulPayments.rows.slice((page-1)*30,page*30).map(row=><tr key={row.id}>
          <td>{when(row.paymentDate)}</td><td>{row.customerName}</td><td>{row.bookingReference}</td>
          <td>{venues[row.location]}</td><td>{row.guestCount}</td><td>{methods.get(row.id)}</td><td>{row.paymentType}</td>
          <td>{cash(row.ticketSaleAmount)}</td><td>{cash(row.showGratuity)}</td><td>{cash(row.bookingFee)}</td><td>{cash(row.amountPaid)}</td>
        </tr>)}</tbody>
      </table></div>
      {pages>1&&<nav className={s.bar} aria-label="Receipt pages">{page>1&&<Link className="secondary" href={link(page-1)}>Previous</Link>}
        <span>Page {page} of {pages}</span>{page<pages&&<Link className="secondary" href={link(page+1)}>Next</Link>}</nav>}
      <p className={s.sub}>Ticket sale and show gratuity repeat for each payment on a booking. Booking fee and amount paid apply to the individual receipt.</p>
      <div className={s.grid}>
        <section className={s.card}><h3>Gross by method</h3>{report.paymentMethods.map(row=>
          <div className={s.bar} key={row.label}><span>{row.label} · {row.count}</span><b className="money">{cash(row.amount)}</b></div>)}</section>
        <section className={s.card}><h3>Applied by payment type</h3>{report.paymentClassifications.map(row=>
          <div className={s.bar} key={row.label}><span>{row.label} · {row.count}</span><b className="money">{cash(row.amount)}</b></div>)}</section>
      </div>
    </>}
    <h2>Sales by booking date</h2>
    <p className={s.sub}>Active paid bookings created in the period, excluding cancellations and archived bookings.</p>
    <Totals rows={[[ 'Bookings',sales.bookings],['Guests',sales.guests],['Booking value',cash(sales.bookingValue)],
      ['Paid to date',cash(sales.amountPaid)],['Outstanding',cash(sales.outstanding)]]}/>
    <div className={s.list+' '+s.tabular}><table aria-label="Venue totals">
      <thead><tr><th>Venue</th><th>Bookings</th><th>Guests</th><th>Booking value</th><th>Gross receipts</th><th>Settled refunds</th><th>Net receipts</th></tr></thead>
      <tbody>{permitted.filter(v=>filters.location==='all'||filters.location===v).map(v=>{
        const row=report.locations[v];
        return <tr key={v}><td>{venues[v]}</td><td>{row.bookings}</td><td>{row.guests}</td><td>{cash(row.bookingValue)}</td>
          <td>{cash(row.cashReceived)}</td><td>{cash(row.refunds)}</td><td>{cash(row.netReceipts)}</td></tr>;
      })}</tbody>
    </table></div>
    <Totals rows={[[ 'Ticket subtotal',cash(revenue.ticketSubtotal)],['Add-ons',cash(revenue.addons)],
      ['Show gratuity',cash(revenue.serviceCharge)],['Included booking fees',cash(revenue.bookingFees)],['Discounts',cash(revenue.discounts)]]}/>
  </div>;
}
