import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ChevronDown, ChevronLeft, ChevronRight, PhoneIncoming, Search } from 'lucide-react';
import { requireActor } from '../../lib/auth';
import { venues, showDate } from '../../lib/common';
import { enquiries, type EnquiryFilters } from '../../lib/enquiries';
import register from '../bookings/register.module.css';
import s from './enquiries.module.css';

const timestamp = new Intl.DateTimeFormat('en-ZA',{
  day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Africa/Johannesburg',
});

export default async function Enquiries({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const actor = await requireActor();
  if (actor.role !== 'owner') redirect('/');
  const params = await searchParams;
  const filters: EnquiryFilters = {};
  for (const key of ['q','kind','venue','show','page'] as const) {
    const value=params[key];
    if (typeof value==='string' && value.trim()) filters[key]=value.trim().slice(0,90);
  }
  const {rows,performances,page,pages,total} = enquiries(actor,filters);
  const href = (n:number) => '/enquiries?'+new URLSearchParams({...filters,page:String(n)});
  return <div className={register.wrap}>
    <div className={register.heading}><h1>Enquiries</h1><span>{total} {total===1?'result':'results'}</span></div>
    <form className={register.filters} key={href(page)} action="/enquiries">
      <label className={register.search}><Search size={17}/><input className="field" name="q" aria-label="Reference" placeholder="Search reference" maxLength={90} defaultValue={filters.q}/></label>
      <select className="field" name="kind" aria-label="Enquiry type" defaultValue={filters.kind}>
        <option value="">All enquiries</option><option value="corporate">Corporate</option><option value="waitlist">Waitlist</option>
      </select>
      <select className="field" name="venue" aria-label="Venue" defaultValue={filters.venue}>
        <option value="">Both venues</option>
        {Object.entries(venues).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select>
      <select className="field" name="show" aria-label="Performance" defaultValue={filters.show}>
        <option value="">All performances</option>
        {performances.map(show=><option key={show.id} value={show.id}>{showDate(show.date)} · {venues[show.venue]} · {show.time}</option>)}
      </select>
      <button className="primary" type="submit">Apply</button>
      <Link href="/enquiries" prefetch={false}>Clear</Link>
    </form>
    {rows.length ? <div className={register.list}>
      {rows.map(item=><details key={item.ref} className={s.row}>
        <summary>
          <span><strong>{item.company || item.name}</strong><small>{item.ref}</small></span>
          <span>{venues[item.venue]}<small>{showDate(item.date)} · {item.time}</small></span>
          <span>{item.guests} {item.guests===1?'guest':'guests'}{item.section && <small>{item.section}</small>}</span>
          <span className={s.kind} data-kind={item.kind}>{item.kind==='corporate'?'Corporate':'Waitlist'}
            {!!item.callback && <span><PhoneIncoming size={13} aria-hidden/> Call requested</span>}
          </span>
          <ChevronDown className={s.chevron} aria-hidden size={16}/>
        </summary>
        <dl>
          <div><dt>Contact</dt><dd>{item.name}</dd></div>
          <div><dt>Email</dt><dd>{item.email}</dd></div>
          <div><dt>Mobile</dt><dd>{item.phone}</dd></div>
          <div><dt>Received</dt><dd>{timestamp.format(new Date(item.created.replace(' ','T')+'Z'))} SAST</dd></div>
          {item.requests && <div className={s.requests}><dt>Requests</dt><dd>{item.requests}</dd></div>}
        </dl>
      </details>)}
    </div> : <section className={register.empty}>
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
