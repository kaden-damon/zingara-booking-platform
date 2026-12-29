'use client';

import dates from './availability.module.css';
import {AvailabilityMark,AvailabilityLegend,availabilityLabels} from './availability';
import {CalendarGrid} from '../calendar-grid';
import {calendarDate} from '../calendar-days';
import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import PublicBookingCountdown from '@/app/PublicBookingCountdown';
import Form from 'next/form';
import MaintenanceFallback from '../operations/maintenance/MaintenanceFallback';
import type {publicMaintenance} from '../../lib/maintenance';
import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowLeft, ArrowRight, Box, ArrowUpRight, CalendarDays, Check, ChevronLeft, ChevronRight, CircleCheck, Clock3,
  CircleX, Download, MapPin, Martini, Minus, Plus, ReceiptText, Ticket, UsersRound, Utensils,
} from 'lucide-react';
import {blankCorporate,type CorporatePreference} from '../../lib/corporate-request';
import {CorporateFields,Preference} from './corporate';
import {ManageBooking,Settlement} from './manage';
import {useBookingFunnel} from './funnel';
import {CancellationTerms,CheckoutPayment,Evening,PaymentTerms} from './disclosures';
import { money, showDate, venues, type Performance, type Zone, type Venue } from '../../lib/common';
import {Tent} from './tent';
import {seatingOption} from '../../lib/tent';
import {dateSignal} from '../availability-signal';
import { fits, isSoldOut, ticketDocumentRequest, type GuestInfo, type GuestDraft, type Summary, type GuestOrder, type AttendanceReply, type AttendanceState } from '../../lib/guest-types';
import s from './book.module.css';

const inclusionIcons = [Martini, Utensils, Clock3];

async function post<T>(payload: unknown):Promise<T> {
  const response = await fetch('/api/book', {
    method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),
  }).catch(() => null);
  if (!response) throw new Error('Connection lost. Your details are still here. Check My bookings before retrying.');
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error ?? 'Could not confirm. Check My bookings before retrying.');
  return result;
}

function DatePicker({shows,switchedOff,choose,initial,openings,secretGuestList,today}:{today:string;shows:Performance[];switchedOff:string[];secretGuestList:boolean;choose:(show:Performance,secret?:boolean)=>void;initial?:string;openings:GuestInfo['venues']}) {
  const months = Array.from(new Set(shows.map(show => show.date.slice(0,7))));
  const [selectedMonth,setMonth] = useState(initial?.slice(0,7) ?? months[0]);
  const [selected,setSelected] = useState(initial ?? '');
  const month = months.includes(selectedMonth) ? selectedMonth : months[0];
  if (!month) return <div className={s.empty}><CalendarDays size={25} aria-hidden/><p>No upcoming shows available.</p></div>;
  const index = months.indexOf(month);
  const first = calendarDate(month+'-01');
  const active = shows.filter(show => show.date.startsWith(month) && (show.bookable || isSoldOut(show)));
  const date = active.some(show => show.date === selected) ? selected : active.find(show => show.bookable)?.date ?? active[0]?.date;
  const selectedShows = active.filter(show => show.date===date);
  return <>
    <div className={s.month}>
      <button type="button" aria-label="Previous month" disabled={!index} onClick={() => setMonth(months[index-1])}><ChevronLeft size={17}/></button>
      <b aria-live="polite">{first.toLocaleDateString('en-ZA',{month:'long',year:'numeric',timeZone:'UTC'})}</b>
      <button type="button" aria-label="Next month" disabled={index===months.length-1} onClick={() => setMonth(months[index+1])}><ChevronRight size={17}/></button>
    </div>
    <div className={s.calendar+' '+dates.calendar}>
      <CalendarGrid month={month} monday>{(value,i) => {
        const dayShows = active.filter(show => show.date === value);
        const signal=dateSignal(dayShows);
        const hasShow=dayShows.length>0||shows.some(show=>show.date===value)||switchedOff.includes(value);
        return <button type="button" key={value} data-date={value} disabled={!dayShows.length}
          aria-current={value===today?'date':undefined} aria-pressed={value===date}
          data-availability={signal} data-scheduled={hasShow} aria-label={showDate(value)+', '+(hasShow?availabilityLabels[signal]:'No show')}
          onClick={() => setSelected(value)}><span>{i+1}</span>{hasShow&&<AvailabilityMark state={signal}/>}</button>;
      }}</CalendarGrid>
    </div>
    <AvailabilityLegend/>
    <div aria-live="polite" className={s.list}>
      {!date && <p className={s.empty}>No shows available this month.</p>}
      {selectedShows.map(show => {
        const sold = isSoldOut(show);
        const signal=dateSignal([show]);
        const timings = openings[show.venue].schedule.filter(([label])=>label==='Grounds Open'||label==='Show Starts');
        const slot = show.time.slice(0,5);
        const showSlot = selectedShows.length>1 || !timings.some(([,value])=>value===slot);
        return <Fragment key={show.id}><button type="button" data-show-id={show.id} className={s.choice+' '+s.showCard} onClick={() => choose(show)}>
          <span className={s.showDetails}>
            <span className={s.showHeading}>
              <b><AvailabilityMark state={signal}/><span className={s.statusLabel}>{availabilityLabels[signal]}, </span>{venues[show.venue]}</b>
              <span><time dateTime={show.date}>{showDate(show.date)}</time>{showSlot && <> · <time>{slot}</time></>}</span>
            </span>
            {timings.length>0 && <span className={s.timings}>
              {timings.map(([label,value])=><small key={label}>{label}<span> · </span><time>{value}</time></small>)}
            </span>}
            {!sold && show.fullOnly && <small className={s.paymentNote}>Full payment required</small>}
          </span>
          <span className={s.showAction} data-waitlist={sold}>{sold ? 'Join Waitlist' : 'Continue'}<ArrowRight size={14} aria-hidden/></span>
        </button>
        {sold&&secretGuestList&&<div className={s.terms}>
          <strong>The Secret Guest List</strong>
          <p>Sold out? Not so fast… we might still have a trick up our sleeve.</p>
          <button className="secondary" type="button" onClick={()=>choose(show,true)}>See If There&apos;s Room</button>
        </div>}</Fragment>;
      })}
    </div>
  </>;
}

function Bill({summary:b,paid=false,amendment,paymentRequired}:{summary:Summary;paid?:boolean;amendment?:GuestOrder['amendment'];paymentRequired?:number}) {
  return <dl className={s.bill}>
    <div><dt>{b.guests} × <span className="money">{money(b.price)}</span></dt><dd>{money(b.guests*b.price)}</dd></div>
    {b.addons > 0 && <div><dt>Meals</dt><dd>{money(b.addons)}</dd></div>}
    {!!b.discount&&<div><dt>Discount</dt><dd>−{money(b.discount)}</dd></div>}
    {!!amendment?.barCredit&&<div><dt>Bar allocation</dt><dd>{money(amendment.barCredit)}</dd></div>}
    {!!amendment?.forfeited&&<div><dt>Forfeited</dt><dd>{money(amendment.forfeited)}</dd></div>}
    {!!amendment?.refundReview&&<div><dt>Refund Review</dt><dd>{money(amendment.refundReview)}</dd></div>}
    <div><dt>Booking total</dt><dd>{money(b.total)}</dd></div>
    {b.total>0&&<><div><dt>{paid ? 'Paid towards booking' : b.fullOnly ? 'Full payment' : 'Deposit'}</dt><dd>{money(b.payment)}</dd></div>
    <div><dt>Transaction fee</dt><dd>{money(b.fee)}</dd></div>
    <div><dt>Balance due</dt><dd>{money(b.balance)}</dd></div>
    {paid&&b.payment>b.total&&<div><dt>Unallocated payment</dt><dd>{money(b.payment-b.total)}</dd></div>}
    {!!amendment?.depositDue&&<div><dt>Deposit due</dt><dd>{money(amendment.depositDue)}</dd></div>}
    {!!paymentRequired&&!b.fullOnly&&<div><dt>Deposit due</dt><dd>{money(paymentRequired)}</dd></div>}
    <div><dt>{paid ? 'Amount charged' : 'Pay now'}</dt><dd>{money(b.payment+b.fee)}</dd></div></>}
  </dl>;
}

export function BookingSearch({missing,venue:initial,lookupScope}:{missing:string;venue:Venue|null;lookupScope?:string}) {
  const [venue,changeVenue]=useState(initial);
  useEffect(()=>{
    if(!lookupScope)return;
    let active=true;
    try{
      const key='z2.venue.'+lookupScope;
      if(initial)localStorage.setItem(key,initial);
      else{
        const saved=localStorage.getItem(key);
        if(saved==='cape-town'||saved==='johannesburg')queueMicrotask(()=>{if(active)changeVenue(saved);});
      }
    }catch{/* An explicit venue remains usable without local storage. */}
    return ()=>{active=false;};
  },[initial,lookupScope]);
  const router=useRouter();
  const [failed,setFailed]=useState(!lookupScope&&!!missing);
  const [mode,select]=useState<'recent'|'email'|'mobile'>(lookupScope?'email':'recent');
  const [error,setError]=useState('');
  const [searching,busy]=useState(false);
  const [reference,setReference]=useState(missing);
  async function find(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(searching||mode==='recent')return;
    const contact=new FormData(event.currentTarget).get('contact');
    setError('');
    busy(true);
    try {
      const result=await post<{ref:string}>({action:'find',bookingReference:reference,location:venue,
        verificationType:mode,...(mode==='email'?{emailAddress:contact}:{mobileNumber:contact})});
      router.push('/book?ref='+encodeURIComponent(result.ref)+(venue?'&venue='+venue:''));
    }catch(error){
      busy(false);
      setError(error instanceof Error?error.message:'Booking lookup is temporarily unavailable.');
    }
  }
  const field=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    // A direct lookup may be corrected before the server markup hydrates.
    queueMicrotask(()=>{if(field.current && field.current.value!==missing) setFailed(false);});
  },[missing]);
  return <>
    {lookupScope&&venue&&<p className={s.location}><MapPin size={16} aria-hidden/>{venues[venue]}</p>}
    <div className={s.tabs} role="group" aria-label="Find My Booking">
      {(['recent','email','mobile'] as const).filter(option=>!lookupScope||option!=='recent').map(option=><button key={option} type="button" disabled={searching}
        aria-pressed={mode===option} onClick={()=>{select(option);setFailed(false);setError('');}}>
        {option==='email'?'Email Address':option==='mobile'?'Mobile Number':'Reference'}
      </button>)}
    </div>
    {mode==='recent'?<Form className={s.search} action="/book" prefetch={false}>
      {venue && <input type="hidden" name="venue" value={venue}/>}
      <input className="field" name="ref" aria-label="Booking reference" placeholder="Booking reference" required
        ref={field} defaultValue={reference} onInput={e=>{setFailed(false);setReference(e.currentTarget.value);}} maxLength={32}/>
      <button className="primary">Find booking</button>
    </Form>:<form method="post" onSubmit={find} onInput={()=>setError('')} aria-label="Find My Booking">
      <fieldset className={s.fields} disabled={searching}>
        <legend>Both fields must match your booking record.</legend>
        <label>Booking Reference<input className="field" required value={reference} maxLength={32} placeholder="ZNG-..."
          onChange={e=>setReference(e.target.value)}/></label>
        <label>{mode==='email'?'Email Address':'Mobile Number'}
          <input className="field" name="contact" key={mode} required type={mode==='email'?'email':'tel'}
            maxLength={mode==='email'?254:32} autoComplete={mode==='email'?'email':'tel'}/>
        </label>
        <button className="primary" type="submit">{searching?'Searching...':'Find Booking'}</button>
      </fieldset>
      {error&&<p role="alert">{error}</p>}
    </form>}
    {failed && <p role="alert">No matching booking found.</p>}
  </>;
}

function TicketPass({reference,id,index,used,children}:{reference:string;id:number;index:number;used:(id:number)=>void;children:ReactNode}) {
  const [pass,showPass]=useState<{code:string|null;image?:string;status:string}>();
  const [reveal,showCode]=useState(false);
  useEffect(()=>{
    let active=true;
    async function load() {
      const {code,status}=await post<{code:string|null;status:string}>({action:'ticket',ref:reference,id});
      if (!active) return;
      if (status==='checked_in') {used(id);return;}
      if (!code) {showPass({status,code:null}); return;}
      try {
        const qr=await import('qrcode');
        const image=await qr.toDataURL(code,{width:384,margin:4,errorCorrectionLevel:'H'});
        if (active) showPass({status,code,image});
      } catch { if (active) showPass({status,code}); }
    }
    load().catch(()=>{if(active) showPass({status:'unavailable',code:null});});
    return ()=>{active=false;};
  },[reference,id,used]);
  if (!pass) return <p role="status">Loading ticket…</p>;
  if (!pass.code) return <p role="status">{pass.status==='checked_in'?'Checked in':'Admission code unavailable.'}</p>;
  return <div className={s.pass}>
    {pass.image && <Image src={pass.image} alt={'Admission QR for ticket '+index} unoptimized width={192} height={192}/>}
    <button type="button" className={s.back} aria-expanded={reveal} onClick={()=>showCode(!reveal)}>{reveal?'Hide':'Show'} ticket code</button>
    {reveal && <code>{pass.code}</code>}
    {pass.code===pass.code.toUpperCase() && children}
  </div>;
}

export function Confirmation({initial,quotations}:{initial: GuestOrder;quotations?:ReactNode}) {
  const [order,setOrder] = useState(initial);
  const [open,setOpen]=useState<Record<number,boolean>>({});
  useEffect(()=>{
    const closeTickets=()=>setOpen({});
    window.addEventListener('pagehide',closeTickets);
    return ()=>window.removeEventListener('pagehide',closeTickets);
  },[]);
  const used=useCallback((id:number)=>{
    setOrder(current=>({...current,tickets:current.tickets.map(ticket=>ticket.id===id?{...ticket,status:'checked_in',issued:false}:ticket)}));
  },[]);
  const [saving,setSaving] = useState(false);
  const [saved,setSaved] = useState<number>();
  const [error,setError] = useState('');
  const [downloading,setDownloading]=useState<number|null>();
  const pending=saving || downloading!==undefined;
  async function download(id:number|null) {
    if (pending) return;
    setDownloading(id);
    setError('');
    try {
      const response=await fetch('/api/book',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(ticketDocumentRequest(order,id))});
      if (!response.ok) throw new Error((await response.json()).error);
      const filename=response.headers.get('content-disposition')?.match(/filename="([A-Z0-9a-z-]+\.(?:zip|pdf))"/)?.[1];
      if (!filename || response.headers.get('content-type')!==(id===null?'application/zip':'application/pdf'))
        throw new Error('Ticket download unavailable.');
      const url=URL.createObjectURL(await response.blob());
      const link=document.createElement('a');
      link.download=filename;
      link.href=url;
      link.click();
      setTimeout(()=>URL.revokeObjectURL(url),10000);
    } catch (err) {setError((err as Error).message);}
    finally {setDownloading(undefined);}
  }
  async function rename(event:FormEvent<HTMLFormElement>,id:number,revision:number) {
    event.preventDefault();
    setSaving(true);
    setSaved(undefined);
    setError('');
    try {
      const fields = new FormData(event.currentTarget);
      const updated=await post<GuestOrder>({action:'name',ref:order.ref,id,revision,name:fields.get('name'),
        email:fields.get('email'),mobile:fields.get('mobile')});
      // Keep drafts and their original revisions on other open tickets.
      setOrder({...updated,tickets:updated.tickets.map(ticket=>{
        const draft=ticket.id!==id&&open[ticket.id]&&order.tickets.find(current=>current.id===ticket.id&&current.status===ticket.status);
        return draft?{...draft,issued:ticket.issued}:ticket;
      })});
      setOpen(current=>({...current,[id]:false}));
      setSaved(id);
    } catch (err) {setError((err as Error).message);}
    finally {setSaving(false);}
  }
  const active=order.kind==='booking'&&(order.status==='confirmed'||order.status==='checked_in');
  const closed=order.status==='cancelled'||order.status==='refunded';
  return <article className={s.document+(active?' '+s.directory:'')}>
    <Link href={'/book?mine=1&venue='+order.venue} className={s.back}><ArrowLeft size={16}/> My bookings</Link>
    <div className={s.result} data-state={closed?'closed':order.paymentRequired?'pending':'received'}>
      {closed?<CircleX size={20} aria-hidden/>:order.paymentRequired?<Clock3 size={20} aria-hidden/>:<CircleCheck size={20} aria-hidden/>}
      {order.ref}
    </div>
    <h1>{order.kind==='booking' ? order.paymentRequired?'Payment pending':order.status==='confirmed' ? 'Booking confirmed' : order.status==='cancelled'?'Booking cancelled':'Booking details' :
      order.secret?'Request received':order.kind==='waitlist' ? 'Waitlist request received' : 'Corporate enquiry received'}</h1>
    {order.secret&&<p>You&apos;re on the list. We&apos;ll be in touch if we can make a little magic happen.</p>}
    <div className={s.meta}>
      <p><CalendarDays size={16} aria-hidden/>{venues[order.venue]} · {showDate(order.date)}</p>
      <p><UsersRound size={16} aria-hidden/>{order.section && order.section+' · '}{order.guests} {order.guests===1 ? 'guest' : 'guests'}</p>
      {active&&order.tickets.length>0&&<a href="#tickets"><Ticket size={16} aria-hidden/>View tickets</a>}
    </div>
    {quotations}
    {order.corporate&&<Preference item={order.corporate}/>}
    {order.status==='cancelled'&&order.cancellation&&<Settlement policy={order.cancellation}/>}
    {active && <div className={s.receipt}>
      <section className={s.surface}>
        <h2><ReceiptText size={19} aria-hidden/> Payment summary</h2>
        <Bill summary={order} paid amendment={order.amendment} paymentRequired={order.paymentRequired}/>
        {order.balanceLink&&<Link href={'/book/balance?link='+order.balanceLink} prefetch={false} className="primary">
          {order.linkAmount&&order.linkAmount<order.balance?'View payment link':'Pay outstanding balance'}</Link>}
        {order.notice && <PaymentTerms heading={order.paymentHeading} lines={order.notice.split('\n')} className={s.terms}/>}
      </section>
      <div className={s.itinerary}>
        <section className={s.surface}>
          <h2><Clock3 size={19} aria-hidden/> Your evening</h2>
          <div className={s.schedule}>
            {order.schedule.map(([key,time]) => <p key={key}>{key}{key==='Canapés served'?': ':' · '}{time}</p>)}
          </div>
          {order.inclusions.map(text=><p key={text}>{text}</p>)}
        </section>
        {(order.tickets.length>0||order.experience)&&<section className={s.surface} id="tickets">
          {order.tickets.length>0&&<h2><Ticket size={19} aria-hidden/> Tickets</h2>}
          {order.experience&&<div className={s.terms}>
            <strong>{order.experience.heading}</strong><p>{order.experience.phrase}</p><p>{order.experience.instruction}</p>
          </div>}
          {order.status==='confirmed' && order.tickets.length>1 && order.tickets.every(ticket=>ticket.status==='valid' && ticket.issued) &&
            <button className={s.back} disabled={pending} onClick={()=>download(null)}><Download size={16} aria-hidden/>{downloading===null?'Preparing ticket ZIP…':'Download All Tickets'}</button>}
          {order.tickets.map((ticket,index) => <details className={s.fold} key={ticket.id} open={!!open[ticket.id]}
            onToggle={event=>{
              const expanded=event.currentTarget.open;
              setOpen(current=>!!current[ticket.id]===expanded?current:{...current,[ticket.id]:expanded});
            }}>
            <summary>Ticket {index+1} of {order.tickets.length} · {ticket.name || 'Add guest name'}</summary>
            <p>{order.ref} · {order.section} · Table TBC</p>
            {ticket.status==='valid' && order.status==='confirmed' ? <>
              {open[ticket.id] && ticket.issued && <TicketPass reference={order.ref} id={ticket.id} index={index+1} used={used}>
                <button className="secondary" disabled={pending} onClick={()=>download(ticket.id)}>{downloading===ticket.id?'Preparing PDF…':'Download Ticket'}</button>
              </TicketPass>}
              <form key={ticket.revision} onSubmit={event => rename(event,ticket.id,ticket.revision)}
                onChange={()=>{setSaved(undefined);setError('');}} autoComplete="off">
                <fieldset className={s.fields} disabled={pending}>
                  <label>Guest name<input className="field" name="name" maxLength={120} required defaultValue={ticket.name}/></label>
                  <label>Guest email (optional)<input className="field" name="email" type="email" maxLength={254} defaultValue={ticket.email}/></label>
                  <label>Guest mobile (optional)<input className="field" name="mobile" type="tel" maxLength={32} defaultValue={ticket.mobile}/></label>
                  <button className="secondary">Save ticket</button>
                </fieldset>
              </form></> : <p>{ticket.status==='checked_in'?'Checked in':ticket.status}</p>}
          </details>)}
          {saved!==undefined && <p role="status">Ticket saved.</p>}
          {error && <p role="alert">{error}</p>}
        </section>}
        {order.manageable&&order.tickets.every(t=>t.status==='valid')&&<ManageBooking reference={order.ref} guests={order.guests} total={order.total} section={order.section}/>}
      </div>
    </div>}
    <Link href={'/book?venue='+order.venue} className={order.balanceLink?'secondary':'primary'}>Book <ArrowRight size={16}/></Link>
  </article>;
}

// Anchor both venues to server time. Recheck availability once at the boundary,
// including when the tab was asleep or the guest switched venues in between.
function SalesClock({observed,opensAt}:{observed:number;opensAt:string|null}) {
  const router=useRouter();
  const started=useRef(0);
  const [current,setCurrent]=useState({observed,now:observed});
  useEffect(()=>{started.current=Date.now();},[observed]);
  useEffect(()=>{
    if(!opensAt)return;
    const opening=Date.parse(opensAt);
    let timer:ReturnType<typeof setTimeout>|undefined;
    let refreshed=false;
    function tick(){
      clearTimeout(timer);
      if(document.hidden||refreshed)return;
      const now=observed+Math.max(0,Date.now()-started.current);
      setCurrent({observed,now});
      if(now>=opening){
        refreshed=true;
        router.refresh();
      }else timer=setTimeout(tick,Math.min(1000,opening-now));
    }
    timer=setTimeout(tick,0);
    document.addEventListener('visibilitychange',tick);
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',tick);};
  },[observed,opensAt,router]);
  return opensAt?<div className={s.opening} role="timer">
    <PublicBookingCountdown now={current.observed===observed?current.now:observed} opensAt={opensAt}/>
  </div>:null;
}

export function Journey({previewOnly=false,demo,info,initial,scope,brands,agreement,maintenance,funnelVersion=null}:{previewOnly?:boolean;demo:boolean;maintenance:ReturnType<typeof publicMaintenance>;info:GuestInfo;initial:Venue|null;scope:string;brands:ReactNode;agreement:ReactNode;funnelVersion?:number|null}) {
  const router = useRouter();
  const {send:funnel,checkout}=useBookingFunnel(funnelVersion,initial);
  const [step,setStep] = useState(0);
  const [draft,set] = useState<GuestDraft>({
    showId:0, venue:initial??'cape-town', zone:'', guests:2, kind:'booking', first:'', last:'', email:'', phone:'',
    requests:'',company:'',callback:false,attending:'',meals:{},consent:false,ageVersion:info.policy.version,
  });
  const [error,setError] = useState('');
  const [waiting,busy] = useState(false);
  const [duplicate,setDuplicate] = useState('');
  const [quote,setQuote] = useState<{summary:Summary;version:string;corporate?:CorporatePreference} | null>(null);
  const [accepted,accept] = useState(false);
  const key = useRef('');
  const [tentOpen,openTent]=useState(false);
  const entry=useRef<HTMLButtonElement>(null);
  const preference = 'z2.venue.'+scope;
  useEffect(()=>{
    if(previewOnly)return;
    let active=true;
    try {
      if (initial) localStorage.setItem(preference,initial);
      else {
        const venue=localStorage.getItem(preference);
        if (venue==='cape-town' || venue==='johannesburg') queueMicrotask(()=>{
          if (active){set(current=>current.showId?current:{...current,venue});}
        });
      }
    } catch { /* Venue selection remains usable without preference storage. */ }
    return ()=>{active=false;};
  },[initial,preference,previewOnly]);
  function chooseVenue(venue:Venue) {
    if(!previewOnly){
      try { localStorage.setItem(preference,venue); } catch { /* The URL still carries the selection. */ }
      window.history.replaceState(null,'','/book?venue='+venue);
    }
    update({venue,showId:0,kind:'booking',secret:false,corporate:undefined,zone:'',meals:{},promoCode:'',consent:false});
  }
  const pending = 'z2.booking.'+scope;
  const [recovery,setRecovery] = useState<'ready'|'checking'|'blocked'|'resume'>('ready');
  type Checkout={closed:true}|{closed:false;approved:boolean;gross:number;expires:number};
  const [held,setHeld]=useState<Checkout>();
  const confirm = useCallback((ref:string) => {
    if (typeof ref!=='string' || !ref) throw new Error('Could not verify your booking reference.');
    if (sessionStorage.getItem(pending)===key.current) sessionStorage.removeItem(pending);
    router.replace('/book?ref='+encodeURIComponent(ref));
  },[pending,router]);
  const recover = useCallback(async (failure?:string) => {
    try {
      const request = sessionStorage.getItem(pending);
      if (request) {
        key.current = request;
        setRecovery('checking');
        const result = await post<{ref:string|null;checkout?:Checkout}>({action:'recover',key:request,scope});
        if (result.ref!==null) return confirm(result.ref);
        if(result.checkout){
          setHeld(result.checkout);
          setError(failure??'');
          busy(false);
          setRecovery('resume');
          return;
        }
      }
      // Even a negative lookup can race the original request. Keep its key on retry.
      setRecovery('ready');
      busy(false);
      if (failure) {setError(failure); router.refresh();}
    } catch {
      // Browsing remains available when storage is disabled. Submission checks it before sending.
      if (key.current) setRecovery('blocked');
    }
  },[pending,scope,confirm,router]);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active&&!previewOnly) void recover(); });
    return () => { active = false; };
  },[recover,previewOnly]);
  const heading = useRef<HTMLHeadingElement>(null);
  const data = info.venues[draft.venue];
  const show = data.shows.find(item => item.id===draft.showId);
  const group = draft.kind==='corporate';
  const alternative = data.shows.find(option => option.bookable && !option.twoLimit &&
    option.offers.some(offer => fits(option,offer.zone,2)));
  const waitingList = draft.kind==='waitlist';
  const limit=waitingList?Math.min(19,info.maxGuests):info.maxGuests;
  const purchase = !waitingList && !group;
  const selected = show?.offers.find(offer => offer.zone===draft.zone);
  const valid = !!show && !!selected && (group || seatingOption(show,selected,draft.guests).allowed);
  const canExplore=step===1&&purchase&&!!show&&show.venue===draft.venue;
  const signed = info.notices;
  function selectZone(zone:Zone){
    if(purchase)funnel('seating_selected',draft.venue,zone);
    update({zone});
  }
  function enterTent(){
    history.pushState({tent:true},'',location.href);
    openTent(true);
  }
  function leaveTent(zone?:Zone){
    openTent(false);
    if(history.state?.tent)history.back();
    const offer=show?.offers.find(o=>o.zone===zone);
    if(zone&&canExplore&&show&&offer&&seatingOption(show,offer,draft.guests).allowed){
      selectZone(zone);
      move(2);
    }else requestAnimationFrame(()=>entry.current?.focus({preventScroll:true}));
  }
  function update(patch:Partial<GuestDraft>) {
    set(d => ({...d,...patch}));
    setError(''); accept(false);
  }
  function move(to:number) {
    setStep(to); setError(''); accept(false);
    requestAnimationFrame(() => heading.current?.focus({preventScroll:false}));
  }
  function choose(show:Performance,secret=false) {
    if(!secret&&!isSoldOut(show)&&draft.guests<info.corporateThreshold)
      funnel('show_selected',show.venue,String(show.id));
    if (draft.showId===show.id && isSoldOut(show)===waitingList && !!draft.secret===secret) {
      move(waitingList ? 2 : 1);
      return;
    }
    const sold = isSoldOut(show);
    update({showId:show.id,kind:sold ? 'waitlist' : draft.guests >= info.corporateThreshold ? 'corporate' : 'booking',
      guests:sold?Math.min(19,Math.max(1,draft.guests)):draft.guests,secret:sold&&secret,
      ...(sold&&secret?{requests:'',company:'',callback:false,attending:''}:{}),
      zone:'',meals:{},promoCode:'',consent:false,corporate:undefined});
    move(sold ? 2 : 1);
  }
  function party(next:number) {
    const guests = Math.max(0,Math.min(next,limit));
    const kind = waitingList ? 'waitlist' : guests >= info.corporateThreshold ? 'corporate' : 'booking';
    update({guests,kind,corporate:kind==='corporate'?draft.corporate:undefined,promoCode:kind==='booking'?draft.promoCode:'',meals:kind!=='booking'?{}:draft.meals,consent:false});
  }
  async function review(event:FormEvent) {
    event.preventDefault();
    setError(''); busy(true);
    try {
      const response = await post<{summary:Summary;version:string;corporate?:CorporatePreference}>({action:'review',draft});
      if(response.summary.kind==='booking')funnel('guest_details_completed',draft.venue);
      key.current ||= crypto.randomUUID();
      setQuote(response); move(3);
    } catch (err) {
      setError((err as Error).message); router.refresh();
    } finally {busy(false);}
  }
  async function finish() {
    if(waiting || !accepted || !key.current)return;
    setError(''); busy(true);
    try {
      // Only the opaque id survives reload. Never persist a quote, contact details or requests.
      sessionStorage.setItem(pending,key.current);
    } catch {
      setError('Allow session storage to protect against duplicate submissions. No request was sent.');
      busy(false);
      return;
    }
    try {
      const result = await post<GuestOrder&{duplicate?:boolean}>({action:'place',draft,key:key.current,scope,version:quote?.version,accepted,
        website:draft.kind==='booking'&&quote?.summary.payment?checkout():undefined});
      if(draft.secret&&result.duplicate){
        if(sessionStorage.getItem(pending)===key.current)sessionStorage.removeItem(pending);
        setDuplicate(result.ref);
        return;
      }
      confirm(result.ref);
    } catch (err) {
      await recover((err as Error).message);
    }
  }
  async function resume(){
    if(waiting||!key.current||!held)return;
    if(held.closed){
      sessionStorage.removeItem(pending);
      location.replace('/book?venue='+draft.venue);
      return;
    }
    busy(true);
    try{
      const result=await post<GuestOrder>({action:'resume',key:key.current,scope});
      confirm(result.ref);
    }catch(err){await recover((err as Error).message)}
  }
  if(duplicate)return <article className={s.document}>
    <h1>Request received</h1>
    <p role="status">You&apos;re already on the list for this show. We&apos;ll be in touch if room opens up.</p>
    <p>Reference: {duplicate}</p>
    <Link className="primary" href={'/book?ref='+encodeURIComponent(duplicate)}>Done</Link>
  </article>;
  if (recovery!=='ready') return <article className={s.document}>
    <h1>{recovery==='checking' ? 'Checking your booking…' : 'Check your booking'}</h1>
    {recovery==='resume' && held && <>
      <p>{held.closed?'This reservation has closed. No payment was recorded.':held.approved?
        'Payment recorded. Finish confirming this booking without paying again.':
        'Reserved until '+new Date(held.expires).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})+' SAST.'}</p>
      {error&&!held.closed&&<p role="alert">{error}</p>}
      <button type="button" className="primary" disabled={waiting} onClick={resume}>
        {held.closed?'Start again':held.approved?'Finish booking':'Resume checkout · '+money(held.gross)}
      </button>
    </>}
    {recovery==='blocked' && <>
      <p role="alert">We couldn’t verify your last request. Check again before making another booking.</p>
      <button type="button" className="primary" onClick={() => recover()}>Check booking</button>
      <Link className={s.back} prefetch={false} href={'/book?mine=1&venue='+draft.venue}>My bookings</Link>
    </>}
  </article>;
  const count = <div className={s.party}>
    <div><b>{draft.secret?'Number of guests':'Guests'}</b>{group && <small>Corporate enquiry</small>}</div>
    <div className={s.counter}>
      <button aria-label="Remove guest" type="button" disabled={draft.guests<=1} onClick={() => party(draft.guests-1)}><Minus size={15}/></button>
      <input aria-label={draft.secret?'Number of guests':'Guests'} type="number" inputMode="numeric" required min={1} max={limit} value={draft.guests || ''} onChange={e => party(Number(e.target.value))}/>
      <button aria-label="Add guest" type="button" disabled={draft.guests>=limit} onClick={() => party(draft.guests+1)}><Plus size={15}/></button>
    </div>
  </div>;
  const stages=waitingList&&step>0?['Date','Details','Review']:['Date','Seats','Details','Review'];
  const stage=waitingList&&step>0?step-1:step;
  return <MaintenanceFallback initial={maintenance}><div className={s.frame}>
    {tentOpen&&canExplore&&show&&<Tent show={show} guests={draft.guests} selected={draft.zone} finish={leaveTent}/>}
    <div className={s.cover}>
      <div className={s.art}><Image src={'/brand/'+draft.venue+'.webp'} alt="" fill unoptimized priority className={s.photo}/>
        {canExplore?<button type="button" className={s.demo} ref={entry} aria-haspopup="dialog"
          disabled={!Number.isSafeInteger(draft.guests)||draft.guests<1} onClick={enterTent}>
          <Box size={15} aria-hidden/>Enter the Tent<ArrowRight size={14} aria-hidden/>
        </button>:step===0&&demo&&<a href="/book/seating" target="_blank" rel="noopener noreferrer" className={s.demo}>
          <Box size={15} aria-hidden/>Enter the Tent<ArrowUpRight size={14} aria-hidden/>
        </a>}
      </div>
      <div className={s.poster}>
        <span><MapPin size={15}/> {venues[draft.venue]}</span>
        <h2>{draft.venue==='cape-town' ? 'The Night Court' : 'The Spring Court'}</h2>
        <div className={s.about}>{data.inclusions.map((text,index) => {
          const Icon = inclusionIcons[index];
          return <p key={text}>{Icon && <Icon size={15} aria-hidden/>} {text}</p>;
        })}</div>
      </div>
    </div>
    <div className={s.panel}>
      <div className={s.nav}>
        {step>0 ? <button className={s.back} disabled={waiting} onClick={() => move(waitingList && step===2 ? 0 : step-1)}><ArrowLeft size={16}/> Back</button> :
          <span className="eyebrow">THE ROYAL COUNTESS</span>}
        {!previewOnly&&<Link className={s.back} prefetch={false} href={'/book?mine=1&venue='+draft.venue}><Ticket size={16}/> My bookings</Link>}
      </div>
      <SalesClock observed={info.observed} opensAt={step===0?data.opensAt:null}/>
      <ol className={s.stages} aria-label="Booking progress">
        {stages.map((label,index)=><li key={label} aria-current={index===stage?'step':undefined} data-complete={index<stage}>
          {index<stage&&<Check size={13} aria-hidden/>}{label}
        </li>)}
      </ol>
      <h1 tabIndex={-1} ref={heading}>{step===0?'Step Into Zingara':step===1?'Choose your seats':step===2 ?
        previewOnly?'Your selection':draft.secret?'The Secret Guest List':waitingList?'Join the waitlist':group?'Corporate enquiry':'Your details':purchase?'Review and pay':'Review your request'}</h1>
      {step===0 ? <>
        <div className={s.tabs} role="group" aria-label="Venue">
          {(Object.keys(venues) as Venue[]).map(venue =>
          <button aria-pressed={draft.venue===venue} key={venue} onClick={() => chooseVenue(venue)}>{venues[venue]}</button>)}</div>
        {data.sales && <p>{data.sales}</p>}
        {!data.sales && <DatePicker secretGuestList={info.secretGuestList} key={draft.venue}
          today={new Intl.DateTimeFormat('sv-SE',{timeZone:'Africa/Johannesburg'}).format(info.observed)}
          shows={data.shows} switchedOff={data.switchedOff} openings={info.venues} initial={show?.date} choose={choose}/>}
      </> : draft.secret&&!info.secretGuestList?<p role="alert">The Secret Guest List is currently unavailable.</p>:<>
        <div className={s.meta}>
          <p><CalendarDays size={15} aria-hidden/>{show ? showDate(show.date)+' · '+venues[show.venue] : 'Choose another show'}</p>
          {step>=2 && <p><UsersRound size={15} aria-hidden/>{draft.guests} {selected && ' · '+selected.name}</p>}
        </div>
        {step===1 && <>
          {count}
          <p className={s.subtle}>{data.seatingInclusion}</p>
          {show?.twoLimit && draft.guests===2 && <>
            <p role="alert">Bookings for two are full. Choose another show.</p>
            {alternative && <button className="secondary" onClick={() => choose(alternative)}>Try {showDate(alternative.date)} <ArrowRight size={14}/></button>}
          </>}
          <div className={s.list}>{show?.offers.map(offer => {
            const {allowed:eligible,signal,availability,price}=seatingOption(show,offer,draft.guests);
            const allowed=group||eligible;
            return <button type="button" key={offer.zone} className={s.choice} disabled={!allowed} aria-pressed={draft.zone===offer.zone && allowed} onClick={()=>selectZone(offer.zone)}>
              <span><b className="zone-key" data-zone={offer.zone}>{offer.name}</b><small data-availability={group?undefined:signal}>
                {group?'Seating preference':availability}</small></span>
              <span>{!group && price} {draft.zone===offer.zone && allowed && <Check size={16}/>}</span>
            </button>;
          })}</div>
          <p className={s.subtle}>{group?'The Box Office will review your request.':'Prices are per guest. Specific tables are not guaranteed.'}</p>
          <button className={'primary '+s.next} disabled={!valid || !Number.isInteger(draft.guests) || draft.guests<1} onClick={() => move(2)}>Continue <ArrowRight size={16}/></button>
        </>}
        {step===2 && previewOnly && show && <>
          <p>{show.time.slice(0,5)} · {purchase&&selected?money(selected.price)+' per guest':group?'Corporate enquiry':draft.secret?'Secret Guest List':'Waitlist'}</p>
          <p className={s.subtle}>This private preview ends before personal details or payment. No tickets have been reserved.</p>
          <button type="button" className="primary" onClick={()=>move(0)}>Choose another show</button>
        </>}
        {step===2 && !previewOnly && <form onSubmit={review}>
          <fieldset disabled={waiting} className={s.fields}>
            {draft.secret&&<div className={s.terms}>
              <h2>Sold out? Not so fast…</h2>
              <p>The tent may be full, but we might just have a trick up our sleeve. Tell us when you&apos;d like to join the magic and how many seats you&apos;re after. We&apos;ll see if we can squeeze you in!</p>
            </div>}
            {waitingList && count}
            {group&&<h2 className={s.sectionTitle}>Contact details</h2>}
            <div className={s.columns}>
              <label>First name<input className="field" required maxLength={draft.secret?80:254} value={draft.first} autoComplete="given-name" onChange={e=>update({first:e.target.value})}/></label>
              <label>{draft.secret?'Surname':'Last name'}<input className="field" required maxLength={draft.secret?80:254} value={draft.last} autoComplete="family-name" onChange={e=>update({last:e.target.value})}/></label>
            </div>
            <label>Email address<input className="field" type="email" required autoComplete="email" maxLength={254} value={draft.email} onChange={e=>update({email:e.target.value})}/></label>
            <label>Mobile number<input className="field" type="tel" required autoComplete="tel" maxLength={waitingList?30:254} placeholder="+27" value={draft.phone} onChange={e=>update({phone:e.target.value})}/></label>
            {group && <><label>Company<input className="field" required minLength={2} value={draft.company} onChange={e=>update({company:e.target.value})}/></label>
              <label className={s.check}><input type="checkbox" checked={draft.callback} onChange={e=>update({callback:e.target.checked})}/>Request a call from a corporate booking agent</label></>}
            {purchase && <details className={s.fold}>
              <summary>Dietary requirements and special requests</summary>
              {data.meals.length>0 && !data.mealShows.includes(draft.showId) && <p>Kosher and Strictly Halaal meals must be ordered at least 72 hours before the show.</p>}
              {data.meals.map(meal => data.mealShows.includes(draft.showId) || draft.meals[meal.id] ? <label className={s.meal} key={meal.id}><span>{meal.name} · <span className="money">{money(meal.unit)}</span></span>
                <input className="field" type="number" aria-label={meal.name} min={0} max={draft.guests} value={draft.meals[meal.id] ?? 0} onChange={e=>{
                  const meals={...draft.meals};
                  if(Number(e.target.value)>0) meals[meal.id]=Number(e.target.value);
                  else delete meals[meal.id];
                  update({meals});
                }}/>
              </label> : null)}
              <label>Attending guest, if different<input className="field" value={draft.attending} maxLength={120} onChange={e=>update({attending:e.target.value})}/></label>
              <label>Dietary needs and other requests<textarea className="field" value={draft.requests} maxLength={2000} onChange={e=>update({requests:e.target.value})}/></label>
            </details>}
            {purchase&&<label>Promo Code<input className="field" value={draft.promoCode??''} maxLength={80} autoComplete="off" onChange={e=>update({promoCode:e.target.value})}/></label>}
            {group&&<CorporateFields value={draft.corporate??blankCorporate()} venue={draft.venue} guests={draft.guests} extras={info.corporateExtras} onChange={corporate=>update({corporate})}>
              <label>Dietary needs and event requests<textarea className="field" maxLength={2000} value={draft.requests} onChange={e=>update({requests:e.target.value})}/></label>
            </CorporateFields>}
            <details className={s.fold}>
              <summary>{info.policy.explanationHeading}</summary>
              <p>{info.policy.explanation}</p>
            </details>
            <label className={s.check}><input type="checkbox" required checked={draft.consent} onChange={e=>update({consent:e.target.checked})}/>
              <span>{info.policy.acknowledgement} I accept the <a href="/book?policy=booking-terms" target="_blank" rel="noreferrer">booking terms</a> and consent to Zingara processing these details for this booking. <a href="/book?policy=privacy-policy" target="_blank" rel="noreferrer">Privacy policy</a></span>
            </label>
            <button className={'primary '+s.next}>{waiting?'Checking…':purchase?'Review booking':'Review request'} <ArrowRight size={16}/></button>
          </fieldset>
        </form>}
        {step===3 && quote && <>
          <p className={s.contact}>{draft.first} {draft.last} · {draft.email}</p>
          {group&&quote.corporate&&<Preference item={quote.corporate}/>}
          {purchase ? <>
            <Bill summary={quote.summary}/>
            <CheckoutPayment signed={signed} fullOnly={quote.summary.fullOnly} className={s.terms}/>
            <details className={s.fold}>
              <summary>Your evening</summary>
              <Evening schedule={data.schedule} inclusions={data.inclusions}/>
            </details>
            <details className={s.fold}>
              <summary>Accepted Secure Payment Methods</summary>
              {brands}
            </details>
            <CancellationTerms className={s.fold} link={s.legal}/>
            <p className={s.subtle}>{info.policy.policy}</p>
          </> : <p>{group ? draft.company+' · Corporate enquiry' : draft.secret?'The Secret Guest List':'Waitlist request'}. This request does not reserve seats.</p>}
          <label className={s.check}><input type="checkbox" disabled={waiting} checked={accepted} onChange={e=>accept(e.target.checked)}/>
            {purchase?agreement:<span>I have reviewed the request and <a href="/book?policy=booking-and-cancellation-policy" target="_blank" rel="noreferrer">cancellation policy</a>.</span>}
          </label>
          <button className={'primary '+s.next} disabled={!accepted || waiting} onClick={finish}>{waiting?'Confirming…':purchase?(quote.summary.total===0?'Book':'Pay '+money(quote.summary.payment+quote.summary.fee)):draft.secret?"See If There's Room":'Send request'} <ArrowRight size={16}/></button>
        </>}
        {error && <p role="alert">{error}</p>}
      </>}
      {!previewOnly&&<a className={s.legal} target="_blank" rel="noreferrer" href="/book?policy=all">Legal Centre</a>}
    </div>
  </div></MaintenanceFallback>;
}

export function Attendance({current,initial}:{current:AttendanceState;initial:AttendanceReply}) {
  const [choice,choose] = useState(initial);
  const [busy,saving] = useState(false);
  const [saved,done] = useState(false);
  const [error,setError] = useState('');
  async function send() {
    saving(true);
    setError('');
    try {
      await post<AttendanceState>({action:'attendance',ref:current.ref,show:current.show,version:current.version,answer:choice});
      done(true);
    } catch (err) {setError((err as Error).message);}
    finally {saving(false);}
  }
  return <article className={s.document}>
    <div className="eyebrow">The Royal Countess · {current.ref}</div>
    {saved ? <><h1>Thank you.</h1><p role="status">Your response has been saved. Your booking remains unchanged.</p></> :
      <>
        <h1>Will you be joining us?</h1>
        <p>{venues[current.venue]} · {showDate(current.date)} at {current.time} · {current.guests} {current.guests===1?'guest':'guests'}</p>
        <div className={s.answers}>
          <button aria-pressed={choice==='confirmed'} className="secondary" disabled={busy} onClick={()=>choose('confirmed')}>YES — I&apos;LL BE THERE</button>
          <button aria-pressed={choice==='declined'} className="secondary" disabled={busy} onClick={()=>choose('declined')}>NO — I CAN&apos;T MAKE IT</button>
        </div>
        <p>This response does not cancel your booking, release your table or mark your party as arrived.</p>
        <button className="primary" disabled={busy} onClick={send}>{busy?'SAVING...':'CONFIRM RESPONSE'}</button>
        {error && <p role="alert">{error}</p>}
      </>}
    <Link className={s.legal} href={'/book?ref='+encodeURIComponent(current.ref)}>View booking</Link>
  </article>;
}
