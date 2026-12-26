import {FilterChips} from '../filter-chips';
import {ReportNav} from './navigation';
import r from './reports.module.css';
import {SlidersHorizontal} from 'lucide-react';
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
  const labels={q:'Search',show:'Performance',addons:'Add-ons'};
  const names=Object.fromEntries(Object.keys(filters).map(key=>[key,labels[key as keyof typeof labels]??(key.charAt(0).toUpperCase()+key.slice(1).replace(/[A-Z]/g,c=>' '+c.toLowerCase()))]));
  const back='/bookings?'+new URLSearchParams(filters);
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Reports</p><h1>Booking report</h1></div>
      {manage&&sum.count>0&&<DownloadReport filters={filters}/>}</div>
    {analytics&&<ReportNav/>}
    <section className={r.filters+' '+r.summary} aria-label="Report filters">
    <form className={r.scope} action="/reports" key={link()}>
      <input type="hidden" name="basis" value={basis}/>
      {Object.entries(filters).filter(([k])=>k!=='promo').map(([k,v])=><input type="hidden" key={k} name={k} value={v}/>)}
      <PromoFilter actor={actor} selected={filters.promo}/>
      <button className="primary">Apply</button>
      {manage&&<Link className="secondary" href={back} prefetch={false}><SlidersHorizontal size={16} aria-hidden/>Edit booking filters</Link>}
    </form>
    {Object.keys(filters).length?<FilterChips path="/reports" params={new URLSearchParams({...filters,basis})} labels={names}
      values={{addons:selectedAddons(filters.addons).join(', ')||'Unavailable',venue:venues[filters.venue as keyof typeof venues],
        source:filters.source?.replaceAll('_',' '),payment:filters.payment?.replaceAll('_',' ')}}/>:<p className={s.sub}>All active records</p>}
    </section>
    <div className={s.tiles}>{[['Bookings',sum.count.toLocaleString('en-ZA')],['Guests',sum.guests.toLocaleString('en-ZA')],['Booking value',money(sum.total)],['Paid',money(sum.paid)],['Outstanding',money(sum.balance)]].map(([k,v])=>
      <div key={k} className={s.tile}><span>{k}</span><strong>{v}</strong></div>)}</div>
    {records.length===0?<p className={r.empty}>No matching bookings.</p>:<>
      {!!promotions.length&&<details className={s.list} open={!!filters.promo&&filters.promo!=='all'}>
        <summary className={s.row}>Promo codes · {confirmed} confirmed {confirmed===1?'redemption':'redemptions'}</summary>
        {promotions.map(item=><div className={s.row} key={item.code+':'+item.state}>
          <Link className={s.link+' '+s.copy} prefetch={false} href={'/reports?'+new URLSearchParams({...filters,basis,promo:item.code})}>{item.code}</Link>
          <span>{promoStateLabel(item.state)} · {item.records} {item.records===1?'booking':'bookings'}</span>
          {(item.state==='confirmed'||item.state==='historical')&&<span>{item.state==='confirmed'?'Discount Value':'Recorded discount'} · {item.documented===item.records&&item.discount!==null?money(item.discount):'Incomplete'}</span>}
        </div>)}
      </details>}
      <div className={r.breakdown}><h2>By booking status</h2>
      <p className={s.sub}>Totals include every matching record, including cancellations. Transaction fees are separate.</p></div>
      <div className={s.list+' '+s.tabular}><table aria-label="By booking status"><thead><tr><th>Status</th>{columns}</tr></thead>
        <tbody>{byStatus.map(([status,v])=><tr key={status}><td>{manage?<Link prefetch={false} className={s.link}
          href={'/bookings?'+new URLSearchParams({...filters,status})}>{formatBookingExportStatus(status)}</Link>:formatBookingExportStatus(status)}</td><Cells v={v}/></tr>)}</tbody></table></div>
      <div className={s.bar}><h2>Breakdown</h2><div className={s.actions+' '+r.basis}>
        {(['performance','created'] as const).map(mode=><Link key={mode} href={link(1,mode)} aria-current={basis===mode?'true':undefined} className={basis===mode?'primary':'secondary'}
           prefetch={false}>{mode==='created'?'Booking date':'Performance date'}</Link>)}</div></div>
      <div className={s.list+' '+s.tabular}><table aria-label="Booking breakdown"><thead><tr><th>{basis==='created'?'Booked on':'Performance'}</th><th>Venue</th><th>Status</th>{columns}</tr></thead>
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
