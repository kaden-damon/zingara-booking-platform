import {FilterPanel} from '../filter-panel';
import {pauses} from '../../lib/communications-pauses';
import {Pauses} from './pauses';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requireActor} from '../../lib/auth';
import {canStaff} from '../../lib/staff';
import {money,venues,showDate,type Venue} from '../../lib/common';
import {RequestError} from '../../lib/access';
import {companyFields,personFields,archiveOptions,projectionKey} from '../../lib/customer-fields';
import {potentialDuplicates} from '../../lib/customer-duplicates';
import {customerDirectory,customerDetail,customerPermissions} from '../../lib/customers';
import {Command,EditProfile,ExportCustomers} from './action';
import {ChevronRight,Plus,Search} from 'lucide-react';
import {SectionNav} from '../section-nav';
import {ActiveFilters} from '../filter-chips';
import {Detail,DetailPanel} from '../bookings/detail';
import w from '../bookings/workspace.module.css';
import s from '../desk.module.css';
import d from './directory.module.css';

export default async function Customers({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const user=await requireActor();
  if(!canStaff(user,'bookings:manage')&&!canStaff(user,'crm:read'))redirect('/');
  const params=await searchParams;
  const get=(k:string)=>typeof params[k]==='string'?params[k].trim().slice(0,200):'';
  const tab=get('tab')==='companies'?'companies':'customers',people=tab==='customers';
  const {scope,manage,crm,owner}=customerPermissions(user);
  const venue=scope.includes(get('venue'))?get('venue'):'all';
  const filter={venue,search:get('search'),archived:Object.hasOwn(archiveOptions,get('archived'))?get('archived'):'active',page:get('page')};
  const {customers,companies,total,page,pages}=customerDirectory(user,tab,filter);
  const path=(id:number|string='',p=page)=>'/customers?'+new URLSearchParams({...filter,page:String(p),id:String(id),tab})+(id?'#profile':'');
  const creating=manage&&get('id')==='new',id=Number(get('id'));
  let detail:ReturnType<typeof customerDetail>|undefined;
  if(id&&Number.isSafeInteger(id)){
    try{detail=customerDetail(user,tab,id)}
    catch(error){if(!(error instanceof RequestError))throw error}
  }
  const row=detail?.customer??detail?.firm;
  const writable=manage&&!detail?.customer?.restricted;
  const title=people?'Customers':'Companies',label=people?'customer':'company';
  const fields=people?personFields:companyFields;
  const values=Object.fromEntries(Object.keys(fields).map(k=>[k,String((row as Record<string,unknown>|undefined)?.[k]??'')]));
  const base={tab,id:row?.id??null,revision:row?.revision??0} as const;
  const duplicates=manage&&get('duplicates')==='1'?potentialDuplicates(user):null;
  const lookup=get('company');
  const options=detail?.customer&&writable&&lookup?customerDirectory(user,'companies',{search:lookup,venue:detail.customer.location??'all'}).companies:[];
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Box Office</p><h1>{title}</h1></div>
      <div className={s.actions}>
        {manage&&people&&<ExportCustomers filter={filter} crm={crm}/>}
        {manage&&people&&<Link className="secondary" href={duplicates?'/customers':'/customers?duplicates=1'}>{duplicates?'Close duplicates':'Potential duplicates'}</Link>}
        {manage&&<Link href={path('new')} scroll={false} className="primary"><Plus size={16} aria-hidden/>New {label}</Link>}
      </div>
    </div>
    <SectionNav label="Directory" items={[
      {href:'/customers',label:'Customers',active:people},
      {href:'/customers?tab=companies',label:'Companies',active:!people},
    ]}/>
    {duplicates&&<section className={s.card}>
      <h2>Potential duplicates</h2><p className={s.sub}>Only records with precise booking times can be compared.</p>
      {!duplicates.length&&<p>No possible duplicates found.</p>}
      {duplicates.map((group,index)=><details key={index}>
        <summary>{group.confidence} · {group.records.length} bookings · {group.capacityImpact} guests at risk of double-counting</summary>
        <p>{group.whyFlagged}</p>
        {group.records.map(r=><div className={w.panel} key={r.id}>
          <Link className={s.link} href={'/bookings?selected='+r.reference}>{r.reference} · {r.customer}</Link>
          <p>{r.showLabel} · {r.seatingZone} · {r.pax} guests · {r.status}</p>
          <dl className={w.figures}><dt>Value</dt><dd>{money(Math.round(r.amount*100))}</dd>
            <dt>Paid</dt><dd>{money(Math.round(r.amountPaid*100))}</dd>
            <dt>Outstanding</dt><dd>{money(Math.round(r.outstanding*100))}</dd></dl>
          <small>{r.source} · {r.createdAt} · {r.tableAssignments.join(', ')||'Unassigned'} · {r.ticketCount} tickets</small>
        </div>)}
      </details>)}
    </section>}
    <FilterPanel>
      <form className={d.filters} action="/customers" key={tab+filter.search+venue+filter.archived}>
        <input type="hidden" name="tab" value={tab}/>
        <label><Search size={17} aria-hidden/><input className="field" type="search" name="search" aria-label={'Search '+tab} placeholder={'Search '+tab} maxLength={200} defaultValue={filter.search}/></label>
        <select className="field" name="venue" defaultValue={venue} aria-label="Filter by venue"><option value="all">All venues</option>
          {scope.map(v=><option value={v} key={v}>{venues[v as Venue]}</option>)}</select>
        <select className="field" name="archived" defaultValue={filter.archived} aria-label="Archive scope">
          {Object.entries(archiveOptions).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select>
        <div className={s.actions}><button className="secondary">Search</button><Link className={s.link} href={'/customers?tab='+tab}>Clear</Link></div>
      </form>
    </FilterPanel>
    <ActiveFilters path="/customers" filters={{...filter,tab}} names={{search:'Search',venue:'Venue',archived:'Records'}}
      defaults={{venue:'all',archived:'active'}} display={{venue:venues[venue as Venue],archived:archiveOptions[filter.archived as keyof typeof archiveOptions]}}/>
    {!!get('id')&&!creating&&!row&&<p role="alert">Record unavailable.</p>}
    <div className={s.list}>
      <div className={d.labels}>
        <strong>{total.toLocaleString('en-ZA')} {total===1?label:tab}</strong>
        <span>{people?'Contact details':'Venue'}</span>
        <span>{people?'Bookings':'Contacts'}</span>
        {manage&&people&&<span>Select</span>}
      </div>
      {customers.map(c=><div key={c.id} className={d.person}>
        <Link href={path(c.id)} scroll={false} prefetch={false} className={d.record}>
          <div><strong>{c.name}</strong>{c.archived&&<small>Archived</small>}{c.companies&&<small>{c.companies}</small>}</div>
          <div><span>{c.email||c.mobile||<span className={d.missing}>—</span>}</span>{c.email&&c.mobile&&<small>{c.mobile}</small>}</div>
          <span>{c.visits.toLocaleString('en-ZA')} <em>{c.visits===1?'booking':'bookings'}</em></span><ChevronRight size={16} aria-hidden/>
        </Link>
        {manage&&<label><input type="checkbox" name="customer" form="customers-export" value={projectionKey(c.id)} aria-label={'Select '+c.name}/></label>}
      </div>)}
      {companies.map(c=><div className={d.person} key={c.id}>
        <Link className={d.record} href={path(c.id)} scroll={false} prefetch={false}>
          <div><strong>{c.legalName}</strong>{c.archived&&<small>Archived</small>}</div>
          <span>{venues[c.location]}</span><span>{c.contacts.toLocaleString('en-ZA')} <em>{c.contacts===1?'contact':'contacts'}</em></span><ChevronRight size={16} aria-hidden/>
        </Link>
      </div>)}
      {!total&&<p className={d.empty}>No matching records.</p>}
      {pages>1&&<nav aria-label="Directory pages" className={d.pager}>{page>1&&<Link className={s.link} href={path('',page-1)}>Previous</Link>}<span>{page} of {pages}</span>
        {page<pages&&<Link className={s.link} href={path('',page+1)}>Next</Link>}</nav>}
    </div>
    {(row||creating)&&<Detail key={tab+id+'-'+lookup} tabs={row&&detail?['Profile','Connections','History']:undefined}
      initial={lookup&&row&&detail?'Connections':undefined} label={people?'Customer profile':'Company profile'} back={path()} id="profile"
      heading={<><p className="eyebrow">{people?'Customer':'Company'}{row?.archived?' · Archived':''}</p>
        <h2>{creating?'New '+label:values.name??values.legalName}</h2></>}>
      <DetailPanel name="Profile">
        <article className={d.profile} key={tab+id+'-'+base.revision}>
          {writable&&!row?.archived?<EditProfile {...base} values={values} scope={scope}/>:
            <div className={w.fields}>{Object.entries(fields).map(([k,v])=>values[k]&&<div key={k}><small>{v}</small><p>{values[k]}</p></div>)}</div>}
          {detail&&row&&<>
            {crm&&detail.customer&&!detail.customer.restricted&&<Pauses customer={id} data={pauses(user,id)}/>}
            {owner&&<details><summary>{row.archived?'Restore':'Archive'} {label}</summary><Command data={{...base,action:row.archived?'restore':'archive'}} label={row.archived?'Restore':'Archive'}>
              <input className="field" required minLength={3} maxLength={255} name="reason" placeholder="Reason" aria-label="Archive reason"/>
            </Command></details>}
          </>}
        </article>
      </DetailPanel>
      {detail&&row&&<>
        <DetailPanel name="Connections">
          <article className={d.profile}>
            {detail.customer&&<div className={s.form}><h3>Companies</h3>
              {detail.customer.importedCompany&&<p>Imported company ID {detail.customer.importedCompany}</p>}
              {!detail.linked.length&&!detail.customer.importedCompany&&<p>No linked companies.</p>}
              {detail.linked.map(c=><div className={s.top} key={String(c.id)}>
                <Link href={'/customers?tab=companies&id='+c.id+'#profile'} className={s.link}>{String(c.legalName)}{c.archived?' · Archived':''}</Link>
                {writable&&!row.archived&&<Command data={{...base,action:'unlink',company:c.id,companyRevision:c.revision}} label="Unlink"/>}
              </div>)}
              {writable&&!row.archived&&<>
                <form action="/customers#profile" className={s.tools}>
                  <input type="hidden" name="id" value={row.id}/>
                  <input className="field" name="company" placeholder="Company name" aria-label="Company name" defaultValue={lookup} required/>
                  <button className="secondary">Find company</button>
                </form>
                {lookup&&!options.length&&<p>No companies found.</p>}
                {options.filter(c=>!detail!.linked.some(link=>link.id===c.id)).map(c=><Command label={'Link '+c.legalName} key={c.id} data={{...base,
                  action:'link',company:c.id,companyRevision:c.revision}}/>)}
              </>}
            </div>}
            {!!detail.matches.length&&<div><h3>Matching contact details</h3>{detail.matches.map(m=><div key={String(m.id)}>
              <Link className={s.link} href={path(String(m.id))}>{String(m.name)}</Link> · {String(m.email)} · {String(m.mobile)}
              {m.signature&&<details><summary>Review duplicate profile</summary>
                <p>Keep this customer and link {m.refs.join(', ')}. The duplicate profile will be archived.</p>
                <Command label="Confirm merge" data={{...base,action:'merge',duplicate:m.id,signature:m.signature}}>
                  <input className="field" name="reason" aria-label="Management note" placeholder="Management note" minLength={5} maxLength={255} required/>
                </Command>
              </details>}
            </div>)}</div>}
            {detail.firm&&<div><h3>Linked contacts</h3>
              {!detail.contacts.length&&<p>No linked contacts.</p>}
              {detail.contacts.map(c=><p key={String(c.id)}><Link className={s.link} href={'/customers?id='+c.id+'#profile'}>{String(c.name)}</Link>{c.archived?' · Archived':''}</p>)}
            </div>}
          </article>
        </DetailPanel>
        <DetailPanel name="History">
          <article className={d.profile}>
            <h3>Booking history · {detail.history.length}</h3>
            {!detail.history.length&&<p>No bookings linked to this {label}.</p>}
            {detail.history.map(b=><div key={String(b.ref)} className={w.panel}>
              {manage?<Link className={s.link} href={'/bookings?selected='+b.ref}>{String(b.ref)}</Link>:<b>{String(b.ref)}</b>}
              <p>{showDate(String(b.date))} · {venues[b.venue as Venue]} · {String(b.status)}{b.archived?' · Archived':''}</p>
              <p>Purchaser · {String(b.purchaser)}<br/>Attending guest · {String(b.attending)}</p>
              <dl className={w.figures}><dt>{Number(b.guests)} {Number(b.guests)===1?'guest':'guests'}</dt><dd>{money(Number(b.total))}</dd>
                <dt>Paid</dt><dd>{money(Number(b.paid))}</dd><dt>Balance</dt><dd>{money(Number(b.balance))}</dd></dl>
            </div>)}
            {!!detail.actions.length&&<details><summary>Profile history</summary>
              {detail.actions.map(a=><div className={s.row} key={String(a.created)+String(a.action)}>
                <p>{String(a.action)} · {JSON.parse(String(a.changes)).join(', ')}</p><small>{String(a.actor)} · {String(a.created)} UTC</small>
              </div>)}
            </details>}
          </article>
        </DetailPanel>
      </>}
    </Detail>}
  </div>
}
