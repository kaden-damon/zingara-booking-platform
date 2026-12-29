import {buildCorporateOperationalPdf,type CorporateOperationsPdfContext} from '@/lib/corporateBookingOperationsPdf';
import {resolveCorporateFunctionBriefFinancials,resolveFunctionBriefBuyoutComposition} from '@/lib/corporateFunctionBriefFinancials';
import {getCorporateDietarySummary} from '@/lib/corporateDietaryRequirements';
import {getBookingDietaryAddonId} from '@/lib/bookingAddons';
import {admissionCode,verifyTicketBooking} from './admission';
import {expectInput,type Access} from './access';
import {readCorporate} from './corporate-desk';
import {formalVenues as venues,zones} from './common';
import {db} from './db';

export function corporateBrief(access:Access,ref:string):CorporateOperationsPdfContext{
  const {b,state,origin,details}=readCorporate(access,ref);
  const {buyout}=state;
  const {requests}=origin;
  const requirements=buyout?.components?.requirements;
  const workbook=requirements&&(requirements.allocationUnconfirmed
    ? `Workbook meal quantity: ${requirements.sourceQuantity}. Strictly Halaal/Kosher allocation unconfirmed. Financial reconciliation only; supplier orders not created or confirmed.`
    : `Workbook requirements: ${requirements.strictlyHalaal} Strictly Halaal; ${requirements.kosher} Kosher. Financial reconciliation only; supplier orders not created or confirmed.`);
  const selection=requests&&getCorporateDietarySummary({dietaryRequirements:Object.keys(requests.dietary),dietaryQuantities:requests.dietary});
  const meals=state.extras.filter(a=>getBookingDietaryAddonId(a)).map(a=>a.name+' × '+a.quantity+(a.description?' · '+a.description:''));
  const notes='__zingara_booking_meta__:'+b.details;
  const input={addonsTotal:b.addons/100,amountPaid:b.paid/100,bookingOrigin:'corporate',bookingStatus:b.status,
    discountAmount:b.discount/100,paymentStatus:b.payment,serviceFee:b.gratuity/100,subtotalAmount:b.subtotal/100,totalAmount:b.total/100,notes};
  const finance=resolveCorporateFunctionBriefFinancials(input);
  const composition=resolveFunctionBriefBuyoutComposition(buyout?{
    commercial_total_amount:(buyout.base+buyout.vat+state.gratuity+buyout.additional)/100,commercial_base_amount:buyout.base/100,
    commercial_gratuity_amount:state.gratuity/100,commercial_vat_amount:buyout.vat/100,
    commercial_additional_guest_amount:buyout.additional/100,package_snapshot:buyout.package}:null,input);
  const tables=db().prepare('SELECT code FROM tables WHERE booking_id=? AND show_id=? ORDER BY code').all(b.id,b.show_id);
  const seat=state.seating.map(a=>zones[a.zoneId]+' '+a.pax);
  const left=b.guests-state.seating.reduce((n,a)=>n+a.pax,0);
  if(left)seat.push('Unallocated '+left);
  const creator=db().prepare('SELECT name FROM auth_accounts WHERE id=?').get(origin.creator);
  const paid=b.total>0&&b.payment==='fully_paid'&&b.paid>=b.total&&!b.balance;
  // The brief uses the release layout. A contracted amount is not evidence of
  // payment or an instruction to treat an operational limit as funded credit.
  const charge=finance.addOns.map(a=>({...a,gratuityPaid:paid?a.gratuityPaid:0,
    name:!paid&&/^bar\s*tab\b/i.test(a.name)?'Bar Tab agreed (credit unverified)':a.name}));
  return {operations:state.operations,snapshot:{
    ...composition,addOns:charge,amountPaid:b.paid/100,barGratuityAmount:paid?finance.barGratuityPaid:0,
    barTabAmount:paid?finance.barTabAmount:0,bookingFeeAmount:finance.bookingFeeAmount,bookedThrough:String(creator?.name||'Not recorded'),
    bookingReference:ref,companyName:origin.companyName,discountAmount:b.discount/100,chargedGratuityAmount:b.gratuity/100,
    dietaryRequirements:[...(workbook?[workbook]:[]),...(selection?['Enquiry request · '+selection+' '+requests?.other]:[]),
      ...(meals.length?['Saved meals · '+meals.join(', ')]:[])],
    eventName:requests?.otherOccasion||requests?.occasion||'Corporate function',guestCount:b.guests,
    organiserName:details.customer.name,organiserEmail:details.customer.email,organiserPhone:details.customer.phone,
    outstandingAmount:b.balance/100,paymentStatus:b.payment.replaceAll('_',' '),seating:seat.join(' / '),
    showDate:b.date,showTime:b.time.slice(0,5),tableSummary:tables.map(t=>t.code).join(' + ')||'Floor assignment required',
    ticketGratuityAmount:paid?(state.reduction?b.gratuity/100:finance.ticketGratuityPaid):0,ticketValue:finance.ticketValue,totalAmount:b.total/100,venue:venues[b.venue],
  }};
}
export function briefFile(access:Access,ref:string,document:string){
  expectInput(document==='bar-brief'||document==='function-brief'||document==='checklist','Choose a document.');
  const data=buildCorporateOperationalPdf(document,corporateBrief(access,ref));
  access.check();
  return data;
}

export function corporateCode(access:Access,ref:string,id:number){
  const {b}=readCorporate(access,ref);
  expectInput(Number.isSafeInteger(id)&&b.status==='confirmed'&&b.balance===0&&
    db().prepare("SELECT 1 FROM tickets WHERE booking_id=? AND id=? AND status='valid'").get(b.id,id),
    'Open a valid, unused ticket.',409);
  verifyTicketBooking(ref,b.show_id);
  const code=admissionCode(id,b.show_id);
  expectInput(code,'Ticket unavailable.',409);
  access.check();
  return code;
}
