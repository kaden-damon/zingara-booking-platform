import assert from 'node:assert/strict';
import {atomic,db} from '../lib/db';
import {installAdmissions} from '../lib/admission';
import {indexImportedSource,type ImportedSource} from '../lib/imported-source';
import {sample,incomplete} from './imported-codes.mjs';
export {sample,incomplete};

// Entirely fictional saved 1.0 individual tickets. No derivation from an
// anonymous booking and no issue/restore/rotate operation under test.
export const prior={ref:'ZNG-QAHSTA',codes:['ZNG-QAHSTA-01','ZNG-QAHSTA-02']};
export const newYear={ref:'ZNG-QANYEW',codes:['ZNG-QANYEW-01','ZNG-QANYEW-02']};

type Options={venue?:string;amount?:number;date?:string;full?:boolean;origin?:string;status?:string;policy?:string;
  payment?:string;mutate?:(input:ImportedSource)=>void;legacy?:boolean;identity?:typeof sample};

export function importedFixture(options:Options={}){
  const store=db();
  const file=String(store.prepare('PRAGMA database_list').get()?.file);
  assert.ok((!file&&process.env.Z2_MEMORY==='1')||
    (process.env.Z2_QA==='1'&&file.endsWith('/.state/qa.sqlite')),'Require a private QA database');
  return atomic(()=>{
    installAdmissions();
    const venue=options.venue??'cape-town', date=options.date??'2099-01-10';
    const show=Number(store.prepare("INSERT INTO shows(venue,date,time,status,buyout,pricing,controls,allocation) VALUES(?,?,'19:20',?,0,?,'{}','{}')")
      .run(venue,date,options.status??'inactive',JSON.stringify({paymentPolicy:options.policy})).lastInsertRowid);
    const customer=store.prepare("INSERT INTO customers(name) VALUES('Jordan Test')").run().lastInsertRowid;
    const paid=options.amount??110000;
    const payment=options.payment??(paid===250000?'fully_paid':'deposit_paid');
    const details=JSON.stringify({origin:options.origin??(options.legacy?'data_import':'customer_public'),corporate:false});
    const booking=store.prepare(`INSERT INTO bookings(ref,customer_id,show_id,source,guests,status,payment,zone,total,paid,balance,imported,details)
      VALUES(?,?,?, ?,2,'confirmed',?,'golden-circle',250000,?,?,1,?)`);
    const insert=(ref:string)=>Number(booking.run(ref,customer,show,options.legacy?'admin':'online',payment,paid,250000-paid,details).lastInsertRowid);
    const identity=options.identity??sample;
    const id=insert(identity.ref);
    const ticket=store.prepare("INSERT INTO tickets(booking_id,status) VALUES(?,'valid')");
    const receipt=store.prepare('INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,?,?,?)');
    const fee=options.legacy?0:1000;
    const receiptId=receipt.run(id,paid,fee,payment).lastInsertRowid;
    if(identity===sample){
      const other=insert(incomplete);
      receipt.run(other,paid,fee,payment);
      ticket.run(other);ticket.run(other);
    }
    const input:ImportedSource={
      booking_id:id,booking_reference:identity.ref,show_id:show,venue,date,time:'19:20',
      payment_policy_snapshot:options.full?'full-payment-only':null,
      paymentOption:options.full?'full':'deposit',
      publicPaymentPolicy:options.legacy||options.full?undefined:'deposit-only-v1',
      pricingProvenance:options.legacy?{paymentModel:'deposit',depositPerPerson:400}:undefined,
      openProviderReversals:[],ticket_validations:[],
      legacyEvidence:options.legacy?[{booking_id:id,complimentary:false,source_payment_amount:paid/100,source_ticket_amount:2500}]:[],
      payments:[{booking_id:id,id:String(receiptId),payment_status:payment,payment_type:options.full?'full_payment':'deposit',
        amount:paid/100,transaction_fee_amount:fee/100,method:options.legacy?'platform':'payfast',processed_at:'2026-12-20T12:00:00Z',
        provider_transaction_id:options.legacy?null:'fictional-payment',provider_gross_amount:options.legacy?null:(paid+fee)/100,
        reference:null,reversals:[],refunds:[]}],
      guestTickets:identity.codes.map((ticketCode,i)=>({index:i+1,total:2,ticketCode,fullName:i?'Lee Test':'Jordan Test',status:'valid'})),
      tickets:identity.codes.map(code=>({booking_id:id,id:Number(ticket.run(id).lastInsertRowid),ticket_code:code,qr_payload:code,
        issued_at:'2026-12-20T12:01:00Z',ticket_status:'valid',replaced_by_ticket_id:null}))
    };
    options.mutate?.(input);
    indexImportedSource(input);
    return {show,id,ids:input.tickets.map(t=>t.id)};
  });
}
