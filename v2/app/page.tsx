import {offerSignal} from './availability-signal';
import Link from 'next/link';
import {ArrowRight, ArrowUpRight, CalendarDays, Armchair, Plus, ScanLine, UsersRound} from 'lucide-react';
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
    <div className={s.heading}>
      <div><p className="eyebrow">Box Office</p><h1>Next Shows</h1></div>
      <div className={s.actions}>
        <Link prefetch={false} href="/bookings/new" className="primary"><Plus size={17}/>New booking</Link>
      </div>
    </div>
    <div className={s.venues}>{next.map(({venue,data})=>{
      if(!data)return <section key={venue} className={s.panel}><h2>{venues[venue]}</h2>
        {data===null?<p>No upcoming shows</p>:<p role="alert">Show details are currently unavailable.</p>}
        <Link className={s.forward} prefetch={false} href={'/calendar?venue='+venue}>Show calendar <ArrowRight size={16}/></Link></section>;
      const {show,summary,financial,provisional}=data;
      const {id,date,time,offers}=show;
      const calendar='/calendar?venue='+venue+'&show='+id;
      return <section key={venue} className={s.panel} aria-label={venues[venue]}>
        <div className={s.row}><div><h2>{venues[venue]}</h2>
          <Link className={s.small} prefetch={false} href={calendar}><CalendarDays size={15}/>{showDate(date)} · {time}</Link>
        </div>
        <Link className="secondary" href={'/floor?show='+id} prefetch={false}><Armchair size={16}/> Floor Studio</Link></div>
        <details className={s.breakdown}>
          <summary aria-label={'Booking breakdown for '+venues[venue]+', '+summary.guests+' guests, '+summary.bookings+' bookings, booking value '+money(summary.value)}>
            <span>Guests<b>{summary.guests}</b></span>
            <span>Bookings<b>{summary.bookings}</b></span>
            <span>Booking value<b className="money">{money(summary.value)}</b></span>
          </summary>
          <div className={s.figures}>
            <p>Corporate <b>{summary.corporate}</b></p>
            <p>Complimentary <b>{summary.complimentary}</b></p>
            {!!provisional.bookings&&<p>Separate new bookings <b>{provisional.bookings} · {provisional.guests} guests</b></p>}
            {financial?<><p>Received <b className="money">{money(financial.paid)}</b></p>
              <p>Outstanding <b className="money">{money(financial.due)}</b></p>
              <p>{financial.deposits} verified checkout deposits <b className="money">{money(financial.depositTotal)}</b></p>
              {financial.partial&&<small>Receipts without a verified deposit type are excluded from that count.</small>}</>:
              <p role="alert">Receipt details are currently unavailable.</p>}
            <Link className={s.forward} href={calendar} prefetch={false}>Show calendar <ArrowRight size={16}/></Link>
          </div>
        </details>
        <div>
          <p className="eyebrow">{show.buyout?'Buyout':['sold_out','sold-out'].includes(show.status)?'Sold out':show.bookable?'Available seats':'Public bookings closed'}</p>
          <div className={s.zones}>{offers.map(o=>{
            const signal=offerSignal(show,o);
            return <div key={o.zone}>
              <div className={s.strip} data-availability={signal}/><span className="zone-key" data-zone={o.zone}>{o.name}</span><b data-open={o.open}>{o.open?o.remaining:signal==='sold-out'?'Sold out':'Closed'}</b>
            </div>;
          })}</div>
        </div>
        <div className={s.footer}>
          <Link className={s.forward} prefetch={false} href={'/bookings?show='+id}>View bookings <ArrowRight size={16}/></Link>
          <a className={s.forward} href={'/arrivals?show='+id}><ScanLine size={16}/>Arrivals</a>
        </div>
      </section>;
    })}</div>
    <div className={s.heading}><h2>Recent bookings</h2><Link href="/bookings" className={s.forward} prefetch={false}>All bookings <ArrowRight size={16}/></Link></div>
    <div className={s.list}>{!recent?<p role="alert">Recent bookings are unavailable.</p>:!recent.length?<p>No bookings yet.</p>:<>
      <div className={s.labels} aria-hidden><span>Guest</span><span>Show</span><span>Party size</span><span>Payment</span></div>
      {recent.map(b=><Link key={b.ref} prefetch={false} href={'/bookings?selected='+b.ref} className={s.recent}>
        <div><b>{b.name}</b><small>{b.ref}</small></div><div>{venues[b.venue]}<small>{showDate(b.date)}</small></div>
        <span aria-label={b.guests+' guests'}><UsersRound size={15}/> {b.guests}</span>
        <span className={s.badge} data-payment={b.payment}>{b.payment.replaceAll('_',' ')}</span><ArrowUpRight size={16}/>
      </Link>)}</>}</div>
  </div>
}
