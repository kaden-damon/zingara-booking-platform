import Link from 'next/link';
import {redirect} from 'next/navigation';
import {ArrowUpRight,ChevronFirst,ChevronLast,ChevronLeft,ChevronRight,Search} from 'lucide-react';
import {getDisplayZoneTitle} from '@/lib/zingaraDemo';
import {requireActor} from '../../lib/auth';
import {shows} from '../../lib/availability';
import {venues,zones,showDate,money} from '../../lib/common';
import {register,lookup,states,bookingActivity,type Filters} from '../../lib/register';
import {Detail} from './detail';
import s from './register.module.css';
const options=(map:Record<string,string>)=>Object.entries(map).map(([id,label])=><option key={id} value={id}>{label}</option>);
const label=(value:string)=>value?.replaceAll('_',' ').replaceAll('-',' ')||'Unassigned';
export default async function Bookings({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const actor=await requireActor();
  if(actor.role!=='owner')redirect('/');
  const params=await searchParams;
  const filter:Filters={};
  for(const key of ['q','venue','show','payment','page','selected','archived','zone'] as const){
    const value=params[key];
    if(value&&typeof value==='string')filter[key]=value.trim().slice(0,90);
  }
  if(params.kind==='standard'||params.kind==='corporate')filter.kind=params.kind;
  const {page,pages,total,rows}=register(filter);
  const detail=filter.selected?lookup(filter.selected):undefined;
  function href(changes:Filters={}){
    const search=new URLSearchParams({...filter,selected:'',...changes});
    if(!search.get('selected'))search.delete('selected');
    return '/bookings?'+search;
  }
  const b=detail?.booking;
  const cursor=typeof params.older==='string'?params.older:undefined;
  const history=b?bookingActivity(actor,b.ref,cursor):undefined;
  const service=history?.service;
  return <div className={s.wrap}>
    <div className={s.heading}><h1>Bookings</h1><span>{total.toLocaleString('en-ZA')} results</span></div>
    <form className={s.filters} key={href()} action="/bookings">
      <label className={s.search}><Search size={17}/><input className="field" name="q" aria-label="Booking reference or guest" placeholder="Reference or guest" defaultValue={filter.q} maxLength={90}/></label>
      <select className="field" name="venue" aria-label="Venue" defaultValue={filter.venue}><option value="">Both venues</option>{options(venues)}</select>
      <select className="field" name="show" aria-label="Performance" defaultValue={filter.show}><option value="">All performances</option>
        {shows().reverse().map(show=><option key={show.id} value={show.id}>{showDate(show.date)} · {venues[show.venue]} · {show.time}</option>)}</select>
      <select className="field" name="zone" aria-label="Seating" defaultValue={filter.zone}><option value="">All areas</option>{options(zones)}<option value="buyout">Buyout</option></select>
      <select className="field" name="payment" aria-label="Payment" defaultValue={filter.payment}><option value="">All payments</option>{options(states)}</select>
      <select className="field" name="kind" aria-label="Booking type" defaultValue={filter.kind??'all'}>
        <option value="all">All types</option><option value="standard">Standard</option><option value="corporate">Corporate</option>
      </select>
      <div className={s.actions}>
        <label className={s.check}><input type="checkbox" name="archived" value="1" defaultChecked={filter.archived==='1'}/> Archived</label>
        <button className="primary" type="submit">Apply</button><Link prefetch={false} href="/bookings">Clear</Link>
      </div>
    </form>
    {filter.selected&&!b&&<p role="alert">Booking unavailable.</p>}
    {rows.length?<div className={s.list}>
      <div className={s.head}><span>Guest</span><span>Performance</span><span>Guests</span><span>Seating</span><span>Payment</span><span>Balance</span></div>
      {rows.map(row=><Link className={s.entry} key={row.ref} prefetch={false} scroll={false} href={href({selected:row.ref})}>
        <div><strong>{row.name}</strong><small>{row.ref}</small>{!!row.archived&&<small>Archived</small>}</div>
        <div>{venues[row.venue]}<small>{showDate(row.date)}</small></div>
        <span>{row.guests}<em> guests</em></span>
        <span>{zones[row.zone]??label(row.zone)}</span>
        <span className={s.state} data-state={row.payment}>{states[row.payment]??label(row.payment)}</span>
        <span>{money(row.balance)}</span><ChevronRight size={16}/>
      </Link>)}
    </div>:<section className={s.empty}><h2>No matching bookings</h2><Link href="/bookings" className="secondary">Clear filters</Link></section>}
    <nav className={s.pager} aria-label="Booking pages">
      {[1,page-1,0,page+1,pages].map((n,i)=>{
        const Icon=[ChevronFirst,ChevronLeft,ChevronLeft,ChevronRight,ChevronLast][i];
        if(i===2)return <span key={i}>{page} of {pages}</span>;
        return (i<2?page>1:page<pages)?<Link key={i} prefetch={false} className="icon" href={href({page:String(n)})} aria-label={['First page','Previous page','','Next page','Last page'][i]}><Icon size={18}/></Link>:<button key={i} className="icon" disabled aria-hidden><Icon size={18}/></button>;
      })}
    </nav>
    {b&&detail&&<Detail key={b.ref} back={href()}>
      <p className="eyebrow">{b.ref}</p><h2>{b.name}</h2>
      <p>{venues[b.venue]} · {showDate(b.date)}</p>
      <dl><dt>Status</dt><dd>{label(b.status)}{b.archived?' · Archived':''}</dd><dt>Source</dt><dd>{label(b.source)}</dd>
        <dt>Guests</dt><dd>{b.guests}</dd><dt>Seating</dt><dd>{zones[b.zone]??label(b.zone)}</dd>
        {detail.entitlements.map(({zoneId,pax},index)=><div key={zoneId+index}>
          <dt>{getDisplayZoneTitle(zoneId) || label(zoneId)}</dt><dd>{pax} {pax===1?'guest':'guests'}</dd>
        </div>)}
        <dt>Tables</dt><dd>{detail.tables.map(t=>String(t.code)).join(', ')||'Unassigned'}</dd>
      </dl>
      <Link className="secondary" prefetch={false} href={'/floor?show='+b.show_id+'&booking='+b.ref}>Floor Studio <ArrowUpRight size={16}/></Link>
      {service&&(service.attending||service.requests||service.meals.length>0)&&<section className={s.service}>
        <h3>Guest requirements</h3>
        {service.attending&&<p>Attending guest · {service.attending}</p>}
        {service.meals.map(meal=><p key={meal.name}>{meal.quantity} × {meal.name}</p>)}
        {service.requests&&<p>{service.requests}</p>}
      </section>}
      <h3>Payment</h3><p>{states[b.payment]??label(b.payment)}</p>
      <dl><dt>Booking total</dt><dd>{money(b.total)}</dd><dt>Recorded paid</dt><dd>{money(b.paid)}</dd>
        <dt>Balance</dt><dd>{money(b.balance)}</dd></dl>
      <h3>Payment entries</h3>
      {detail.receipts.length?<dl>{detail.receipts.map((r,i)=><div key={i}><dt>{label(String(r.status))}</dt><dd>{money(Number(r.amount))}</dd>
        {!!r.fee&&<><dt>Transaction fee</dt><dd>{money(Number(r.fee))}</dd></>}</div>)}</dl>:<p>No recorded entries</p>}
      <h3>Ticket records</h3>
      {detail.tickets.length?<dl>{detail.tickets.map(r=><div key={String(r.status)}><dt>{label(String(r.status))}</dt><dd>{String(r.n)}</dd></div>)}</dl>:<p>No ticket records</p>}
      <section aria-label="Booking activity" className={s.activity}>
        <h3>Activity timeline</h3>
        {!history?.activity.length&&<p>No activity recorded.</p>}
        {history?.activity.map(event=>{
          const when=new Date(event.created.replace(' ','T')+'Z');
          return <article key={event.id}>
            <strong>{event.action==='booking.created'?'Booking confirmed':
              event.action==='ticket.name-edited'?'Ticket name updated':'Table '+event.tableCode+' assigned'}</strong>
            {event.paid!==null&&<p>{money(event.paid)} paid{event.fee?' · '+money(event.fee)+' transaction fee':''}</p>}
            <p>{event.actor} · <time dateTime={when.toISOString()}>{when.toLocaleString('en-ZA',{
              timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'})}</time></p>
          </article>;
        })}
        {history?.next&&<Link prefetch={false} className="secondary" href={href({selected:b.ref})+'&older='+history.next}>Older activity</Link>}
        {cursor&&<Link prefetch={false} className="secondary" href={href({selected:b.ref})}>Latest activity</Link>}
      </section>
    </Detail>}
  </div>
}
