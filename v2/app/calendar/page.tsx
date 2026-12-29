import {CalendarGrid} from '../calendar-grid';
import {todaySA} from '../../lib/access';
import {DateField} from '../picker';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {Armchair,ChartNoAxesCombined,ChevronLeft,ChevronRight,NotebookTabs,ScanLine} from 'lucide-react';
import {requireActor} from '../../lib/auth';
import {RequestError} from '../../lib/access';
import {calendar,calendarVenues} from '../../lib/calendar';
import {money,showDate,venues,zones} from '../../lib/common';
import {canStaff} from '../../lib/staff';
import {PerformanceForm} from './PerformanceForm';
import {TablePlan} from './TablePlan';
import {Sales} from './Sales';
import {Launch} from './Launch';
import {Availability} from './Availability';
import s from '../desk.module.css';
import c from './calendar.module.css';
import {ActiveFilters} from '../filter-chips';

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
    return <section className={s.wrap}><h1>Show calendar</h1><p role="alert">{error.message}</p>
      <Link className={s.link} href="/calendar">Return to this month</Link></section>;
  }
  const {month,venue,status,allowed,performances,selected,global}=data;
  const label=new Date(month+'-01T00:00:00Z').toLocaleDateString('en-ZA',{month:'long',year:'numeric',timeZone:'UTC'});
  const today=todaySA();
  const link=(date:string,show?:number)=>'/calendar?'+new URLSearchParams({month:date,venue,status,...(show?{show:String(show)}:{})});
  const across=performances.reduce((n,s)=>n+s.guests,0);
  const stats=selected?.financial;
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Box Office</p><h1>Show calendar</h1></div>
      <Link className="secondary" href="/calendar" prefetch={false}>This month</Link>
    </div>
    <div className={c.toolbar}>
    <form className={c.filters} method="get">
      <DateField className="field" type="month" name="month" aria-label="Month" defaultValue={month} key={month} required/>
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
    {data.createVenues.length>0&&<>
      <PerformanceForm key={'create-'+selected?.id} action="create" venues={data.createVenues}/>
      <Availability key={[month,venue,status].join('/')} month={month} venue={venue}
        shows={performances.map(({id,venue,date,time,status,buyout,changeable,revision})=>({id,venue,date,time,status,buyout,changeable,revision}))}/>
    </>}
    </div>
    <ActiveFilters path="/calendar" filters={{month,venue,status}} names={{venue:'Venue',status:'Status'}}
      display={{venue:Object.entries(venues).find(([key])=>venue===key)?.[1]}} defaults={{venue:'all',status:'all'}}/>
    <div className={c.layout}>
      <section className={s.card+' '+c.month}>
        <div className={s.bar}>
          <Link aria-label="Previous month" className="icon" href={link(offset(month,-1))} prefetch={false}><ChevronLeft size={18}/></Link>
          <h2>{label}</h2>
          <Link aria-label="Next month" className="icon" href={link(offset(month,1))} prefetch={false}><ChevronRight size={18}/></Link>
        </div>
        <div className={c.days}>
          <CalendarGrid month={month}>{(date,i)=>{
            const shows=performances.filter(p=>p.date===date);
            const statuses=shows.map(s=>s.buyout?'unavailable':['sold-out','sold_out'].includes(s.status)?'sold-out':
              s.status!=='active'||!s.sections.some(z=>z.open&&z.capacity>z.guests)?'unavailable':
              s.sections.some(z=>!z.open||z.guests>=z.capacity)?'limited':'available');
            const signal=statuses.every(status=>status===statuses[0])?statuses[0]:'limited';
            return shows.length?<Link data-today={date===today} data-availability={signal} key={date} prefetch={false} scroll={false} href={link(month,shows[0].id)}
              title={shows.map(item=>venues[item.venue]+' · '+item.time+' · '+item.status.replaceAll('_',' ')).join(', ')}
              aria-label={showDate(date)+' · '+shows.length+(shows.length===1?' show':' shows')+' · '+shows.map(s=>s.status.replaceAll('_',' ')).join(', ')} aria-current={selected?.date===date?'date':undefined}>
              {i+1}<small aria-hidden>{shows.length} <span>{shows.length===1?'show':'shows'}</span></small>
            </Link>:<span key={date}>{i+1}</span>;
          }}</CalendarGrid>
        </div>
        <p className={s.sub}>{performances.length.toLocaleString('en-ZA')} {performances.length===1?'show':'shows'} · {across.toLocaleString('en-ZA')} guests this month</p>
        {selected&&<nav aria-label="Shows on selected date" className={c.performances}>{performances.filter(p=>p.date===selected.date).map(p=>
          <Link aria-current={p.id===selected.id?'true':undefined} key={p.id} prefetch={false} scroll={false}
            href={link(month,p.id)}>{venues[p.venue]} · {p.time}</Link>)}</nav>}
      </section>
      {selected?<section className={s.card} aria-label="Selected show">
        <div className={c.summary}>
        <div><p className="eyebrow">{venues[selected.venue]} · {selected.time}</p>
          <h2>{showDate(selected.date)}</h2>
          <p className={s.sub}>{selected.buyout?'Buyout · ':''}{selected.status.replaceAll('_',' ')} · {data.bookable?'Public bookings open':'Public bookings closed'}</p>
        </div>
        <div><h3>{selected.guests} {selected.guests===1?'guest':'guests'} · {selected.bookings} {selected.bookings===1?'booking':'bookings'}</h3>
          <p className={s.sub}>{selected.corporate} Corporate · {selected.complimentary} complimentary</p></div>
        </div>
        <div className={c.figures}>
          <p>Booking value <strong className="money">{money(selected.value)}</strong></p>
          {stats?<><p>Received <strong className="money">{money(stats.paid)}</strong></p>
            <p>Outstanding <strong className="money">{money(stats.due)}</strong></p>
            <p className={s.sub}>{stats.deposits} verified checkout deposits <span className="money">{money(stats.depositTotal)}</span></p>
            {stats.partial&&<p className={s.sub}>Receipts without a verified deposit type are excluded from that count.</p>}</>:
            <p role="alert">Receipt details are currently unavailable.</p>}
        </div>
        <div className={c.quick}>
          <nav aria-label="Show tools">
            {canStaff(user,'bookings:manage',selected.venue)&&<Link href={'/bookings?show='+selected.id} prefetch={false}><NotebookTabs size={16}/>Bookings</Link>}
            {canStaff(user,'tables:manage',selected.venue)&&!['archived','venue_closure'].includes(selected.status)&&
              <Link href={'/floor?show='+selected.id} prefetch={false}><Armchair size={16}/>Floor Studio</Link>}
            {canStaff(user,'tickets:validate',selected.venue)&&!['archived','venue_closure'].includes(selected.status)&&<a href={'/arrivals?show='+selected.id}><ScanLine size={16}/>Arrivals</a>}
          </nav>
          <div>
            {data.future&&<Launch actor={user} show={selected} fullOnly={data.fullOnly}/>}
            <Link href={'/reports?show='+selected.id} prefetch={false} className="icon" title="Report" aria-label="Report"><ChartNoAxesCombined size={18}/></Link>
            {canStaff(user,'analytics:read',selected.venue)&&<TablePlan key={'plan-'+selected.id} show={selected.id}/>}
          </div>
        </div>
        {data.configuration && <div className={s.actions}>
          <PerformanceForm key={'schedule-'+selected.id+'-'+selected.revision} action="schedule"
            show={selected} configuration={data.configuration}/>
          {data.canChange&&<PerformanceForm key={'pricing-'+selected.id+'-'+selected.revision} action="pricing"
            show={selected} configuration={data.configuration}/>}
        </div>}
        <section className={c.sales} aria-label="Sales by section">
        {selected.sections.map(t=><div key={selected.id+'-'+t.zone+'-'+selected.revision} className={s.bar}>
          <div><b className="zone-key" data-zone={t.zone}>{zones[t.zone]} · <span className={t.guests>t.capacity?s.error:'nowrap'}>{t.guests}/{t.capacity}</span></b>
            {t.capacity>0&&<div className={c.bar} data-availability={t.guests>=t.capacity?'sold-out':!t.open?'unavailable':
              data.offers.some(o=>o.zone===t.zone&&o.open)?'available':'unavailable'} aria-hidden><span style={{width:Math.min(100,t.guests/t.capacity*100)+'%'}}/></div>}
            <p className={s.sub}>{!t.open?'Zone closed':data.offers.some(o=>o.zone===t.zone&&o.open)?'Open for sale':'Unavailable for online booking'}</p></div>
          {data.canChange && <Sales show={selected.id} revision={selected.revision} open={t.open} zone={t.zone}/>}
        </div>)}
        </section>
      </section>:<section className={s.card}><h2>No matching shows</h2></section>}
    </div>
    <section className={s.card}>
      <div><h2>All dates · {allowed.map(v=>venues[v]).join(' and ')}</h2>
        <p className={s.sub}>Confirmed, checked-in and pending payment bookings across your venues.</p></div>
      <div className={s.tiles}>{[['Bookings',global.bookings],['Guests',global.guests],['Value',money(global.value)],
        ['Received',money(global.paid)],['Outstanding',money(global.due)]].map(([k,v])=>
        <div key={k} className={s.tile}><span>{k}</span><strong className="money">{typeof v==='number'?v.toLocaleString('en-ZA'):v}</strong></div>)}</div>
    </section>
  </div>;
}
