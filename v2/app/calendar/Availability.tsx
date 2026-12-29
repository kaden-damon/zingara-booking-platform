'use client';

import {useState} from 'react';
import {ListChecks} from 'lucide-react';
import {canBulkChangeShow,maxBulkAvailabilityShows,type ShowAvailabilityAction} from '@/lib/showBulkAvailability';
import {showDate,venues,type Show} from '../../lib/common';
import {EditorAction} from '../settings/editor';
import s from '../desk.module.css';

type Row=Show&{revision:number;changeable:boolean};
type Result={id:string;error?:string;unchanged?:boolean;status?:string};
const eligible=(show:Row)=>show.changeable&&canBulkChangeShow({operationalStatus:show.status,fullShowBuyout:show.buyout});
const availability=(status:string)=>status==='active'?'Open':status==='inactive'?'Closed':status.replaceAll('_',' ');

export function Availability({month,venue,shows}:{month:string;venue:string;shows:Row[]}){
  const [chosen,select]=useState<number[]>([]);
  const [review,setReview]=useState<ShowAvailabilityAction>();
  const [error,warn]=useState('');
  const [busy,setBusy]=useState(false);
  const [results,report]=useState<Result[]>();
  const candidates=shows.filter(eligible);
  const selected=candidates.filter(s=>chosen.includes(s.id));
  if(!candidates.length)return null;
  const reload=()=>{
    const target=new URL(window.location.href);
    target.searchParams.set('month',month);
    target.searchParams.delete('show');
    window.location.assign(target);
  };
  function reset(){
    if(results||error){reload();return}
    select([]);setReview(undefined);
  }
  async function save(){
    if(!review||busy||results||error)return;
    setBusy(true);
    try{
      const body={action:review,month,venue,shows:selected.map(({id,status,revision})=>({id:String(id),status,revision}))};
      const response=await fetch('/api/calendar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      const data=await response.json();
      if(!response.ok||!Array.isArray(data.results))warn(data.error||'Review the latest show statuses before retrying.');
      else report(data.results);
    }catch{warn('Result unknown. Refresh this month before making further changes.')}
    finally{setBusy(false)}
  }
  return <EditorAction title="Public sales" busy={busy} reset={reset} icon={<ListChecks size={15} aria-hidden/>}>
    <div className={s.form}>
      {results?<div role="status"><b>{results.filter(r=>!r.error&&!r.unchanged).length} updated · {results.filter(r=>r.unchanged).length} unchanged · {results.filter(r=>r.error).length} failed</b></div>:
        error?<p role="alert">{error}</p>:review?<p><b>{review==='open'?'Open':'Close'} public sales for {selected.length} selected {selected.length===1?'show':'shows'}?</b></p>:
        <div className={s.bar}>
          <b role="status">{selected.length} selected</b>
          <div className={s.actions}>
            <button type="button" className="secondary" disabled={candidates.length>maxBulkAvailabilityShows}
              onClick={()=>select(candidates.map(s=>s.id))}>Select all visible</button>
            <button type="button" className="secondary" disabled={!chosen.length} onClick={()=>select([])}>Clear</button>
          </div>
        </div>}
      {!results&&!error&&<p className={s.sub}>{review?'Existing bookings, holds and section controls stay in place.':
        'Select up to 100 future shows. Protected shows need individual review.'}</p>}
      <div className={s.actions}>
        {error||results?<button type="button" className="primary" onClick={reload}>Refresh month</button>:review?<>
          <button type="button" className="primary" disabled={busy} onClick={save}>{busy?'Saving…':'Confirm changes'}</button>
          <button type="button" className="secondary" disabled={busy} onClick={()=>setReview(undefined)}>Back</button>
        </>:<>
          <button type="button" className="primary" disabled={!selected.some(s=>s.status==='inactive')} onClick={()=>setReview('open')}>Open selected</button>
          <button type="button" className="secondary" disabled={!selected.some(s=>s.status==='active')} onClick={()=>setReview('close')}>Close selected</button>
        </>}
      </div>
      <div className={s.list}>
        {(review?selected:shows).map(show=>{
          const checked=chosen.includes(show.id);
          const result=results?.find(r=>r.id===String(show.id));
          return <div key={show.id} className={s.row}>
            <label>
              {!review&&<input type="checkbox" checked={checked} disabled={!eligible(show)||!checked&&chosen.length>=maxBulkAvailabilityShows}
                onChange={e=>select(e.target.checked?[...chosen,show.id]:chosen.filter(id=>id!==show.id))}/>}
              <span>{showDate(show.date)} · {show.time}<small>{venues[show.venue]}</small></span>
            </label>
            {result?.error?<p className={s.error}>{result.error}</p>:
              <span className={s.pill}>{show.buyout?'Buyout':availability(result?.status??show.status)}{result?.unchanged?' · Unchanged':''}</span>}
          </div>;
        })}
      </div>
    </div>
  </EditorAction>;
}
