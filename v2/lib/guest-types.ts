import type { Performance, Zone, Venue } from './common';

export type Intent = 'booking' | 'waitlist' | 'corporate';
export type GuestDraft = {
  showId: number;
  venue: Venue;
  zone: Zone | '';
  guests: number;
  kind: Intent;
  secret?: boolean;
  first: string;
  last: string;
  email: string;
  phone: string;
  company: string;
  callback: boolean;
  corporate?:import('./corporate-request').CorporateDraft;
  attending: string;
  requests: string;
  meals: Record<string, number>;
  promoCode?:string;
  consent: boolean;
  ageVersion: string;
};
export type Summary = {
  kind: Intent;
  secret?: boolean;
  showId: number;
  date: string;
  time: string;
  venue: Venue;
  guests: number;
  section: string;
  fullOnly: boolean;
  price: number;
  discount?:number;
  promoCode?:string;
  addons: number;
  total: number;
  payment: number;
  fee: number;
  balance: number;
};
export type GuestOrder = Summary & {
  amendment?:{barCredit:number;forfeited:number;refundReview:number;depositDue:number};
  corporate?:import('./corporate-request').CorporatePreference;
  cancellation?:import('@/lib/bookingManagementPolicy').BookingCancellationPolicy;
  manageable?:boolean;
  balanceLink?:string;
  linkAmount?:number;
  paymentRequired?:number;
  ref: string;
  status: string;
  schedule: string[][];
  notice: string;
  paymentHeading:string;
  experience?:Pick<import('@/lib/secretPasswordResolution').ResolvedSecretPassword,'heading'|'phrase'|'instruction'>;
  inclusions:string[];
  tickets: { id: number; name: string; email:string; mobile:string; issued:boolean; revision: number; status: string }[];
};
export type Opening = {
  shows: Performance[];
  switchedOff: string[];
  seatingInclusion:string;
  inclusions: string[];
  meals: { id: string; name: string; unit: number }[];
  mealShows: number[];
  schedule: string[][];
  sales: string;
  opensAt: string|null;
};
export type GuestInfo = {
  observed: number;
  secretGuestList: boolean;
  corporateExtras:string[];
  venues: Record<Venue, Opening>;
  maxGuests: number;
  corporateThreshold: number;
  policy: { acknowledgement: string; explanation: string; explanationHeading:string; policy:string; version: string };
  notices: { heading:string; online: string; deposit: string; full: string; upfront: string; contact: string; nye: string };
};

export function fits(show: Performance, zone: Zone, guests: number) {
  const offer = show.offers.find(item => item.zone === zone);
  return Boolean(show.bookable && offer?.open && offer.min <= guests && offer.max >= guests &&
    offer.remaining >= guests && !(guests === 2 && show.twoLimit));
}

export function isSoldOut(show: Performance) {
  return !show.buyout && (show.status === 'sold_out' || show.status === 'sold-out' ||
    (show.status === 'active' && show.eligible === true && show.offers.length > 0 &&
      !show.offers.some(o => o.open && o.remaining >= o.min)));
}

export type AttendanceReply = 'confirmed'|'declined';
export type AttendanceState = {
  ref:string; show:number; time:string; date:string; venue:Venue; guests:number;
  version:number; answer:AttendanceReply|null;
};

export function ticketDocumentRequest(order:GuestOrder,id:number|null) {
  return {action:'download',ref:order.ref,show:order.showId,id,
    versions:order.tickets.filter(ticket=>id===null || ticket.id===id).map(ticket=>[ticket.id,ticket.revision])};
}
