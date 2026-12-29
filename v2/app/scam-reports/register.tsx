'use client';

import Image from 'next/image';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ChevronFirst,ChevronLeft,ChevronRight,ChevronLast,Download,Search} from 'lucide-react';
import {usePrivateView} from '../verification/use-private-view';
import {clampReviewPage,getReviewPageCount} from '@/lib/reviews/reviewPagination';
import {isScamReportReviewed} from '@/lib/scamReports';
import type {Details,ReportRow} from '../../lib/scam-reports';
import s from '../desk.module.css';
import css from './register.module.css';

const endpoint='/api/admin/scam-reports';
const initial={status:'new',search:'',page:1};
type Query=typeof initial;
type Page={rows:ReportRow[];total:number;page:number;pageSize:number};
type HeldAlert={enabled:false;copies:{recipient:string;copy:string}[];subject:string;message:string};
const stamps=new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Johannesburg'});
const currency=new Intl.NumberFormat('en-ZA',{style:'currency',currency:'ZAR',minimumFractionDigits:2});
const stamp=(value:string)=>stamps.format(new Date(value))+' SAST';
const historyLabels:Record<string,string>={
  'report-submitted':'Report received','case-updated':'Changes saved','case-viewed':'Report opened',
  'case-exported':'Report downloaded','evidence-downloaded':'Image downloaded','evidence-viewed':'Image opened',
  'report-reviewed':'Marked as reviewed','alert-withheld':'Alert withheld','alert-simulated':'Alert simulated','evidence-added':'Evidence added',
  'alert-previewed':'Alert previewed',
};
const legacy:Record<string,string>={new:'New',reviewing:'Under review','awaiting-information':'Awaiting information',closed:'Closed'};

class ApiError extends Error{
  constructor(readonly status:number,message:string){super(message)}
}
const failed=(error:unknown,fallback:string)=>error instanceof ApiError?error.message:fallback;
async function request(path:string,options:RequestInit={}){
  const response=await fetch(endpoint+path,{...options,cache:'no-store',credentials:'same-origin',redirect:'error'});
  if(!response.ok){
    const body=await response.json().catch(()=>null);
    throw new ApiError(response.status,body?.error||'Unable to load this report.');
  }
  return response;
}
async function action<T>(body:Record<string,unknown>,signal?:AbortSignal):Promise<T>{
  const response=await request('',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
  return response.json();
}
async function privateFile(path:string,type:string,signal?:AbortSignal){
  const blob=await (await request(path,{signal})).blob();
  if(blob.type!==type||!blob.size)throw new Error('File unavailable.');
  return blob;
}
function download(blob:Blob,filename:string){
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;a.download=filename;
  try{a.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
}
type AccessCheck=(e:unknown)=>boolean;

function Evidence({id,number,denied}:{id:string;number:number;denied:AccessCheck}){
  const [url,setUrl]=useState('');
  const [error,setError]=useState(false);
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    const abort=new AbortController();
    let objectURL='';
    privateFile('/evidence?id='+encodeURIComponent(id)+'&preview=true','image/png',abort.signal)
      .then(blob=>{
        if(abort.signal.aborted)return;
        objectURL=URL.createObjectURL(blob);
        setUrl(objectURL);
      })
      .catch(e=>{if(!abort.signal.aborted&&!denied(e))setError(true)});
    return ()=>{
      abort.abort();
      if(objectURL)URL.revokeObjectURL(objectURL);
    };
  },[id,reload,denied]);
  if(error)return <div>
    <p className={s.error} role="alert">Image could not be loaded.</p>
    <button className={s.link} onClick={()=>{setUrl('');setError(false);setReload(n=>n+1)}}>Retry image {number}</button>
  </div>;
  return url?<Image className={css.image} src={url} alt={'Submitted evidence '+number}
    unoptimized width={600} height={400} onError={()=>setError(true)}/>:<p className={s.sub}>Loading image…</p>;
}

// Archived case events use legalHold, while the local ledger uses legal_hold.
const recordedHold=(values?:{legal_hold?:boolean;legalHold?:boolean})=>values?.legal_hold??values?.legalHold;
function History({details}:{details:Details}){
  return <details className={css.fold}>
    <summary>History</summary>
    {details.historyLimited&&<p className={s.sub}>Latest 500 events. Download the report for its full history.</p>}
    {details.activity.map(entry=>{
      const before=entry.before_values,after=entry.after_values;
      const wasHeld=recordedHold(before),held=recordedHold(after);
      return <article className={css.event} key={entry.id}>
        <p className={s.sub}>{stamp(entry.created_at)} · {entry.actor?.full_name||(entry.actor_id?'Authorised staff':'Report submitted')}</p>
        <strong>{historyLabels[entry.action]??'Report activity'}</strong>
        {entry.note&&<p className={s.copy}>{entry.note}</p>}
        {before?.status&&after?.status&&before.status!==after.status&&
          <p>{legacy[before.status]??before.status} to {legacy[after.status]??after.status}</p>}
        {typeof wasHeld==='boolean'&&typeof held==='boolean'&&wasHeld!==held&&
          <p>{held?'Legal hold applied':'Legal hold removed'}</p>}
      </article>;
    })}
  </details>;
}

type Panel={id:string;owner:boolean;busy:boolean;lock:(value:boolean)=>void;close:()=>void;
  saved:(reviewed:boolean)=>void;denied:AccessCheck};
function Report({id,owner,busy,lock,close,saved,denied}:Panel){
  const [details,setDetails]=useState<Details>();
  const [note,setNote]=useState('');
  const [draftHold,setDraftHold]=useState<boolean>();
  const [error,setError]=useState('');
  const [reload,setReload]=useState(0);
  const [stale,setStale]=useState(false);
  const [reauth,setReauth]=useState(false);
  const [alert,setAlert]=useState<HeldAlert>();
  const panel=useRef<HTMLElement>(null);
  const pending=useRef(false);
  useEffect(()=>{
    const abort=new AbortController();
    action<Details>({action:'open',id},abort.signal).then(data=>{
      if(abort.signal.aborted)return;
      if(data.report.dataset!=='preview'||data.report.id!==id)throw new Error();
      setDetails(data);
      if(!reload)panel.current?.focus();
    }).catch(e=>{
      if(!abort.signal.aborted&&!denied(e))setError(failed(e,'Report could not be opened.'));
    });
    return ()=>abort.abort();
  },[id,reload,denied]);
  function refresh(){
    setError('');setStale(false);setReauth(false);setDetails(undefined);setAlert(undefined);
    setReload(n=>n+1);
  }
  async function run(work:()=>Promise<void>,saving=false){
    if(pending.current)return;
    pending.current=true;
    lock(true);setError('');setReauth(false);
    try{await work()}
    catch(e){
      if(denied(e))return;
      if(e instanceof ApiError&&e.status===428){
        setReauth(true);
        setError('Sign in again, then return here to retry.');
        return;
      }
      if(saving&&(e instanceof ApiError?e.status===409||e.status>=500:true))setStale(true);
      setError(failed(e,saving?'Save could not be confirmed. Reload the report and check History.':'The request failed. Try again.'));
    }finally{pending.current=false;lock(false)}
  }
  const report=details?.report;
  const hold=draftHold??report?.legal_hold??false;
  function save(review:boolean){
    if(!report||stale)return;
    void run(async()=>{
      const reply=await action<{saved:boolean;revision:number}>({action:review?'review':'save',
        id,revision:report.revision,legalHold:hold,note});
      if(!reply.saved||reply.revision!==report.revision+1)throw new Error();
      setNote('');setDraftHold(undefined);
      saved(review);refresh();
    },true);
  }
  const file=(path:string,filename:string,mime:string)=>void run(async()=>{
    download(await privateFile(path,mime),filename);
  });
  const reviewed=report&&isScamReportReviewed(report);
  return <section ref={panel} tabIndex={-1} aria-label="Report details" className={s.card+' '+css.detail}>
    <div className={s.top}>
      <div>{report&&<><h2>{report.reference}</h2><p className={s.sub}>{stamp(report.created_at)}</p></>}</div>
      <button className="secondary" disabled={busy} onClick={close}>Close</button>
    </div>
    {!details&&!error&&<p role="status">Loading report…</p>}
    {details&&report&&<>
      <div className={s.actions}>
        <span className={s.pill}>{reviewed?'Reviewed':'New'}</span>
        {report.legal_hold&&<span className={s.pill}>Legal hold</span>}
        {report.reviewed_at&&<span className={s.sub}>{stamp(report.reviewed_at)}</span>}
      </div>
      <dl className={css.fields}>
        {[
          ['Contact',report.contact_name],['Contact email',report.contact_email],['Website',report.website],
          ['Telephone',report.reported_phone],['Email',report.reported_email],
          ['Amount reported',report.amount_paid===null?'':currency.format(Number(report.amount_paid))],
          ['Payment method',report.payment_method],
        ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value||'—'}</dd></div>)}
      </dl>
      <p className={s.copy}>{report.description}</p>
      {!!details.evidence.length&&<section aria-label="Submitted evidence" className={css.evidence}>
        {details.evidence.map((image,i)=><div key={image.id}>
          <Evidence id={image.id} number={i+1} denied={denied}/>
          <button className={s.link} disabled={busy} onClick={()=>file('/evidence?id='+encodeURIComponent(image.id),
            report.reference+'-'+(i+1)+'.png','image/png')}><Download size={15}/>Download image {i+1}</button>
        </div>)}
      </section>}
      <div className={s.form}>
        <label>Internal note<textarea className="field" rows={3} maxLength={3000} placeholder="Optional" value={note}
          disabled={busy} onChange={event=>setNote(event.target.value)}/></label>
      </div>
    </>}
    {error&&<div className={s.actions}>
      <p role="alert" className={s.error}>{error}</p>
      {reauth&&<a className={s.link} href="/login?reauth=1" target="_blank" rel="noopener noreferrer">Sign in again ↗</a>}
      {(!details||stale)&&<button className="secondary" onClick={refresh}>{stale?'Reload report':'Retry report'}</button>}
    </div>}
    {details&&report&&<>
      <div className={s.actions}>
        {!reviewed&&<button className="primary" disabled={busy||stale} onClick={()=>save(true)}>Mark as Reviewed</button>}
        <button className={reviewed?'primary':'secondary'} disabled={busy||stale||(!note.trim()&&hold===report.legal_hold)}
          onClick={()=>save(false)}>Save Changes</button>
      </div>
      <History details={details}/>
      <details className={css.fold}>
        <summary>Advanced Options</summary>
        <div className={s.actions}>
          <button className="secondary" disabled={busy} onClick={()=>file('/export?id='+encodeURIComponent(id),
            report.reference+'.zip','application/zip')}><Download size={15}/>Download report</button>
          {owner&&<button className="secondary" disabled={busy} onClick={()=>void run(async()=>{
            const data=await action<HeldAlert>({action:'alert',id});
            if(data.enabled!==false)throw new Error();
            setAlert(data);
          })}>Preview alert</button>}
        </div>
        {owner&&alert&&<section className={css.alert} aria-label="Alert preview">
          <p className="eyebrow">Alert withheld</p><h3>{alert.subject}</h3>
          {!!alert.copies.length&&<p className={s.sub}>Simulation only · {alert.copies.map(c=>(c.copy==='to'?'To ':'Cc ')+c.recipient).join(' · ')}</p>}<p className={s.copy}>{alert.message}</p>
        </section>}
        <label className={css.hold}><input type="checkbox" checked={hold} disabled={busy} onChange={e=>
          setDraftHold(e.target.checked===report.legal_hold?undefined:e.target.checked)}/>Keep this report and evidence</label>
        <p className={s.sub}>Protects these records from retention deletion. Changes are recorded in History.</p>
      </details>
    </>}
  </section>;
}

function Pages({result,change,disabled}:{result:Page;change:(next:number)=>void;disabled:boolean}){
  const [draft,setDraft]=useState<string>();
  const [invalid,setInvalid]=useState(false);
  const {page,total,pageSize}=result;
  const last=getReviewPageCount(total,pageSize);
  const nav=(next:number)=>{setDraft(undefined);setInvalid(false);change(clampReviewPage(next,total,pageSize))};
  return <footer className={css.footer}>
    <span aria-live="polite">{total} matching report{total===1?'':'s'}</span>
    {last>1&&<nav aria-label="Reports pagination">
      <button className="icon" aria-label="First" disabled={disabled||page===1} onClick={()=>nav(1)}><ChevronFirst size={18}/></button>
      <button className="icon" aria-label="Previous" disabled={disabled||page===1} onClick={()=>nav(page-1)}><ChevronLeft size={18}/></button>
      <form onSubmit={e=>{
        e.preventDefault();
        const text=(draft??String(page)).trim();
        const next=Number(text);
        if(!/^\d+$/.test(text)||!Number.isSafeInteger(next)||next<1||next>last)setInvalid(true);
        else nav(next);
      }}>
        <input inputMode="numeric" aria-label="Page number" disabled={disabled} aria-invalid={invalid||undefined}
          value={draft??String(page)} onChange={e=>{setDraft(e.target.value);setInvalid(false)}}/> of {last}
      </form>
      <button className="icon" aria-label="Next" disabled={disabled||page===last} onClick={()=>nav(page+1)}><ChevronRight size={18}/></button>
      <button className="icon" aria-label="Last" disabled={disabled||page===last} onClick={()=>nav(last)}><ChevronLast size={18}/></button>
    </nav>}
    {invalid&&<p className={s.error} role="alert">Enter a whole page number from 1 to {last}.</p>}
  </footer>;
}

export function Register({owner}:{owner:boolean}){
  usePrivateView();
  const [query,setQuery]=useState(initial);
  const [search,setSearch]=useState('');
  const [selected,setSelected]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [restricted,setRestricted]=useState(false);
  const [page,setPage]=useState<{query:Query;data?:Page;error?:string}>();
  const denied=useCallback((error:unknown)=>{
    if(!(error instanceof ApiError)||![401,403].includes(error.status))return false;
    setRestricted(true);
    return true;
  },[]);
  const typing=search.trim()!==query.search;
  useEffect(()=>{
    if(!typing)return;
    const timer=setTimeout(()=>setQuery(q=>({...q,page:1,search:search.trim()})),300);
    return ()=>clearTimeout(timer);
  },[search,typing]);
  useEffect(()=>{
    if(restricted)return;
    const abort=new AbortController();
    action<Page>({action:'list',...query},abort.signal).then(data=>{
      if(abort.signal.aborted)return;
      const next=clampReviewPage(query.page,data.total,data.pageSize);
      if(next!==query.page)setQuery({...query,page:next});
      else setPage({query,data});
    }).catch(e=>{
      if(!abort.signal.aborted&&!denied(e))setPage({query,error:failed(e,'Reports could not be loaded.')});
    });
    return ()=>abort.abort();
  },[denied,query,restricted]);
  if(restricted)return <p role="alert" className={s.error}>Access changed. Sign in again or check your access.</p>;
  const shown=page?.query===query?page:undefined;
  function change(status:string,page=1,term=search){
    setMessage('');setSelected('');setSearch(term);
    setQuery({status,page,search:term.trim()});
  }
  return <>
    <div className={s.bar}>
      <div className={css.segment} role="group" aria-label="Report status">
        {[['','All'],['new','New'],['reviewed','Reviewed']].map(([value,label])=>
          <button className={query.status===value?'primary':'secondary'} key={label} aria-pressed={query.status===value}
            disabled={busy} onClick={()=>change(value)}>{label}</button>)}
      </div>
      <div className={s.tools+' '+css.search}>
        <label><Search size={17}/><input type="search" className="field" aria-label="Search reports"
          placeholder="Search reports" disabled={busy} maxLength={200} value={search} autoComplete="off"
          onChange={e=>{setSearch(e.target.value);setMessage('');setSelected('')}}/></label>
        <button className={s.link} disabled={busy} onClick={()=>change('new',1,'')}>Reset</button>
      </div>
    </div>
    {message&&<p role="status" className={s.ok}>{message}</p>}
    <div className={css.layout} data-open={!!selected}>
      <section aria-label="Report list" className={css.results}>
        {!shown&&<p className={s.sub} role="status">Loading reports…</p>}
        {shown?.error&&<div className={s.actions}>
          <p role="alert" className={s.error}>{shown.error}</p>
          <button className="secondary" onClick={()=>setQuery({...query})}>Retry</button>
        </div>}
        {shown?.data&&<>
          {!shown.data.rows.length?<div className={css.empty}><Search size={25} aria-hidden/><h2>No reports match these filters.</h2>
            {(query.status||query.search)&&<button className={s.link} onClick={()=>change('',1,'')}>View all reports</button>}</div>:
            <div className={s.list}>
              {shown.data.rows.map(row=><button className={css.entry} key={row.id} disabled={busy||typing}
                aria-pressed={row.id===selected} onClick={()=>{setSelected(row.id);setMessage('')}}>
                <span><strong>{row.reference}</strong><small>{stamp(row.created_at)}</small></span>
                <span>{row.contact_name||'—'}<small>{[row.website_host,row.reported_phone,row.reported_email].filter(Boolean).join(' · ')||'—'}</small></span>
                <span className={s.pill}>{isScamReportReviewed(row)?'Reviewed':'New'}</span>
                {row.related_count>0&&<small className={css.related} title="Shared details suggest a possible connection.">
                  {row.related_count} possible match{row.related_count===1?'':'es'}
                </small>}
              </button>)}
            </div>}
          <Pages result={shown.data} disabled={busy||typing} change={page=>change(query.status,page)}/>
        </>}
      </section>
      {selected&&<Report key={selected} id={selected} owner={owner} busy={busy} lock={setBusy} denied={denied}
        close={()=>{setSelected('');setMessage('')}}
        saved={reviewed=>{
          if(reviewed&&query.status==='new')setSelected('');
          setQuery({...query});
          setMessage(reviewed?'Report reviewed.':'Changes saved.');
        }}/>}
    </div>
  </>;
}
