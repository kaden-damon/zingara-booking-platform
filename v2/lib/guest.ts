import {overrideDue} from './expired-order';
import {RequestError} from './access';
import {verifyFloorExcess} from './floor-pricing';
import {lastCancellation} from './cancellation-history';
import {corporateIntake,corporateExtras,limitCorporate} from './corporate-intake';
import {barTerms,corporateTerms} from './corporate-request';
import type {PublicBookingFailureReason} from '@/lib/bookingFailureTracking';
import {performancePhrase} from './experience-phrase';
import {installIntakeGuard,secretConfig,secretEnabled} from './enquiry-secret';
import {isGuestManageableStandardBooking} from '@/lib/bookingManagementPolicy';
import {currentLinkDetails} from './balance-links';
import {assertPublicAvailable} from './maintenance';
import {validatedPromo,reservePromo} from './promotions';
import {installCheckout,completeZeroOrder,expireHolds,holdOrder,checkoutProgress,decideLocalCheckout,fulfilCheckout} from './checkout';
import { createHash } from 'node:crypto';
import { ageRestrictionPolicy, createAgePolicyAcknowledgement } from '@/lib/ageRestrictionPolicy';
import { getPublicDietaryAddonCatalogue } from '@/lib/bookingAddons';
import { getDietaryAddonOrderingState } from '@/lib/dietaryAddonOrdering';
import { corporatePartySizeThreshold, getConfiguredVenueGuestCapacity } from '@/lib/bookingClassification';
import { normalizeBookingCustomer, validateBookingCreate, getFirstBookingCreateError } from '@/lib/bookingCreateValidation';
import { calculatePublicBookingPricing } from '@/lib/pricing';
import { calculatePayFastTransactionAmounts } from '@/lib/payfast/transactionFee';
import { publicStandardPaymentPolicy, getPublicStandardDepositDue } from '@/lib/standardPaymentPolicy';
import {showWording} from './show-wording';
import { getGuestVenueInclusions, getSeatingPreviewTicketInclusion, standardPaymentAndGratuity } from '@/lib/guestDisclosures';
import { getCustomerExperienceTimes, getCustomerExperienceScheduleRows } from '@/lib/experienceTimes';
import { createShortBookingReference } from '@/lib/zingaraDemo';
import { getPublicBookingSalesStatus, formatPublicBookingOpeningDateTime } from '@/lib/publicBookingSales';
import { getPublicBookingCutoff } from '@/lib/bookingDeadlines';
import { performanceById, performances, settings, today } from './availability';
import { atomic, audit, db } from './db';
import { savedNotices } from './guest-copy';
import { admissionCode, requireTicketStorage, verifyTicketBooking } from './admission';
import {verifyAmendment} from './amend-proof';
import { zones, type Venue } from './common';
import { fits, isSoldOut, type GuestDraft, type GuestInfo, type GuestOrder, type Summary } from './guest-types';

export class GuestError extends Error {
  constructor(message: string, readonly status = 400,readonly failureReason:PublicBookingFailureReason='booking-validation') { super(message); }
}
function check(condition: unknown, message: string, status = 400,reason?:PublicBookingFailureReason): asserts condition {
  if (!condition) throw new GuestError(message, status,reason);
}
const cents = (amount: number) => Math.round(amount * 100);
const stale = 'Availability changed. Choose another date or seating area.';
const digest = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
export const guestJourneyScope = (actor: string) => digest(['guest-journey',actor]);
function checkKey(key: string) {
  check(typeof key === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(key),
    'Review your booking before continuing.');
}

export function guestInfo(now = new Date()): GuestInfo {
  const config = settings();
  function venueData(venue: Venue) {
    const state = getPublicBookingSalesStatus(config, venue, now);
    const shows = state.state === 'open' ? performances(venue,now).filter(show =>
      Date.parse(show.date + 'T' + show.time + '+02:00') > now.getTime() &&
      !getPublicBookingCutoff({date:show.date,location:venue,settings:config,now}).closed) : [];
    // Only mark a day in an already visible month. Inactive slots never enter
    // the show list. Hide unpublished native drafts and all archived records.
    const months=new Set(shows.map(show=>show.date.slice(0,7)));
    const switchedOff=shows.length?db().prepare(`SELECT DISTINCT date FROM shows
      WHERE venue=? AND status='inactive' AND date>=?
      AND unixepoch(date||'T'||time||'+02:00')>?
      AND (cast(id AS TEXT) NOT IN (SELECT target FROM events WHERE action='show.create')
        OR EXISTS(SELECT 1 FROM events WHERE action='show.edit' AND target=cast(shows.id AS TEXT)
          AND json_extract(data,'$.before.date')=shows.date
          AND json_extract(data,'$.before.status') IN ('active','sold_out','blackout')))
      ORDER BY date`).all(venue,today(now),Math.floor(now.getTime()/1000))
      .map(row=>String(row.date)).filter(date=>months.has(date.slice(0,7))&&
        !getPublicBookingCutoff({date,location:venue,settings:config,now}).closed):[];
    const schedule = getCustomerExperienceTimes(config, venue);
    return {
      shows, switchedOff, schedule: schedule ? getCustomerExperienceScheduleRows(schedule) : [],
      inclusions: getGuestVenueInclusions(venue).map(showWording), seatingInclusion:showWording(getSeatingPreviewTicketInclusion(venue)),
      meals: getPublicDietaryAddonCatalogue(venue).map(item => ({id:item.id, name:item.name, unit:cents(item.unitPrice ?? item.price)})),
      mealShows: shows.filter(show => getDietaryAddonOrderingState({...show,now}).isOrderable).map(show => show.id),
      opensAt: state.state === 'scheduled' ? state.opensAt : null,
      sales: state.state === 'open' ? '' : state.state === 'scheduled' ?
        'Bookings open ' + formatPublicBookingOpeningDateTime(state.opensAt) : 'Online bookings are closed.',
    };
  }
  return {
    observed:now.getTime(),secretGuestList:secretEnabled(),corporateExtras,
    venues: { 'cape-town': venueData('cape-town'), johannesburg: venueData('johannesburg') },
    maxGuests: getConfiguredVenueGuestCapacity(config), corporateThreshold: corporatePartySizeThreshold,
    policy: ageRestrictionPolicy, notices: standardPaymentAndGratuity,
  };
}

function validateDraft(d: GuestDraft) {
  assertPublicAvailable('booking');
  check(d && ['booking','corporate','waitlist'].includes(d.kind) && Number.isSafeInteger(d.showId), 'Choose a show.');
  check(d.promoCode===undefined||typeof d.promoCode==='string'&&d.promoCode.length<=80&&(!d.promoCode.trim()||d.kind==='booking'),'Promo code is not valid for this booking.');
  check(d.secret===undefined||typeof d.secret==='boolean','Check the enquiry source.');
  if(d.secret)check(d.kind==='waitlist'&&secretEnabled(),'The Secret Guest List is currently unavailable.',409);
  for (const key of ['first','last','email','phone','company','attending','requests'] as const) {
    check(typeof d[key] === 'string' && d[key].length <= (key === 'requests' ? 2000 : 254) &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(d[key]), 'Check your contact details and requests.');
  }
  check(d.first.trim() && d.last.trim(), 'Enter your first and last name.');
  const customer = normalizeBookingCustomer({name:d.first + ' ' + d.last, email:d.email, phone:d.phone});
  const error = getFirstBookingCreateError(validateBookingCreate({
    bookingSource:d.kind==='corporate'?'corporate-direct':undefined, customer, isCreate:true, isTrustedStaff:false, partySize:d.guests, attendingGuestName:d.attending.trim() || undefined,
  }));
  if (error) throw new GuestError(error);
  check(d.consent === true && d.ageVersion === ageRestrictionPolicy.version, 'Please accept the current age restriction and booking terms.');
  const config = settings();
  const show = performanceById(d.showId);
  check(show && show.venue === d.venue && !show.buyout &&
    Date.parse(show.date + 'T' + show.time + '+02:00') > Date.now() &&
    getPublicBookingSalesStatus(config, show.venue).state === 'open',stale,409,'show-closed');
  check(!getPublicBookingCutoff({date:show.date, location:show.venue, settings:config}).closed, stale, 409,'booking-cutoff');
  const { date, time, venue, fullOnly } = show;
  check(d.guests <= getConfiguredVenueGuestCapacity(config), 'This group exceeds the venue capacity.');
  check(d.meals && typeof d.meals === 'object' && !Array.isArray(d.meals), 'Check meal selections.');
  const catalogue = getPublicDietaryAddonCatalogue(venue);
  const selected = Object.entries(d.meals).map(([id,quantity]) => {
    const meal = catalogue.find(item => item.id === id);
    check(d.kind === 'booking' && meal && Number.isSafeInteger(quantity) && quantity > 0 && quantity <= d.guests, 'Check the selected meal quantities.');
    check(getDietaryAddonOrderingState({date,time}).isOrderable, 'These meals require at least 72 hours’ notice. Remove them to continue.', 409);
    return {...meal, quantity, price:(meal.unitPrice ?? meal.price) * quantity};
  });
  let promoRedemption:{promoCodeId:string;code:string;revision:number;subtotalAmount:number;discountAmount:number}|undefined;
  const summary: Summary = {
    kind:d.kind, showId:show.id, date, time, venue, guests:d.guests, section:'', fullOnly,
    price:0, addons:0, total:0, payment:0, fee:0, balance:0,
  };
  if (d.kind === 'waitlist') {
    check(Number.isSafeInteger(d.guests)&&d.guests>=1&&d.guests<20&&customer.name.length<=160&&d.phone.length<=30,
      'Complete all required Waitlist details.');
    if(d.secret){
      check(d.first.trim().length<=80&&d.last.trim().length<=80&&!d.requests&&!d.zone&&!d.attending&&!d.company&&!d.callback,
        'Complete all required Waitlist details.');
      summary.secret=true;
    }
    check(isSoldOut(show), 'Check the current availability for this show.', 409);
  } else {
    check(d.zone && Object.hasOwn(zones,d.zone), 'Choose a seating area.');
    const offer = show.offers.find(item => item.zone === d.zone);
    check(offer && show.bookable, stale, 409,!offer?'zone-unavailable':isSoldOut(show)?'show-sold-out':'show-closed');
    summary.section = zones[d.zone];
    if (d.kind === 'corporate') {
      check(d.guests >= corporatePartySizeThreshold && d.company.trim().length >= 2, 'Enter the company and group size.');
    } else {
      check(d.guests < corporatePartySizeThreshold && fits(show,d.zone,d.guests), stale, 409,
        d.guests===2&&show.twoLimit?'two-seater-limit':offer.remaining<d.guests?'zone-capacity-exhausted':
          !offer.open?'zone-unavailable':'booking-validation');
      check(Number.isSafeInteger(offer.price) && offer.price > 0, 'Pricing is unavailable.', 409);
      const pricing={
        authoritativePricePerPerson:offer.price / 100, partySize:d.guests, zoneId:d.zone, settings:config,
        paymentOption:fullOnly ? 'full' as const : 'deposit' as const, includeGratuity:false, addons:selected,
      };
      let price=calculatePublicBookingPricing(pricing);
      if(d.promoCode?.trim()){
        const promo=validatedPromo(d.promoCode,show.id,d.zone,price.subtotal);
        check(promo.status==='valid'&&promo.discountAmount>0,'Promo code is not valid for this booking.',409);
        price=calculatePublicBookingPricing({...pricing,promo});
        promoRedemption={promoCodeId:promo.promoCodeId,code:promo.code,revision:promo.revision,
          subtotalAmount:price.subtotal,discountAmount:price.discountAmount};
        summary.discount=cents(price.discountAmount);
        summary.promoCode=promo.code;
      }
      const applied = fullOnly||price.total===0 ? price.total : getPublicStandardDepositDue({
        publicPaymentPolicy:publicStandardPaymentPolicy, partySize:d.guests, totalPrice:price.total,
      });
      check((applied&&applied>0)||(applied===0&&price.total===0&&promoRedemption),'Payment is unavailable.',409);
      const amounts = calculatePayFastTransactionAmounts(applied);
      summary.price = offer.price;
      summary.addons = cents(price.addonsTotal);
      summary.total = cents(price.total);
      summary.payment = cents(amounts.bookingAppliedAmount);
      summary.fee = cents(amounts.transactionFeeAmount);
      summary.balance = summary.total - summary.payment;
    }
  }
  check(d.kind==='corporate'||d.corporate===undefined,'Check the enquiry type.');
  const corporate=d.kind==='corporate'?corporateIntake(d):undefined;
  return {summary,customer,selected,promoRedemption,corporate};
}

function reviewVersion(draft:GuestDraft,checked:ReturnType<typeof validateDraft>){
  const {summary,promoRedemption,corporate}=checked;
  if(corporate)return digest([draft,summary,corporate,corporateTerms,barTerms]);
  return digest(promoRedemption?[draft,summary,promoRedemption]:[draft,summary]);
}
export function reviewGuest(draft: GuestDraft) {
  const checked=validateDraft(draft);
  return {summary:checked.summary,corporate:checked.corporate,version:reviewVersion(draft,checked)};
}

export function ledger() {
  const connection = db();
  connection.exec(`CREATE TABLE IF NOT EXISTS guest_orders (
    actor TEXT NOT NULL, request TEXT NOT NULL, fingerprint TEXT NOT NULL, ref TEXT UNIQUE NOT NULL,
    booking_id INTEGER UNIQUE REFERENCES bookings, summary TEXT NOT NULL, enquiry TEXT, duplicate TEXT UNIQUE,
    created TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(actor,request)
  );
  CREATE INDEX IF NOT EXISTS recent_guest_orders ON guest_orders(actor);
  CREATE TABLE IF NOT EXISTS guest_ticket_names (
    id INTEGER PRIMARY KEY REFERENCES tickets, name TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
  );`);
  installIntakeGuard();
  return connection;
}

function hasOrders() {
  return !!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='guest_orders'").get();
}

// Recovery must remain possible after sales close, without replaying any writes.
export function recoverGuest(actor: string, key: string) {
  checkKey(key);
  const connection = db();
  if (!hasOrders()) return {ref:null};
  const row = connection.prepare('SELECT ref FROM guest_orders WHERE actor=? AND request=?').get(actor,key);
  const checkout=row&&checkoutProgress(actor,key);
  if(checkout)return {ref:null,checkout};
  return {ref:row ? String(row.ref) : null};
}

// The checkout summary records the original agreement, not a running account.
// Always project paid, balance and the fees actually charged from the same read.
const orderFields=`o.ref,o.summary,o.booking_id,b.status,b.total,b.paid,b.balance,b.guests,b.zone,
  s.id AS showId,s.date,s.time,s.venue`;
const visibleOrders=`FROM guest_orders o LEFT JOIN bookings b ON b.id=o.booking_id AND b.ref=o.ref
  LEFT JOIN shows s ON s.id=b.show_id WHERE o.actor=? AND (o.booking_id IS NULL OR
    (s.id IS NOT NULL AND b.imported=0 AND b.archived=0 AND b.status<>'pending_payment'))`;
const paidReceipts=`LEFT JOIN receipts r ON r.booking_id=orders.booking_id AND r.status IN ('deposit_paid','fully_paid')`;
const received=`coalesce(sum(r.fee),0) fee,coalesce(sum(r.amount),0) applied`;
function currentSummary(row:Record<string,unknown>){
  const summary:Summary=JSON.parse(String(row.summary));
  if(!row.booking_id)return summary;
  return {...summary,showId:Number(row.showId),date:String(row.date),time:String(row.time),venue:row.venue as Venue,
    guests:Number(row.guests),section:zones[row.zone as keyof typeof zones]??summary.section,
    total:Number(row.total),payment:Number(row.paid),balance:Number(row.balance),fee:Number(row.fee)};
}
function consistent(row:Record<string,unknown>){
  if(!row.booking_id||!['confirmed','checked_in'].includes(String(row.status)))return true;
  if(row.applied!==row.paid||![row.paid,row.balance,row.fee].every(n=>Number.isSafeInteger(n)&&Number(n)>=0))return false;
  if(Number(row.paid)<=Number(row.total))return Number(row.paid)+Number(row.balance)===row.total;
  try{return verifyFloorExcess(Number(row.booking_id))}
  catch(error){if(error instanceof RequestError)return false;throw error}
}
export function ownOrders(actor: string) {
  if (!hasOrders()) return [];
  return db().prepare(`WITH orders AS (
    SELECT o.rowid seq,${orderFields} ${visibleOrders} ORDER BY o.rowid DESC LIMIT 50
  ) SELECT orders.*,${received} FROM orders ${paidReceipts} GROUP BY seq ORDER BY seq DESC`)
    .all(actor).map(row => ({ref:String(row.ref),summary:currentSummary(row),
      status:consistent(row)?String(row.status??'received'):'review'}));
}

export function ownOrder(actor: string, ref: string): GuestOrder {
  check(hasOrders(), 'No matching booking found.',404);
  const connection = db();
  const row = connection.prepare(`WITH orders AS (
    SELECT ${orderFields},json_extract(o.enquiry,'$.corporate') corporate,b.gratuity,b.details,b.source,b.payment
    ${visibleOrders} AND o.ref=?
  ) SELECT orders.*,${received} FROM orders ${paidReceipts} GROUP BY orders.ref`).get(actor,ref);
  check(row, 'No matching booking found.', 404);
  check(consistent(row),'Review this booking before viewing tickets.',409);
  const summary=currentSummary(row);
  if (!row.booking_id) return {...summary,corporate:row.corporate?JSON.parse(String(row.corporate)):undefined, ref, status:'received',tickets:[],notice:'',schedule:[],inclusions:[],paymentHeading:''};
  const venue = row.venue as Venue;
  const times = getCustomerExperienceTimes(settings(),venue);
  const schedule = times ? getCustomerExperienceScheduleRows(times) : [];
  const details=JSON.parse(String(row.details));
  const contacts=details.ticketContacts;
  const active=row.status==='confirmed'||row.status==='checked_in';
  const pendingOverride=active?overrideDue(Number(row.booking_id)):undefined;
  const amendment=row.source==='online'&&row.status!=='cancelled'?verifyAmendment(Number(row.booking_id)):null;
  check(!details.guestAmendment||row.status==='cancelled'||amendment,'Review this booking before viewing tickets.',409);
  const notice = ['confirmed','checked_in'].includes(String(row.status)) ? savedNotices({
    details:String(row.details), source:String(row.source), payment:String(row.payment),
    paid:Number(row.paid), balance:Number(row.balance), gratuity:Number(row.gratuity),
  },String(row.date),!!amendment?.depositDue||!!pendingOverride).join('\n') : '';
  const hasPasses=connection.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='admission_tickets'").get();
  let tickets = !active||pendingOverride?[]:connection.prepare(`SELECT t.id, n.name, n.revision, t.status, ${hasPasses?'a.ticket IS NOT NULL':'0'} AS issued
    FROM tickets t JOIN guest_ticket_names n ON n.id=t.id
    ${hasPasses?'LEFT JOIN admission_tickets a ON a.ticket=t.id AND a.show_id=?':''}
    WHERE t.booking_id=? AND (?=0 OR t.status<>'cancelled') ORDER BY t.id`)
    .all(...(hasPasses?[row.showId]:[]),row.booking_id,Number(row.source==='admin'&&row.payment==='comp_vip'||!!amendment));
  // A saved pass may since have lost eligibility (e.g. unresolved buyout).
  // Keep the account visible without offering unusable ticket controls.
  if(!amendment?.depositDue&&tickets.some(t=>t.issued)){
    try{verifyTicketBooking(ref,Number(row.showId))}
    catch(error){
      if(!(error instanceof RequestError))throw error;
      tickets=[];
    }
  }
  const cancellation=row.status==='cancelled'&&connection.prepare("SELECT 1 FROM sqlite_schema WHERE name='cancellations'").get()?
    connection.prepare(`SELECT policy FROM ${lastCancellation()} WHERE booking_id=?`).get(row.booking_id):undefined;
  const manageable=row.status==='confirmed'&&tickets.length===row.guests&&tickets.every(t=>t.status==='valid')&&
    !pendingOverride&&Number(row.total)>0&&!details.valueAllocation&&!amendment?.depositDue&&isGuestManageableStandardBooking({
    bookingOrigin:details.bookingOrigin,bookingSource:String(row.source),bookingStatus:String(row.status),
    paymentStatus:String(row.payment),corporateRequestId:details.corporateRequestId,
    performanceDate:String(row.date),performanceTime:String(row.time),now:new Date()});
  const phrase=row.status==='confirmed'&&tickets.length&&!amendment?.depositDue?performancePhrase(Number(row.showId)):null;
  const experience=phrase?{heading:phrase.heading,phrase:phrase.phrase,instruction:phrase.instruction}:undefined;
  const amounts=amendment?{barCredit:amendment.barCredit,forfeited:amendment.forfeited,
    refundReview:amendment.refundReview,depositDue:amendment.depositDue}:undefined;
  const link=active&&summary.balance>0?currentLinkDetails(actor,ref):undefined;
  return {...summary,ref,experience,amendment:amounts,balanceLink:link?.id,linkAmount:link?.amount,manageable,
    paymentRequired:pendingOverride||undefined,cancellation:cancellation?JSON.parse(String(cancellation.policy)):undefined,status:String(row.status),
    inclusions:getGuestVenueInclusions(venue).map(showWording), paymentHeading:standardPaymentAndGratuity.heading,
    notice, schedule, tickets:tickets.map(ticket=>{
      const id=Number(ticket.id);
      return {id,name:String(ticket.name),revision:Number(ticket.revision),status:String(ticket.status),
        issued:!!ticket.issued&&ticket.status==='valid'&&row.status==='confirmed'&&!amendment?.depositDue,
        email:contacts?.[id]?.email??'',mobile:contacts?.[id]?.mobile??''};
    })};
}

export function reserveGuest(actor: string, draft: GuestDraft, key: string, version: string, accepted: boolean, checkAccess?: () => void,
  onHold?:()=>void) {
  checkKey(key);
  check(accepted === true, 'Review your booking before continuing.');
  checkAccess?.();
  if(draft?.kind==='booking')expireHolds();
  let held=false;
  const reference=atomic(() => {
    const connection = ledger();
    const previous = connection.prepare('SELECT ref,fingerprint FROM guest_orders WHERE actor=? AND request=?').get(actor,key);
    const fingerprint = digest([draft, version]);
    if (previous) {
      check(previous.fingerprint === fingerprint, 'This request was already processed. Check My bookings.',409);
      return String(previous.ref);
    }
    const checked=validateDraft(draft);
    const {summary,customer,selected,promoRedemption,corporate}=checked;
    check(version === reviewVersion(draft,checked), 'The price or details changed. Review your booking again.',409,'concurrency-conflict');
    if(draft.kind==='booking'&&summary.total>0)assertPublicAvailable('payment');
    if(corporate)limitCorporate(actor,customer.email,customer.phone);
    const duplicate = draft.kind === 'waitlist' ? digest([actor,draft.showId,customer.email,customer.phone]) : null;
    if (duplicate) {
      const conflicts=connection.prepare(`SELECT ref,actor FROM guest_orders WHERE duplicate IS NOT NULL AND booking_id IS NULL
        AND json_extract(summary,'$.showId')=? AND (lower(json_extract(enquiry,'$.customer.email'))=lower(?)
          OR json_extract(enquiry,'$.customer.phone')=?) ORDER BY rowid LIMIT 2`).all(draft.showId,customer.email,customer.phone);
      check(!conflicts.length||(conflicts.length===1&&conflicts[0].actor===actor),
        'Please contact the Box Office about this request.',409);
      if(conflicts.length)return String(conflicts[0].ref);
      const limits=connection.prepare(`SELECT count(*) FILTER(WHERE actor=? AND json_extract(summary,'$.showId')=?
          AND created>=datetime('now','-5 minutes')) actorCount,
        count(*) FILTER(WHERE lower(json_extract(enquiry,'$.customer.email'))=lower(?) AND json_extract(enquiry,'$.customer.phone')=?) contactCount
        FROM guest_orders WHERE booking_id IS NULL AND json_extract(summary,'$.kind')='waitlist'
          AND created>=datetime('now','-10 minutes')`).get(actor,draft.showId,customer.email,customer.phone);
      check(Number(limits?.actorCount)<20&&Number(limits?.contactCount)<6,'Too many requests. Please try again later.',429);
    }
    const ref = createShortBookingReference();
    const consent = createAgePolicyAcknowledgement();
    let bookingId: number | null = null;
    const details = {
      agePolicyAcknowledgement:consent, termsAcceptedAt:consent.acknowledgedAt,
      requests:draft.requests.trim(), attendingGuestName:draft.attending.trim(),
    };
    if (draft.kind === 'booking') {
      const customerId = connection.prepare('INSERT INTO customers(name) VALUES(?)').run(customer.name).lastInsertRowid;
      requireTicketStorage();
      const stored = { ...details,promoRedemption, addons:selected, customer, bookingOrigin:'customer_public', gratuityPolicy:'pay-at-venue',
        publicPaymentPolicy:summary.fullOnly ? undefined : publicStandardPaymentPolicy,
        paymentPolicy:summary.fullOnly ? 'full-payment-only' : 'standard',paymentOption:summary.fullOnly?'full':'deposit',
        pricingProvenance:{agreedPricePerPerson:summary.price / 100, bookingFeeAmount:0, depositPerPerson:summary.payment / 100 / draft.guests},
      };
      bookingId = Number(connection.prepare(`INSERT INTO bookings
        (ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,subtotal,gratuity,discount,addons,details)
        VALUES(?,?,?,'online',?,'pending_payment','pending_payment',?,?,0,?,?,0,?,?,?)`)
        .run(ref,summary.showId,customerId,draft.guests,draft.zone,summary.total,summary.total,summary.total+(summary.discount??0),summary.discount??0,summary.addons,JSON.stringify(stored)).lastInsertRowid);
      if(summary.total>0){
        holdOrder(bookingId,summary);
        held=true;
      }
      else installCheckout();
    }
    const enquiry = bookingId ? null : JSON.stringify({...details,customer,company:draft.company.trim(),callback:draft.callback===true,
      ...(corporate?{corporate,corporateTerms,barTerms,source:'Corporate Direct'}:{})});
    connection.prepare(`INSERT INTO guest_orders(actor,request,fingerprint,ref,booking_id,summary,enquiry,duplicate)
      VALUES(?,?,?,?,?,?,?,?)`).run(actor,key,fingerprint,ref,bookingId,JSON.stringify(summary),enquiry,duplicate);
    if(bookingId!==null&&promoRedemption){
      reservePromo(bookingId,promoRedemption.code,promoRedemption.revision);
      if(summary.total===0)completeZeroOrder(actor,bookingId,ref,summary);
    }
    if(bookingId===null){
      const queue=connection.prepare('INSERT INTO outbox(booking_id,topic,payload) VALUES(NULL,?,?)');
      if(summary.secret){
        for(const row of secretConfig())if(row.topic!=='secret-guest-list')
          queue.run(row.topic,JSON.stringify({...summary,ref,revision:row.revision}));
      }else{
        queue.run(draft.kind+'-acknowledgement',JSON.stringify({...summary,ref}));
        if(corporate){
          const installed=connection.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='message_rules'").get();
          const revision=installed?Number(connection.prepare("SELECT revision FROM message_rules WHERE topic='corporate-staff'").get()?.revision??0):0;
          queue.run('corporate-staff',JSON.stringify({...summary,ref,revision}));
        }
        if(draft.kind==='waitlist')queue.run('waitlist-staff',JSON.stringify({...summary,ref}));
      }
      audit(actor,draft.kind+'.created',ref,{show:summary.showId,guests:draft.guests,paid:summary.payment,fee:summary.fee});
    }
    return ref;
  },checkAccess);
  // A lost response can replay the same request. Only a new committed hold
  // can start measurement. Its capture can never prevent settlement.
  if(held&&onHold)try{onHold()}catch{console.warn('Optional checkout measurement unavailable.')}
  return reference;
}

export function resumeGuest(actor:string,key:string,checkAccess?:()=>void){
  checkKey(key);
  checkAccess?.();
  const state=recoverGuest(actor,key);
  if(state.ref)return ownOrder(actor,state.ref);
  check(state.checkout && !state.checkout.closed,'This checkout is no longer available.',409);
  if(!state.checkout.approved)decideLocalCheckout(actor,key,'approved',checkAccess);
  return atomic(()=>{
    fulfilCheckout(actor,key);
    const {ref}=recoverGuest(actor,key);
    check(ref,'Check your booking before trying again.',409);
    return ownOrder(actor,ref);
  },checkAccess);
}

export function placeGuest(actor:string,draft:GuestDraft,key:string,version:string,accepted:boolean,checkAccess?:()=>void,onHold?:()=>void){
  const ref=reserveGuest(actor,draft,key,version,accepted,checkAccess,onHold);
  if(draft.kind==='booking')return resumeGuest(actor,key,checkAccess);
  const order=ownOrder(actor,ref);
  if(draft.secret&&!db().prepare('SELECT 1 FROM guest_orders WHERE actor=? AND request=? AND ref=?').get(actor,key,ref))
    return {...order,duplicate:true};
  return order;
}

// Explicit per-ticket read. Codes never ride with page data, normal order,
// payment or contact responses, messages, URLs or events.
export function ticketPass(actor:string, ref:string, id:number) {
  const missing='Ticket unavailable.';
  check(typeof ref==='string' && Number.isSafeInteger(id) && hasOrders(),missing,404);
  const row=db().prepare(`SELECT b.id,b.show_id,t.status FROM guest_orders o
    JOIN bookings b ON b.id=o.booking_id AND b.ref=o.ref JOIN tickets t ON t.booking_id=b.id
    WHERE o.actor=? AND o.ref=? AND t.id=? AND b.archived=0 AND b.imported=0
      AND b.status IN ('confirmed','checked_in')`).get(actor,ref,id);
  check(row&&!overrideDue(Number(row.id)),missing,404);
  const code=row.status==='valid'?admissionCode(id,Number(row.show_id)):null;
  if (code) verifyTicketBooking(ref,Number(row.show_id));
  return {status:String(row.status),code};
}

export function renameTicket(actor:string, ref:string, id:number, revision:number, name:string,
  checkAccess?:()=>void, contact:{email?:unknown;mobile?:unknown}={}) {
  check(typeof ref==='string' && typeof name==='string' && name.trim() && name.length<=120 &&
    !/[\u0000-\u001f\u007f]/.test(name) && Number.isSafeInteger(id) && Number.isSafeInteger(revision) && revision>0, 'Check the guest name.');
  function optional(value:unknown) {
    if (value===undefined) return;
    check(typeof value==='string' && value.length<=254 && !/[\u0000-\u001f\u007f]/.test(value),'Check the guest contact details.');
    return value.trim();
  }
  const email=optional(contact.email);
  const mobile=optional(contact.mobile);
  const normalized=normalizeBookingCustomer({name,email,phone:mobile});
  const errors=validateBookingCreate({customer:normalized,partySize:1,isCreate:true,isTrustedStaff:false});
  if (email && errors.email) throw new GuestError(errors.email);
  if (mobile && errors.phone) throw new GuestError(errors.phone);

  return atomic(() => {
    const unavailable='Ticket unavailable or changed. Reopen it before saving.';
    check(hasOrders(),unavailable,409);
    const connection=db();
    const ticket=connection.prepare(`SELECT b.id,b.details,n.name,n.revision,
      (SELECT min(id) FROM tickets WHERE booking_id=b.id) AS lead
      FROM guest_orders o JOIN bookings b ON b.id=o.booking_id AND o.ref=b.ref
      JOIN tickets t ON b.id=t.booking_id JOIN guest_ticket_names n ON n.id=t.id
      WHERE o.actor=? AND o.ref=? AND t.id=? AND t.status='valid' AND b.status='confirmed'
        AND b.archived=0 AND b.imported=0`).get(actor,ref,id);
    check(ticket&&!overrideDue(Number(ticket.id)),unavailable,409);
    const details=JSON.parse(String(ticket.details));
    const before=details.ticketContacts?.[id]??{email:'',mobile:''};
    const after={email:email===undefined?before.email:normalized.email,mobile:mobile===undefined?before.mobile:normalized.phone};
    const contactChanged=before.email!==after.email || before.mobile!==after.mobile;
    const nameChanged=normalized.name!==ticket.name;
    if (!nameChanged && !contactChanged) {
      check(ticket.revision===revision || ticket.revision===revision+1,unavailable,409);
      // Saving the automatic purchaser label is not evidence of attendance.
      // Keep the existing confirmation of an explicitly named lead guest.
      const confirmsAttendee=ticket.lead===id && details.attendingGuestName===ticket.name;
      if (ticket.revision!==revision || !confirmsAttendee) return ownOrder(actor,ref);
    }
    const result=connection.prepare('UPDATE guest_ticket_names SET name=?,revision=revision+1 WHERE id=? AND revision=?')
      .run(normalized.name,id,revision);
    check(result.changes===1,unavailable,409);
    // A ticket guest is distinct from the purchaser. Only a previously specified
    // alternate attendee follows the lead ticket's name.
    const leadChanged=nameChanged && ticket.lead===id && !!details.attendingGuestName;
    if (leadChanged) details.attendingGuestName=normalized.name;
    if (contactChanged) {
      details.ticketContacts??={};
      if (after.email || after.mobile) details.ticketContacts[id]=after;
      else delete details.ticketContacts[id];
    }
    if (contactChanged || leadChanged) {
      connection.prepare('UPDATE bookings SET details=? WHERE id=?').run(JSON.stringify(details),ticket.id);
    }
    audit(actor,contactChanged&&!nameChanged?'ticket.contact-edited':'ticket.name-edited',ref,{id,revision:revision+1,contactChanged});
    return ownOrder(actor,ref);
  },checkAccess);
}
