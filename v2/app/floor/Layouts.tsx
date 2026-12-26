'use client';

import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { Layout, LayoutCommand, LayoutPreview, Plan } from '../../lib/floor-model';
import style from './floor.module.css';

const endpoint='/api/floor/layouts';
async function request<T>(url:string,options:RequestInit):Promise<T>{
  const response=await fetch(url,{cache:'no-store',...options});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||'Layouts are unavailable. Try again.');
  return data;
}

export function Layouts({plan,dirty,disabled,apply}:{plan:Plan;dirty:boolean;disabled:boolean;apply:(preview:LayoutPreview)=>void}){
  const [list,setList]=useState<Layout[]>([]);
  const [selected,setSelected]=useState('reference');
  const [name,setName]=useState('');
  const [preview,setPreview]=useState<LayoutPreview|null>(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  const [refresh,setRefresh]=useState(0);
  const pending=useRef<LayoutCommand|null>(null);
  const active=list.find(l=>l.id===selected);
  const url=endpoint+'?show='+plan.show;

  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    request<Layout[]>(url,{signal}).then(items=>{
      if(signal.aborted)return;
      setList(items);
      setBusy(false);
    }).catch(err=>{if(!signal.aborted){setError(err.message);setBusy(false);}});
    return ()=>controller.abort();
  },[url,refresh]);

  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    const {signal}=controller;
    request<LayoutPreview>(url+'&id='+encodeURIComponent(active.id)+'&revision='+active.revision,{signal}).then(result=>{
      if(signal.aborted)return;
      if(result.revision!==plan.revision)setError('The performance changed. Reopen it to review the latest floor.');
      else setPreview(result);
    }).catch(err=>{if(!signal.aborted)setError(err.message);});
    return ()=>controller.abort();
  },[active,url,plan.revision]);

  const current=preview?.layout.id===active?.id && preview?.layout.revision===active?.revision && preview?.revision===plan.revision ? preview : null;
  const original=active?.id==='reference';
  const different=!!current && current.places.some(p=>{
    const t=plan.units.find(u=>u.id===p.id);
    return !t || t.x!==p.x || t.y!==p.y || t.r!==p.r;
  });
  const typed=name.trim();
  const newName=typed && typed!==active?.name;
  const locked=disabled || busy;

  async function change(action:LayoutCommand['action']){
    if(locked || !active || dirty)return;
    setBusy(true);setError('');setStatus('');
    const source=action==='create'?undefined:{id:active.id,revision:active.revision};
    const next:LayoutCommand={show:plan.show,revision:plan.revision,action,source,name:action==='update'?active.name:typed,key:''};
    const last=pending.current;
    next.key=last && JSON.stringify({...last,key:''})===JSON.stringify(next)?last.key:crypto.randomUUID();
    pending.current=next;
    try{
      const result=await request<Layout>(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(next)});
      pending.current=null;
      setList(items=>[...items.filter(l=>l.id!==result.id),result]);
      setSelected(result.id);setName('');setPreview(null);
      setStatus(result.name+' saved · Version '+result.revision);
    }catch(err){
      setError(err instanceof TypeError?'Save could not be confirmed. Retry or refresh layouts.':(err as Error).message);
    }finally{setBusy(false);}
  }

  return <div className={style.detail}>
    <div className={style.rotate}>
      <h2>Venue layouts</h2>
      <button type="button" className="icon" aria-label="Refresh layouts" disabled={locked}
        onClick={()=>{setBusy(true);setPreview(null);setError('');setStatus('');setRefresh(r=>r+1);}}><RefreshCw size={16}/></button>
    </div>
    {error && <div role="alert" className={style.notice}>{error}</div>}
    {status && <p role="status">{status}</p>}
    {active && <>
      <label>Layout<select value={selected} disabled={locked} onChange={e=>{
        setSelected(e.target.value);setName('');setError('');setStatus('');setPreview(null);
      }}>
        {list.map(l=><option key={l.id} value={l.id}>{l.name}{l.id!=='reference'?' · v'+l.revision:''}</option>)}
      </select></label>
      {current ? <>
        <div className={style.card}>
          <b>{current.places.length} matched tables</b>
          <p>Positions and rotation only. Bookings, notes and capacities stay in place.</p>
          {current.unmatched.length>0 && <details><summary>Unmatched · {current.unmatched.length}</summary>
            <p>{current.unmatched.join(', ')}</p></details>}
          {!different && current.places.length>0 && <p>Matches the saved floor.</p>}
        </div>
        <button className="primary" disabled={locked||!current.places.length||(!different&&!dirty)}
          onClick={()=>apply(current)}>{original?'Restore reference positions':'Apply to this performance'}</button>
      </> : !error && <p role="status">Checking tables…</p>}
      {dirty?<p>Save your floor before creating or updating a layout.</p>:<>
        <label>Layout name<input maxLength={60} value={name} placeholder="New name" disabled={locked}
          onChange={e=>{setName(e.target.value);setError('');setStatus('');}}/></label>
        <button className="secondary" disabled={locked||!newName||!plan.units.length} onClick={()=>change('create')}>Save current floor as new</button>
        <div className={style.coords}>
          <button className="secondary" disabled={locked||!current||!newName} onClick={()=>change('duplicate')}>Duplicate</button>
          {!original && <button className="secondary" disabled={locked||!current||!newName} onClick={()=>change('rename')}>Rename</button>}
        </div>
        {!original && <button className="secondary" disabled={locked||!different||!!typed} onClick={()=>change('update')}>Update from current floor</button>}
      </>}
    </>}
  </div>;
}
