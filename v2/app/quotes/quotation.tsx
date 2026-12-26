import {money,showDate} from '../../lib/common';
import type {Quote} from '../../lib/quotes';
import {QuoteAction} from './actions';
import s from '../desk.module.css';
import q from './quote.module.css';

export function Quotation({quote,guest=false,editable=false,canRequestInvoice=false}:{
  quote:Quote;guest?:boolean;editable?:boolean;canRequestInvoice?:boolean;
}){
  const file='/api/quotes?'+new URLSearchParams({view:guest?'guest':'staff',ref:quote.ref,version:String(quote.version)});
  return <article className={s.card}>
    <div className={s.top}>
      <div><p className="eyebrow">Quotation</p><h2>{quote.reference}</h2>
        <p>Prepared for {quote.customerName}</p></div>
      <span className={s.pill}>Version {quote.version} · {quote.status}</span>
    </div>
    <p className={s.sub}>{showDate(quote.documentDate)}{quote.validUntil&&' · Valid until '+showDate(quote.validUntil)}</p>
    <div className={s.list}>{quote.lines.map((line,i)=><div className={s.row} key={i}>
      <div><b>{line.description}</b><small>Quantity {line.quantity} · R{line.unitPrice} each{line.taxRatePercent?' · VAT '+line.taxRatePercent+'%':''}</small></div>
      <b className="money">{money(line.totalCents)}</b></div>)}
    </div>
    <div className={q.totals}>{([['Subtotal',quote.subtotalCents],['VAT',quote.taxCents],['Total',quote.totalCents]] as const)
      .map(([label,cents])=><div key={label}><span>{label}</span><strong className="money">{money(cents)}</strong></div>)}</div>
    {quote.paymentTerms&&<p className={s.copy}>{quote.paymentTerms}</p>}
    {quote.customerNotes&&<p className={s.copy}>{quote.customerNotes}</p>}
    <div className={s.actions}>
      <a className="secondary" href={file} download>DOWNLOAD QUOTATION PDF</a>
      {guest&&quote.status==='issued'&&<QuoteAction quote={quote} action="accept"/>}
      {!guest&&editable&&quote.status==='draft'&&<QuoteAction quote={quote} action="issue"/>}
      {!guest&&canRequestInvoice&&quote.status==='accepted'&&!quote.invoiceRequested&&<QuoteAction quote={quote} action="request-invoice"/>}
    </div>
    {guest&&quote.status==='accepted'&&<p role="status" className={s.ok}>Thank you. This quotation has been accepted and the Sales team has been notified.</p>}
    {!guest&&quote.invoiceRequested&&<p role="status" className={s.ok}>Invoice requested</p>}
  </article>;
}
