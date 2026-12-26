import Link from 'next/link';
import {redirect} from 'next/navigation';
import {requestAccess,AuthError} from '../../lib/auth';
import {RequestError,todaySA} from '../../lib/access';
import {quoteDesk} from '../../lib/quotes';
import {canStaff} from '../../lib/staff';
import {showDate,venues} from '../../lib/common';
import {QuoteEditor,RecordAcceptance} from './actions';
import {Quotation} from './quotation';
import s from '../desk.module.css';

export default async function Quotes({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const access=await requestAccess();
  if(!access)redirect('/login?next=/quotes');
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
    return <div className={s.wrap}><h1>Quotations</h1><p role="alert">{error.message}</p><Link href="/quotes" className={s.link}>All enquiries</Link></div>;
  }
  const {current,quotes:history,notifications,enquiries,page,pages}=desk;
  const latest=history.find(v=>v.version===current?.version);
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Corporate</p><h1>Quotations</h1></div>
      <div className={s.actions}>
        {ref!==undefined&&<Link className="secondary" href={'/quotes?page='+returnPage} prefetch={false}>All quotations</Link>}
        {canStaff(access.user,'waitlist:manage')&&<Link className="secondary" href={'/enquiries?kind=corporate'+(current?'&q='+current.ref:'')} prefetch={false}>Enquiries</Link>}
      </div>
    </div>
    <p className={s.sub}>Private previews appear in My bookings. Email, banking documents and accounting submissions are off.</p>
    {notifications.length>0&&<section className={s.card}><h2>Sales notifications</h2>
      {notifications.map(item=><details key={item.ref+'-'+item.version+'-'+item.createdAt}>
        <summary>{item.subject}</summary><p className={s.copy}>{item.message}</p>
        <Link href={'/quotes?ref='+item.ref} prefetch={false} className={s.link}>Open {item.ref}</Link>
      </details>)}</section>}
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
      {current.open&&latest&&latest.status!=='accepted'&&<details key={current.ref+latest.version} className={s.card}>
        <summary>Revise quotation</summary>
        <QuoteEditor enquiry={current} previous={latest} today={todaySA()}/>
      </details>}
      {history.filter(q=>q!==latest).map(q=><details key={q.version} className={s.card}><summary>Version {q.version} · {q.status}</summary><Quotation quote={q}/></details>)}
    </>:ref!==undefined?<p role="alert">Enquiry unavailable.</p>:<>
      <div className={s.list}>{enquiries.map(item=><Link key={item.ref} className={s.row} prefetch={false} href={'/quotes?ref='+item.ref+'&page='+page}>
        <div><b>{item.company}</b><small>{item.ref} · {item.name}</small></div>
        <div>{showDate(item.date)}<small>{item.guests} guests · {venues[item.venue]}</small></div>
        <span className={s.pill}>{item.version?'Version '+item.version:item.open?'Create quotation':'Closed'}</span>
      </Link>)}</div>
      {!enquiries.length&&<p>No Corporate enquiries yet.</p>}
      {pages>1&&<div className={s.actions}>
        {page>1&&<Link href={'/quotes?page='+(page-1)} prefetch={false} className="secondary">Previous</Link>}
        <span>{page} of {pages}</span>{page<pages&&<Link href={'/quotes?page='+(page+1)} prefetch={false} className="secondary">Next</Link>}
      </div>}
    </>}
  </div>;
}
