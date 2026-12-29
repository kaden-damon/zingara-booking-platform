import Link from 'next/link';
import {calendarSlot} from '../../lib/calendar-launch';
import {ManageBooking} from '../book/manage';
import {formatGuestAllocationSummary} from '@/lib/bookingGuestAllocations';
import {redirect,notFound} from 'next/navigation';
import {AuthError,requestAccess,signInPath} from '../../lib/auth';
import {RequestError} from '../../lib/access';
import {canStaff,staffVenues} from '../../lib/staff';
import {money,venues,showDate,zones,type Actor,type Venue} from '../../lib/common';
import {activeBuyouts,corporateCreate,corporateRecord} from '../../lib/corporate-desk';
import {packagesFor} from '../../lib/buyout-packages';
import {showPreference} from '../../lib/corporate-request';
import {getCorporateOperationsReadiness} from '@/lib/corporateBookingOperations';
import {Create,Editor,PackageEditor} from './forms';
import s from '../desk.module.css';
import {SectionNav} from '../section-nav';
import config from '../settings/settings.module.css';
import w from '../bookings/workspace.module.css';

const localTime=(at:number|string)=>new Date(at).toLocaleString('en-ZA',{
  timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short',
});

function Overview({record,user}:{user:Actor;record:ReturnType<typeof corporateRecord>}){
  const {ref,company,show,state,quote,enquiry,paid,balance,review}=record;
  const plan=state.buyout,requirements=plan?.components?.requirements;
  const ready=getCorporateOperationsReadiness(state.operations);
  const spent=state.seating.reduce((n,a)=>n+a.pax,0);
  const label=state.released?'Released':record.recovery||record.cancelled?'Cancelled':balance?paid?'Part paid':'Awaiting payment':'Confirmed';
  return <>
    <div className={s.top}><div><p className="eyebrow">{plan?'Full Show Buyout':'Corporate Direct'} · {ref}</p>
      <h1>{company}</h1></div><span className={s.pill}>{label}</span></div>
    <div className={s.actions}>
      <Link href={'/bookings?selected='+ref} prefetch={false} className="secondary">Booking Details</Link>
      {!state.released&&!record.recovery&&!record.cancelled&&show.plan&&canStaff(user,'tables:manage',show.venue)&&<Link href={'/floor?show='+show.id+'&booking='+ref} prefetch={false} className="secondary">Floor Studio</Link>}
      {!state.released&&show.prices&&<Link href={'/payments?ref='+ref} prefetch={false} className="secondary">Payments</Link>}
      {enquiry&&<Link href={'/enquiries?kind=corporate&q='+enquiry} prefetch={false} className="secondary">Enquiry {enquiry}</Link>}
      {quote&&<Link href={'/quotes?ref='+enquiry} prefetch={false} className="secondary">{quote.reference} · v{quote.version}</Link>}
    </div>
    <article className={s.card}><h2>{showDate(show.date)} · {show.time} · {venues[show.venue]}</h2>
      <p>{record.customer} · {state.guests} guests{record.attending&&' · Attending guest '+record.attending}</p>
      <div className={s.actions}>{state.seating.map(a=><span key={a.zoneId} className="zone-key" data-zone={a.zoneId}>{zones[a.zoneId]} × {a.pax}</span>)}
        {spent<state.guests&&<span className={s.pill}>{state.guests-spent} unallocated</span>}</div>
      {state.distribution&&<p>{formatGuestAllocationSummary(state.distribution.allocations)}</p>}
      {!!record.tables.length&&<p>Tables {record.tables.map(t=>t.code).join(', ')}</p>}
      {review.length>0&&!state.released&&<details><summary>Existing bookings to review · {review.length}</summary>
        <p className={s.sub}>These parties retain their original claims. Resolve seating and admission before service.</p>
        <div className={s.actions}>{review.map(r=><Link className={s.link} key={r.ref} href={'/bookings?selected='+r.ref} prefetch={false}>
          {r.ref} · {r.guests} guests</Link>)}</div></details>}
      {plan&&<details><summary>{plan.components?.packageName??plan.package.displayName} · {money(plan.components?state.total:plan.agreed)} agreed</summary>
        {plan.components&&<p>Original agreement · {plan.package.displayName} · {money(plan.agreed)}</p>}
        <p>Package v{plan.package.version} · {money(Math.round(plan.package.totalAmount*100))} · {plan.expected} expected
          {plan.final!=null&&' · '+plan.final+' final'}</p>
        <p>{plan.package.description}</p>{plan.package.exclusions.length>0&&<p>Excluded · {plan.package.exclusions.join(', ')}</p>}
        <dl className={w.figures}><dt>Base</dt><dd>{money(plan.base)}</dd><dt>VAT</dt><dd>{money(plan.vat)}</dd>
          <dt>Additional guests</dt><dd>{money(plan.additional)}</dd></dl>
        {record.agreement&&<p style={{overflowWrap:'anywhere'}}>Source · {record.agreement.sourceDocument}<br/>
          SHA-256 · {record.agreement.sourceSha256}</p>}
        {requirements&&<p>Meal requirements · {requirements.allocationUnconfirmed?
          requirements.sourceQuantity+' · Allocation unconfirmed':
          requirements.strictlyHalaal+' Strictly Halaal · '+requirements.kosher+' Kosher'} · Supplier orders unchanged</p>}
      </details>}
      <div className={s.tiles}>
        <div className={s.tile}><span>Agreed total</span><strong>{money(state.total)}</strong></div>
        <div className={s.tile}><span>Received</span><strong>{money(paid)}</strong></div>
        {!state.released&&<div className={s.tile}><span>{record.cancelled?'Original balance':'Outstanding'}</span><strong>{money(balance)}</strong></div>}
      </div>
      {paid>state.total&&<p>Unallocated payment · {money(paid-state.total)}</p>}
      <p>{record.cancelled?'Cancelled':state.checkout?(balance?'Deposit received':!state.total?'Promotion applied':'Paid in full'):state.basis!=='unpaid'?(state.released?'Invoice arrangement':balance?'Invoice outstanding':'Invoice paid by EFT'):'Full payment'}
      </p>
      <dl className={w.figures}>
        {!!state.checkout?.payment&&<><dt>Local checkout</dt><dd>{money(state.checkout.payment)}</dd><dt>Transaction fee</dt><dd>{money(state.checkout.fee)}</dd></>}
        <dt>Tickets</dt><dd>{money(state.ticket)}</dd><dt>Discount {state.promotion?.code}</dt><dd>{money(state.discount)}</dd>
        <dt>Gratuity</dt><dd>{money(state.gratuity)}</dd>
        {state.reduction&&<>
          <dt>Additional bar credit</dt><dd>{money(state.reduction.barCredit)}</dd>
          <dt>Refund review</dt><dd>{money(state.reduction.refundReview)}</dd>
          <dt>Forfeited</dt><dd>{money(state.reduction.forfeited)}</dd>
        </>}
      </dl>
      {!state.released&&!record.recovery&&!record.cancelled&&record.followup&&<details>
        <summary>{record.paymentStatus==='payment-received'?'Payment received':
          record.paymentStatus==='payment-follow-up-due'?'Payment follow-up due':'Awaiting payment follow-up'}</summary>
        <p>Payment due · {localTime(record.followup.deadline)} SAST</p>
        {record.reminderFiled?<p>Local reminder filed · {localTime(record.reminderFiled)} SAST</p>:
          !paid&&record.paymentStatus==='awaiting-payment-follow-up'&&<p>Reminder scheduled · {localTime(record.followup.reminder)} SAST</p>}
      </details>}
      {!!state.extras.length&&<div><h3>Saved add-ons and meals</h3>
        {state.extras.map(a=><p key={a.id}>{a.name} × {a.quantity} · {money(Math.round(a.price*100))} {a.description}</p>)}</div>}
      {record.selections&&<details><summary>Original enquiry preferences</summary>
        {showPreference(record.selections).map(([name,value])=><p key={name}>{name} · {value}</p>)}</details>}
      {record.requests&&<p>Requested · {record.requests}</p>}
      {record.notes&&<p>Operations · {record.notes}</p>}
    </article>
    {record.recovery&&<article className={s.card}>
      <h2>Corporate reinstatement</h2>
      <p>Expired · {localTime(record.recovery.expiredAt)} SAST</p>
      {record.recovery.seats.map(a=><p key={a.zoneId} className="zone-key" data-zone={a.zoneId}>{zones[a.zoneId]} · {a.pax} required · {a.available} available
        {a.deficit>0&&<strong> · Shortfall {a.deficit}</strong>}</p>)}
      {record.recovery.code==='READY'?<Editor key={record.version} record={record}/>:
        <p className={s.error}>{record.recovery.code==='PAYMENT_REQUIRED'?'Full payment is required before reinstatement.':
          record.recovery.code==='CAPACITY_BLOCKED'?'Resolve the capacity conflict before reinstatement.':
          'Check the show, table assignments and ticket history before reinstating.'}</p>}
    </article>}
    {!state.released&&!record.recovery&&!record.cancelled&&<>
      <div className={s.grid}>
      <article className={s.card}><h2>Function documents</h2>
        <div className={s.actions}>{([['function-brief','Function Brief',ready.function],['bar-brief','Bar Brief',ready.bar],['checklist','Checklist',ready.checklist]] as const)
          .map(([doc,title,status])=><a key={doc} className="secondary" href={'/api/corporate/brief?ref='+ref+'&document='+doc}>{title} · {status.completed}/{status.total}</a>)}</div>
        {state.operations.updatedAt&&<p className={s.sub}>Updated by {state.operations.updatedByName} · {state.operations.updatedAt.slice(0,10)}</p>}
      </article>
      <article className={s.card}><h2>Digital tickets · {record.tickets.filter(t=>t.status!=='cancelled').length}</h2>
        {plan&&<p>Ticket entitlement · {state.entitlement} of {state.guests}</p>}
        {!!balance?<p className={s.sub}>Full payment is required before admission.</p>:
          !!record.tickets.length&&<details><summary>Individual tickets</summary><div className={s.actions}>
            {record.tickets.map((t,i)=>t.status==='valid'?<a key={t.id} href={'/api/corporate/brief?ref='+ref+'&ticket='+t.id}
              target="_blank" rel="noreferrer" className={s.link}>Ticket {i+1} · QR</a>:<span key={t.id}>Ticket {i+1} · {t.status.replaceAll('_',' ')}</span>)}
          </div></details>}
      </article>
      </div>
      {(record.active||record.canReseat)&&<Editor record={record}/>}
      {record.cancellable&&<ManageBooking reference={ref} staff register/>}
    </>}
  </>;
}

function Buyouts({items}:{items:ReturnType<typeof activeBuyouts>}){
  return <><h1>Active Buyouts</h1>
    <div className={s.list}>{items.map(item=>
      <Link key={item.ref} className={s.row} prefetch={false} href={'/corporate?ref='+encodeURIComponent(item.ref)}>
        <div><strong>{item.company} · {item.name}</strong>
          <small>{venues[item.venue]} · {showDate(item.date)} · {item.time} · {item.guests} guests</small>
          {!!item.review&&<small>Existing bookings to review · {item.review}</small>}
        </div>
        <span className={s.link}>{item.ref}</span>
      </Link>)}
      {!items.length&&<p className={s.row}>No active Buyouts.</p>}
    </div></>;
}

export default async function Corporate({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const access=await requestAccess();
  if(!access)redirect(await signInPath());
  if(!canStaff(access.user,'bookings:manage'))redirect('/');
  const {mode,ref,show,enquiry,q,venue,slot}=await searchParams;
  if([mode,ref,show,enquiry,q,venue].some(Array.isArray)||mode&&!['buyout','packages','active'].includes(String(mode))||
    show!==undefined&&!/^[1-9]\d*$/.test(String(show))||enquiry!==undefined&&mode)notFound();
  const manage=canStaff(access.user,'settings:manage');
  if(mode&&mode!=='active'&&!manage||mode==='active'&&(ref||show||venue||q))notFound();
  let record,data,items,errorText;
  if(typeof ref==='string'||mode!=='packages'){
    try{
      if(mode==='active')items=activeBuyouts(access);
      else if(typeof ref==='string')record=corporateRecord(access,ref);
      else data=corporateCreate(access,show?Number(show):undefined,enquiry as string|undefined,String(q??''));
    }catch(error){
      if(error instanceof AuthError)notFound();
      if(!(error instanceof RequestError))throw error;
      errorText=error.message;
    }
  }
  if(slot!==undefined&&(!show||!data||calendarSlot(data.show)!==slot))return <div className={s.wrap}>
    <p role="alert">The show changed. Select it again in the calendar.</p><Link className={s.link} href="/calendar">Show calendar</Link></div>;
  let content;
  if(items)content=<Buyouts items={items}/>;
  else if(record)content=<Overview user={access.user} key={record.version} record={record}/>;
  else if(data)content=<Create key={data.version+String(mode)+data.search} data={data} buyout={mode==='buyout'}/>;
  else if(errorText)content=<p className={s.error} role="alert">{errorText}</p>;
  else{
      const scope=staffVenues(access.user,'settings:manage');
      const current=String(venue??scope[0]) as Venue;
      if(!scope.includes(current))notFound();
      access.check();
      const packages=packagesFor(current);
      content=<><div className={s.bar}><h1>Buyout packages</h1><div className={s.actions}>{scope.map(k=><Link key={k} href={'/corporate?mode=packages&venue='+k}
        className="secondary" aria-current={current===k?'page':undefined} prefetch={false}>{venues[k as Venue]}</Link>)}</div></div>
        <p className={s.sub}>New versions apply to future agreements at {venues[current]}.</p>
        <div className={config.modules}>{packages.map(p=><PackageEditor key={current+p.id} item={p} venue={current}/>)}</div></>;
  }
  return <div className={s.wrap}>
    <SectionNav label="Corporate" items={[
      {href:'/bookings?kind=corporate',label:'Corporate bookings',active:!!record},
      {href:'/corporate',label:'Corporate Direct',active:!record&&!mode},
      {href:'/corporate?mode=active',label:'Active Buyouts',active:mode==='active'},
      ...manage?[
        {href:'/corporate?mode=buyout',label:'Full Show Buyout',active:mode==='buyout'},
        {href:'/corporate?mode=packages',label:'Buyout packages',active:mode==='packages'},
      ]:[],
    ]}/>
    {content}
  </div>;
}
