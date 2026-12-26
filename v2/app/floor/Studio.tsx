'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Check, ChevronRight, Redo2, RotateCcw, RotateCw, Search, Undo2 } from 'lucide-react';
import { money, showDate, venues, zones, type Show, type Zone } from '../../lib/common';
import { mergeSource, assignmentEdit, assignmentProblem, canRelease, different, editOf, placementError, seatFits, type Command, type Edit, type LayoutPreview, type LayoutRef, type Party, type Plan, type Unit } from '../../lib/floor-model';
import { Operations,type Panel } from './Operations';
import { FloorMap } from './FloorMap';
import { PartyDetail } from './PartyDetail';
import { Layouts } from './Layouts';
import style from './floor.module.css';

type Draft = Command & { before: Edit[] };
type Frame = {units:Unit[];layout?:LayoutRef};
type History = {past: Frame[]; now: Frame; next: Frame[]};
const init = (units:Unit[],layout?:LayoutRef):History=>({past:[],now:{units,layout},next:[]});
const lookup = (units:Unit[],id:number)=>units.find(t=>t.id===id)!;

function recover(plan:Plan,draft:Draft) {
  const unsafe=!!assignmentProblem(plan,draft.edits);
  return plan.units.map(t=>{
    const edit = draft.edits.find(e=>e.id===t.id);
    const base = draft.before.find(e=>e.id===t.id);
    if (!base || !edit) return t;
    const moved = edit.x!==base.x || edit.y!==base.y;
    return {...t,x:moved?edit.x:t.x,y:moved?edit.y:t.y,
      r:edit.r!==base.r?edit.r:t.r,note:edit.note!==base.note?edit.note:t.note,
      assignment:!unsafe && edit.assignment!==base.assignment ? edit.assignment : t.assignment};
  });
}

export default function Studio({initial,shows,staff,reference}:{initial:Plan;shows:Show[];staff:string;reference:string}) {
  const router = useRouter();
  const [plan,setPlan] = useState(initial);
  const [history,setHistory] = useState(()=>init(initial.units));
  const linked=reference?initial.parties.find(p=>p.ref===reference):undefined;
  const linkedUnit=linked?initial.units.find(t=>t.locked===linked.id || t.assignment===linked.id):undefined;
  const [selected,setSelected] = useState<number|null>(linkedUnit?.id??null);
  const [booking,setBooking] = useState<number|null>(linked && !linkedUnit ? linked.id:null);
  const [filter,setFilter] = useState('');
  const [scope,setScope] = useState('queue');
  const [tab,setTab] = useState<'queue'|'tables'|'layouts'>(initial.canSeat?'queue':'tables');
  const [panel,setPanel] = useState<Panel|null>(null);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const [conflict,setConflict] = useState<{draft:Draft; latest:Plan}|null>(null);
  const [ready,setReady] = useState(false);
  const [key,setKey] = useState('');
  const marker = 'floor:'+staff+':'+initial.show;
  const lastNote = useRef<number|null>(null);
  const {now,past,next} = history;
  const {units,layout}=now;
  const table = units.find(t=>t.id===selected);
  const party = plan.parties.find(b=>b.id===booking);
  const changes = useMemo(()=>units.filter(t=>different(t,lookup(plan.units,t.id))),[units,plan]);
  const locked = saving || !!conflict || !ready || !!panel;
  const configured=plan.editable && !locked && !changes.length;
  const canMerge=table && mergeSource(table) && units.some(t=>t.id!==table.id && t.zone===table.zone && mergeSource(t));
  const assigned = table && plan.parties.find(b=>b.id===(table.assignment??table.locked));
  const source=assigned?.source!==undefined ? lookup(units,assigned.source) : undefined;
  const staged = new Map(units.filter(t=>t.assignment!==null).map(t=>[t.assignment,t.code]));
  const claims = (p:Party) => staged.has(p.id)?[staged.get(p.id)!]:p.source!==undefined?[]:p.claims??[];
  const waiting=(p:Party)=>(p.eligible || p.source!==undefined) && !staged.has(p.id);
  const queue = plan.parties.filter(waiting);
  const fits = new Set(party && waiting(party) ? units.filter(t=>seatFits(t,party)).map(t=>t.id) : []);
  const alternatives = assigned && table && canRelease(table,assigned) ? units.filter(t=>seatFits(t,assigned)) : [];
  const performance = shows.find(s=>s.id===initial.show)!;
  const matches = (text:string)=>text.toLowerCase().includes(filter.trim().toLowerCase());
  const choices = scope==='queue'?queue:plan.parties.filter(p=>
    scope==='all' || (scope==='claimed'?claims(p).length>0:!claims(p).length && !waiting(p)));
  const buttons = choices.filter(p=>matches([p.name,p.ref,zones[p.zone as Zone],...claims(p)].join(' ')));
  const visible = units.filter(t=>matches([t.code,zones[t.zone],t.note].join(' ')));

  const draft = useMemo<Draft>(()=>({show:plan.show,revision:plan.revision,key,layout,
    edits:changes.map(t=>assignmentEdit(t,lookup(plan.units,t.id))),
    before:changes.map(t=>editOf(lookup(plan.units,t.id)))}),[plan,key,changes,layout]);

  useEffect(()=>{
    // Read the tab-scoped draft only after hydration. Strict Mode can cancel the first mount.
    const frame = requestAnimationFrame(()=>{
      try {
        const cached = sessionStorage.getItem(marker);
        if (cached) {
          const saved = JSON.parse(cached) as Draft;
          if (saved.show!==initial.show || !Array.isArray(saved.edits) || !Array.isArray(saved.before)) throw new Error();
          if (saved.revision!==initial.revision || assignmentProblem(initial,saved.edits)) setConflict({draft:saved,latest:initial});
          else {
            setHistory(init(recover(initial,saved),saved.layout));
            setKey(saved.key);
            setSelected(saved.edits[0]?.id);
          }
        }
      } catch {setError('Could not restore this tab’s draft. Keep the tab open while editing.');}
      setReady(true);
    });
    return ()=>cancelAnimationFrame(frame);
  },[initial,marker]);

  useEffect(()=>{
    if (!ready || conflict) return;
    try {
      if (draft.edits.length) sessionStorage.setItem(marker,JSON.stringify(draft));
      else sessionStorage.removeItem(marker);
    } catch {
      if (draft.edits.length) {
        const frame=requestAnimationFrame(()=>setError('Keep this tab open until your changes are saved.'));
        return ()=>cancelAnimationFrame(frame);
      }
    }
  },[draft,ready,conflict,marker]);

  useEffect(()=>{
    if (!changes.length && !conflict) return;
    const protect = (e:BeforeUnloadEvent)=>e.preventDefault();
    window.addEventListener('beforeunload',protect);
    return ()=>window.removeEventListener('beforeunload',protect);
  },[changes.length,conflict]);

  function choose(value:Unit) {
    setSelected(value.id);
    setBooking(null);
    setError('');
    lastNote.current=null;
  }
  function edit(unit:Unit,typing=false) {
    if (locked) return;
    const old=lookup(units,unit.id);
    if (!different(unit,old)) return;
    const reason=placementError(unit,units);
    if (reason) {setError(reason);return;}
    const group = typing && lastNote.current===unit.id;
    choose(unit);
    lastNote.current=typing?unit.id:null;
    setHistory({past:group?past:[...past,now].slice(-100),now:{units:units.map(t=>unit.id===t.id?unit:t),layout},next:[]});
    setKey(crypto.randomUUID());
  }
  function moveBooking(target?:Unit) {
    if(locked || !table || !assigned || !canRelease(table,assigned))return;
    if(target && !seatFits(target,assigned))return;
    const revised=units.map(t=>t.id===table.id?{...t,assignment:null}:t.id===target?.id?{...t,assignment:assigned.id}:t);
    setHistory({past:[...past,now].slice(-100),now:{units:revised,layout},next:[]});
    setKey(crypto.randomUUID());
    choose(target??table);
  }
  function cancelMove() {
    if(locked || !table || !assigned || !source || source.assignment!==null)return;
    const revised=units.map(t=>t.id===table.id?{...t,assignment:null}:t.id===source.id?{...t,assignment:assigned.id}:t);
    setHistory({past:[...past,now].slice(-100),now:{units:revised,layout},next:[]});
    setKey(crypto.randomUUID());
    choose(source);
  }
  function apply(preview:LayoutPreview) {
    if(locked || preview.revision!==plan.revision)return;
    const places=new Map(preview.places.map(t=>[t.id,t]));
    const revised=units.map(t=>places.has(t.id)?{...t,...places.get(t.id)!}:t);
    for(const t of revised){
      const reason=placementError(t,revised);
      if(reason){setError(reason);return;}
    }
    const {id,revision}=preview.layout;
    const refresh=changes.length && layout?.id===id && layout.revision!==revision;
    if(!refresh && !revised.some((t,i)=>different(t,units[i]))){setError('This floor already uses those positions.');return;}
    setHistory({past:[...past,now].slice(-100),now:{units:revised,layout:{id,revision}},next:[]});
    setKey(crypto.randomUUID());setError('');lastNote.current=null;
  }
  function travel(back:boolean) {
    if (locked) return;
    const target = back ? past.at(-1) : next[0];
    if (!target) return;
    lastNote.current=null;
    setError('');setKey(crypto.randomUUID());
    setHistory({past:back?past.slice(0,-1):[...past,now],now:target,next:back?[now,...next]:next.slice(1)});
  }
  function replace(latest:Plan,local?:Draft) {
    setPlan(latest);
    setHistory(init(local?recover(latest,local):latest.units,local?.layout));
    setConflict(null);setKey(crypto.randomUUID());setError('');
    lastNote.current=null;
  }
  async function save() {
    if (locked || !changes.length) return;
    setSaving(true);setError('');
    const saved=draft;
    try {
      const response=await fetch('/api/floor',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({show:saved.show,revision:saved.revision,key:saved.key,edits:saved.edits,layout:saved.layout})});
      const body=await response.json();
      if (response.ok) {replace(body);return;}
      if (response.status===409) {
        const current=await fetch('/api/floor?show='+plan.show,{cache:'no-store'});
        if (current.ok) {
          const latest:Plan=await current.json();
          if (latest.revision!==plan.revision || assignmentProblem(latest,saved.edits)) {setConflict({draft:saved,latest});return;}
        }
      }
      setError(body.error || 'Save failed. Review your changes and retry.');
    } catch { setError('Save could not be confirmed. Retry to check your changes.'); }
    finally {setSaving(false);}
  }
  function switchShow(id:number) {
    if (!id || id===initial.show) return;
    router.push('/floor?show='+id);
  }
  const status = (t:Unit) => !t.assignment && lookup(plan.units,t.id).assignment ? 'Release pending' : t.assignment || t.locked ? 'Booked' :
    t.status==='available' && !t.max ? 'Review' : t.status[0].toUpperCase()+t.status.slice(1);
  return <section className={style.studio}>
    <header className={style.bar}>
      <h1>Floor Studio</h1>
      <div className={style.pickers}>
        <select aria-label="Venue" disabled={saving||!!panel} value={performance.venue} onChange={e=>{
          const other=shows.filter(s=>s.venue===e.target.value);
          switchShow((other.find(s=>s.date>=performance.date)??other.at(-1))?.id??0);
        }}>
          {Object.entries(venues).filter(([id])=>shows.some(s=>s.venue===id)).map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="Performance" disabled={saving||!!panel} value={performance.id} onChange={e=>switchShow(+e.target.value)}>
          {shows.filter(s=>s.venue===performance.venue).map(s=><option value={s.id} key={s.id}>{showDate(s.date)} · {s.time}{s.buyout?' · Buyout':''}</option>)}
        </select>
      </div>
      <div className={style.actions}>
        <span role="status">{conflict?'Review changes':saving?'Saving…':changes.length?'Unsaved':'Saved'}</span>
        <button className="icon" title="Undo" aria-label="Undo" disabled={!past.length||locked} onClick={()=>travel(true)}><Undo2 size={17}/></button>
        <button className="icon" title="Redo" aria-label="Redo" disabled={!next.length||locked} onClick={()=>travel(false)}><Redo2 size={17}/></button>
        <button className="primary" onClick={save} disabled={!changes.length||locked}><Check size={16}/>{saving?'Saving…':'Save'}</button>
      </div>
    </header>
    {error && <div className={style.notice} role="alert">{error}</div>}
    <div className={style.workspace}>
      <FloorMap units={units.filter(t=>!t.kind)} disabled={locked} selected={selected} fits={fits}
        select={choose} move={edit}/>
      <aside className={style.side}>
        {panel ? <Operations panel={panel} plan={plan} busy={saving} lock={setSaving} back={()=>setPanel(null)}
          saved={(latest,id)=>{replace(latest);setSelected(id??null);setBooking(null);setPanel(null);setFilter('');}}/> : conflict ? <div className={style.detail}>
          <h2>Review changes</h2>
          <p>The floor has changed since you started. Your draft is still here.</p>
          {conflict.draft.edits.map(t=>{
            const fresh=lookup(conflict.latest.units,t.id);
            if (!fresh) return <p key={t.id}>This table has been removed.</p>;
            return <div className={style.card} key={t.id}><b>Table {fresh.code}</b>
              <p>Saved · {fresh.x}, {fresh.y} · {fresh.r}° · {fresh.note||'No note'}</p>
              <p>Draft · {t.x}, {t.y} · {t.r}° · {t.note||'No note'}</p>
              {t.assignment!==fresh.assignment && <p>Review seating before saving. Existing claims stay protected.</p>}
            </div>;
          })}
          {assignmentProblem(conflict.latest,conflict.draft.edits) && <p>Seating changed. Reapply positions and notes only, then select bookings again.</p>}
          <button className="primary" type="button" onClick={()=>replace(conflict.latest,conflict.draft)}>Review my edits on latest</button>
          <button className="secondary" type="button" onClick={()=>replace(conflict.latest)}>Discard my draft</button>
        </div> : table ? <div className={style.detail}>
          <button className={style.back} onClick={()=>setSelected(null)}><ArrowLeft size={16}/> Back to {tab==='queue'?'bookings':tab}</button>
          <div><div className="eyebrow">{zones[table.zone]}</div><h2>Table {table.code}</h2>
            <p>{status(table)} · {table.capacity} chairs {table.max>0 && ' · Fits '+table.min+'–'+table.max}</p></div>
          {table.parent!==null && units.some(t=>t.id===table.parent) && <button className="secondary"
            onClick={()=>choose(lookup(units,table.parent!))}>Open merged table</button>}
          {table.kind==='temporary' && <p>Temporary · {table.price?money(table.price)+' per guest':'Zone price'}</p>}
          {plan.editable && !table.assignment && !table.locked && (table.kind || canMerge) &&
            <button className="secondary" disabled={!configured}
              onClick={()=>setPanel({view:table.kind==='temporary'?'temporary':'merge',unit:table})}>
              {table.kind==='temporary'?'Edit temporary table':table.kind==='merged'?'Manage merged table':'Merge tables'}
            </button>}
          {assigned && <Link className={style.card} prefetch={false} href={'/bookings?selected='+encodeURIComponent(assigned.ref)}><b>{assigned.name} ↗</b><p>{assigned.ref} · {assigned.guests} guests</p></Link>}
          {plan.canSeat && assigned && <PartyDetail key={[plan.show,plan.revision,table.id,assigned.id,assigned.ref].join(':')}
            show={plan.show} revision={plan.revision} party={assigned}/>}
          {canRelease(table,assigned) && <>
            {alternatives.length>0 && <label>Move booking<select disabled={locked} value="" onChange={e=>moveBooking(lookup(alternatives,+e.target.value))}>
              <option value="" disabled>Choose another table</option>
              {alternatives.map(t=><option value={t.id} key={t.id}>Table {t.code} · Fits {t.min}–{t.max}</option>)}
            </select></label>}
            <button className="secondary" disabled={locked} onClick={()=>moveBooking()}>Release table</button>
          </>}
          {table.assignment && !lookup(plan.units,table.id).assignment && (source?
            <button className="secondary" disabled={locked} onClick={cancelMove}>Cancel move from {source.code}</button>:
            <button className="secondary" disabled={locked} onClick={()=>edit({...table,assignment:null})}>Remove pending assignment</button>)}
          {plan.canSeat && !table.assignment && !table.locked && table.max>0 && table.status==='available' &&
            <label>Seat a booking<select value="" onChange={e=>edit({...table,assignment:+e.target.value})} disabled={locked||!queue.some(p=>seatFits(table,p))}>
              <option value="" disabled>{queue.some(p=>seatFits(table,p))?'Select a booking':'No fitting bookings'}</option>
              {queue.filter(p=>seatFits(table,p)).map(p=><option key={p.id} value={p.id}>{p.name} · {p.guests} · {p.ref}</option>)}
            </select></label>}
          {!table.kind && <><div className={style.rotate}>
            <span>Rotation</span>
            <button className="icon" aria-label="Rotate left" disabled={locked} onClick={()=>edit({...table,r:(table.r+345)%360})}><RotateCcw size={17}/></button>
            <label><input key={table.id+':r:'+table.r} type="number" aria-label="Rotation in degrees" min={0} max={359}
              defaultValue={table.r} disabled={locked} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}}
              onBlur={e=>{edit({...table,r:e.currentTarget.valueAsNumber});e.currentTarget.value=String(table.r);}}/>°</label>
            <button className="icon" aria-label="Rotate right" disabled={locked} onClick={()=>edit({...table,r:(table.r+15)%360})}><RotateCw size={17}/></button>
          </div>
          <div className={style.coords}>
            {(['x','y'] as const).map(axis=><label key={axis}>{axis.toUpperCase()} position
              <input type="number" disabled={locked} key={table.id+axis+table[axis]} defaultValue={table[axis]}
                onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}}
                onBlur={e=>{edit({...table,[axis]:e.currentTarget.valueAsNumber});e.currentTarget.value=String(table[axis]);}}/>
            </label>)}
          </div></>}
          <label>Table notes<textarea rows={4} maxLength={table.kind==='temporary'?500:1000} value={table.note} disabled={locked}
            onBlur={()=>{lastNote.current=null;}} onChange={e=>edit({...table,note:e.target.value},true)}/></label>
        </div> : party ? <div className={style.detail}>
          <button className={style.back} onClick={()=>setBooking(null)}><ArrowLeft size={16}/> Bookings</button>
          <div><div className="eyebrow">{party.ref}</div><h2>{party.name}</h2><p>{party.guests} guests · {zones[party.zone as Zone]}</p></div>
          <Link className="secondary" prefetch={false} href={'/bookings?selected='+encodeURIComponent(party.ref)}>Booking details ↗</Link>
          {plan.canSeat && <PartyDetail key={[plan.show,plan.revision,party.id,party.ref].join(':')}
            show={plan.show} revision={plan.revision} party={party}/>}
          {!waiting(party) ? <>
            <strong>{claims(party).length?'Tables · '+claims(party).join(', '):'Review booking before assignment'}</strong>
            {units.filter(t=>t.assignment===party.id || t.locked===party.id).map(t=>
              <button key={t.id} className="secondary" onClick={()=>choose(t)}>Open table {t.code}</button>)}
          </> : <strong>{fits.size?'Choose a table':'No single table fits this booking'}</strong>}
          {units.filter(t=>fits.has(t.id)).sort((a,b)=>a.max-b.max).map(t=>
            <button className="secondary" disabled={locked} key={t.id} onClick={()=>edit({...t,assignment:party.id})}>
              Assign to {t.code} · Fits {t.min}–{t.max}
            </button>)}
        </div> : <>
          <div className={style.tabs}>{(['queue','tables','layouts'] as const).filter(t=>t!=='queue'||plan.canSeat).map(t=><button key={t}
            aria-pressed={tab===t} onClick={()=>{setTab(t);setFilter('');setError('');}}>
            {t==='layouts'?'Layouts':<>{t==='queue'?'To seat':'Tables'} <span>{t==='queue'?queue.length:units.length}</span></>}
          </button>)}</div>
          {tab==='layouts'?<Layouts plan={plan} disabled={locked} dirty={!!changes.length} apply={apply}/>:<>
          <label className={style.search}><Search size={16}/><input aria-label="Search" type="search" value={filter}
            onChange={e=>setFilter(e.target.value)} placeholder={tab==='queue'?'Name, reference or zone':'Table, note or zone'}/></label>
          {tab==='queue' && <div className={style.scope}>
            <select aria-label="Seating status" value={scope} onChange={e=>setScope(e.target.value)}>
              <option value="queue">Waiting for a table</option><option value="claimed">Has tables</option>
              <option value="review">Needs review</option><option value="all">All active bookings</option>
            </select>
          </div>}
          <div className={style.list}>
            {plan.editable && !!plan.areas.length && <>
              {tab==='tables' && <button className={style.row} disabled={!configured}
                onClick={()=>setPanel({view:'temporary'})}><span><b>Add temporary table</b></span><ChevronRight size={15}/></button>}
              {tab==='tables' && plan.canSeat && <button className={style.row} disabled={!configured}
                onClick={()=>setPanel({view:'automatic'})}><span><b>Automatic placement</b></span><ChevronRight size={15}/></button>}
              {plan.canSeat && <button className={style.row} disabled={!configured}
                onClick={()=>setPanel({view:'review'})}><span><b>Review seating plan</b></span><ChevronRight size={15}/></button>}
            </>}
            {tab==='queue' ? buttons.length ? buttons.map(p=>
              <button className={style.row} key={p.id} onClick={()=>setBooking(p.id)}>
                <span><b>{p.name}</b><small>{p.ref} · {zones[p.zone as Zone]??p.zone}</small>
                  {!!claims(p).length && <small>Tables · {claims(p).join(', ')}</small>}</span>
                <span className={style.count}>{p.guests}</span><ChevronRight size={15}/>
              </button>) : <p>{filter||scope!=='queue'?'No matching bookings':'No bookings eligible for single-table seating.'}</p>
              : <>
                {visible.map(t=><button className={style.row} key={t.id} onClick={()=>choose(t)}>
                  <span><b>Table {t.code}</b><small>{zones[t.zone]} · {t.capacity} chairs{t.kind?' · '+t.kind:''}</small></span>
                  <small>{status(t)}</small><ChevronRight size={15}/>
                </button>)}
                {plan.inventory.length>0 && <details><summary>Outside the plan · {plan.inventory.length}</summary>
                  {plan.inventory.filter(t=>matches(t.code+' '+t.zone)).map(t=><p key={t.code}>{t.code} · {zones[t.zone as Zone]??t.zone} · {t.status}</p>)}
                </details>}
              </>}
          </div></>}
        </>}
      </aside>
    </div>
  </section>;
}
