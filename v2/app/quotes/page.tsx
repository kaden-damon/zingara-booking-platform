import {EditorAction} from '../settings/editor';
import {Bell,FilePenLine,FileText} from 'lucide-react';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requestAccess,AuthError,signInPath} from '../../lib/auth';
import {RequestError,todaySA} from '../../lib/access';
import {quoteDesk} from '../../lib/quotes';
import {canStaff} from '../../lib/staff';
import {showDate,venues} from '../../lib/common';
import {QuoteEditor,RecordAcceptance} from './actions';
import {Quotation} from './quotation';
import s from '../desk.module.css';
import w from '../bookings/workspace.module.css';
import q from './quote.module.css';

export default async function Quotes({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const access=await requestAccess();
  if(!access)redirect(await signInPath());
  if(!canStaff(access.user,'bookings:manage'))redirect('/');
  const query=await searchParams;
  const ref=Array.isArray(query.ref)?'':query.ref;
  const requestedPage=Number(query.page);
  const returnPage=Number.isSafeInteger(requestedPage)&&requestedPage>0?requestedPage:1;
  let desk:ReturnType<typeof quoteDesk>;
  try{desk=quoteDesk(access,ref,returnPage)}
  catch(error){
    if(error instanceof AuthError)redirect('/');
    if(!(error instanceof RequestError))throw error;
    return <div className={s.wrap}><h1>Quotations</h1><p role="alert">{error.message}</p><Link href="/quotes" className={s.link}>All quotations</Link></div>;
  }
  const {current,quotes:history,notifications,enquiries,page,pages}=desk;
  const latest=history.find(v=>v.version===current?.version);
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Corporate</p><h1>Quotations</h1></div>
      <div className={s.actions}>
        {notifications.length>0&&<EditorAction title={'Sales notifications · '+notifications.length} icon={<Bell size={15} aria-hidden/>}>
          {notifications.map(item=><article key={item.ref+'-'+item.version+'-'+item.createdAt}>
            <h3>{item.subject}</h3><p className={s.copy}>{item.message}</p>
            <Link href={'/quotes?ref='+item.ref} prefetch={false} className={s.link}>Open {item.ref}</Link>
          </article>)}
        </EditorAction>}
        {ref!==undefined&&<Link className="secondary" href={'/quotes?page='+returnPage} prefetch={false}>All quotations</Link>}
        {canStaff(access.user,'waitlist:manage')&&<Link className="secondary" href={'/enquiries?kind=corporate'+(current?'&q='+current.ref:'')} prefetch={false}>Enquiries</Link>}
      </div>
    </div>
    <p className={s.sub}>Private previews appear in My bookings. Email, banking documents and accounting submissions are off.</p>

    {current?<><article className={s.card}>
      <div className={s.top}><h2>{current.company}</h2><span className={s.pill}>{current.ref}</span></div>
      <p>{venues[current.venue]} · {showDate(current.date)} · {current.time} · {current.guests} guests · {current.section}</p>
      <p className={s.sub}>{current.name} · {current.email}</p>
    </article>
      {current.open&&latest?.status==='accepted'&&<Link className="secondary" href={'/corporate?enquiry='+current.ref} prefetch={false}>Convert to booking</Link>}
      {latest&&<Quotation quote={latest} editable={current.open} canRequestInvoice={desk.canRequestInvoice}/>}
      {current.open&&latest&&latest.status!=='accepted'&&<RecordAcceptance key={latest.version} quote={latest}/>}
      {desk.acceptance&&<section className={s.card}><h2>Accepted by {desk.acceptance.acceptedBy}</h2>
        <p className={s.copy}>{desk.acceptance.evidence}</p><small>Recorded by {desk.acceptance.recorder}</small></section>}
      {current.open&&!latest&&current.version===0&&<QuoteEditor key={current.ref} enquiry={current} today={todaySA()}/>}
      {current.open&&latest&&latest.status!=='accepted'&&<EditorAction key={current.ref+latest.version} title="Revise quotation" icon={<FilePenLine size={15} aria-hidden/>}>
        <QuoteEditor enquiry={current} previous={latest} today={todaySA()}/>
      </EditorAction>}
      {history.filter(q=>q!==latest).map(q=><details key={q.version} className={w.disclosure}><summary>Version {q.version} · {q.status}</summary><Quotation quote={q}/></details>)}
    </>:ref!==undefined?<p role="alert">Enquiry unavailable.</p>:<>
      {!!enquiries.length&&<div className={s.list}>
        <div className={q.heading}><span>Company</span><span>Show</span><span>Quotation</span></div>
        {enquiries.map(item=><Link key={item.ref} className={q.record} prefetch={false} href={'/quotes?ref='+item.ref+'&page='+page}>
        <div><b>{item.company}</b><small>{item.ref} · {item.name}</small></div>
        <div>{showDate(item.date)}<small>{item.guests} guests · {venues[item.venue]}</small></div>
        <span className={s.pill}>{item.version?'Version '+item.version:item.open?'Create quotation':'Closed'}</span>
      </Link>)}</div>}
      {!enquiries.length&&<section className={s.card+' '+q.empty}>
        <FileText size={28} aria-hidden/><h2>No Corporate enquiries yet.</h2>
        <p className={s.sub}>Corporate enquiries will appear here when you can prepare a quotation.</p>
      </section>}
      {pages>1&&<div className={q.pager}>
        {page>1&&<Link href={'/quotes?page='+(page-1)} prefetch={false} className="secondary">Previous</Link>}
        <span>{page} of {pages}</span>{page<pages&&<Link href={'/quotes?page='+(page+1)} prefetch={false} className="secondary">Next</Link>}
      </div>}
    </>}
  </div>;
}
