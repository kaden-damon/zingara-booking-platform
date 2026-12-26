'use client';

import {useEffect,useRef,useState,type Ref} from 'react';
import {ArrowLeft} from 'lucide-react';
import {money,zones,type Zone} from '../../lib/common';
import {mergeSource,type FloorAction,type Plan,type Unit,type Party,type InventorySetting} from '../../lib/floor-model';
import {Manual,MoveZone,ZoneTables,type ChairSelection} from './Manual';
import type {Seat} from '../../lib/floor-model';
import type {FloorReview} from '../../lib/floor-planning';
import {Automatic} from './Automatic';
import style from './floor.module.css';

export type Panel={view:'temporary'|'merge'|'review'|'automatic'|'seats'|'configure'|'zone-tables'|'move-zone';unit?:Unit;party?:Party};

type Props={plan:Plan;panel:Panel;busy:boolean;lock:(b:boolean)=>void;back:()=>void;saved:(next:Plan,id?:number)=>void;
  selection:Ref<ChairSelection>;preview:(s:Seat[])=>void};

function Inventory({unit,busy,submit}:{unit:Unit;busy:boolean;submit:(action:FloorAction)=>Promise<void>}){
  const current=unit.configuration!,{template}=current;
  const [seats,setSeats]=useState(String(unit.capacity));
  const [state,setState]=useState(current.state);
  const [scope,setScope]=useState('show');
  const [confirm,setConfirm]=useState(false);
  const adopt=scope==='adopt'&&!!template;
  const capacity=adopt?template.capacity:Number(seats);
  const status=adopt?current.state==='hidden'||template.state==='hidden'?'hidden':
    current.state==='disabled'?'disabled':template.state:capacity===0&&state==='available'?'disabled':state;
  const publish=scope==='venue',disabled=busy||confirm;
  const changed=unit.capacity!==capacity||current.state!==status||publish&&(template?.capacity!==capacity||template.state!==status);
  const valid=Number.isSafeInteger(capacity)&&(adopt||seats!=='')&&
    (capacity===0||capacity>=current.minimum&&capacity<=current.maximum);
  const common={id:unit.id,confirm:true,snapshot:current.snapshot} as const;
  return <>
    <div><b>Table {unit.code} · {zones[unit.zone]}</b><p>{unit.capacity} chairs · {current.state}</p>
      {current.version>0&&<p>Configuration {current.version}</p>}</div>
    <label>Apply to<select disabled={disabled} value={scope} onChange={e=>setScope(e.target.value)}>
      <option value="show">This performance</option>
      <option value="venue">This performance and venue template</option>
      {template&&<option value="adopt">Use venue template · {template.version}</option>}
    </select></label>
    {adopt?<p>{template.capacity} chairs · {template.state}. Blocked and hidden tables stay unavailable.</p>:<>
      <label>Physical chairs<input type="number" disabled={disabled} value={seats} min="0" max={current.maximum}
        onChange={e=>setSeats(e.target.value)}/></label>
      <p>Use {current.minimum}–{current.maximum} chairs. Zero blocks this table.</p>
      <label>Table state<select disabled={disabled} value={state} onChange={e=>setState(e.target.value as InventorySetting['state'])}>
        <option value="available">Available</option><option value="disabled">Blocked</option>
        <option value="hidden">Hidden from plan</option>
      </select></label>
    </>}
    <p>Public capacity and existing bookings stay unchanged. {publish?'Other performances must adopt this version separately.':''}</p>
    {confirm?<>
      <strong>{capacity} chairs · {status}</strong>
      <button className="primary" disabled={busy} onClick={()=>submit(adopt?
        {action:'adopt',...common,version:template.version}:{action:'configure',...common,publish,capacity,state:status})}>
        Confirm configuration</button>
      <button className="secondary" disabled={busy} onClick={()=>setConfirm(false)}>Change selection</button>
    </>:<button className="primary" disabled={busy||!changed||!valid} onClick={()=>setConfirm(true)}>Review configuration</button>}
  </>;
}

export function Operations({plan,panel,busy,lock,back,saved,selection,preview}:Props){
  const {view,unit}=panel;
  const [error,setError]=useState('');
  const [review,setReview]=useState<FloorReview|null>(null);
  const [members,setMembers]=useState<number[]>([]);
  const [confirm,setConfirm]=useState(false);
  const retry=useRef<{key:string;input:string}|null>(null);
  const parent=unit?.kind==='merged'?unit:undefined;
  const sources=unit?plan.units.filter(t=>t.zone===unit.zone && t.id!==unit.id && mergeSource(t)):[];
  const chosen=sources.filter(t=>members.includes(t.id));
  useEffect(()=>{
    if(view!=='review')return;
    const controller=new AbortController();
    async function load(){
      try{
        const response=await fetch('/api/floor?review=1&show='+plan.show,{cache:'no-store',signal:controller.signal});
        const result=await response.json();
        if(controller.signal.aborted)return;
        if(!response.ok)setError(result.error);
        else if(result.revision!==plan.revision)setError('This floor has changed. Refresh and review it again.');
        else setReview(result);
      }catch{if(!controller.signal.aborted)setError('The seating plan is unavailable. Try again.');}
    }
    void load();
    return ()=>controller.abort();
  },[plan.show,plan.revision,view]);

  async function submit(action:FloorAction,identity?:{editor:string;lockId?:string}){
    if(busy)return;
    lock(true);setError('');
    const input=JSON.stringify(action);
    if(retry.current?.input!==input)retry.current={key:crypto.randomUUID(),input};
    try{
      const response=await fetch('/api/floor',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({...action,show:plan.show,revision:plan.revision,key:retry.current.key,
          editor:identity?.editor,lockId:identity?.lockId})});
      const next=await response.json();
      if(!response.ok){setError(next.error||'Save failed. Review the change and try again.');return;}
      const current:Plan=next;
      const target=action.action==='temporary'?current.units.find(t=>t.code===action.code.trim()):
        action.action==='configure'||action.action==='adopt'?current.units.find(t=>t.id===action.id):
        action.action==='merge'?current.units.find(t=>t.members?.includes(action.members[0])):
        action.action==='unmerge'?current.units.find(t=>t.id===unit?.members?.[0]):undefined;
      saved(current,target?.id);
    }catch{setError('Save could not be confirmed. Retry to check this change.');}
    finally{lock(false);}
  }

  if(view==='automatic')return <Automatic show={plan.show} busy={busy} lock={lock} back={back}/>;
  return <div className={style.detail}>
    <button className={style.back} disabled={busy} onClick={back}><ArrowLeft size={16}/> Back</button>
    <h2>{view==='move-zone'?'Change zone':view==='zone-tables'?panel.party?.tableSet?'Manual table set':'Zone tables':view==='configure'?'Configure table':view==='seats'?'Individual seating':view==='review'?'Seating plan':view==='temporary'?unit?'Edit temporary table':'Add temporary table':parent?'Manage merged table':'Merge tables'}</h2>
    {view==='move-zone'&&panel.party&&<MoveZone plan={plan} party={panel.party} busy={busy} submit={submit}/>}
    {view==='zone-tables'&&panel.party&&<ZoneTables plan={plan} party={panel.party} busy={busy} submit={submit}/>}
    {view==='configure'&&unit?.configuration&&<Inventory unit={unit} busy={busy} submit={submit}/>}
    {view==='seats'&&panel.party&&<Manual plan={plan} party={panel.party} busy={busy} submit={submit} selection={selection} preview={preview}/>}
    {error && <><p role="alert">{error}</p><button className="secondary" disabled={busy} onClick={()=>window.location.reload()}>Refresh floor</button></>}
    {view==='temporary' && <form className={style.form} onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      void submit({action:'temporary',id:unit?.id,zone:(unit?.zone??String(data.get('zone'))) as Zone,
        code:String(data.get('code')),capacity:Number(data.get('seats')),price:data.get('price')?Number(data.get('price')):null,
        disabled:data.get('status')==='disabled',note:String(data.get('note'))});
    }}>
      <label>Zone<select name="zone" defaultValue={unit?.zone} disabled={!!unit||busy}>
        {plan.areas.map(a=><option key={a.zone} value={a.zone}>{zones[a.zone]}</option>)}
      </select></label>
      <label>Table name<input name="code" required maxLength={40} defaultValue={unit?.code} disabled={busy}/></label>
      <div className={style.coords}>
        <label>Seats<input name="seats" type="number" required min={unit?0:1} defaultValue={unit?.capacity} disabled={busy}/></label>
        <label>Availability<select name="status" disabled={busy} defaultValue={unit?.status}>
          <option value="available">Available</option><option value="disabled">Blocked</option>
        </select></label>
      </div>
      <label>Price per guest (R)<input name="price" type="number" min="0.01" step="0.01" disabled={busy}
        placeholder="Use zone price" defaultValue={unit?.price?(unit.price/100).toFixed(2):''}/></label>
      <label>Table notes<textarea name="note" maxLength={500} rows={3} defaultValue={unit?.note} disabled={busy}/></label>
      <p>For this performance only. Existing bookings and public availability stay unchanged.{unit?' Zero seats blocks this table.':''}</p>
      <button className="primary" disabled={busy}>{unit?'Update table':'Create table'}</button>
    </form>}
    {view==='merge' && unit && <>
      <div><b>{zones[unit.zone]} · {unit.code}</b><p>{unit.capacity} chairs{unit.price?' · '+money(unit.price):''}</p></div>
      {!confirm && sources.length>0 && <>
        <label>Add physical tables<select multiple value={members.map(String)} disabled={busy} size={Math.min(7,sources.length+1)}
          onChange={e=>setMembers(Array.from(e.currentTarget.selectedOptions,o=>Number(o.value)))}>
          {sources.map(t=><option key={t.id} value={t.id}>{t.code} · {t.capacity} chairs</option>)}
        </select></label>
        {!!chosen.length && <p>{[unit,...chosen].map(t=>t.code).join(' + ')} · {[unit,...chosen].reduce((n,t)=>n+t.capacity,0)} chairs</p>}
        <button className="primary" disabled={busy||!chosen.length}
          onClick={()=>submit({action:'merge',parent:parent?.id,members:parent?members:[unit.id,...members]})}>
          {parent?'Extend merge':'Confirm merge'}</button>
      </>}
      {parent && (confirm?<>
        <p>Restore the individual tables with their original seats and notes?</p>
        <button className="primary" disabled={busy} onClick={()=>submit({action:'unmerge',parent:parent.id})}>Confirm unmerge</button>
        <button className="secondary" disabled={busy} onClick={()=>setConfirm(false)}>Cancel</button>
      </>:<button className="secondary" disabled={busy} onClick={()=>setConfirm(true)}>Unmerge tables</button>)}
    </>}
    {view==='review' && (!review ? !error && <p role="status">Checking tables…</p> : <>
      <div><h3>Single-table assignments</h3>
        <p>{review.assignments.length} ready · {review.unresolved.length} without a fit</p>
        {review.assignments.map(a=><p key={a.party}>{a.ref} · {a.pax} guests → {a.code}</p>)}
        {review.unresolved.map(p=><p key={p.bookingReference}>{p.bookingReference} · {p.reason}</p>)}
      </div>
      {!!review.assignments.length && <button className="primary" disabled={busy}
        onClick={()=>submit({action:'allocate',snapshot:review.snapshot})}>Approve assignments</button>}
      <div><h3>Capacity by zone</h3><p>Includes all active demand. Adding tables leaves guests unassigned.</p></div>
      {review.zones.map(a=>{
        const capacities=a.proposals.flatMap(p=>p.extra);
        return <div key={a.zone} className={style.card}><b>{zones[a.zone]}</b>
          <p>{a.active} of {a.capacity} seats · {a.guests} guests waiting · {a.shortfall} without a fit</p>
          {a.partial.map(p=><p key={p.ref}>{p.ref} · {p.remaining} still to seat on a partial hold</p>)}
          {!!a.proposals.length && <details><summary>Review {a.waiting} bookings</summary>
            {a.proposals.map(p=><p key={p.ref}>{p.ref} · {p.pax} guests · {p.reason||'Table '+p.existing.join(', ')}</p>)}
            {a.insufficient?<p>Insufficient capacity for current commitments.</p>:!!capacities.length &&
              <button className="secondary" disabled={busy} onClick={()=>submit({action:'capacity',confirm:true,zone:a.zone,snapshot:review.snapshot,capacities})}>
                Create {capacities.length} temporary {capacities.length===1?'table':'tables'} · {capacities.join(' + ')} seats
              </button>}
          </details>}
        </div>;
      })}
    </>)}
  </div>;
}
