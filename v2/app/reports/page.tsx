import {promoStateLabel} from '../../lib/register-promo';
import {PromoFilter} from '../bookings/promo-filter';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../lib/auth';
import {canStaff} from '../../lib/staff';
import {money,venues,showDate} from '../../lib/common';
import {selectedAddons} from '../../lib/register';
import {report,reportFilters,type Totals} from '../../lib/reports';
import {formatBookingExportStatus} from '@/lib/bookingsExport';
import {DownloadReport} from './download';
import s from '../desk.module.css';

function Cells({v}:{v:Totals}){
  return <><td>{v.count.toLocaleString('en-ZA')}</td><td>{v.guests.toLocaleString('en-ZA')}</td><td>{money(v.total)}</td><td>{money(v.paid)}</td><td>{money(v.balance)}</td></>;
}
const columns=<><th>Bookings</th><th>Guests</th><th>Booking value</th><th>Paid</th><th>Outstanding</th></>;

export default async function Reports({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const actor=await requireActor();
  const manage=canStaff(actor,'bookings:manage'),analytics=canStaff(actor,'analytics:read');
  if(!manage&&!analytics)redirect('/');
  const params=await searchParams;
  const filters=reportFilters(params);
  const basis=params.basis==='created'?'created':'performance';
  const {sum,byStatus,records,promotions}=report(actor,filters,basis);
  const confirmed=promotions.reduce((total,item)=>total+item.uses,0);
  const pages=Math.max(1,Math.ceil(records.length/30));
  const page=Math.min(pages,Math.max(1,Math.trunc(Number(params.page)||1)));
  const link=(p=1,mode:string=basis)=>'/reports?'+new URLSearchParams({...filters,basis:mode,page:String(p)});
  const back='/bookings?'+new URLSearchParams(filters);
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Box Office</p><h1>Booking report</h1></div>
      {analytics&&<Link className="secondary" href="/reports/failures" prefetch={false}>Booking Failures &amp; Recovery</Link>}
      {analytics&&<Link className="secondary" href="/reports/management" prefetch={false}>Management Analytics</Link>}
      {analytics&&<Link className="secondary" href="/reports/daily" prefetch={false}>Daily Analytics</Link>}
      {analytics&&<Link className="secondary" href="/reports/forecast" prefetch={false}>Management Forecast</Link>}
      {analytics&&<Link className="secondary" href="/reports/tickets" prefetch={false}>Ticket Sales</Link>}
      {analytics&&<Link className="secondary" href="/reports/financial" prefetch={false}>Box Office financials</Link>}
      {analytics&&<Link className="secondary" href="/communications/reviews/report" prefetch={false}>Reviews</Link>}
      {manage&&<Link className="secondary" href={back} prefetch={false}>Edit booking filters</Link>}</div>
    <form className={s.tools} action="/reports" key={link()}>
      <input type="hidden" name="basis" value={basis}/>
      {Object.entries(filters).filter(([k])=>k!=='promo').map(([k,v])=><input type="hidden" key={k} name={k} value={v}/>)}
      <PromoFilter actor={actor} selected={filters.promo}/>
      <button className="secondary">Apply</button>
    </form>
    <div className={s.bar}><p className={s.sub}>{Object.entries(filters).map(([k,v])=>k.replace(/[A-Z]/g,c=>' '+c.toLowerCase())+' · '+(k==='addons'?selectedAddons(v).join(', '):v)).join('  /  ')||'All active records'}</p>
      {manage&&sum.count>0&&<DownloadReport filters={filters}/>}</div>
    <div className={s.tiles}>{[['Bookings',sum.count],['Guests',sum.guests],['Booking value',money(sum.total)],['Paid',money(sum.paid)],['Outstanding',money(sum.balance)]].map(([k,v])=>
      <div key={k} className={s.tile}><span>{k}</span><strong>{v}</strong></div>)}</div>
    {records.length===0?<p>No matching bookings.</p>:<>
      {!!promotions.length&&<details className={s.list} open={!!filters.promo&&filters.promo!=='all'}>
        <summary className={s.row}>Promo codes · {confirmed} confirmed {confirmed===1?'redemption':'redemptions'}</summary>
        {promotions.map(item=><div className={s.row} key={item.code+':'+item.state}>
          <Link className={s.link+' '+s.copy} prefetch={false} href={'/reports?'+new URLSearchParams({...filters,basis,promo:item.code})}>{item.code}</Link>
          <span>{promoStateLabel(item.state)} · {item.records} {item.records===1?'booking':'bookings'}</span>
          {(item.state==='confirmed'||item.state==='historical')&&<span>{item.state==='confirmed'?'Discount Value':'Recorded discount'} · {item.documented===item.records&&item.discount!==null?money(item.discount):'Incomplete'}</span>}
        </div>)}
      </details>}
      <h2>By booking status</h2>
      <p className={s.sub}>Totals include every matching record, including cancellations. Transaction fees are separate.</p>
      <div className={s.list+' '+s.tabular}><table><thead><tr><th>Status</th>{columns}</tr></thead>
        <tbody>{byStatus.map(([status,v])=><tr key={status}><td>{manage?<Link prefetch={false} className={s.link}
          href={'/bookings?'+new URLSearchParams({...filters,status})}>{formatBookingExportStatus(status)}</Link>:formatBookingExportStatus(status)}</td><Cells v={v}/></tr>)}</tbody></table></div>
      <div className={s.bar}><h2>Breakdown</h2><div className={s.actions}>
        {(['performance','created'] as const).map(mode=><Link key={mode} href={link(1,mode)} className={basis===mode?'primary':'secondary'}
           prefetch={false}>{mode==='created'?'Booking date':'Performance date'}</Link>)}</div></div>
      <div className={s.list+' '+s.tabular}><table><thead><tr><th>{basis==='created'?'Booked on':'Performance'}</th><th>Venue</th><th>Status</th>{columns}</tr></thead>
        <tbody>{records.slice((page-1)*30,page*30).map(row=>{
          const date=basis==='created'?{createdFrom:row.day,createdTo:row.day}:{show:String(row.id)};
          const destination='/bookings?'+new URLSearchParams({...filters,...date,venue:row.venue,status:row.status});
          return <tr key={[row.day,row.venue,row.id,row.status].join('/')}><td>{manage?<Link className={s.link} href={destination} prefetch={false}>{showDate(row.day)} {row.time}</Link>:showDate(row.day)+' '+row.time}</td>
            <td>{venues[row.venue]}</td><td>{formatBookingExportStatus(row.status)}</td><Cells v={row}/></tr>
        })}</tbody></table></div>
      {pages>1&&<nav className={s.bar} aria-label="Report pages">{page>1&&<Link href={link(page-1)} className="secondary">Previous</Link>}
        <span>Page {page} of {pages}</span>{page<pages&&<Link className="secondary" href={link(page+1)}>Next</Link>}</nav>}
    </>}
  </div>
}
