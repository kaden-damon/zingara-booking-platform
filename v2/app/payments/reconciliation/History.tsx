'use client';

import {FileUp,Files} from 'lucide-react';
import {Surface} from '../../settings/surface';
import grid from '../../settings/settings.module.css';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useRef,useState,useTransition,useEffect,type FormEvent} from 'react';
import type {ReconciliationDesk} from '../../../lib/reconciliation';
import {money,venues} from '../../../lib/common';
import c from '../finance.module.css';
import s from '../../desk.module.css';

const endpoint='/api/payments/reconciliation';
const labels:Record<string,string>={
  matched:'Matched',duplicate:'Duplicate',conflict:'Conflicting source',unmatched:'Unmatched',
  'amount-mismatch':'Amount mismatch','provider-reversal':'Provider reversal','unmatched-reversal':'Unmatched reversal',
  'identity-required':'Check payment identity','missing-receipt':'Missing receipt',ambiguous:'Ambiguous',
  closed:'Closed booking','late-payment':'Late payment','reversal-review':'Review reversal',
};
const value=(amount:number|null)=>amount===null?'—':money(amount);

export function History({data}:{data:ReconciliationDesk}){
  const {venue,rows,allowed,files,selected}=data;
  const [filter,setFilter]=useState('all');
  const [page,setPage]=useState(1);
  const panel=useRef<HTMLElement>(null);
  const [focus,setFocus]=useState<number>();
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [pending,transition]=useTransition();
  const retry=useRef({payload:'',key:''});
  const router=useRouter();
  const {matched}=data;
  const visible=rows.filter(row=>filter==='all'||(filter==='exceptions'?row.currentResult!=='matched':row.currentResult===filter));
  const pageSize=25;
  const pages=Math.ceil(visible.length/pageSize);
  const current=Math.max(1,Math.min(page,pages));
  const portion=visible.slice((current-1)*pageSize,current*pageSize);
  const active=portion.find(row=>row.id===focus);
  useEffect(()=>{if(focus!==undefined)panel.current?.focus()},[focus]);
  function go(next:number){setPage(next);setFocus(undefined)}
  async function submit(event:FormEvent<HTMLFormElement>,action:'import'|'review'){
    event.preventDefault();
    if(busy||pending)return;
    const form=event.currentTarget;
    const fields=new FormData(form);
    setBusy(true);setError('');setNotice('');
    try{
      let body;
      if(action==='import'){
        const file=fields.get('file');
        if(!(file instanceof File)||!file.size||file.size>65536){setError('Choose a CSV up to 64 KiB.');return}
        const csv=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
        body={action,venue,csv,fictional:fields.has('fictional')};
      }else{
        if(!active)return;
        const record={action,venue,row:active.id,revision:active.reviews[0]?.id??0,
          decision:fields.get('decision'),note:fields.get('note')};
        const payload=JSON.stringify(record);
        if(payload!==retry.current.payload)retry.current={payload,key:crypto.randomUUID()};
        body={...record,request:retry.current.key};
      }
      const source=JSON.stringify(body);
      if(new Blob([source]).size>131072){setError('Use a smaller file.');return}
      const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:source});
      const result=await response.json();
      if(!response.ok){setError(result.error);return}
      form.reset();
      setNotice(action==='import'?(result.replay?'This file was already imported.':'Source file recorded.'):'Finding recorded.');
      retry.current={payload:'',key:''};
      transition(()=>{
        if(result.id!==selected?.id)router.push('/payments/reconciliation?venue='+venue+'&id='+result.id);
        else router.refresh();
      });
    }catch{setError('Check your CSV and connection. Retry to verify the saved result.')}
    finally{setBusy(false)}
  }
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Finance</p><h1>Payment reconciliation</h1></div>
      <div className={s.actions+' '+c.venueTabs}>{allowed.map(location=><Link key={location} className="secondary"
        aria-current={location===venue?'page':undefined} href={'/payments/reconciliation?venue='+location}>{venues[location]}</Link>)}</div>
    </div>
    <div className={grid.modules}>
    <Surface title="PayFast history" icon={<FileUp aria-hidden/>} status={<small>CSV · 64 KiB</small>}>

      <form className={s.form+' '+c.upload} onSubmit={e=>submit(e,'import')}>
        <label>Source file<input className="field" type="file" name="file" accept=".csv,text/csv" required/></label>
        <label><span><input type="checkbox" name="fictional" required/> This file contains fictional transactions only.</span></label>
        <div className={s.actions}><button className="primary" disabled={busy||pending}>Review file</button></div>
      </form>
    </Surface>
    <Surface title="Source files" icon={<Files aria-hidden/>} status={<small>{files.length} files</small>}
      action={<a className={s.link} href={endpoint+'?sample=1&venue='+venue} download>Download fictional CSV</a>}>
      {!selected&&<p>No source files for this venue.</p>}
      Review up to 500 transactions per file. Findings leave bookings and payments unchanged.
    </Surface>
    </div>
    {error&&<p role="alert" className={s.error}>{error}</p>}
    {notice&&<p role="status" className={s.ok}>{notice}</p>}
    {selected?<>

      <form className={s.tools} method="get">
        <input type="hidden" name="venue" value={venue}/>
        <select className="field" aria-label="Import history" name="id" defaultValue={selected.id}>
          {files.map(file=><option key={file.id} value={file.id}>{file.created} UTC · {file.records} rows · {file.digest}</option>)}
        </select>
        <button className="secondary">Open file</button>
      </form>
      <div className={s.tiles}>
        <div className={s.tile}><span>Matched</span><strong>{matched.count} / {selected.records}</strong></div>
        <div className={s.tile}><span>Exceptions</span><strong>{rows.length-matched.count}</strong></div>
        <div className={s.tile}><span>Matched booking value</span><strong>{money(matched.applied)}</strong></div>
        <div className={s.tile}><span>Transaction fees</span><strong>{money(matched.fee)}</strong></div>
      </div>
      <div className={c.reconcile}>
      <section className={s.card}>
        <div className={s.bar}><h2>Source transactions</h2>
          <select className="field" aria-label="Result" value={filter} onChange={e=>{setFilter(e.target.value);go(1)}}>
            <option value="all">All results</option><option value="exceptions">Exceptions</option>
            {[...new Set(rows.map(r=>r.currentResult))].map(key=><option key={key} value={key}>{labels[key]}</option>)}
          </select>
        </div>
        <p className={s.sub}>Imported by {selected.actor} · {selected.ignored} unrelated rows skipped</p>
        <div className={s.tabular+' '+c.table} tabIndex={0} role="region" aria-label="Source transactions">
          <table aria-label="Statement rows"><thead><tr>{['Booking','Event','Result','Gross','Applied','Transaction fee','Processing','Net','Review'].map(title=>
            <th key={title}>{title}</th>)}</tr></thead>
            <tbody>{portion.map(row=><tr key={row.id} data-active={row.id===focus}>
              <td><button className={s.link} aria-label={'Review row '+row.ordinal} aria-expanded={row.id===focus} onClick={()=>setFocus(row.id)}>{row.ref}</button></td>
              <td>{row.event}</td><td data-matched={row.currentResult==='matched'}>{labels[row.currentResult]}</td>
              {[row.gross,row.applied,row.fee,row.processing,row.net].map((n,i)=><td key={i}>{value(n)}</td>)}
              <td>{row.reviews[0]?.decision??'—'}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {pages>1&&<nav className={s.bar} aria-label="Statement pages">
          <button className="secondary" disabled={current===1} onClick={()=>go(current-1)}>Previous</button>
          <span>Page {current} of {pages}</span>
          <button className="secondary" disabled={current===pages} onClick={()=>go(current+1)}>Next</button>
        </nav>}
        {!visible.length&&<p>No transactions match this filter.</p>}
      </section>
      {active&&<aside className={s.card} key={active.id} ref={panel} tabIndex={-1} aria-label="Transaction finding">
        <div className={s.bar}><p className="eyebrow">Transaction {active.ordinal}</p><button type="button" className="secondary" disabled={busy||pending} onClick={()=>setFocus(undefined)}>Close</button></div>
        <h2>{active.ref} · {labels[active.currentResult]}</h2>
        {active.result!==active.currentResult&&<p className={s.sub}>At import · {labels[active.result]}
          {active.related&&active.related!==selected.id&&<> · <Link className={s.link}
            href={'/payments/reconciliation?venue='+venue+'&id='+active.related}>Open related file</Link></>}</p>}
        <p className={s.sub}>{active.date.replace('T',' ')} · {active.candidates} candidate receipts</p>
        <form className={s.form} onSubmit={e=>submit(e,'review')}>
          <label>Finding<select name="decision" className="field">
            <option value="investigate">Needs investigation</option><option value="reviewed">Reviewed</option></select></label>
          <label>Review note<textarea className="field" required name="note" minLength={3} maxLength={500} rows={2}/></label>
          <div className={s.actions}><button className="primary" disabled={busy||pending}>Save finding</button></div>
        </form>
        {active.reviews.map(h=><div key={h.id}><p>{h.note}</p><small className={s.sub}>{h.actor} · {h.created} UTC · {h.decision}</small></div>)}
      </aside>}
      </div>
    </>:null}
  </div>;
}
