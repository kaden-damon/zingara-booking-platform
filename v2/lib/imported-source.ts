// Offline, synthetic acceptance only. No request handler accepts evidence. This
// reads a complete, already-issued individual ticket set and never generates one.
import {verificationReceiptsMatch} from '@/lib/bookingVerificationRecords';
import {documentCents} from '@/lib/bookingFinancialDocument';
import {calculateSavedBookingDeposit} from '@/lib/paymentControls';
import {getPublicStandardDepositDue,publicStandardPaymentPolicy} from '@/lib/standardPaymentPolicy';
import {isShortBookingReference} from '@/lib/zingaraDemo';
import {db} from './db';
import {importedTicketCode} from './common';
import {digest,importedInspection,importedSnapshot,proven,type Population} from './imported-admission';

type Receipt=Parameters<typeof verificationReceiptsMatch>[1][number] & {booking_id:number;transaction_fee_amount:number|null};
type Ticket={id:number;booking_id:number;ticket_status:string;ticket_code:string;qr_payload:string;
  issued_at:string;replaced_by_ticket_id:number|null};
export type ImportedSource={
  booking_id:number;booking_reference:string;show_id:number;venue:string;date:string;time:string;
  payment_policy_snapshot:null|'full-payment-only';paymentPolicy?:'standard'|'full-payment-only';publicPaymentPolicy?:string;
  paymentOption:'deposit'|'full';depositPercentage?:number;pricingProvenance?:{paymentModel:string;depositPerPerson:number};
  guestTickets:{index:number;total:number;ticketCode:string;fullName:string;status:string}[];
  tickets:Ticket[];ticket_validations:{ticket_id:number;result:string}[];payments:Receipt[];
  legacyEvidence:{booking_id:number;complimentary:boolean;source_payment_amount:number;source_ticket_amount:number}[];
  openProviderReversals:unknown[];
};

const historicMethods=new Set(['platform','dineplan','legacy_import','imported']);
function cents(amount:number){
  proven(Number.isFinite(amount) && amount>=0 && Number.isSafeInteger(Math.round(amount*100)) &&
    Math.round(amount*100)/100===amount);
  return documentCents(amount);
}

export function indexImportedSource(input:ImportedSource){
  const store=db();
  proven((process.env.Z2_MEMORY==='1'||process.env.Z2_QA==='1') && store.isTransaction);
  const {booking_id:id,show_id:show}=input;
  const {source:b,snapshot,receipts,tickets}=importedSnapshot(id,show);
  proven(isShortBookingReference(b.ref) && input.booking_reference===b.ref && input.venue===b.venue &&
    input.date===b.date && input.time===b.time && Array.isArray(input.openProviderReversals) && input.openProviderReversals.length===0 &&
    Array.isArray(input.ticket_validations) && input.ticket_validations.length===0);
  proven(Array.isArray(input.payments) && input.payments.length===receipts.length &&
    new Set(input.payments.map(p=>p.id)).size===receipts.length);
  const recorded=input.payments.every(payment=>{
    const row=receipts.find(r=>String(r.id)===payment.id);
    const provider=payment.method==='payfast';
    return row && payment.booking_id===id && payment.payment_status===row.status && cents(payment.amount)===row.amount &&
      ['deposit','balance','full_payment'].includes(payment.payment_type) &&
      (payment.transaction_fee_amount===null?null:cents(payment.transaction_fee_amount))===row.fee &&
      (!provider || (payment.provider_transaction_id?.trim() && row.fee!==null && payment.provider_gross_amount!==null &&
        cents(payment.provider_gross_amount)===Number(row.amount)+Number(row.fee))) &&
      Array.isArray(payment.refunds)&&!payment.refunds.length&&Array.isArray(payment.reversals)&&!payment.reversals.length;
  });
  const legacy=input.legacyEvidence;
  // A legacy amount classifies its own receipt(s). It can never add a second credit,
  // supply a missing payment or stand in for a corrected/partially allocated aggregate.
  const importedAmount=input.payments.filter(p=>historicMethods.has(p.method??'')).reduce((n,p)=>n+cents(p.amount),0);
  const historical=importedAmount>0;
  proven(recorded && Array.isArray(legacy) && (historical ? legacy.length===1 && legacy[0].booking_id===id &&
    legacy[0].complimentary===false && cents(legacy[0].source_payment_amount)===importedAmount &&
    cents(legacy[0].source_ticket_amount)===b.total : legacy.length===0) &&
    verificationReceiptsMatch(b.paid/100,input.payments,historical));
  // The released bookings CHECK accepts only explicit NULL or full-payment-only.
  // NULL alone is insufficient. Require the original choice and its saved terms.
  const policy=input.payment_policy_snapshot;
  const terms=input.pricingProvenance;
  proven((policy===null||policy==='full-payment-only') &&
    (input.paymentPolicy===undefined || input.paymentPolicy===(policy??'standard')) &&
    (input.paymentOption==='full'||(input.paymentOption==='deposit'&&policy===null)) &&
    (terms===undefined || terms?.paymentModel===input.paymentOption) &&
    (input.publicPaymentPolicy===undefined ||
      (input.publicPaymentPolicy===publicStandardPaymentPolicy && input.paymentOption==='deposit')));
  let required=b.total;
  if(input.paymentOption==='deposit'){
    const percentage=input.depositPercentage;
    const fixed=terms?.depositPerPerson;
    proven(percentage===undefined || (Number.isFinite(percentage)&&percentage>0&&percentage<=100));
    proven(!terms || (fixed!==undefined && Number.isFinite(fixed) && fixed>0 &&
      Number.isSafeInteger(Math.round(fixed*b.guests*100))));
    // Reuse the released financial calculator, without its missing-rate fallback.
    const contract={totalAmount:b.total/100,guestCount:b.guests};
    const saved=fixed===undefined && percentage===undefined?undefined:
      documentCents(calculateSavedBookingDeposit({...contract,depositPerPerson:fixed,depositPercentage:percentage}));
    // Hold conflicting imported rates for review. No new agreement is inferred.
    if(fixed!==undefined && percentage!==undefined)
      proven(documentCents(calculateSavedBookingDeposit({...contract,depositPercentage:percentage}))===saved);
    if(input.publicPaymentPolicy===publicStandardPaymentPolicy){
      proven(b.source==='online' && JSON.parse(b.details).origin==='customer_public');
      const due=getPublicStandardDepositDue({paymentPolicy:input.paymentPolicy,publicPaymentPolicy:input.publicPaymentPolicy,
        partySize:b.guests,totalPrice:b.total/100});
      proven(due!==undefined);
      required=documentCents(due);
      proven(saved===undefined || saved===required);
    }else{
      proven(saved!==undefined);
      required=saved;
    }
  }
  proven(required>0 && required<=b.paid && Array.isArray(input.tickets) && Array.isArray(input.guestTickets) &&
    input.tickets.length===b.guests && input.guestTickets.length===b.guests);
  const population:Population=input.guestTickets.map(guest=>{
    const ticket=input.tickets.find(t=>t.ticket_code===guest.ticketCode);
    const row=tickets.find(t=>t.id===ticket?.id);
    proven(ticket && row && !row.digest && !row.used && ticket.booking_id===id && ticket.ticket_status==='valid' &&
      ticket.replaced_by_ticket_id===null && typeof ticket.issued_at==='string' && Date.parse(ticket.issued_at)<=Date.now() &&
      ticket.ticket_code===ticket.qr_payload && importedTicketCode.test(ticket.ticket_code) &&
      ticket.ticket_code.startsWith(b.ref+'-') && Number(ticket.ticket_code.slice(b.ref.length+1,b.ref.length+3))===guest.index &&
      guest.status==='valid' && guest.total===b.guests && typeof guest.fullName==='string');
    return {id:ticket.id,index:guest.index,name:guest.fullName,digest:digest(ticket.ticket_code)};
  }).sort((a,b)=>a.index-b.index);
  proven(population.every((p,i)=>p.index===i+1) && new Set(population.map(p=>p.id)).size===b.guests);
  // A digest-only binding is deliberately ineligible for guest redisplay or rotation.
  const bind=store.prepare("INSERT INTO admission_tickets(ticket,show_id,digest,sealed) VALUES(?,?,?,'')");
  for(const member of population)bind.run(member.id,show,member.digest);
  store.prepare('INSERT INTO imported_admission_evidence(booking_id,show_id,snapshot,required,population) VALUES(?,?,?,?,?)')
    .run(id,show,snapshot,required,JSON.stringify(population));
  importedInspection(id,show,null);
}
