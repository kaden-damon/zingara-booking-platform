import {ShowField,DateField} from '../picker';
import {FilterPanel} from '../filter-panel';
import {PromoFilter} from './promo-filter';
import {promoDiscountLabel,promoStateLabel} from '../../lib/register-promo';
import {StaffTickets} from './StaffTickets';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {ArrowUpRight,ChevronFirst,ChevronLast,ChevronLeft,ChevronRight,Building2,Gift,Tickets,Search,ListFilter,SearchX} from 'lucide-react';
import {getDisplayZoneTitle} from '@/lib/zingaraDemo';
import {bookingSalesSourceLabels} from '@/lib/bookingSalesFilters';
import {requireActor} from '../../lib/auth';
import {canStaff,scopedFilters,staffVenues} from '../../lib/staff';
import {shows} from '../../lib/availability';
import {venues,zones,showDate,money} from '../../lib/common';
import {register,lookup,states,statuses,bookingActivity,filtersFromParams,registerAddonOptions,selectedAddons,type Filters} from '../../lib/register';
import {readBookingContact} from '../../lib/register-edits';
import {contactLabels} from '../../lib/register-fields';
import {ActiveFilters} from '../filter-chips';
import {Detail,DetailPanel} from './detail';
import {BookingActions} from './booking-actions';
import {Reinstate} from './Reinstate';
import {LinkedCustomer} from './LinkedCustomer';
import {canReassign} from '../../lib/reassign-customer';
import {Extras} from './Extras';
import {AmendGuests} from './AmendGuests';
import {EditBooking} from './edit';
import {ManageBooking} from '../book/manage';
import {Transfer} from './transfer';
import {canTransferUnissued} from '../../lib/register-transfer';
import s from './register.module.css';
const options=(map:Record<string,string>)=>Object.entries(map).map(([id,label])=><option key={id} value={id}>{label}</option>);
const label=(value:string)=>value?.replaceAll('_',' ').replaceAll('-',' ')||'Unassigned';
export default async function Bookings({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const actor=await requireActor();
  const permitted=staffVenues(actor,'bookings:manage');
  if(!permitted.length)redirect('/');
  const params=await searchParams;
  const filter=filtersFromParams(params);
  const scope=new URLSearchParams(filter);
  scope.delete('page');scope.delete('selected');
  const addons=selectedAddons(filter.addons);
  const expanded=!!(filter.archived==='1'||filter.promo||filter.addons||filter.attendance||filter.status||filter.source||filter.performanceFrom||filter.performanceTo||filter.createdFrom||filter.createdTo);
  const {page,pages,total,rows}=register(scopedFilters(actor,'bookings:manage',filter));
  const detail=filter.selected?lookup(filter.selected,actor):undefined;
  function href(changes:Filters={}){
    const search=new URLSearchParams({...filter,selected:'',...changes});
    if(!search.get('selected'))search.delete('selected');
    return '/bookings?'+search;
  }
  const b=detail?.booking;
  const cursor=typeof params.older==='string'?params.older:undefined;
  const history=b?bookingActivity(actor,b.ref,cursor):undefined;
  const service=history?.service;
  const available=shows().filter(show=>permitted.includes(show.venue)).reverse();
  const show=available.find(item=>String(item.id)===filter.show);
  const mapped=(map:Record<string,string>,key?:string)=>key&&Object.hasOwn(map,key)?map[key]:undefined;
  const contact=b?readBookingContact(actor,b.ref):undefined;
  return <div className={s.wrap}>
    <div className={s.heading}><div><h1>Bookings</h1><span>{total.toLocaleString('en-ZA')} {total===1?'result':'results'}</span></div>
      <div className={s.actions}>
        <Link prefetch={false} className="secondary" href={'/reports?'+scope}>Report <ArrowUpRight size={15}/></Link>
        <BookingActions>
          <Link prefetch={false} href="/complimentary"><Gift size={16} aria-hidden/>Complimentary booking</Link>
          <Link prefetch={false} href="/corporate"><Building2 size={16} aria-hidden/>Corporate Direct</Link>
          {canStaff(actor,'settings:manage')&&<Link prefetch={false} href="/corporate?mode=buyout"><Tickets size={16} aria-hidden/>Full Show Buyout</Link>}
        </BookingActions>
      </div>
    </div>
    <FilterPanel>
      <form className={s.filters} key={href()} action="/bookings">
        <div className={s.criteria}>
        <label className={s.search}><Search size={17}/><input className="field" name="q" aria-label="Booking reference or guest" placeholder="Reference or guest" defaultValue={filter.q} maxLength={90}/></label>
        <ShowField className="field" name="show" aria-label="Show" defaultValue={filter.show}><option value="">All shows</option>
          {available.map(show=><option data-day={show.date} key={show.id} value={show.id}>{showDate(show.date)} · {venues[show.venue]} · {show.time}</option>)}</ShowField>
        <select className="field" name="venue" aria-label="Venue" defaultValue={filter.venue}><option value="">Both venues</option>{options(Object.fromEntries(Object.entries(venues).filter(([id])=>permitted.includes(id))))}</select>
        <select className="field" name="zone" aria-label="Seating" defaultValue={filter.zone}><option value="">All areas</option>{options(zones)}<option value="buyout">Buyout</option></select>
        <select className="field" name="payment" aria-label="Payment" defaultValue={filter.payment}><option value="">All payments</option>{options(states)}</select>
        <select className="field" name="kind" aria-label="Booking type" defaultValue={filter.kind??'all'}>
          <option value="all">All types</option><option value="standard">Standard</option><option value="corporate">Corporate</option>
        </select>
        </div>
        <details className={s.more} open={expanded}>
          <summary><ListFilter size={16} aria-hidden/>More filters</summary>
          <div>
            <label>Booking status<select className="field" name="status" defaultValue={filter.status}><option value="">All statuses</option>{options(statuses)}</select></label>
            <label>Attendance<select className="field" name="attendance" defaultValue={filter.attendance}>
              <option value="">All responses</option><option value="awaiting">Awaiting response</option>
              <option value="confirmed">Confirmed</option><option value="declined">Declined</option>
            </select></label>
            <label>Sales source<select className="field" name="source" defaultValue={filter.source}><option value="">All sources</option>{options(bookingSalesSourceLabels)}</select></label>
            <label>Promo Code<PromoFilter actor={actor} selected={filter.promo}/></label>
            <label>Show from<DateField className="field" type="date" name="performanceFrom" defaultValue={filter.performanceFrom}/></label>
            <label>Show to<DateField className="field" type="date" name="performanceTo" defaultValue={filter.performanceTo}/></label>
            <label>Booked from<DateField className="field" type="date" name="createdFrom" defaultValue={filter.createdFrom}/></label>
            <label>Booked to<DateField className="field" type="date" name="createdTo" defaultValue={filter.createdTo}/></label>
          </div>
          <label className={s.check}><input type="checkbox" name="archived" value="1" defaultChecked={filter.archived==='1'}/> Archived</label>
          <details className={s.addons} open={!!filter.addons}>
            <summary>Add-ons{addons.length?' · '+addons.length:''}</summary>
            <div>{registerAddonOptions(actor).map(item=><label key={item.value} className={s.check}>
              <input type="checkbox" name="addon" value={item.value} defaultChecked={addons.includes(item.value)}/>{item.label}
            </label>)}</div>
            {filter.addons&&!addons.length&&<p role="alert">Choose valid add-ons or clear the filters.</p>}
          </details>
        </details>
        <div className={s.actions}>
          <button className="primary" type="submit">Apply</button><Link prefetch={false} href="/bookings">Clear</Link>
        </div>
      </form>
    </FilterPanel>
    <ActiveFilters path="/bookings" filters={filter} defaults={{promo:'all',kind:'all',archived:'0'}}
      names={{q:'Search',venue:'Venue',show:'Show',zone:'Seating',payment:'Payment',kind:'Type',archived:'Archived',status:'Status',
        attendance:'Attendance',source:'Sales source',promo:'Promo code',performanceFrom:'Show from',performanceTo:'Show to',
        createdFrom:'Booked from',createdTo:'Booked to',addons:'Add-ons'}}
      display={{venue:mapped(venues,filter.venue),zone:mapped(zones,filter.zone),status:mapped(statuses,filter.status),payment:mapped(states,filter.payment),
        show:show?showDate(show.date)+' · '+venues[show.venue]+' · '+show.time:undefined,source:mapped(bookingSalesSourceLabels,filter.source),
        archived:'',addons:String(addons.length)}}/>
    {filter.selected&&!b&&<p role="alert">Booking unavailable.</p>}
    {rows.length?<div className={s.list}>
      <div className={s.head}><span>Guest</span><span>Show</span><span>Guests</span><span>Seating</span><span>Payment</span><span>Balance</span></div>
      {rows.map(row=><Link className={s.entry} key={row.ref} prefetch={false} scroll={false} href={href({selected:row.ref})}>
        <div><strong>{row.name}</strong><small>{row.ref}</small>{row.promoCode&&<small>{label(row.source)} · {row.promoCode} · {promoStateLabel(row.promoState)}</small>}{!!row.archived&&<small>Archived</small>}</div>
        <div>{venues[row.venue]}<small>{showDate(row.date)}</small></div>
        <span>{row.guests}<em> {row.guests===1?'guest':'guests'}</em></span>
        <span className="zone-key" data-zone={row.zone}>{zones[row.zone]??label(row.zone)}</span>
        <span className={s.state} data-payment={row.payment}>{states[row.payment]??label(row.payment)}</span>
        <span className="money">{money(row.balance)}</span><ChevronRight size={16}/>
      </Link>)}
    </div>:<section className={s.empty}><SearchX size={28} aria-hidden/><h2>No matching bookings</h2><Link href="/bookings" className="secondary">Clear filters</Link></section>}
    <nav className={s.pager} aria-label="Booking pages">
      {[1,page-1,0,page+1,pages].map((n,i)=>{
        const Icon=[ChevronFirst,ChevronLeft,ChevronLeft,ChevronRight,ChevronLast][i];
        if(i===2)return <span key={i}>{page} of {pages}</span>;
        return (i<2?page>1:page<pages)?<Link key={i} prefetch={false} className="icon" href={href({page:String(n)})} aria-label={['First page','Previous page','','Next page','Last page'][i]}><Icon size={18}/></Link>:<button key={i} className="icon" disabled aria-hidden><Icon size={18}/></button>;
      })}
    </nav>
    {b&&detail&&<Detail key={b.ref} back={href()}
      heading={<><p className="eyebrow">{b.ref}</p><h2>{b.name}</h2><p>{venues[b.venue]} · {showDate(b.date)}</p></>}
      tabs={['Booking','Payment','Tickets','Activity']} initial={cursor?'Activity':undefined}>
      <DetailPanel name="Booking">
        {contact&&<section className={s.service}>
          {contact.values.email&&<p>{contact.values.email}</p>}
          {contact.values.phone&&<p>{contact.values.phone}</p>}
          <div className={s.operations}>
          {!b.archived&&<EditBooking key={contact.ref} initial={contact}/>}
          {!b.archived&&canReassign(actor,b.venue)&&<LinkedCustomer reference={b.ref}/>}
          </div>
        </section>}
        <h3>Reservation</h3>
        <dl><dt>Status</dt><dd>{label(b.status)}{b.archived?' · Archived':''}</dd><dt>Source</dt><dd>{label(b.source)}</dd>
          <dt>Guests</dt><dd>{b.guests}</dd><dt>Seating</dt><dd className="zone-key" data-zone={b.zone}>{zones[b.zone]??label(b.zone)}</dd>
          {detail.distribution&&<><dt>Guest allocation</dt><dd>{detail.distribution.summary}</dd>
            <dt>Paid / COMP</dt><dd>{detail.distribution.paidPax} / {detail.distribution.complimentaryPax}</dd></>}
          {detail.needsAllocationReview&&<><dt>Guest allocation</dt><dd role="alert">{b.source==='admin'?'Review the staff booking and receipt.':'Review the Corporate agreement.'}</dd></>}
          {detail.entitlements.map(({zoneId,pax},index)=><div key={zoneId+index}>
            <dt>{getDisplayZoneTitle(zoneId) || label(zoneId)}</dt><dd>{pax} {pax===1?'guest':'guests'}</dd>
          </div>)}
          {!b.imported&&<><dt>Attendance</dt><dd>{b.attendance||'Awaiting response'}</dd></>}
          <dt>Tables</dt><dd>{detail.tables.map(t=>String(t.code)).join(', ')||'Unassigned'}</dd>
        </dl>
        <div className={s.operations}>
        {!b.imported&&b.source==='online'&&b.status==='cancelled'&&(!b.archived&&b.paid>0||!!b.archived&&b.payment==='pending_payment'&&!b.paid&&!b.promoCode)&&
          <Reinstate key={b.ref} reference={b.ref}/>}
        {!b.imported&&b.source==='corporate-direct'&&<Link className="secondary" prefetch={false} href={'/corporate?ref='+encodeURIComponent(b.ref)}>Corporate booking</Link>}
        {!b.imported&&!b.archived&&b.source==='online'&&b.status==='confirmed'&&!!b.amendable&&b.total>0&&b.paid>0&&
          detail.tickets.some(t=>t.status==='valid'&&t.n===b.guests)&&
          <Extras key={b.ref} reference={b.ref} guests={Number(b.guests)}/>}
        {canStaff(actor,'bookings:reconcile',b.venue)&&!b.imported&&!b.archived&&b.source==='online'&&b.status==='confirmed'&&!!b.amendable&&b.total>0&&b.paid>0&&detail.tickets.some(t=>t.status==='valid')&&
          <AmendGuests key={b.ref} reference={b.ref} guests={Number(b.guests)}/>}
        {!b.imported&&b.source==='admin'&&b.payment==='comp_vip'&&<Link className="secondary" prefetch={false} href={'/complimentary?show='+b.show_id+'&ref='+encodeURIComponent(b.ref)}>Complimentary booking</Link>}
        {canStaff(actor,'tables:manage',b.venue)&&<Link className="secondary" prefetch={false} href={'/floor?show='+b.show_id+'&booking='+b.ref}>Floor Studio <ArrowUpRight size={16}/></Link>}
        {actor.role!=='owner'&&canStaff(actor,'bookings:manage',b.venue)&&!b.imported&&!b.archived&&b.status==='confirmed'&&((b.source==='online'||b.source==='admin')&&b.total>0&&b.paid>0||
          b.source==='admin'&&b.total===0&&b.payment==='fully_paid'&&b.promoState==='confirmed')&&
          detail.tickets.some(group=>group.status==='valid'&&group.n===b.guests)&&<ManageBooking key={b.ref} reference={b.ref} staff register/>}
        {canStaff(actor,'bookings:manage',b.venue)&&!b.imported&&!b.archived&&b.status==='confirmed'&&b.source==='online'&&b.total>0&&
          (b.paid>0&&detail.tickets.some(group=>group.status==='valid'&&group.n===b.guests)||
            !detail.tickets.length&&canTransferUnissued(actor,b.ref))&&
          <Transfer reference={b.ref} show={b.show_id}/>}
        </div>
        {service&&(service.attending||service.requests||service.meals.length>0)&&<section className={s.service}>
          <h3>Guest requirements</h3>
          {service.attending&&<p>Attending guest · {service.attending}</p>}
          {service.meals.map(meal=><p key={meal.name}>{meal.quantity} × {meal.name}</p>)}
          {service.requests&&<p>{service.requests}</p>}
        </section>}
        {contact?.values.notes&&<section className={s.service}>
          <h3>Operational notes</h3><p>{contact.values.notes}</p>
        </section>}
      </DetailPanel>
      <DetailPanel name="Payment">
        <h3>Payment</h3><p className={s.state} data-payment={b.payment}>{states[b.payment]??label(b.payment)}</p>
        <dl><dt>Booking total</dt><dd className="money">{money(b.total)}</dd><dt>Recorded paid</dt><dd className="money">{money(b.paid)}</dd>
          <dt>Balance</dt><dd className="money">{money(b.balance)}</dd></dl>
        {canStaff(actor,'bookings:reconcile',b.venue)&&!b.imported&&(b.source==='online'||b.source==='corporate-direct'||(b.source==='admin'&&['deposit_paid','fully_paid'].includes(b.payment)))&&b.ref.startsWith('ZNG-')&&
          <Link className="secondary" href={'/payments?ref='+encodeURIComponent(b.ref)} prefetch={false}>Payments <ArrowUpRight size={16}/></Link>}
        {b.promoCode&&<dl>
          <dt>Promo Code</dt><dd>{b.promoCode}</dd>
          <dt>Redemption</dt><dd>{promoStateLabel(b.promoState)}</dd>
          <dt>Discount</dt><dd>{promoDiscountLabel(b)||'Unavailable'}</dd>
          <dt>Discount Value</dt><dd>{b.promoDiscount===null?'Unavailable':money(b.promoDiscount)}</dd>
        </dl>}
        {b.promoCode===null&&<p>Promo history unavailable</p>}
        <h3>Payment entries</h3>
        {detail.receipts.length?<dl>{detail.receipts.map((r,i)=><div key={i}><dt>{label(String(r.status))}</dt><dd className="money">{money(Number(r.amount))}</dd>
          {!!r.fee&&<><dt>Transaction fee</dt><dd className="money">{money(Number(r.fee))}</dd></>}</div>)}</dl>:<p>No recorded entries</p>}
      </DetailPanel>
      <DetailPanel name="Tickets">
        <h3>Ticket records</h3>
        {canStaff(actor,'bookings:manage',b.venue)&&!b.imported&&!b.archived&&b.source==='admin'&&['deposit_paid','fully_paid'].includes(b.payment)&&
          ['confirmed','checked_in'].includes(b.status)&&<StaffTickets reference={b.ref}/>}
        {detail.tickets.length?<dl>{detail.tickets.map(r=><div key={String(r.status)}><dt>{label(String(r.status))}</dt><dd>{String(r.n)}</dd></div>)}</dl>:<p>No ticket records</p>}
      </DetailPanel>
      <DetailPanel name="Activity">
        <section aria-label="Booking activity" className={s.activity}>
          <h3>Activity timeline</h3>
          {!history?.activity.length&&<p>No activity recorded.</p>}
          {history?.activity.map(event=>{
            const when=new Date(event.created.replace(' ','T')+'Z');
            return <article key={event.id}>
              <strong>{event.action==='booking.created'?'Booking confirmed':
                event.action==='checkout.expired'?'Reservation expired':
                event.action==='checkout.failed'?'Checkout failed':
                event.action==='checkout.cancelled'?'Checkout cancelled':
                event.action==='ticket.admitted'?'Ticket admitted':
                event.action==='comp.created'?'Complimentary booking created':
                event.action==='comp.amended'?'Complimentary booking updated':
                event.action==='comp.cancelled'?'Complimentary booking cancelled':
                event.action==='booking.tickets-restored'?'Tickets issued after payment':
                event.action==='booking.reinstated'?'Booking reinstated':
                event.action==='booking.gratuity-recorded'?(event.financial?.agreed?'Guest gratuity agreed':'Gratuity agreement withdrawn'):
                event.action==='booking.two-seater-limit-override'?'Two-guest limit override':
                event.action==='booking.restricted-show-transfer-approved'?'Restricted show transfer approved':
                event.action==='booking.zone-change'?(event.financial?.decision==='charge'?'Seating zone changed · Upgrade charged':
                  event.financial?.decision==='reduce'?'Seating zone changed · Price reduced':'Seating zone changed · Agreed price retained'):
                event.action==='booking.buyout-agreed-price'?'Buyout price agreed':
                event.action==='booking.addons-updated'?'Add-ons updated':
                event.action==='booking.guests-amended'?'Guest count changed':
                event.action.startsWith('booking.corporate-')?'Corporate · '+label(event.action.slice(18)):
                ['balance.create-deposit','balance.create-guest-deposit'].includes(event.action)?'Deposit link created':
                event.action==='balance.create'?'Balance link created':
                event.action==='balance.revoke'?'Balance link revoked':
                event.action==='balance.send'?'Balance link queued':
                event.action==='booking.cancel'?'Booking cancelled':
                event.action==='booking.refund-reviewed'?'Accounts review added':
                event.action==='booking.show-transfer'?'Show changed':
                event.action==='attendance.confirmed'?'Attendance confirmed':
                event.action==='attendance.declined'?'Attendance declined':
                event.action==='ticket.contact-edited'?'Ticket contact updated':
                event.action==='ticket.name-edited'?'Ticket name updated':
                event.action==='booking.customer-reassigned'?'Linked customer changed':
                event.action==='booking.metadata-edit'?'Booking details updated':
                event.action==='booking.settled'?'Payment recorded':
                event.action==='booking.manual-payment-corrected'?'EFT corrected':
                event.released?'Table '+event.tableCode+' released':
                event.fromCode?'Moved from table '+event.fromCode+' to '+event.tableCode:'Table '+event.tableCode+' assigned'}</strong>
              {event.transfer&&[event.transfer.before,event.transfer.after].map((item,i)=>item?
                <p key={i}>{i?'To':'From'} · {venues[item.venue]} · {showDate(item.date)} · {item.time}
                  {item.table?' · Table '+item.table:' · Unassigned'}</p>:
                <p key={i}>{i?'To':'From'} · Restricted venue</p>)}
              {event.changes.length>0&&<details>
                <summary>{event.changes.map(c=>contactLabels[c.key]).join(' · ')}</summary>
                {event.changes.map(c=><div key={c.key}><b>{contactLabels[c.key]}</b>
                  <p>Before · {c.before||'Empty'}</p><p>After · {c.after||'Empty'}</p>
                </div>)}
              </details>}
              {event.financial&&<>{event.financial.from&&event.financial.to&&
                <p>{zones[event.financial.from]} → {zones[event.financial.to]}</p>}
                {event.financial.guests!=null&&event.financial.guests!==event.financial.fromGuests&&
                  <p>Guests · {event.financial.fromGuests!=null&&event.financial.fromGuests+' → '}{event.financial.guests}</p>}
                {event.financial.toTotal!=null&&event.financial.toTotal!==event.financial.fromTotal&&
                  <p>Total · {event.financial.fromTotal!=null&&money(event.financial.fromTotal)+' → '}{money(event.financial.toTotal)}</p>}
                {event.financial.amount!=null&&<p>{money(event.financial.amount)}</p>}
              </>}
              {event.beforeBalance!==null&&event.afterBalance!==null&&<p>Balance · {money(event.beforeBalance)} → {money(event.afterBalance)}</p>}
              {event.paid!==null&&<p>{money(event.paid)} paid{event.fee?' · '+money(event.fee)+' transaction fee':''}</p>}
              <p>{event.actor} · <time dateTime={when.toISOString()}>{when.toLocaleString('en-ZA',{
                timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'})}</time></p>
            </article>;
          })}
          {history?.next&&<Link prefetch={false} className="secondary" href={href({selected:b.ref})+'&older='+history.next}>Older activity</Link>}
          {cursor&&<Link prefetch={false} className="secondary" href={href({selected:b.ref})}>Latest activity</Link>}
        </section>
      </DetailPanel>
    </Detail>}
  </div>
}
