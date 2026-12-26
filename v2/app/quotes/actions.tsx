'use client';
import {useRef,useState,useTransition,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import type {Quote,QuoteEnquiry} from '../../lib/quotes';
import {type XeroDocumentLineInput,type XeroLineAmountType,calculateXeroDocumentTotals} from '@/lib/xero/documentMath';
import {quoteByteLimit} from '../../lib/quote-size';
import {money} from '../../lib/common';
import s from '../desk.module.css';

type Action='draft'|'issue'|'request-invoice'|'accept';

function useQuoteSave(ref:string,version:number){
  const router=useRouter();
  const request=useRef<{data:string;uuid:string}|null>(null);
  const [waiting,start]=useTransition();
  const [error,setError]=useState('');
  const locked=useRef(false);
  function save(action:Action,details:Record<string,unknown>={}){
    if(locked.current||waiting)return;
    locked.current=true;
    setError('');
    const body={action,ref,version,...details};
    const data=JSON.stringify(body);
    if(request.current?.data!==data)request.current={data,uuid:crypto.randomUUID()};
    const uuid=request.current.uuid;
    start(async()=>{
      try{
        const payload=JSON.stringify({...body,request:uuid});
        if(new TextEncoder().encode(payload).byteLength>quoteByteLimit){setError('Shorten the quotation before saving.');return;}
        const response=await fetch('/api/quotes',{method:'POST',headers:{'Content-Type':'application/json'},
          body:payload});
        const saved=await response.json().catch(()=>null);
        if(!response.ok||saved?.ref!==ref){
          setError(saved?.error||'Check the saved quotation before retrying.');
          return;
        }
        start(()=>router.refresh());
      }catch{setError('Connection lost. Reopen the quotation to check its status before retrying.')}
      finally{locked.current=false}
    });
  }
  return {waiting,error,save};
}

export function QuoteAction({quote,action}:{quote:Quote;action:Exclude<Action,'draft'>}){
  const {waiting,error,save}=useQuoteSave(quote.ref,quote.version);
  return <div>
    <button className="primary" disabled={waiting} onClick={()=>save(action)}>
      {waiting?(action==='accept'?'ACCEPTING...':'Saving…'):action==='issue'?'Share in My bookings':action==='accept'?'ACCEPT QUOTATION':'Request invoice'}
    </button>
    {error&&<p role="alert" className={s.error}>{error}</p>}
  </div>;
}

const blank=():XeroDocumentLineInput=>({description:'',quantity:'1',unitPrice:'',taxRatePercent:null,taxCode:null});
export function QuoteEditor({enquiry,previous,today}:{enquiry:QuoteEnquiry;previous?:Quote;today:string}){
  const {waiting,error,save}=useQuoteSave(enquiry.ref,enquiry.version);
  const [mode,setMode]=useState<XeroLineAmountType>(previous?.amountType??'no-tax');
  const [lines,setLines]=useState<XeroDocumentLineInput[]>(()=>previous?.lines.map(({description,quantity,unitPrice,taxRatePercent,taxCode})=>
    ({description,quantity,unitPrice,taxRatePercent,taxCode}))??[blank()]);
  const [invalid,setInvalid]=useState('');
  function change(i:number,value:Partial<XeroDocumentLineInput>){
    setLines(old=>old.map((row,index)=>index===i?{...row,...value}:row));
    setInvalid('');
  }
  const submitted=lines.map(line=>mode==='no-tax'?{...line,taxRatePercent:null,taxCode:null}:line);
  let totals:ReturnType<typeof calculateXeroDocumentTotals>|null=null,problem='';
  try{totals=calculateXeroDocumentTotals(submitted,mode)}
  catch(e){problem=e instanceof Error?e.message:'Check the quotation lines.'}
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(problem){setInvalid(problem);return;}
    const form=new FormData(event.currentTarget);
    save('draft',{...Object.fromEntries(form),amountType:mode,lines:submitted,customerEmail:enquiry.email});
  }
  return <form className={s.card} onSubmit={submit}>
    <h2>{previous?'New revision':'Create quotation'}</h2>
    <fieldset disabled={waiting} className={s.form}>
      <div className={s.grid}>
        <label>Customer or company<select className="field" name="customerName" defaultValue={previous?.customerName??enquiry.company}>
          {[...new Set([enquiry.company,enquiry.name])].filter(Boolean).map(name=><option key={name}>{name}</option>)}
        </select></label>
        <label>Billing email<input className="field" type="email" value={enquiry.email} readOnly/></label>
      </div>
      <label>Billing address<textarea className="field" name="billingAddress" required maxLength={2000} defaultValue={previous?.billingAddress??''}/></label>
      <div className={s.grid}>
        <label>Document date<input className="field" type="date" name="documentDate" defaultValue={previous?.documentDate??today} required/></label>
        <label>Valid until<input className="field" type="date" name="validUntil" defaultValue={previous?.validUntil??''}/></label>
      </div>
      <label>VAT treatment<select className="field" value={mode} onChange={e=>{setMode(e.target.value as XeroLineAmountType);setInvalid('')}}>
        <option value="no-tax">No tax</option><option value="inclusive">VAT inclusive</option><option value="exclusive">VAT exclusive</option>
      </select></label>
      {lines.map((line,i)=><div key={i} className={s.form}>
        <label>Description {i+1}<input className="field" required maxLength={2000} value={line.description} onChange={e=>change(i,{description:e.target.value})}/></label>
        <div className={s.tools}>
          <label>Quantity {i+1}<input className="field" required maxLength={32} inputMode="decimal" value={line.quantity} onChange={e=>change(i,{quantity:e.target.value})}/></label>
          <label>Unit price {i+1}<input className="field" required maxLength={32} inputMode="decimal" value={line.unitPrice} onChange={e=>change(i,{unitPrice:e.target.value})}/></label>
          {mode!=='no-tax'&&<label>VAT % {i+1}<input className="field" required maxLength={16} inputMode="decimal" value={line.taxRatePercent??''} onChange={e=>change(i,{taxRatePercent:e.target.value})}/></label>}
          {lines.length>1&&<button className="secondary" type="button" aria-label={'Remove line '+(i+1)} onClick={()=>{setInvalid('');setLines(lines.filter((_,n)=>i!==n))}}>Remove</button>}
        </div>
      </div>)}
      <div className={s.actions}>
        <button className="secondary" type="button" disabled={lines.length>=100} onClick={()=>setLines([...lines,blank()])}>Add line</button>
        {totals&&<b>VAT {money(totals.taxCents)} · Total {money(totals.totalCents)}</b>}
      </div>
      <label>Payment terms<textarea className="field" name="paymentTerms" maxLength={2000} defaultValue={previous?.paymentTerms??''}/></label>
      <label>Customer notes<textarea className="field" name="customerNotes" maxLength={4000} defaultValue={previous?.customerNotes??''}/></label>
      {(error||invalid)&&<p role="alert" className={s.error}>{error||invalid}</p>}
      <div className={s.actions}><button className="primary" disabled={waiting}>{waiting?'Saving…':'Save draft'}</button></div>
    </fieldset>
  </form>;
}
