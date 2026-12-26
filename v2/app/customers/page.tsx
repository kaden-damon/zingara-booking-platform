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
import s from '../desk.module.css';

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
      <div className={s.actions}><Link className="secondary" href={people?'/customers?tab=companies':'/customers'}>{people?'Companies':'Customers'}</Link>
        {manage&&people&&<Link className="secondary" href={duplicates?'/customers':'/customers?duplicates=1'}>{duplicates?'Close duplicates':'Potential duplicates'}</Link>}
        {manage&&<Link href={path('new')} className="primary">New {label}</Link>}
      </div>
    </div>
    {duplicates&&<section className={s.card}>
      <h2>Potential duplicates</h2><p className={s.sub}>Only records with precise booking times can be compared.</p>
      {!duplicates.length&&<p>No possible duplicates found.</p>}
      {duplicates.map((group,index)=><details key={index}>
        <summary>{group.confidence} · {group.records.length} bookings · {group.capacityImpact} guests at risk of double-counting</summary>
        <p>{group.whyFlagged}</p>
        {group.records.map(r=><div className={s.card} key={r.id}>
          <Link className={s.link} href={'/bookings?selected='+r.reference}>{r.reference} · {r.customer}</Link>
          <p>{r.showLabel} · {r.seatingZone} · {r.pax} guests · {r.status}</p>
          <p>Value {money(Math.round(r.amount*100))} · Paid {money(Math.round(r.amountPaid*100))} · Outstanding {money(Math.round(r.outstanding*100))}</p>
          <small>{r.source} · {r.createdAt} · {r.tableAssignments.join(', ')||'Unassigned'} · {r.ticketCount} tickets</small>
        </div>)}
      </details>)}
    </section>}
    <form className={s.tools} action="/customers" key={tab+filter.search+venue}>
      <input type="hidden" name="tab" value={tab}/>
      <input className="field" type="search" name="search" aria-label={'Search '+tab} placeholder={'Search '+tab} maxLength={200} defaultValue={filter.search}/>
      <select className="field" name="venue" defaultValue={venue} aria-label="Filter by venue"><option value="all">All venues</option>
        {scope.map(v=><option value={v} key={v}>{venues[v as Venue]}</option>)}</select>
      <select className="field" name="archived" defaultValue={filter.archived} aria-label="Archive scope">
        {Object.entries(archiveOptions).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select>
      <button className="secondary">Search</button><Link className={s.link} href={'/customers?tab='+tab}>Clear</Link>
    </form>
    {manage&&people&&<ExportCustomers filter={filter} crm={crm}/>}
    {!!get('id')&&!creating&&!row&&<p role="alert">Record unavailable.</p>}
    <div className={row||creating?s.grid:undefined}>
      <div className={s.list}><div className={s.row}><b>{total} {total===1?label:tab}</b></div>
        {customers.map(c=><div key={c.id} className={s.row}>
          <div><Link href={path(c.id)} prefetch={false} className={s.link}>{c.name}</Link>
            <small>{[c.email,c.mobile,c.companies].filter(Boolean).join(' · ')}</small>
            <small>{c.visits} bookings{c.archived?' · Archived':''}</small>
          </div>
          {manage&&<input type="checkbox" name="customer" form="customers-export" value={projectionKey(c.id)} aria-label={'Select '+c.name}/>}
        </div>)}
        {companies.map(c=><Link key={c.id} className={s.row} href={path(c.id)} prefetch={false}>
          <div><b>{c.legalName}</b><small>{venues[c.location]} · {c.contacts} contacts{c.archived?' · Archived':''}</small></div>
        </Link>)}
        {!total&&<p className={s.row}>No matching records.</p>}
        {pages>1&&<div className={s.row}>{page>1&&<Link href={path('',page-1)}>Previous</Link>}<span>{page} of {pages}</span>
          {page<pages&&<Link href={path('',page+1)}>Next</Link>}</div>}
      </div>
      {(row||creating)&&<article className={s.card} id="profile" key={tab+id+'-'+base.revision}>
        <div className={s.top}><h2>{creating?'New '+label:values.name??values.legalName}</h2><Link className={s.link} href={path()}>Close</Link></div>
        {writable&&!row?.archived?<EditProfile {...base} values={values} scope={scope}/>:
          Object.entries(fields).map(([k,v])=>values[k]&&<p key={k}>{v} · {values[k]}</p>)}
        {detail&&row&&<>
          {crm&&detail.customer&&!detail.customer.restricted&&<Pauses customer={id} data={pauses(user,id)}/>}
          {detail.customer&&<div className={s.form}><h3>Companies</h3>
            {detail.customer.importedCompany&&<p>Imported company ID {detail.customer.importedCompany}</p>}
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
          <details><summary>Booking history · {detail.history.length}</summary>
            {detail.history.map(b=><div key={String(b.ref)} className={s.card}>
              {manage?<Link className={s.link} href={'/bookings?selected='+b.ref}>{String(b.ref)}</Link>:<b>{String(b.ref)}</b>}
              <p>{showDate(String(b.date))} · {venues[b.venue as Venue]} · {String(b.status)}{b.archived?' · Archived':''}</p>
              <p>Purchaser · {String(b.purchaser)}<br/>Attending guest · {String(b.attending)}</p>
              <p>{Number(b.guests)} guests · {money(Number(b.total))} · Paid {money(Number(b.paid))} · Balance {money(Number(b.balance))}</p>
            </div>)}
          </details>
          {!!detail.actions.length&&<details><summary>Profile history</summary>
            {detail.actions.map(a=><div className={s.row} key={String(a.created)+String(a.action)}>
              <p>{String(a.action)} · {JSON.parse(String(a.changes)).join(', ')}</p><small>{String(a.actor)} · {String(a.created)} UTC</small>
            </div>)}
          </details>}
          {owner&&<Command data={{...base,action:row.archived?'restore':'archive'}} label={row.archived?'Restore':'Archive'}>
            <input className="field" required minLength={3} maxLength={255} name="reason" placeholder="Reason" aria-label="Archive reason"/>
          </Command>}
        </>}
      </article>}
    </div>
  </div>
}
