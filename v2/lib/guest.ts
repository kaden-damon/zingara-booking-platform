import { createHash } from 'node:crypto';
import { ageRestrictionPolicy, createAgePolicyAcknowledgement } from '@/lib/ageRestrictionPolicy';
import { getPublicDietaryAddonCatalogue } from '@/lib/bookingAddons';
import { getDietaryAddonOrderingState } from '@/lib/dietaryAddonOrdering';
import { corporatePartySizeThreshold, getConfiguredVenueGuestCapacity } from '@/lib/bookingClassification';
import { normalizeBookingCustomer, validateBookingCreate, getFirstBookingCreateError } from '@/lib/bookingCreateValidation';
import { calculatePublicBookingPricing } from '@/lib/pricing';
import { calculatePayFastTransactionAmounts } from '@/lib/payfast/transactionFee';
import { publicStandardPaymentPolicy, getPublicStandardDepositDue } from '@/lib/standardPaymentPolicy';
import { getGuestVenueInclusions, standardPaymentAndGratuity } from '@/lib/guestDisclosures';
import { getCustomerExperienceTimes, getCustomerExperienceScheduleRows } from '@/lib/experienceTimes';
import { createShortBookingReference } from '@/lib/zingaraDemo';
import { getPublicBookingSalesStatus, formatPublicBookingOpeningDateTime } from '@/lib/publicBookingSales';
import { getPublicBookingCutoff } from '@/lib/bookingDeadlines';
import { performanceById, performances, settings } from './availability';
import { atomic, audit, db } from './db';
import { zones, type Venue } from './common';
import { fits, isSoldOut, type GuestDraft, type GuestInfo, type GuestOrder, type Summary } from './guest-types';

export class GuestError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
function check(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new GuestError(message, status);
}
const cents = (amount: number) => Math.round(amount * 100);
const stale = 'Availability changed. Choose another date or seating area.';
const digest = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
export const guestJourneyScope = (actor: string) => digest(['guest-journey',actor]);
function checkKey(key: string) {
  check(typeof key === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(key),
    'Review your booking before continuing.');
}

export function guestInfo(): GuestInfo {
  const config = settings();
  function venueData(venue: Venue) {
    const state = getPublicBookingSalesStatus(config, venue);
    const shows = state.state === 'open' ? performances(venue).filter(show =>
      Date.parse(show.date + 'T' + show.time + '+02:00') > Date.now() &&
      !getPublicBookingCutoff({date:show.date,location:venue,settings:config}).closed) : [];
    const schedule = getCustomerExperienceTimes(config, venue);
    return {
      shows, schedule: schedule ? getCustomerExperienceScheduleRows(schedule) : [],
      inclusions: getGuestVenueInclusions(venue),
      meals: getPublicDietaryAddonCatalogue(venue).map(item => ({id:item.id, name:item.name, unit:cents(item.unitPrice ?? item.price)})),
      mealShows: shows.filter(show => getDietaryAddonOrderingState(show).isOrderable).map(show => show.id),
      sales: state.state === 'open' ? '' : state.state === 'scheduled' ?
        'Bookings open ' + formatPublicBookingOpeningDateTime(state.opensAt) : 'Online bookings are closed.',
    };
  }
  return {
    venues: { 'cape-town': venueData('cape-town'), johannesburg: venueData('johannesburg') },
    maxGuests: getConfiguredVenueGuestCapacity(config), corporateThreshold: corporatePartySizeThreshold,
    policy: ageRestrictionPolicy, notices: standardPaymentAndGratuity,
  };
}

function validateDraft(d: GuestDraft) {
  check(d && ['booking','corporate','waitlist'].includes(d.kind) && Number.isSafeInteger(d.showId), 'Choose a performance.');
  for (const key of ['first','last','email','phone','company','attending','requests'] as const) {
    check(typeof d[key] === 'string' && d[key].length <= (key === 'requests' ? 2000 : 254) &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(d[key]), 'Check your contact details and requests.');
  }
  check(d.first.trim() && d.last.trim(), 'Enter your first and last name.');
  const customer = normalizeBookingCustomer({name:d.first + ' ' + d.last, email:d.email, phone:d.phone});
  const error = getFirstBookingCreateError(validateBookingCreate({
    customer, isCreate:true, isTrustedStaff:false, partySize:d.guests, attendingGuestName:d.attending.trim() || undefined,
  }));
  if (error) throw new GuestError(error);
  check(d.consent === true && d.ageVersion === ageRestrictionPolicy.version, 'Please accept the current age restriction and booking terms.');
  const config = settings();
  const show = performanceById(d.showId);
  check(show && show.venue === d.venue && !show.buyout &&
    Date.parse(show.date + 'T' + show.time + '+02:00') > Date.now() &&
    getPublicBookingSalesStatus(config, show.venue).state === 'open' &&
    !getPublicBookingCutoff({date:show.date, location:show.venue, settings:config}).closed, stale, 409);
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
  const summary: Summary = {
    kind:d.kind, showId:show.id, date, time, venue, guests:d.guests, section:'', fullOnly,
    price:0, addons:0, total:0, payment:0, fee:0, balance:0,
  };
  if (d.kind === 'waitlist') {
    check(isSoldOut(show), 'Check the current availability for this performance.', 409);
  } else {
    check(d.zone && Object.hasOwn(zones,d.zone), 'Choose a seating area.');
    const offer = show.offers.find(item => item.zone === d.zone);
    check(offer && show.bookable, stale, 409);
    summary.section = zones[d.zone];
    if (d.kind === 'corporate') {
      check(d.guests >= corporatePartySizeThreshold && d.company.trim().length >= 2, 'Enter the company and group size.');
    } else {
      check(d.guests < corporatePartySizeThreshold && fits(show,d.zone,d.guests), stale, 409);
      check(Number.isSafeInteger(offer.price) && offer.price > 0, 'Pricing is unavailable.', 409);
      const price = calculatePublicBookingPricing({
        authoritativePricePerPerson:offer.price / 100, partySize:d.guests, zoneId:d.zone, settings:config,
        paymentOption:fullOnly ? 'full' : 'deposit', includeGratuity:false, addons:selected,
      });
      const applied = fullOnly ? price.total : getPublicStandardDepositDue({
        publicPaymentPolicy:publicStandardPaymentPolicy, partySize:d.guests, totalPrice:price.total,
      });
      check(applied && applied > 0, 'Payment is unavailable.', 409);
      const amounts = calculatePayFastTransactionAmounts(applied);
      summary.price = offer.price;
      summary.addons = cents(price.addonsTotal);
      summary.total = cents(price.total);
      summary.payment = cents(amounts.bookingAppliedAmount);
      summary.fee = cents(amounts.transactionFeeAmount);
      summary.balance = summary.total - summary.payment;
    }
  }
  return {summary,customer,selected};
}

export function reviewGuest(draft: GuestDraft) {
  const {summary} = validateDraft(draft);
  return {summary, version:digest([draft,summary])};
}

function ledger() {
  const connection = db();
  connection.exec(`CREATE TABLE IF NOT EXISTS guest_orders (
    actor TEXT NOT NULL, request TEXT NOT NULL, fingerprint TEXT NOT NULL, ref TEXT UNIQUE NOT NULL,
    booking_id INTEGER UNIQUE REFERENCES bookings, summary TEXT NOT NULL, enquiry TEXT, duplicate TEXT UNIQUE,
    created TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(actor,request)
  );
  CREATE TABLE IF NOT EXISTS guest_ticket_names (
    id INTEGER PRIMARY KEY REFERENCES tickets, name TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
  );`);
  return connection;
}

// Recovery must remain possible after sales close, without replaying any writes.
export function recoverGuest(actor: string, key: string) {
  checkKey(key);
  const connection = db();
  if (!connection.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='guest_orders'").get()) return {ref:null};
  const row = connection.prepare('SELECT ref FROM guest_orders WHERE actor=? AND request=?').get(actor,key);
  return {ref:row ? String(row.ref) : null};
}

export function ownOrders(actor: string) {
  return ledger().prepare(`SELECT ref, summary FROM guest_orders WHERE actor=? ORDER BY rowid DESC LIMIT 50`)
    .all(actor).map(row => ({ref:String(row.ref), summary: JSON.parse(String(row.summary)) as Summary}));
}

export function ownOrder(actor: string, ref: string): GuestOrder {
  const connection = ledger();
  const row = connection.prepare(`SELECT o.summary, o.booking_id, b.status, b.total, b.paid, b.balance
    FROM guest_orders o LEFT JOIN bookings b ON b.id=o.booking_id WHERE o.actor=? AND o.ref=?`).get(actor,ref);
  check(row, 'No matching booking found.', 404);
  const summary: Summary = JSON.parse(String(row.summary));
  if (!row.booking_id) return {...summary, ref, status:'received',tickets:[],notice:'',schedule:[]};
  const times = getCustomerExperienceTimes(settings(),summary.venue);
  const schedule = times ? getCustomerExperienceScheduleRows(times) : [];
  const notices = standardPaymentAndGratuity;
  const notice = summary.fullOnly ? notices.nye : Number(row.balance) ? notices.deposit : notices.full;
  const tickets = connection.prepare(`SELECT t.id, n.name, n.revision, t.status FROM tickets t
    JOIN guest_ticket_names n ON n.id=t.id WHERE t.booking_id=? ORDER BY t.id`).all(row.booking_id);
  return {...summary, ref, status:String(row.status), payment:Number(row.paid), total:Number(row.total),
    balance:Number(row.balance), notice, schedule, tickets:tickets.map(ticket=>({...ticket})) as unknown as GuestOrder['tickets']};
}

export function placeGuest(actor: string, draft: GuestDraft, key: string, version: string, accepted: boolean, checkAccess?: () => void) {
  checkKey(key);
  check(accepted === true, 'Review your booking before continuing.');
  return atomic(() => {
    const connection = ledger();
    const previous = connection.prepare('SELECT ref,fingerprint FROM guest_orders WHERE actor=? AND request=?').get(actor,key);
    const fingerprint = digest([draft, version]);
    if (previous) {
      check(previous.fingerprint === fingerprint, 'This request was already processed. Check My bookings.',409);
      return ownOrder(actor,String(previous.ref));
    }
    const {summary,customer,selected} = validateDraft(draft);
    check(version === digest([draft,summary]), 'The price or details changed. Review your booking again.',409);
    const duplicate = draft.kind === 'waitlist' ? digest([actor,draft.showId,customer.email,customer.phone]) : null;
    if (duplicate) {
      const prior = connection.prepare('SELECT ref FROM guest_orders WHERE duplicate=?').get(duplicate);
      if (prior) return ownOrder(actor,String(prior.ref));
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
      const payment = summary.balance ? 'deposit_paid' : 'fully_paid';
      const stored = { ...details, addons:selected, customer, bookingOrigin:'customer_public', gratuityPolicy:'pay-at-venue',
        publicPaymentPolicy:summary.fullOnly ? undefined : publicStandardPaymentPolicy,
        paymentPolicy:summary.fullOnly ? 'full-payment-only' : 'standard',
        pricingProvenance:{agreedPricePerPerson:summary.price / 100, bookingFeeAmount:0, depositPerPerson:summary.payment / 100 / draft.guests},
      };
      bookingId = Number(connection.prepare(`INSERT INTO bookings
        (ref,show_id,customer_id,source,guests,status,payment,zone,total,paid,balance,subtotal,gratuity,discount,addons,details)
        VALUES(?,?,?,'online',?,'confirmed',?,?,?,?,?,?,0,0,?,?)`)
        .run(ref,summary.showId,customerId,draft.guests,payment,draft.zone,summary.total,summary.payment,summary.balance,summary.total,summary.addons,JSON.stringify(stored)).lastInsertRowid);
      connection.prepare('INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,?,?,?)').run(bookingId,summary.payment,summary.fee,payment);
      const issue = connection.prepare("INSERT INTO tickets(booking_id,status) VALUES(?,'valid')");
      const name = connection.prepare('INSERT INTO guest_ticket_names(id,name) VALUES(?,?)');
      for (let i=0; i<draft.guests; i++) {
        const id = issue.run(bookingId).lastInsertRowid;
        name.run(id, i ? '' : details.attendingGuestName || customer.name);
      }
    }
    const enquiry = bookingId ? null : JSON.stringify({...details,customer,company:draft.company.trim(),callback:draft.callback===true});
    connection.prepare(`INSERT INTO guest_orders(actor,request,fingerprint,ref,booking_id,summary,enquiry,duplicate)
      VALUES(?,?,?,?,?,?,?,?)`).run(actor,key,fingerprint,ref,bookingId,JSON.stringify(summary),enquiry,duplicate);
    connection.prepare('INSERT INTO outbox(booking_id,topic,payload) VALUES(?,?,?)')
      .run(bookingId,bookingId ? 'booking-confirmation' : draft.kind + '-acknowledgement', JSON.stringify({...summary,ref}));
    audit(actor,draft.kind + '.created',ref,{show:summary.showId,guests:draft.guests,paid:summary.payment,fee:summary.fee});
    return ownOrder(actor,ref);
  },checkAccess);
}

export function renameTicket(actor: string, ref: string, id: number, revision: number, name: string, checkAccess?: () => void) {
  check(typeof ref === 'string' && typeof name === 'string' && name.trim() && name.length <= 120 &&
    !/[\u0000-\u001f\u007f]/.test(name) && Number.isSafeInteger(id) && Number.isSafeInteger(revision), 'Check the guest name.');
  return atomic(() => {
    const result = ledger().prepare(`UPDATE guest_ticket_names SET name=?,revision=revision+1
      WHERE id=? AND revision=? AND EXISTS (
        SELECT 1 FROM guest_orders o JOIN bookings b ON b.id=o.booking_id JOIN tickets t ON b.id=t.booking_id
        WHERE o.actor=? AND o.ref=? AND t.id=? AND t.status='valid' AND b.status='confirmed' AND b.archived=0
      )`).run(name.trim(),id,revision,actor,ref,id);
    check(result.changes === 1,'Ticket unavailable or changed. Reopen it before saving.',409);
    audit(actor,'ticket.name-edited',ref,{id,revision:revision+1});
    return ownOrder(actor,ref);
  },checkAccess);
}
