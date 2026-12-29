// Local, server-only correspondence. The inherited delivery modules also initialise
// live clients and build Production links. Reuse their pure content sources only.
import {verifiedReplyTo} from './communications-notice-storage';
import type {Actor} from './common';
import {overrideDue} from './expired-order';
import {readPayments} from './calendar-financial';
import {activeLinkAmount} from './balance-links';
import {verifyAmendment} from './amend-proof';
import {createCorporateEnquiryNotificationMessage,resolveCorporateEnquiryLocation} from '@/lib/corporateEnquiryRouting';
import {getCorporateDietarySummary} from '@/lib/corporateDietaryRequirements';
import {type CorporatePreference} from './corporate-request';
import {performancePhrase} from './experience-phrase';
import { ageRestrictionPolicy } from '@/lib/ageRestrictionPolicy';
import { formatCustomerExperienceSchedule, getCustomerExperienceTimes, getCustomerExperienceScheduleRows } from '@/lib/experienceTimes';
import {palette} from './palette';
import {showWording} from './show-wording';
import { getGuestPaymentDisclosures, getGuestVenueInclusions, isStandardPaymentDisclosure, standardPaymentAndGratuity } from '@/lib/guestDisclosures';
import { getCommunicationTemplate, getShowLocationOption, renderCommunicationTemplate, type DemoBooking, type CommunicationTemplate } from '@/lib/zingaraDemo';
import { settings } from './availability';
import { validDate } from './access';
import { formalVenues as venues, zones, type Venue, type Zone } from './common';
import { db } from './db';
import type { Summary } from './guest-types';

export type GuestMessageKind = 'corporate-staff' | 'waitlist-staff' | 'secret-acknowledgement' | 'secret-staff' | 'balance-link' | 'waitlist-promotion' | 'booking-transfer' | 'cancellation-refund' | 'booking-confirmation' | 'payment-received' | 'pre-show' | 'corporate-acknowledgement' | 'waitlist-acknowledgement';
type SavedPayment = {details:string; source:string; payment:string; paid:number; balance:number; gratuity:number|null};
type OrderRow = SavedPayment & {
  summary:string; enquiry:string|null; booking_id:number|null;
  guests:number; total:number; zone:Zone; status:string; created:string;
  date:string; time:string; show_id:number; venue:Venue; archived:number; imported:number;
};
type Action = {label:string; htmlLabel?:string; url:string};
type Line = string | Action;
type Presentation = {heading?:string;includeAgePolicy?:boolean;includeSecurityNotice?:boolean;htmlBody?:Line[];cta?:Action};
const withoutNotices={includeAgePolicy:false,includeSecurityNotice:false};
// A staff-created order can carry a contact without having a guest login.
export const guestInboxSql="(o.actor NOT LIKE 'internal-comp:%' AND o.actor NOT LIKE 'internal-staff:%')";
const origin = 'http://localhost:4270';
const from = {name:'Zingara Bookings',address:'bookings@zingara.co.za'} as const;

export function savedNotices(row:SavedPayment, date:string, pendingDeposit=false) {
  const details:Partial<DemoBooking> = JSON.parse(row.details);
  const booking = {
    ...details, amountPaid:row.paid/100, source:row.source as DemoBooking['source'],
    paymentStatus:row.payment.replaceAll('_','-') as DemoBooking['paymentStatus'],
  };
  return getGuestPaymentDisclosures({
    booking, showDate:date, onlineBooking:pendingDeposit, standardBooking:isStandardPaymentDisclosure(booking), balanceOutstanding:row.balance/100,
    serviceFeeAmount:Math.max((row.gratuity??0)/100,details.serviceFeeAmount??0,details.gratuityCollectedAmount??0),
  });
}

// The NYE display override is deliberately separate from the standard reminder clock.
export function reminderDue(showDate:string,venue:Venue,config=settings()):number {
  const times = getCustomerExperienceTimes(config,venue);
  if (!times || !validDate(showDate)) return NaN;
  return Date.parse(showDate+'T'+times.showStarts+':00+02:00')-24*60*60*1000;
}

// 22 December owner corrections, limited to 31 December pre-show reminders.
// See src/lib/workflows/automatedWorkflows.ts and the pre-show attendance archive.
function reminderExperience(venue:Venue,date:string) {
  if (date!=='2026-12-31') return null;
  return {
    schedule:['NYE OPENING TIMES','Grounds open at 6pm','Guests seated at 7pm','Show starts at 8pm','Countdown to midnight','Party ends at 2 am'],
    inclusions:venue==='cape-town' ? [
      'A welcome drink with fresh oysters and canapés on arrival. (canapés served between 6 and 7pm)',
      'Sit-down three-course dinner and 2½-hour show',
      'Countdown to midnight with bubbly served to see the New Year in.',
      'DJs until 2am',
    ] : [
      'A welcome drink with fresh oysters on arrival.',
      'Sit-down four-course dinner and 2½-hour show',
      'Countdown to midnight with bubbly served to see the New Year in',
      'DJs until 2am',
    ],
  };
}

function christmas(venue:Venue,date:string) {
  if (date<'2026-12-04' || date>'2026-12-23') return [];
  const hospital = venue==='cape-town' ? "The Red Cross Children's Hospital" : "The Nelson Mandela Children's Hospital";
  return ['', 'A Little Christmas Magic',
    'Help us spread a little magic this festive season. We invite you to bring a Christmas gift for a child at '+hospital+' and place it under our Christmas tree. Please label your gift with the intended age group and whether it’s for a boy or girl.',
    "We'll be delivering the gifts on the 24th December. Together, let’s make Christmas a little brighter."];
}

function escape(value:string) {
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
}

// Current payment and review text contains the bare URL. Previously filed
// envelopes include a label. Only a matching local link for the topic is active.
export function privateMessageLink(kind:string,line:string){
  const route=kind==='balance-link'?'/book/balance?link=':
    kind==='booking-feedback'?'/communications/feedback/guest?invitation=':
    kind==='post-show-review'?'/communications/reviews/guest?invitation=':null;
  if(!route)return;
  const label=kind==='balance-link'?'Payment link':kind==='booking-feedback'?'Share your thoughts':'RATE YOUR EXPERIENCE';
  const prefix=label+': ';
  const url=line.startsWith(prefix)?line.slice(prefix.length):line;
  if(!url.startsWith(origin+route)||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(url.slice((origin+route).length)))return;
  return {label,url,href:url.slice(origin.length)};
}

function anchor(line:Action){
  if(!line.url.startsWith(origin+'/')||new URL(line.url).origin!==origin)throw Error('Invalid message link.');
  return '<a href="'+escape(line.url)+'" style="color:'+palette.yellow+'">'+escape(line.htmlLabel??line.label)+'</a>';
}

export function format(to:string,subject:string,body:Line[],options:Presentation={}){
  const age=options.includeAgePolicy===false?[]:['',ageRestrictionPolicy.label.toUpperCase(),ageRestrictionPolicy.policy,ageRestrictionPolicy.explanation.split('. ')[0]+'.'];
  const message=[...body,...age].map(line=>typeof line==='string'?line:line.label+': '+line.url).join('\n');
  const htmlLines=[...(options.htmlBody??body),...age,...(options.cta?[options.cta]:[])].map(line=>
    typeof line==='string'?escape(line).replaceAll('\n','<br>'):anchor(line));
  const legal = [['Terms & Conditions','terms-and-conditions'],['Booking Terms','booking-terms'],['Booking & Cancellation Policy','booking-and-cancellation-policy'],['Privacy Policy','privacy-policy']]
    .map(([label,slug])=>'<a style="color:'+palette.yellow+'" href="'+origin+'/book?policy='+slug+'">'+escape(label)+'</a>').join(' · ');
  const security = 'This email and any ticket, QR code or secure booking link contained in it are intended for the recipient and should not be shared or forwarded. Tickets and QR codes may provide access to the event and should be kept secure.';
  // Only links built here are interactive. All rendered template values are plain text.
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'+
    '<body style="background:'+palette.black+';color:'+palette.white+';font:15px/1.6 Arial,sans-serif;overflow-wrap:anywhere"><main data-zingara-customer-email="true" style="max-width:620px;margin:auto;padding:22px">'+
    '<strong style="color:'+palette.yellow+'">ZINGARA<br>THE ROYAL COUNTESS</strong><br><h1 style="font-size:22px">'+escape(options.heading??subject)+'</h1>'+
    htmlLines.join('<br>')+'<br><hr><small>'+(options.includeSecurityNotice===false?'':security+'<br>')+legal+
    '<br>© '+new Date().getFullYear()+' House of Zingara. All rights reserved.</small></main></body></html>';
  return {from:{...from},to,subject,message,html};
}

function listAcknowledgement(to:string,subject:string,body:string[]){
  const [heading,lead,...detail]=body;
  return format(to,subject,body,{...withoutNotices,heading,htmlBody:[lead.toUpperCase(),...detail]});
}

// Fall back to the approved application address until a verified mailbox is bound.
export function guestReply(to:string,subject:string,recipient:string,message:string,author:Actor){
  const replyTo=verifiedReplyTo(author);
  const envelope=format(to,subject,[
    'Hi '+(recipient.trim().split(/\s+/)[0]||'there')+',','',message,'',author.name,replyTo??from.address,
  ],{includeAgePolicy:false,heading:'A reply from Zingara'});
  return {...envelope,from:{...from,name:'Zingara'},...(replyTo?{replyTo}:{})};
}

// Approved source-specific acknowledgement and Box Office copies. No provider route is resolved here.
function secretList(summary:Summary,customer:DemoBooking['customer']){
  const performance=new Intl.DateTimeFormat('en-ZA',{dateStyle:'full',timeStyle:'short',timeZone:'Africa/Johannesburg'})
    .format(new Date(summary.date+'T'+summary.time+'+02:00'));
  return listAcknowledgement(customer.email,"🎪 You're on Zingara's Secret Guest List!",[
    "YOU'RE ON THE LIST!",'A little Zingara magic might be coming your way…','',
    'The tent may be full, but who says the show is over?','',
    "We've received your request to join us, and our Box Office team is seeing whether we can work a little magic and find you a place at the table!",'',
    'YOUR SECRET GUEST LIST REQUEST','Show: '+performance,'Venue: '+venues[summary.venue],'Number of guests: '+summary.guests,'',
    'WHAT HAPPENS NEXT?','',
    "Our Box Office team will review your request. If we can accommodate you, we'll be in touch using the contact details you provided.",'',
    'Keep an eye on your inbox (and your phone) — you never know when a little magic might come knocking!','',
    'Until then, stay curious. Stay extraordinary.','','The Zingara Team','','LEGAL NOTICE',
    'This email acknowledges receipt of an enquiry only. It does not constitute a confirmed booking, reservation or guarantee of availability. No seats have been reserved. A booking is confirmed only upon receipt of an official Zingara booking confirmation.','',
    'This is a transactional acknowledgement sent because a Secret Guest List enquiry was submitted to Zingara.',
  ]);
}
function staffListNotice(ref:string,summary:Summary,customer:DemoBooking['customer']){
  const label=summary.secret?'The Secret Guest List':'New Waitlist Enquiry';
  const performance=new Intl.DateTimeFormat('en-ZA',{dateStyle:'full',timeStyle:'short',timeZone:'Africa/Johannesburg'})
    .format(new Date(summary.date+'T'+summary.time+'+02:00'));
  return {...format('Box Office · '+venues[summary.venue],label+' · '+customer.name,[
    summary.secret?'A guest has joined The Secret Guest List.':'A guest has joined the Waitlist.','',
    'Guest: '+customer.name,'Mobile: '+customer.phone,'Email: '+customer.email,'Venue: '+summary.venue,
    'Show: '+performance,'Guests: '+summary.guests,'Preferred seating: '+(summary.section||'Any eligible seating section'),
    'Enquiry source: '+label,'Reference: '+ref,
  ],withoutNotices),replyTo:customer.email};
}
function corporateNotice(ref:string,summary:Summary,row:OrderRow,customer:DemoBooking['customer']){
  if(row.booking_id!==null||summary.kind!=='corporate'||!row.enquiry||!Object.hasOwn(venues,summary.venue))
    throw Error('Corporate enquiry unavailable.');
  const {corporate,company,requests,callback,source}=JSON.parse(row.enquiry) as {
    corporate?:CorporatePreference;company:string;requests:string;callback:boolean;source:string;
  };
  const location=venues[summary.venue];
  if(source!=='Corporate Direct'||typeof callback!=='boolean'||!corporate||corporate.location!==summary.venue||
    resolveCorporateEnquiryLocation(location)!==summary.venue||!db().prepare(
      'SELECT 1 FROM shows WHERE id=? AND venue=?').get(summary.showId,summary.venue))
    throw Error('Corporate enquiry location unavailable.');
  const dietary=getCorporateDietarySummary({dietaryRequirements:Object.keys(corporate.dietary),dietaryQuantities:corporate.dietary});
  const message=createCorporateEnquiryNotificationMessage({
    id:ref,requestType:callback?'agent-contact':'corporate-booking',locationAcknowledgement:location,
    companyName:company,contactName:customer.name,email:customer.email,contactNumber:customer.phone,
    guestCount:summary.guests,preferredDate:summary.date,alternativeDate:corporate.alternativeDate,seatingPreference:summary.section,
    occasion:corporate.occasion==='Other'?corporate.otherOccasion:corporate.occasion,barTab:corporate.bar,addons:corporate.extras,
    dietaryRequirements:[dietary,corporate.other].filter(Boolean),notes:requests,
    createdAt:row.created.includes('T')?row.created:row.created.replace(' ','T')+'Z',
  });
  return format('Box Office · '+location,'New '+location+' Corporate enquiry · '+ref,[message],{includeAgePolicy:false,heading:'New '+location+' Corporate Enquiry',
    cta:{label:'OPEN CORPORATE ENQUIRY',url:origin+'/enquiries?kind=corporate&venue='+summary.venue+'&q='+encodeURIComponent(ref)}});
}
function waitlist(summary:Summary, customer:DemoBooking['customer']) {
  const performance = new Intl.DateTimeFormat('en-ZA',{dateStyle:'full',timeStyle:'short',timeZone:'Africa/Johannesburg'})
    .format(new Date(summary.date+'T'+summary.time+'+02:00'));
  return listAcknowledgement(customer.email,"You're on Zingara's Waitlist!",[
    "YOU'RE ON THE WAITLIST!",'A little Zingara magic might still be on the way…','',
    'Hello '+customer.name+',','',
    "We've received your Waitlist enquiry. Our Box Office team will contact you if suitable seating becomes available.",'',
    'YOUR WAITLIST ENQUIRY','Show: '+performance,'Venue: '+venues[summary.venue],'Number of guests: '+summary.guests,'',
    'WHAT HAPPENS NEXT?','',
    'Box Office will review your request and contact you using the details you provided if suitable seating becomes available.','',
    'The Zingara Team','','LEGAL NOTICE',
    'This email acknowledges receipt of an enquiry only. It does not constitute a confirmed booking, reservation or guarantee of availability. No seats have been reserved. A booking is confirmed only upon receipt of an official Zingara booking confirmation.','',
    'This is a transactional acknowledgement sent because a Waitlist enquiry was submitted to Zingara.',
  ]);
}

// Only the local, permission-checked outbox consumer calls this server reader.
export function renderGuestMessage(ref:string,kind:GuestMessageKind|'ticket-resend',receipt?:number,link?:string,preview?:CommunicationTemplate) {
  const row = db().prepare(`SELECT o.summary,o.booking_id,o.enquiry,o.created,b.details,b.guests,b.total,b.paid,b.balance,
      b.zone,b.status,b.source,b.payment,b.gratuity,b.imported,b.archived,b.show_id,s.date,s.time,s.venue
    FROM guest_orders o LEFT JOIN bookings b ON b.id=o.booking_id AND b.ref=o.ref
    LEFT JOIN shows s ON s.id=b.show_id WHERE o.ref=? AND ${guestInboxSql}`).get(ref) as unknown as OrderRow|undefined;
  if (!row) throw new Error('Order unavailable.');
  const summary:Summary = JSON.parse(row.summary);
  const customer:DemoBooking['customer'] = JSON.parse(row.enquiry??row.details).customer;
  if (!customer?.name || !customer.email || /[\r\n]/.test(customer.email)) throw new Error('Recipient unavailable.');
  if(kind==='corporate-staff')return corporateNotice(ref,summary,row,customer);
  if(kind==='corporate-acknowledgement'&&(!row.enquiry||JSON.parse(row.enquiry).callback!==false))
    throw Error('Corporate booking enquiry required.');
  const enquiry = summary.kind!=='booking';
  if(summary.kind==='waitlist'&&row.booking_id===null&&kind!=='waitlist-promotion'){
    if(kind===(summary.secret?'secret-staff':'waitlist-staff'))return staffListNotice(ref,summary,customer);
    if(kind!==(summary.secret?'secret-acknowledgement':'waitlist-acknowledgement'))throw new Error('Message unavailable.');
    return summary.secret?secretList(summary,customer):waitlist(summary,customer);
  }
  const cancellation=kind==='cancellation-refund';
  const promoted=kind==='waitlist-promotion'&&summary.kind==='waitlist';
  if (enquiry ? row.booking_id!==null || (!promoted&&kind!==summary.kind+'-acknowledgement') :
    !['pre-show','booking-confirmation','ticket-resend','balance-link','payment-received','booking-transfer','cancellation-refund'].includes(kind) ||
    !row.booking_id || !row.date || row.imported || row.archived ||
    (cancellation ? row.status!=='cancelled' :
      !(row.status==='confirmed' || (kind==='payment-received' && row.status==='checked_in')) ||
      !['deposit_paid','fully_paid','comp_vip'].includes(row.payment))) throw new Error('Message unavailable.');
  const {date,venue,time,showId} = enquiry ? summary : {...row,showId:row.show_id};
  const config = settings();
  const show = {id:String(showId),date,time,location:venue,label:config.showTitle};
  const ticketUrl = origin+'/book?ref='+encodeURIComponent(ref);
  const booking:DemoBooking = {
    reference:ref,customer,bookingDate:date,partySize:enquiry?summary.guests:row.guests,
    tableId:'',tableNumber:'TBC',zoneId:row.zone,zoneTitle:enquiry?summary.section:zones[row.zone],
    totalPrice:row.total/100,amountPaid:row.paid/100,balanceDue:row.balance/100,pricePerPerson:summary.price/100,
    createdAt:row.created,communicationHistory:[],status:enquiry?'new':'confirmed',
  };
  // Reuse the approved deposit request while the amended party's deposit
  // is short. A previous positive receipt alone cannot confirm the new count.
  const paymentNotices=()=>{
    if(row.booking_id&&JSON.parse(row.details).guestAmendment){
      const proof=verifyAmendment(row.booking_id);
      if(!proof)throw Error('Amended payment evidence unavailable.');
      return savedNotices(row,date,proof.depositDue>0);
    }
    return savedNotices(row,date,!!row.booking_id&&!!overrideDue(row.booking_id));
  };
  // Preview only. Manual fallback edits must never change automatic, approved
  // correspondence. Never generate a ticket code or a review invitation here.
  if(preview){
    const render=(text:string)=>renderCommunicationTemplate(text,booking,show,{
      ticketUrl,ticketCode:'[protected]',reviewUrl:'[private invitation]',location:venues[venue]});
    const disclosed=['reservation-confirmed','payment-confirmation'].includes(preview.trigger);
    const body=[render(preview.body),...(disclosed?['',...getGuestVenueInclusions(venue).map(showWording),...paymentNotices()]:[])];
    return format(customer.email,render(preview.subject),body,{includeAgePolicy:false});
  }
  if(kind==='balance-link'){
    if(!link||!/^[a-f0-9-]{36}$/.test(link))throw Error('Payment link unavailable.');
    const amount=activeLinkAmount(row.booking_id,link);
    if(!amount)throw Error('Payment link unavailable.');
    const url=origin+'/book/balance?link='+link;
    return format(customer.email,'Secure payment link for '+ref,[
      'Dear '+(customer.name||'guest')+',','',
      'Your secure Zingara payment link for booking '+ref+' is ready:',
      url,'',
      'Amount due: R'+(amount/100).toFixed(2)+'.','',
      'Payment is processed through the secure PayFast checkout.','',...paymentNotices()
    ],{cta:{label:'OPEN SECURE ZINGARA LINK',url}});
  }
  const trigger = promoted?'waitlist-promotion':cancellation?'cancellation-refund':enquiry?'corporate-tentative-booking':kind==='payment-received'?'payment-confirmation':'reservation-confirmed';
  const template = getCommunicationTemplate([],trigger,'email');
  if (!template) throw new Error('Template unavailable.');
  const transaction:string[]=[];
  if (kind==='payment-received' && receipt!==undefined) {
    // Only a proved transaction for this booking can supply the amount.
    // A manual EFT carries neither a gateway fee nor a provider gross.
    const payment=readPayments([{id:String(row.booking_id),amountPaid:row.paid/100}]).find(r=>r.id===String(receipt));
    if(!payment||payment.amount<=0||(payment.method!=='isolated'&&payment.method!=='eft'))throw Error('Receipt unavailable.');
    booking.amountPaid=payment.amount;
    if(payment.method==='isolated'){
      transaction.push('','Applied to booking: R'+payment.amount.toFixed(2),
        'Transaction fee: R'+payment.transactionFeeAmount.toFixed(2),'Total paid: R'+payment.providerGrossAmount.toFixed(2));
    }
  }
  // The Corporate form records a preferred calendar date before a show is
  // confirmed. Its released template has no assigned performance context.
  const render = (text:string)=>renderCommunicationTemplate(text,booking,summary.kind==='corporate'?undefined:show,{ticketUrl});
  if (promoted) return format(customer.email,render(template.subject),[render(template.body),'',
    {label:'Book your evening',url:origin+'/book?venue='+venue}]);
  if (enquiry || cancellation) return format(customer.email,render(template.subject),[render(template.body)]);
  const times = getCustomerExperienceTimes(config,venue);
  if (!times) throw new Error('Guest schedule unavailable.');
  const notices = paymentNotices();
  const location = getShowLocationOption(venue);
  const inclusions = getGuestVenueInclusions(venue).map(showWording);
  if (kind==='pre-show') {
    const nye = reminderExperience(venue,date);
    const attendance = ticketUrl+'&show='+showId+'&attendance=';
    const displayed = new Intl.DateTimeFormat('en-ZA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Africa/Johannesburg'})
      .format(new Date(date+'T12:00:00+02:00'));
    const intro=[
      'Dear '+customer.name+',','','The curtain is almost ready to rise — your Zingara experience is just around the corner.','',
      'We look forward to welcoming you to '+show.label+'. Please confirm your attendance below.','',
    ];
    const actions=[{label:'YES - ATTENDING',url:attendance+'confirmed'},{label:'NO - NOT ATTENDING',url:attendance+'declined'}];
    const details=[
      'YOUR BOOKING','Booking reference: '+ref,'Show: '+displayed+' at '+(nye?'20:00':times.showStarts),
      'Venue: '+location.label,'Guests: '+row.guests,'Seating zone: '+booking.zoneTitle,
      ...(nye?.schedule ?? getCustomerExperienceScheduleRows(times).map(([key,value])=>key+': '+value)),
      {label:'Digital ticket',htmlLabel:'OPEN DIGITAL TICKET',url:ticketUrl},'YOUR EXPERIENCE INCLUDES',...(nye?.inclusions??inclusions),
      nye?'PAYMENT AND GRATUITY':standardPaymentAndGratuity.heading,...notices,...christmas(venue,date),
    ];
    return format(customer.email,'Your Zingara experience is almost here ✨',
      [...intro,'CONFIRM YOUR ATTENDANCE',...actions,'',...details],{htmlBody:[...intro,...actions,'',...details]});
  }
  const payment = kind==='payment-received';
  const experience=payment?null:performancePhrase(showId,true);
  const title=payment?render(template.subject):'Your Zingara Ticket · '+ref;
  // The released ticket-only email has no reservation intro. It addresses
  // the lead ticket holder but still goes to the purchaser's private inbox.
  const resend=kind==='ticket-resend';
  const lead=resend?db().prepare(`SELECT n.name FROM tickets t JOIN guest_ticket_names n ON n.id=t.id
    WHERE t.booking_id=? ORDER BY t.id LIMIT 1`).get(row.booking_id):null;
  const guest=resend?(JSON.parse(row.details).attendingGuestName||lead?.name||customer.name):customer.name;
  const details=[
    ...resend?[]:[render(template.body),''],
    'Guest: '+guest,'Booking reference: '+ref,'Venue: '+location.courtName+' · '+location.city,
    'Date: '+new Intl.DateTimeFormat('en-ZA',{day:'2-digit',month:'long',year:'numeric',weekday:'long',timeZone:'Africa/Johannesburg'}).format(new Date(date+'T12:00:00+02:00')),
    formatCustomerExperienceSchedule(times),
    ...(experience?[experience.heading.toUpperCase(),experience.phrase,experience.instruction]:[]),
    'Seating section: '+booking.zoneTitle,'Table: TBC','Guest information: '+(resend?'Ticket 1 of '+row.guests:row.guests+(row.guests===1?' guest':' guests')),
    '','YOUR EXPERIENCE INCLUDES',...inclusions,'',standardPaymentAndGratuity.heading,...notices,...transaction,
  ];
  // The private inbox opens the existing authorised live ticket. Do not
  // expose admission credentials or manufacture a secondary ticket code.
  const ticket={label:'Open live ticket',htmlLabel:'OPEN LIVE TICKET',url:ticketUrl};
  const footer=config.ticketBranding.footerNote;
  if(payment)return format(customer.email,title,[...details,'',ticket,'',footer]);
  return format(customer.email,title,['ZINGARA · THE ROYAL COUNTESS','YOUR TICKET',...details,ticket,footer].filter(line=>line!==''),{
    heading:'YOUR TICKET',htmlBody:[...details,'',footer,'Box Office: bookings@zingara.co.za'],cta:ticket,
  });
}
