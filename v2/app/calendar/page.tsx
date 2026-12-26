import Link from 'next/link';
import {redirect} from 'next/navigation';
import {ChevronLeft,ChevronRight} from 'lucide-react';
import {requireActor} from '../../lib/auth';
import {RequestError} from '../../lib/access';
import {calendar,calendarVenues} from '../../lib/calendar';
import {money,showDate,venues,zones} from '../../lib/common';
import {canStaff} from '../../lib/staff';
import {PerformanceForm} from './PerformanceForm';
import {TablePlan} from './TablePlan';
import {Sales} from './Sales';
import s from '../desk.module.css';
import c from './calendar.module.css';

function offset(month:string,n:number){
  const date=new Date(month+'-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth()+n);
  return date.toISOString().slice(0,7);
}

export default async function Calendar({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const user=await requireActor();
  if(!calendarVenues(user).length)redirect('/');
  const params=await searchParams;
  const value=(key:string)=>typeof params[key]==='string'?params[key]:undefined;
  let data:ReturnType<typeof calendar>;
  try{
    data=calendar(user,{month:value('month'),venue:value('venue'),show:value('show'),status:value('status')});
  }catch(error){
    if(!(error instanceof RequestError))throw error;
    return <section className={s.wrap}><h1>Performance calendar</h1><p role="alert">{error.message}</p>
      <Link className={s.link} href="/calendar">Return to this month</Link></section>;
  }
  const {month,venue,status,allowed,performances,selected,global}=data;
  const label=new Date(month+'-01T00:00:00Z').toLocaleDateString('en-ZA',{month:'long',year:'numeric',timeZone:'UTC'});
  const start=new Date(month+'-01T00:00:00Z').getUTCDay();
  const count=new Date(Date.parse(offset(month,1)+'-01T00:00:00Z')-1).getUTCDate();
  const link=(date:string,show?:number)=>'/calendar?'+new URLSearchParams({month:date,venue,status,...(show?{show:String(show)}:{})});
  const across=performances.reduce((n,s)=>n+s.guests,0);
  const stats=selected?.financial;
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Box Office</p><h1>Performance calendar</h1></div>
      <Link className="secondary" href="/calendar" prefetch={false}>This month</Link>
    </div>
    <form className={s.tools} method="get">
      <input className="field" type="month" name="month" aria-label="Month" defaultValue={month} key={month} required/>
      <select className="field" aria-label="Venue" name="venue" defaultValue={venue} key={venue}>
        <option value="all">All venues</option>
        {allowed.map(v=><option key={v} value={v}>{venues[v]}</option>)}
      </select>
      <select className="field" aria-label="Show status" name="status" defaultValue={status} key={status}>
        <option value="all">All statuses</option>
        {[...new Set([...data.statuses,...(status!=='all'?[status]:[])])].map(k=><option value={k} key={k}>{k.replaceAll('_',' ')}</option>)}
      </select>
      <button className="primary">Apply</button>
    </form>
    {data.createVenues.length>0 && <PerformanceForm action="create" venues={data.createVenues}/>}
    <div className={s.grid}>
      <section className={s.card}>
        <div className={s.bar}>
          <Link aria-label="Previous month" className="icon" href={link(offset(month,-1))} prefetch={false}><ChevronLeft size={18}/></Link>
          <h2>{label}</h2>
          <Link aria-label="Next month" className="icon" href={link(offset(month,1))} prefetch={false}><ChevronRight size={18}/></Link>
        </div>
        <div className={c.days}>
          {['Su','Mo','Tu','We','Th','Fr','Sa'].map(d=><b key={d}>{d}</b>)}
          {Array.from({length:start},(_,i)=><span key={'s'+i}/>)}
          {Array.from({length:count},(_,i)=>{
            const date=month+'-'+String(i+1).padStart(2,'0');
            const shows=performances.filter(p=>p.date===date);
            return shows.length?<Link key={date} prefetch={false} href={link(month,shows[0].id)}
              aria-label={showDate(date)+' · '+shows.length+' performances'} aria-current={selected?.date===date?'date':undefined}>
              {i+1}<small>{shows.length}</small>
            </Link>:<span key={date}>{i+1}</span>;
          })}
        </div>
        <p className={s.sub}>{performances.length} performances · {across} guests this month</p>
        {selected&&<div className={s.actions}>{performances.filter(p=>p.date===selected.date).map(p=>
          <Link className={p.id===selected.id?'primary':'secondary'} key={p.id} prefetch={false}
            href={link(month,p.id)}>{venues[p.venue]} · {p.time}</Link>)}</div>}
      </section>
      {selected?<section className={s.card} aria-label="Selected performance">
        <div><p className="eyebrow">{venues[selected.venue]} · {selected.time}</p>
          <h2>{showDate(selected.date)}</h2>
          <p className={s.sub}>{selected.buyout?'Buyout · ':''}{selected.status.replaceAll('_',' ')} · {data.bookable?'Public bookings open':'Public bookings closed'}</p>
        </div>
        <div><h3>{selected.guests} guests · {selected.bookings} bookings</h3>
          <p className={s.sub}>{selected.corporate} Corporate · {selected.complimentary} complimentary</p></div>
        <div><p>Booking value · {money(selected.value)}</p>
          {stats?<><p>Received · {money(stats.paid)}</p><p>Outstanding · {money(stats.due)}</p>
            <p className={s.sub}>{stats.deposits} verified checkout deposits · {money(stats.depositTotal)}</p>
            {stats.partial&&<p className={s.sub}>Receipts without a verified deposit type are excluded from that count.</p>}</>:
            <p role="alert">Receipt details are currently unavailable.</p>}
        </div>
        <div className={s.actions}>
          {canStaff(user,'bookings:manage',selected.venue)&&<Link href={'/bookings?show='+selected.id} prefetch={false} className="secondary">Bookings</Link>}
          {canStaff(user,'analytics:read',selected.venue)&&<TablePlan key={'plan-'+selected.id} show={selected.id}/>}
          <Link href={'/reports?show='+selected.id} prefetch={false} className="secondary">Report</Link>
          {canStaff(user,'tables:manage',selected.venue)&&!['archived','venue_closure'].includes(selected.status)&&
            <Link href={'/floor?show='+selected.id} prefetch={false} className="secondary">Floor Studio</Link>}
          {canStaff(user,'tickets:validate',selected.venue)&&<Link href={'/arrivals?show='+selected.id} prefetch={false} className="secondary">Arrivals</Link>}
        </div>
        {data.configuration && <>
          {data.configuration.editableSchedule&&<PerformanceForm key={'schedule-'+selected.id+'-'+selected.revision}
            action="schedule" show={selected}/>}
          <PerformanceForm key={'pricing-'+selected.id+'-'+selected.revision} action="pricing"
            show={selected} configuration={data.configuration}/>
        </>}
        {selected.sections.map(t=><div key={selected.id+'-'+t.zone+'-'+selected.revision} className={s.bar}>
          <div><b>{zones[t.zone]} · {t.guests}/{t.capacity}</b>
            <p className={s.sub}>{!t.open?'Zone closed':data.offers.some(o=>o.zone===t.zone&&o.open)?'Open for sale':'Unavailable for online booking'}</p></div>
          {data.canChange && <Sales show={selected.id} revision={selected.revision} open={t.open} zone={t.zone}/>}
        </div>)}
      </section>:<section className={s.card}><h2>No matching performances</h2></section>}
    </div>
    <section className={s.card}>
      <div><h2>All dates · {allowed.map(v=>venues[v]).join(' and ')}</h2>
        <p className={s.sub}>Confirmed, checked-in and pending payment bookings across your venues.</p></div>
      <div className={s.tiles}>{[['Bookings',global.bookings],['Guests',global.guests],['Value',money(global.value)],
        ['Received',money(global.paid)],['Outstanding',money(global.due)]].map(([k,v])=>
        <div key={k} className={s.tile}><span>{k}</span><strong>{v}</strong></div>)}</div>
    </section>
  </div>;
}
