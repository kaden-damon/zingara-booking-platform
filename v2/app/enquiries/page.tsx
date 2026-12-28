import {EditorAction} from '../settings/editor';
import {ClipboardList} from 'lucide-react';
import {ShowField} from '../picker';
import {FilterPanel} from '../filter-panel';
import {showPreference} from '../../lib/corporate-request';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ChevronDown, ChevronLeft, ChevronRight, PhoneIncoming, Search, ListFilter, Inbox } from 'lucide-react';
import { requireActor } from '../../lib/auth';
import {staffVenues,canStaff} from '../../lib/staff';
import {enquiryLabels,actionLabels} from '../../lib/enquiry-labels';
import {reminders} from '../../lib/enquiry-actions';
import {EnquiryAction} from './action';
import { venues, showDate } from '../../lib/common';
import { enquiries, type EnquiryFilters } from '../../lib/enquiries';
import {ActiveFilters} from '../filter-chips';
import register from '../bookings/register.module.css';
import s from './enquiries.module.css';

const timestamp = new Intl.DateTimeFormat('en-ZA',{
  day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Africa/Johannesburg',
});

export default async function Enquiries({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const actor = await requireActor();
  const scope=staffVenues(actor,'waitlist:manage');
  if (!scope.length||!canStaff(actor,'bookings:manage')) redirect('/');
  const params = await searchParams;
  const filters: EnquiryFilters = {};
  for (const key of ['q','kind','source','venue','show','status','size','follow','view','owner','archive','page'] as const) {
    const value=params[key];
    if (typeof value==='string' && value.trim()) filters[key]=value.trim().slice(0,90);
  }
  const {rows,performances,page,pages,total} = enquiries(actor,filters);
  const performance=performances.find(show=>String(show.id)===filters.show);
  const summaries=reminders(actor);
  const expanded=filters.view==='expanded';
  const toggle='/enquiries?'+new URLSearchParams({...filters,view:expanded?'compact':'expanded'});
  const href = (n:number) => '/enquiries?'+new URLSearchParams({...filters,page:String(n)});
  return <div className={register.wrap}>
    <div className={register.heading}><div><h1>Enquiries</h1><span>{total.toLocaleString('en-ZA')} {total===1?'result':'results'}</span></div>
    <div className={register.actions}>
      <Link className="secondary" href="/quotes" prefetch={false}>Quotations</Link>
      <Link className="secondary" href={toggle} prefetch={false}>{expanded?'Compact':'Expanded'} view</Link>
      {filters.kind==='waitlist'&&<a className="secondary" href={'/api/enquiries?'+new URLSearchParams(filters)} target="_blank" rel="noopener">Print filtered Waitlist</a>}
    </div>
    </div>
    {!!summaries.length&&<EditorAction title="Daily guest list" icon={<ClipboardList size={15} aria-hidden/>}><div className={s.digest}>
      {summaries.map(item=><details key={item.day+item.venue}>
        <summary>{showDate(item.day)} · {venues[item.venue]} · {item.entries.length} outstanding</summary>
        <p>Guests waiting · {item.entries.reduce((n,row)=>n+row.guests,0)}</p>
        {item.entries.map(row=><Link href={'/enquiries?q='+row.ref} key={row.ref}>{row.ref} · {row.guests} guests · {enquiryLabels[row.state]}</Link>)}
      </details>)}
    </div></EditorAction>}
    <FilterPanel>
      <form className={register.filters} key={href(page)} action="/enquiries">
        <div className={register.criteria}>
        <label className={register.search}><Search size={17}/><input className="field" name="q" aria-label="Reference" placeholder="Name, reference or contact" maxLength={90} defaultValue={filters.q}/></label>
        <ShowField className="field" name="show" aria-label="Show" defaultValue={filters.show}>
          <option value="">All shows</option>
          {performances.map(show=><option data-day={show.date} key={show.id} value={show.id}>{showDate(show.date)} · {venues[show.venue]} · {show.time}</option>)}
        </ShowField>
        <select className="field" name="kind" aria-label="Enquiry type" defaultValue={filters.kind}>
          <option value="">All enquiries</option><option value="corporate">Corporate</option><option value="waitlist">Waitlist</option>
        </select>
        <select className="field" name="source" aria-label="Enquiry source" defaultValue={filters.source}>
          <option value="">All sources</option><option value="waitlist">Waitlist</option><option value="secret-guest-list">Secret Guest List</option>
        </select>
        <select className="field" name="venue" aria-label="Venue" defaultValue={filters.venue}>
          <option value="">Both venues</option>
          {Object.entries(venues).filter(([id])=>scope.includes(id)).map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select>
        <select className="field" name="status" aria-label="Enquiry status" defaultValue={filters.status}>
          <option value="">All statuses</option>
          {Object.entries(enquiryLabels).map(([key,name])=><option value={key} key={key}>{name}</option>)}
        </select>
        </div>
        <details className={register.more} open={!!(filters.size||filters.follow||filters.owner||filters.archive)}>
          <summary><ListFilter size={16} aria-hidden/>More filters</summary>
          <div>
        <label>Guest count<select className="field" name="size" aria-label="Guest count" defaultValue={filters.size}>
          <option value="">All guest counts</option><option value="1-2">1–2 guests</option><option value="3-4">3–4 guests</option>
          <option value="5-6">5–6 guests</option><option value="7-plus">7+ guests</option>
        </select></label>
        <label>Follow-up<select className="field" name="follow" aria-label="Follow-up" defaultValue={filters.follow}>
          <option value="">All follow-ups</option><option value="due">Due now</option><option value="scheduled">Scheduled</option>
          <option value="callback">Call requested</option>
        </select></label>
        <label>Assignment<select className="field" name="owner" aria-label="Assignment" defaultValue={filters.owner}>
          <option value="">All assignments</option><option value="mine">Assigned to me</option><option value="free">Unassigned</option>
        </select></label>
        <label>Archive<select className="field" name="archive" aria-label="Archive" defaultValue={filters.archive}>
          <option value="">Current</option><option value="archived">Archived</option><option value="all">Include archived</option>
        </select></label>
          </div>
        </details>
        <div className={register.actions}>
        {expanded&&<input type="hidden" name="view" value="expanded"/>}
        <button className="primary" type="submit">Apply</button>
        <Link href="/enquiries" prefetch={false}>Clear</Link>
        </div>
      </form>
    </FilterPanel>
    <ActiveFilters path="/enquiries" filters={filters}
      names={{q:'Search',kind:'Type',source:'Source',venue:'Venue',show:'Show',status:'Status',size:'Guest count',
        follow:'Follow-up',owner:'Assignment',archive:'Archive'}}
      display={{show:performance?showDate(performance.date)+' · '+venues[performance.venue]+' · '+performance.time:undefined,
        venue:Object.entries(venues).find(([key])=>key===filters.venue)?.[1],
        status:Object.entries(enquiryLabels).find(([key])=>key===filters.status)?.[1]}}/>
    {rows.length ? <div className={register.list}>
      <div className={s.columns}><span>Guest or company</span><span>Show</span><span>Party</span><span>Enquiry</span></div>
      {rows.map(item=><details key={item.ref+expanded} open={expanded||undefined} className={s.row}>
        <summary>
          <span><strong>{item.company || item.name}</strong><small>{item.ref}</small></span>
          <span>{venues[item.venue]}<small>{showDate(item.date)} · {item.time}</small></span>
          <span>{item.guests} {item.guests===1?'guest':'guests'}{item.section && <small>{item.section}</small>}</span>
          <span className={s.kind} data-kind={item.kind}>{item.kind==='corporate'?'Corporate':item.secret?'Secret Guest List':'Waitlist'}
            <small>{item.archived?'Archived · ':''}{enquiryLabels[item.status]}{item.assignee?' · '+item.assignee:''}</small>
            {!!item.due&&<small>{timestamp.format(item.due)} SAST</small>}
            {!!item.callback && <span><PhoneIncoming size={13} aria-hidden/> Call requested</span>}
          </span>
          <ChevronDown className={s.chevron} aria-hidden size={16}/>
        </summary>
        <dl>
          <div><dt>Contact</dt><dd>{item.name}</dd></div>
          <div><dt>Email</dt><dd>{item.email}</dd></div>
          <div><dt>Mobile</dt><dd>{item.phone}</dd></div>
          <div><dt>Received</dt><dd>{timestamp.format(new Date(item.created.replace(' ','T')+'Z'))} SAST</dd></div>
          {item.corporate&&showPreference(JSON.parse(item.corporate)).map(([title,value])=><div key={title} className={s.requests}><dt>{title}</dt><dd>{value}</dd></div>)}
          {item.kind==='corporate'&&<div><dt>Quotation</dt><dd><Link href={'/quotes?ref='+item.ref} prefetch={false}>Open quotation</Link></dd></div>}
          {item.requests && <div className={s.requests}><dt>Requests</dt><dd>{item.requests}</dd></div>}
          {item.kind==='waitlist'&&<div><dt>Public seating</dt><dd>{item.availability}</dd></div>}
          {item.kind==='corporate'&&!item.linked&&!item.archived&&['quote-sent','confirmed'].includes(item.status)&&canStaff(actor,'bookings:manage',item.venue)&&
            <div><dt>Booking</dt><dd><Link href={'/corporate?enquiry='+item.ref} prefetch={false}>Convert to booking</Link></dd></div>}
          {item.linked&&<div><dt>Linked booking</dt><dd><Link href={'/bookings?selected='+item.linked}>{item.linked}</Link></dd></div>}
        </dl>
        <EnquiryAction key={item.revision} reference={item.ref} status={item.status} wait={item.kind==='waitlist'}
          revision={item.revision} assigned={!!item.assigned} follow={!!item.due} archived={!!item.archived}
          release={!!item.assigned&&(item.assigned===actor.id||actor.role==='owner')}/>
        {!!item.history.length&&<ol className={s.history}>{item.history.map((entry,i)=><li key={i}>
          <b>{actionLabels[entry.action]} · {enquiryLabels[entry.after_status]}</b>
          <small>{entry.staff} · {timestamp.format(entry.at)} SAST</small>
          {entry.action==='follow'&&entry.due&&<p>{timestamp.format(entry.due)} SAST</p>}
          {entry.note&&<p>{entry.note}</p>}
        </li>)}</ol>}
      </details>)}
    </div> : <section className={register.empty}><Inbox size={28} aria-hidden/>
      {Object.keys(filters).length ? <><h2>No matching enquiries</h2><Link prefetch={false} href="/enquiries" className="secondary">Clear filters</Link></> :
        <><h2>No enquiries yet</h2><p>Corporate and Waitlist requests will appear here.</p></>}
    </section>}
    {pages>1 && <nav className={register.pager} aria-label="Enquiry pages">
      {page>1 && <Link prefetch={false} className="icon" href={href(page-1)} aria-label="Previous page"><ChevronLeft size={18}/></Link>}
      <span>{page} of {pages}</span>
      {page<pages && <Link prefetch={false} className="icon" href={href(page+1)} aria-label="Next page"><ChevronRight size={18}/></Link>}
    </nav>}
  </div>;
}
