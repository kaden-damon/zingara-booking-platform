import {EditorAction} from '../../settings/editor';
import {Surface} from '../../settings/surface';
import grid from '../../settings/settings.module.css';
import {ReceiptText,Files,FilePenLine} from 'lucide-react';
import c from '../finance.module.css';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requestAccess,signInPath} from '../../../lib/auth';
import {invoiceRequests} from '../../../lib/communications-operational';
import {canStaff} from '../../../lib/staff';
import {accountVenues,accountsDesk,type Invoice} from '../../../lib/accounts';
import {RequestError,todaySA} from '../../../lib/access';
import {venues,money} from '../../../lib/common';
import {InvoiceEditor} from '../../quotes/actions';
import s from '../../desk.module.css';

const unit=new Intl.NumberFormat('en-ZA',{style:'currency',currency:'ZAR',minimumFractionDigits:2,maximumFractionDigits:4});
function Lines({data}:{data:Pick<Invoice,'lines'|'taxCents'|'subtotalCents'|'totalCents'>}){
  return <section className={s.list+' '+c.invoice}>
    <div className={s.row}><h2>Invoice lines</h2><span className={s.sub}>Line total</span></div>
    {data.lines.map((line,i)=><div className={s.row} key={i}>
      <div><b>{line.description}</b><small><span className="money">{line.quantity} × {unit.format(line.unitPrice as Intl.StringNumericLiteral)}</span> {line.taxRatePercent&&' · VAT '+line.taxRatePercent+'%'}</small></div>
      <span className="money">{money(line.totalCents)}</span>
    </div>)}
    <div className={s.row}><span><span className="money">Subtotal {money(data.subtotalCents)}</span><span className="money">VAT {money(data.taxCents)}</span></span><strong className="money">Total {money(data.totalCents)}</strong></div>
  </section>;
}
const base='/payments/accounts';
export default async function Accounts({searchParams}:{searchParams:Promise<Record<string,string|undefined>>}){
  const access=await requestAccess();
  if(!access)redirect(await signInPath());
  if(!accountVenues(access.user).length)redirect('/');
  const params=await searchParams;
  try{access.checkFresh()}catch{
    const next=base+'?'+new URLSearchParams(Object.entries(params).filter((pair):pair is [string,string]=>typeof pair[1]==='string'));
    return <div className="page-state"><h1>Accounts</h1><p>Confirm your identity to continue.</p><Link className="primary" href={'/login?reauth=1&next='+encodeURIComponent(next)}>Sign in again to open Accounts</Link></div>;
  }
  let desk;
  try{desk=accountsDesk(access,params)}catch(error){
    if(!(error instanceof RequestError))throw error;
    return <div className={s.wrap}><h1>Accounts</h1><p role="alert">{error.message}</p><Link href={base}>Invoice drafts</Link></div>;
  }
  const {selected:q,source,allowed,venue,latest,page}=desk;
  const requests=!params.new&&!source&&!q?invoiceRequests(access.user,venue,Number(params.requests??1)):null;
  const home=base+'?venue='+(q?.venue??source?.venue??venue);
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Accounts</p><h1>{q?q.ref:source?'Booking review':'Invoice drafts'}</h1></div>
      <div className={s.actions}>
        <Link href="/communications/operations" className="secondary" prefetch={false}>Operational notices</Link>
        {q||source||params.new?<Link href={home} className="secondary">Invoice drafts</Link>:
        <Link href={home+'&new=1'} className="primary">New invoice draft</Link>}
      </div>
    </div>
    {source?<><section className={s.card}><h2>{source.ref}</h2>
      <p><span className="money">Paid {money(source.paid)}</span> · <span className="money">Outstanding {money(source.outstanding)}</span></p>
      {source.unallocated>0&&<p>Unallocated payment · <span className="money">{money(source.unallocated)}</span></p>}
      <p className={s.sub}>Booking invoices require a verified, approved Accounts profile.</p>
    </section><Lines data={source}/></>:q?<><section className={s.card}>
      <div className={s.bar}><h2>{q.customerName}</h2><span>Local draft · Version {q.version}</span></div>
      <p>{q.customerEmail} · {q.billingAddress}</p><p>{venues[q.venue]} · {q.documentDate}{q.guestCount!==null&&' · Guests '+q.guestCount}</p>
      {q.paymentTerms&&<p>{q.paymentTerms}</p>}{q.customerNotes&&<p>{q.customerNotes}</p>}
      <small>{q.creator} · {q.created} UTC</small>
      <div className={s.actions}>
        {q.version>1&&<Link href={base+'?ref='+q.ref+'&version='+(q.version-1)}>Previous version</Link>}
        {q.version!==latest&&<Link href={base+'?ref='+q.ref}>Current version</Link>}
      </div>
    </section><Lines data={q}/>
    {q.version===latest&&<EditorAction key={q.ref+q.version} title="Revise draft" icon={<FilePenLine size={15} aria-hidden/>}>
      <InvoiceEditor previous={q} venue={q.venue} today={todaySA()}/></EditorAction>}</>:<>
      <div className={s.actions+' '+c.venueTabs}>{allowed.map(v=><Link className="secondary" aria-current={v===venue?'page':undefined}
        key={v} href={base+'?venue='+v+(params.new?'&new=1':'')}>{venues[v]}</Link>)}</div>
      {params.new?<><p className={s.sub}>Standalone draft for {venues[venue]}. No posting or customer delivery.</p>
        <InvoiceEditor key={venue} venue={venue} today={todaySA()}/></>:<>
        {requests&&requests.total>0&&<section className={s.list} id="requests">
          <div className={s.row}><h2>Invoice requests</h2><small>Approved Accounts profile required for conversion</small></div>
          {requests.rows.map(r=><div key={r.ref} className={s.row}><div><b>{r.reference} · Version {r.version}</b>
            <small>Requested {new Date(r.requestedAt).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})} SAST</small></div>
            {canStaff(access.user,'bookings:manage',venue)&&<Link className={s.link} href={'/quotes?ref='+r.ref}>Open quotation</Link>}
            <strong className="money">{money(r.totalCents)}</strong></div>)}
          {requests.pages>1&&<div className={s.actions}>
            {requests.page>1&&<Link href={home+'&requests='+(requests.page-1)+'#requests'}>Previous requests</Link>}
            {requests.page<requests.pages&&<Link href={home+'&requests='+(requests.page+1)+'#requests'}>Next requests</Link>}
          </div>}
        </section>}
        <div className={grid.modules}>
          <Surface title="Booking review" icon={<ReceiptText aria-hidden/>}>
            <form action={base} className={s.form}><label>Booking reference<input name="booking" className="field" maxLength={32} required/></label>
              <div className={s.actions}><button className="secondary">Review invoice lines</button></div></form>
          </Surface>
          <Surface title="Invoice drafts" icon={<Files aria-hidden/>} status={<small>{venues[venue]}</small>}>
            {!desk.invoices.length?<p>No drafts at this venue.</p>:<p>{desk.invoices.length} on this page</p>}
            {requests&&requests.total===0&&<p id="requests">No outstanding invoice requests at this venue.</p>}
          </Surface>
        </div>
        {!!desk.invoices.length&&<div className={s.list}>
        {desk.invoices.map(d=><Link key={d.ref} className={s.row} href={base+'?ref='+d.ref} prefetch={false}>
          <div><b>{d.ref} · {d.name}</b><small>Version {d.version} · {d.created} UTC</small></div><strong className="money">{money(d.total)}</strong>
        </Link>)}</div>}
        {(page>1||desk.more)&&<nav aria-label="Invoice pages" className={s.bar}>{page>1&&<Link className="secondary" href={home+'&page='+(page-1)}>Previous</Link>}
        <span>Page {page}</span>{desk.more&&<Link className="secondary" href={home+'&page='+(page+1)}>Next</Link>}</nav>}
      </>}
    </>}
  </div>
}
