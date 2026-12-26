import {createHash} from 'node:crypto';
import {parseString} from '@fast-csv/parse';
import {parsePayFastHistoryCsv} from '@/lib/payfast/reconciliation';
import {expectInput,RequestError,validDate} from './access';

export const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const malformed='Check the PayFast transaction history, dates and ZAR amounts.';
const cents=(amount:number)=>Math.round(100*amount);

// Preserve the release parser and checksum. A separate strict CSV pass guards
// against partial numbers accepted by parseFloat, malformed quoting and mixed
// currency. Never save names, contact fields, filenames or the raw upload.
export async function readReconciliationCsv(csv:unknown){
  expectInput(typeof csv==='string'&&Buffer.byteLength(csv)>0&&Buffer.byteLength(csv)<=65536,
    'Choose a fictional PayFast CSV up to 64 KiB.',413);
  try{
    const parsed=parsePayFastHistoryCsv(csv);
    expectInput(parsed.transactions.length>0&&parsed.transactions.length<=500,
      'Choose a file with 1 to 500 Zingara payments or reversals.');
    let i=0,ignored=0;
    for await(const fields of parseString(csv,{headers:true,trim:true,ignoreEmpty:true})){
      const type=fields.Type;
      const ref=String(fields['M Payment ID']??'').trim().toUpperCase();
      if(!['Funds Received','Funds Received (Reversal)'].includes(type)||!/^ZNG-[A-Z0-9]+$/.test(ref)){
        ignored++;continue;
      }
      const row=parsed.transactions[i++];
      expectInput(row&&row.bookingReference===ref&&row.providerStatus===type&&ref.length<=40&&
        fields['PF Payment ID']===row.providerPaymentId&&/^[a-z0-9._:-]{1,100}$/i.test(row.providerPaymentId)&&
        (!Object.hasOwn(fields,'Currency')||fields.Currency==='ZAR')&&
        /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\+02:00$/.test(row.eventAt)&&
        validDate(row.eventAt.slice(0,10)),malformed);
      const money=[row.grossAmount,row.providerProcessingFee,row.merchantNetAmount];
      for(const [n,field] of ['Gross','Fee','Net'].entries()){
        expectInput(/^-?\d{1,10}(?:\.\d{1,2})?$/.test(fields[field])&&Number(fields[field])===money[n],malformed);
      }
      const [gross,fee,net]=money.map(cents);
      expectInput(gross+fee===net&&(row.eventType==='payment'?gross>0&&fee<=0&&net>=0:gross<0&&fee>=0&&net<=0),malformed);
    }
    expectInput(i===parsed.transactions.length,malformed);
    return {checksum:parsed.checksum,ignored,transactions:parsed.transactions.map(row=>({
      ref:row.bookingReference,event:row.eventType,date:row.eventAt,provider:digest(row.providerPaymentId),
      gross:cents(row.grossAmount),processing:cents(row.providerProcessingFee),net:cents(row.merchantNetAmount),
    }))};
  }catch(error){
    if(error instanceof RequestError)throw error;
    throw new RequestError(malformed);
  }
}
export type SourceRow=Awaited<ReturnType<typeof readReconciliationCsv>>['transactions'][number];
