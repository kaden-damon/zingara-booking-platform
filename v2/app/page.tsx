import Link from 'next/link';
import {ArrowRight, ArrowUpRight, CalendarDays, MapPinned, UsersRound} from 'lucide-react';
import {staffLinks} from '../lib/staff';
import {requireActor} from '../lib/auth';
import {nextPerformance} from '../lib/calendar';
import {money,venues,showDate,type Venue} from '../lib/common';
import {bookingNameSql} from '../lib/register-edits';
import {db} from '../lib/db';
import {redirect} from 'next/navigation';
import s from './workspace.module.css';

function panel<T>(load:()=>T){
  try{return load()}catch{return undefined}
}

export default async function Home(){
  const user=await requireActor();
  if(user.role!=='owner')redirect(staffLinks(user)[0]??'/book');
  const now=new Date();
  const next=(Object.keys(venues) as Venue[]).map(venue=>({venue,data:panel(()=>nextPerformance(user,venue,now))}));
  const recent=panel(()=>db().prepare(`SELECT b.ref,h.venue,h.date,${bookingNameSql()} AS name,b.guests,b.payment FROM bookings b JOIN shows h ON b.show_id=h.id
    JOIN customers c ON b.customer_id=c.id WHERE b.archived=0 ORDER BY b.id DESC LIMIT 6`).all() as unknown as {ref:string;venue:Venue;date:string;name:string;guests:number;payment:string}[]);
  return <div className={s.wrap}>
    <div className={s.heading}><div><p className="eyebrow">Box Office</p><h1>Next performances</h1></div>
      <Link prefetch={false} href="/book" className="primary">Guest booking <ArrowUpRight size={16}/></Link></div>
    <div className={s.venues}>{next.map(({venue,data})=>{
      if(!data)return <section key={venue} className={s.panel}><h2>{venues[venue]}</h2>
        {data===null?<p>No upcoming performances</p>:<p role="alert">Performance details are currently unavailable.</p>}
        <Link className={s.forward} prefetch={false} href={'/calendar?venue='+venue}>Performance calendar</Link></section>;
      const {show,summary,financial,provisional}=data;
      const {id,date,time,offers}=show;
      return <section key={venue} className={s.panel} aria-label={venues[venue]}>
        <div className={s.row}><div><h2>{venues[venue]}</h2><Link className={s.small} prefetch={false} href={'/calendar?venue='+venue+'&show='+id}><CalendarDays size={15}/>{showDate(date)} · {time}</Link></div>
        <Link className="secondary" href={'/floor?show='+id} prefetch={false}><MapPinned size={16}/> Floor Studio</Link></div>
        <div className={s.metrics}><strong>{String(summary.guests)}</strong> guests <span>·</span> {summary.bookings} bookings</div>
        <details>
          <summary>Booking value · {money(summary.value)}</summary>
          <p className={s.small}>{summary.corporate} Corporate · {summary.complimentary} complimentary</p>
          {!!provisional.bookings&&<p className={s.small}>Separate new bookings · {provisional.bookings} with {provisional.guests} guests</p>}
          {financial?<><p className={s.small}>Received · {money(financial.paid)}</p>
            <p className={s.small}>Outstanding · {money(financial.due)}</p>
            <p className={s.small}>{financial.deposits} verified checkout deposits · {money(financial.depositTotal)}</p>
            {financial.partial&&<p className={s.small}>Receipts without a verified deposit type are excluded from that count.</p>}</>:
            <p role="alert">Receipt details are currently unavailable.</p>}
          <Link className={s.forward} href={'/calendar?show='+id+'&venue='+venue} prefetch={false}>Performance calendar <ArrowRight size={16}/></Link>
        </details>
        <p className="eyebrow">{show.buyout?'Buyout':['sold_out','sold-out'].includes(show.status)?'Sold out':show.bookable?'Available seats':'Public bookings closed'}</p>
        <div className={s.zones}>{offers.map(o=><div key={o.zone}>
          <div className={s.strip}/><span>{o.name}</span><b>{o.open?o.remaining:'Closed'}</b>
        </div>)}</div>
        <div className={s.row}><Link className={s.forward} prefetch={false} href={'/bookings?show='+id}>View bookings <ArrowRight size={16}/></Link><a className={s.forward} href={'/arrivals?show='+id}>Arrivals <ArrowRight size={16}/></a></div>
      </section>;
    })}</div>
    <div className={s.heading}><h2>Recent bookings</h2><Link href="/bookings" className={s.forward} prefetch={false}>All bookings <ArrowRight size={16}/></Link></div>
    <div className={s.list}>{!recent?<p className={s.panel} role="alert">Recent bookings are unavailable.</p>:!recent.length?<p className={s.panel}>No bookings yet.</p>:recent.map(b=><Link key={b.ref} prefetch={false} href={'/bookings?selected='+b.ref} className={s.recent}>
      <div><b>{b.name}</b><small>{b.ref}</small></div><div>{venues[b.venue]}<small>{showDate(b.date)}</small></div>
      <span><UsersRound size={16}/> {b.guests}</span><span className={s.badge}>{b.payment.replaceAll('_',' ')}</span><ArrowUpRight size={16}/>
    </Link>)}</div>
  </div>
}
