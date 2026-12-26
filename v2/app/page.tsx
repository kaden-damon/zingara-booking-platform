import Link from 'next/link';
import {ArrowRight, ArrowUpRight, CalendarDays, MapPinned, UsersRound} from 'lucide-react';
import {staffLinks} from '../lib/staff';
import {requireActor} from '../lib/auth';
import {performances} from '../lib/availability';
import {venues,showDate,type Venue} from '../lib/common';
import {bookingNameSql} from '../lib/register-edits';
import {db} from '../lib/db';
import {redirect} from 'next/navigation';
import s from './workspace.module.css';

export default async function Home(){
  const user=await requireActor();
  if(user.role!=='owner')redirect(staffLinks(user)[0]??'/book');
  const next=(Object.keys(venues) as Venue[]).map(venue=>performances(venue).find(p=>['active','sold_out'].includes(p.status)));
  const recent=db().prepare(`SELECT b.ref,h.venue,h.date,${bookingNameSql()} AS name,b.guests,b.payment FROM bookings b JOIN shows h ON b.show_id=h.id
    JOIN customers c ON b.customer_id=c.id WHERE b.archived=0 ORDER BY b.id DESC LIMIT 6`).all() as unknown as {ref:string;venue:Venue;date:string;name:string;guests:number;payment:string}[];
  return <div className={s.wrap}>
    <div className={s.heading}><div><p className="eyebrow">Box Office</p><h1>Next performances</h1></div>
      <Link prefetch={false} href="/book" className="primary">Guest booking <ArrowUpRight size={16}/></Link></div>
    <div className={s.venues}>{next.map((show,i)=>{
      if(!show)return <div key={i} className={s.panel}>No upcoming performances</div>;
      const {id,venue,date,offers}=show;
      const summary=db().prepare("SELECT count(*) n,coalesce(sum(guests),0) guests FROM bookings WHERE show_id=? AND archived=0 AND status IN ('new','pending_payment','confirmed','checked_in')").get(id)!;
      return <section key={venue} className={s.panel}>
        <div className={s.row}><div><h2>{venues[venue]}</h2><p className={s.small}><CalendarDays size={15}/>{showDate(date)}</p></div>
        <Link className="secondary" href={'/floor?show='+id} prefetch={false}><MapPinned size={16}/> Floor Studio</Link></div>
        <div className={s.metrics}><strong>{String(summary.guests)}</strong> guests <span>·</span> {String(summary.n)} bookings</div>
        <p className="eyebrow">{show.buyout?'Buyout':show.status==='sold_out'?'Sold out':'Available seats'}</p>
        <div className={s.zones}>{offers.map(o=><div key={o.zone}>
          <div className={s.strip}/><span>{o.name}</span><b>{o.open?o.remaining:'Closed'}</b>
        </div>)}</div>
        <div className={s.row}><Link className={s.forward} prefetch={false} href={'/bookings?show='+id}>View bookings <ArrowRight size={16}/></Link><a className={s.forward} href={'/arrivals?show='+id}>Arrivals <ArrowRight size={16}/></a></div>
      </section>;
    })}</div>
    <div className={s.heading}><h2>Recent bookings</h2><Link href="/bookings" className={s.forward} prefetch={false}>All bookings <ArrowRight size={16}/></Link></div>
    <div className={s.list}>{recent.map(b=><Link key={b.ref} prefetch={false} href={'/bookings?selected='+b.ref} className={s.recent}>
      <div><b>{b.name}</b><small>{b.ref}</small></div><div>{venues[b.venue]}<small>{showDate(b.date)}</small></div>
      <span><UsersRound size={16}/> {b.guests}</span><span className={s.badge}>{b.payment.replaceAll('_',' ')}</span><ArrowUpRight size={16}/>
    </Link>)}</div>
  </div>
}
