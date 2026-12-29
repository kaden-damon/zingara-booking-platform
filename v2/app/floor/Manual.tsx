'use client';
import {useEffect,useEffectEvent,useImperativeHandle,useRef,useState,type PointerEvent,type Ref} from 'react';
import {Grip} from 'lucide-react';
import {closestChair} from '../../lib/floor-geometry';
import {useEditorAccess} from '../bookings/editor-access';
import {chairProblem,eligibleChairTable,contractSetProblem,fitsContractZone,eligibleSetTable,tableSetProblem,type Seat,type Party,type Plan,type FloorAction} from '../../lib/floor-model';
import {money,zones,type Zone} from '../../lib/common';
import type {ZoneChoices} from '../../lib/floor-zone';
import style from './floor.module.css';

type Props={plan:Plan;party:Party;busy:boolean;
  submit:(action:FloorAction,identity?:{editor:string;lockId?:string})=>Promise<void>};
export type ChairSelection={pick:(table:number,slot:number)=>void};

export function useFloorEditor(reference:string){
  const editor=useEditorAccess(reference);
  const acquire=useEffectEvent(editor.begin);
  useEffect(()=>{
    const frame=requestAnimationFrame(()=>acquire());
    return ()=>cancelAnimationFrame(frame);
  },[]);
  return editor;
}

export function MoveZone(props:Props){
  const editor=useFloorEditor(props.party.ref);
  const parts=props.party.contract?.zones;
  const [fromZone,setZone]=useState(parts?.[0]?.zone);
  const source=parts?.find(z=>z.zone===fromZone);
  return <>
    {parts&&parts.length>1&&<label>Move guests from<select disabled={props.busy} value={fromZone}
      onChange={e=>setZone(e.target.value as Zone)}>
      {parts.map(z=><option key={z.zone} value={z.zone}>{zones[z.zone]} · {z.guests} guests</option>)}
    </select></label>}
    <ZoneReview key={fromZone} {...props} editor={editor} fromZone={fromZone}
      party={source?{...props.party,guests:source.guests,zone:source.zone}:props.party}/>
  </>;
}

function ZoneReview({plan,party,busy,submit,editor,fromZone}:Props&{editor:ReturnType<typeof useFloorEditor>;fromZone?:Zone}){
  const identity=editor.enabled?editor.identity():undefined,lease=identity?.lockId;
  const [review,show]=useState<{lease:string;data?:ZoneChoices;error?:string}>();
  const [target,select]=useState(0);
  const [tables,chooseTables]=useState<number[]>([]);
  const [checking,checkSet]=useState<number[]>();
  const [quoted,quoteSet]=useState<{lease:string;data?:ZoneChoices;error?:string}>();
  const [adjust,adjustPrice]=useState(false);
  const [confirm,ask]=useState(false);
  const current=lease&&review?.lease===lease?review:undefined;
  const data=current?.data;
  const group=target<0?data?.groups[-target-1]:undefined;
  const available=group?plan.units.filter(t=>group.ids.includes(t.id)):[];
  const problem=group&&tableSetProblem(available,{...party,zone:group.zone},tables);
  const reviewed=lease&&group&&quoted?.lease===lease?quoted:undefined;
  const selected=group?reviewed?.data?.targets[0]:data?.targets.find(t=>t.id===target);
  const choice=adjust&&selected?.financial?selected.financial:selected;
  const nonce=identity?.editor;
  const initialLease=review?.lease;
  useEffect(()=>{
    if(!lease||!nonce||(!checking&&initialLease===lease))return;
    const controller=new AbortController();
    async function load(lockId:string){
      const tables=initialLease===lockId?checking:undefined;
      const update=tables?quoteSet:show;
      try{
        const response=await fetch('/api/floor/zone',{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({editor:nonce,lockId,show:plan.show,party:party.id,revision:plan.revision,tables,fromZone}),signal:controller.signal});
        const result=await response.json();
        if(controller.signal.aborted)return;
        if(!tables){select(0);chooseTables([]);checkSet(undefined);quoteSet(undefined);adjustPrice(false);ask(false);}
        update(response.ok?{lease:lockId,data:result}:{lease:lockId,error:result.error||'Review the current booking.'});
      }catch{if(!controller.signal.aborted)update({lease:lockId,error:'Reopen to check available tables.'});}
    }
    void load(lease);
    return ()=>controller.abort();
  },[lease,nonce,party.id,plan.revision,plan.show,checking,initialLease,fromZone]);
  return <>
    <div><b>{party.name}</b><p>{party.ref} · {zones[party.zone as Zone]} · {party.guests} guests</p></div>
    {editor.controls}
    {current?.error&&<p role="alert">{current.error}</p>}
    {editor.enabled&&!current&&<p role="status">Checking available tables…</p>}
    {data&&(data.targets.length||data.groups.length?<><label>New table<select value={target} disabled={!editor.enabled||busy||confirm||!!checking}
      onChange={e=>{select(Number(e.target.value));chooseTables([]);adjustPrice(false)}}>
      <option value={0} disabled>Choose another zone</option>
      {data.targets.map(t=><option value={t.id} key={t.id}>{zones[t.zone]} · Table {t.code}</option>)}
      {data.groups.map((group,i)=><option value={-i-1} key={group.zone}>{zones[group.zone]} · Multiple tables</option>)}
    </select></label>
    {group&&!checking&&<>
      <label>Destination tables<select multiple disabled={busy||!editor.enabled} value={tables.map(String)}
        size={Math.min(8,available.length+1)} onChange={e=>chooseTables(Array.from(e.target.selectedOptions,t=>Number(t.value)))}>
        {available.map(t=><option value={t.id} key={t.id}>{t.code} · Fits {t.min}–{t.max}</option>)}
      </select></label>
      {tables.length<2?<p>Choose at least two tables.</p>:problem&&<p>{problem}</p>}
      <button className="secondary" disabled={!editor.enabled||busy||tables.length<2||!!problem}
        onClick={()=>checkSet(tables)}>Check selected tables</button>
    </>}
    {group&&checking&&!confirm&&<>
      {!reviewed&&<p role="status">Checking available tables…</p>}
      {reviewed?.error&&<p role="alert">{reviewed.error}</p>}
      {selected&&<strong className="zone-key" data-zone={group.zone}>{zones[group.zone]} · {selected.code}</strong>}
      <button className="secondary" disabled={busy} onClick={()=>{
        checkSet(undefined);quoteSet(undefined);adjustPrice(false);
      }}>Back to selection</button>
    </>}
    {selected&&choice&&<>
      <div className={style.card}>
        {fromZone&&<p>{data.paidGuests} Paid · {party.guests-data.paidGuests} COMP</p>}
        {data.paidGuests>0&&<>
          <p>Agreed price · {money(reviewed?.data?.agreed??data.agreed)} per {fromZone?'paying ':''}guest</p>
          <p>New section · {money(selected.price)} per {fromZone?'paying ':''}guest</p>
        </>}
        {selected.financial?<label>Financial decision<select value={adjust?'adjust':'retain'} disabled={!editor.enabled||busy||confirm}
          onChange={e=>adjustPrice(e.target.value==='adjust')}>
          <option value="retain">{selected.difference>0?'Comp upgrade':'Retain agreed price'}</option>
          <option value="adjust">{selected.difference>0?'Charge upgrade':'Reduce price'} · {money(Math.abs(selected.difference))}</option>
        </select></label>:<strong>{selected.difference>0?'Comp upgrade · '+money(selected.difference):selected.difference<0?
          'Retain agreed price · '+money(-selected.difference)+' difference':'Same price'}</strong>}
      </div>
      {confirm||data.direct?<><div className={style.card} style={{whiteSpace:'pre-line'}}>{choice.confirmation}</div>
        <button disabled={busy||!editor.enabled} className="primary" onClick={()=>{
          if(lease&&identity)void submit({action:'move-zone',party:party.id,target:selected.id,tables:selected.tables,fromZone,decision:choice.decision,
            snapshot:choice.snapshot,confirm:true},identity);
        }}>{data.direct?'Save move':'Confirm move'}</button>
        {!data.direct&&<button disabled={busy} className="secondary" onClick={()=>ask(false)}>Cancel move</button>}
      </>:<button className="primary" disabled={busy||!editor.enabled} onClick={()=>ask(true)}>Review move</button>}
    </>}</>:<p>No suitable tables in other zones.</p>)}
  </>;
}

export function ZoneTables({plan,party,busy,submit}:Props){
  const editor=useFloorEditor(party.ref);
  const manual=party.tableSet;
  const agreement=manual?{zones:[{zone:party.zone as Zone,guests:party.guests,tables:manual.sources}],
    version:manual.version}:party.contract!;
  const [zone,changeZone]=useState(agreement.zones[0].zone);
  const current=agreement.zones.find(a=>a.zone===zone)!;
  const [tables,select]=useState(current.tables);
  const [confirm,review]=useState<'zone-tables'|'release-zone'|null>(null);
  const enabled=editor.enabled&&!busy;
  const available=plan.units.filter(t=>manual?eligibleSetTable(t,party):fitsContractZone(t,party,current));
  const selected=available.filter(t=>tables.includes(t.id));
  const problem=manual?tableSetProblem(plan.units,party,tables,plan.canApproveMinimum):
    contractSetProblem(plan.units,party,current,tables,plan.canApproveMinimum);
  const exception=!problem&&plan.canApproveMinimum&&selected.reduce((n,t)=>n+t.min,0)>current.guests;
  const changed=tables.length!==current.tables.length||tables.some(t=>!current.tables.includes(t));
  const release=confirm==='release-zone';
  const codes=(ids:number[])=>available.filter(t=>ids.includes(t.id)).map(t=>t.code).join(', ');
  return <>
    <div><b>{party.name}</b><p>{party.ref} · {party.guests} guests</p></div>
    {editor.controls}
    {manual?<strong className="zone-key" data-zone={zone}>{zones[zone]}</strong>:<label>Allocated zone<select value={zone} disabled={!enabled||!!confirm} onChange={e=>{
      const match=agreement.zones.find(a=>a.zone===e.target.value)!;
      changeZone(match.zone);select(match.tables);
    }}>
      {agreement.zones.map(a=><option key={a.zone} value={a.zone}>{zones[a.zone]} · {a.guests} guests</option>)}
    </select></label>}
    {!!current.tables.length&&<p>Current tables · {codes(current.tables)}</p>}
    {!confirm&&!!available.length&&<label>{manual?'Booking tables':'Zone tables'}<select multiple disabled={!enabled} value={tables.map(String)} size={Math.min(8,available.length+1)}
      onChange={e=>select(Array.from(e.target.selectedOptions,v=>Number(v.value)))}>
      {available.map(t=><option key={t.id} value={t.id}>{t.code} · Fits {t.min}–{t.max}</option>)}
    </select></label>}
    {release?<strong>Release all {zones[zone]} tables for this booking?</strong>:<>
      <div><strong>{selected.reduce((n,t)=>n+t.max,0)} seats for {current.guests} guests</strong>
        {!!tables.length&&<p>Selected · {codes(tables)}</p>}</div>
      {exception&&changed&&<p role="status">Below normal occupancy. Saving records your approval for these tables.</p>}
      {!available.length?<p>No available operational tables in this section.</p>:problem&&<p>{problem}</p>}
    </>}
    <p>{manual?'The booking price stays unchanged.':'The agreement and other zones stay unchanged.'}</p>
    {confirm?<>
      <button className="primary" disabled={!enabled} onClick={()=>{
        const identity=editor.identity();
        if(!identity?.lockId)return;
        const selection={party:party.id,version:agreement.version,sources:current.tables,tables:release?[]:tables};
        if(manual)void submit({...selection,action:release?'release-set':'table-set'},identity);
        else void submit({...selection,action:confirm,zone},identity);
      }}>{manual?release?'Confirm release':'Save table set':release?'Confirm zone release':'Save zone tables'}</button>
      <button className="secondary" disabled={busy} onClick={()=>review(null)}>Back to selection</button>
    </>:<>
      <button className="primary" disabled={!enabled||!!problem||!changed} onClick={()=>review('zone-tables')}>{manual?'Review table set':'Review zone tables'}</button>
      {current.tables.length>(manual?1:0)&&<button className="secondary" disabled={!enabled}
        onClick={()=>review('release-zone')}>{manual?'Release all tables':'Release zone tables'}</button>}
    </>}
  </>;
}

export function Manual({plan,party,busy,submit,selection,preview}:Props&{selection:Ref<ChairSelection>;preview:(s:Seat[])=>void}){
  const saved=party.seating!;
  const editor=useFloorEditor(party.ref);
  const [{past,seats,next},change]=useState<{past:Seat[][];seats:Seat[];next:Seat[][]}>({past:[],seats:saved.seats,next:[]});
  const [guest,selectGuest]=useState(1);
  const [table,selectTable]=useState(0);
  const [slot,selectSlot]=useState('');
  const [confirm,setConfirm]=useState(false);
  const [note,setNote]=useState<string|null>(null);
  const [warning,warn]=useState('');
  const drag=useRef<number|null>(null);
  const [hint,setHint]=useState('');
  const units=plan.units.filter(t=>eligibleChairTable(t,party));
  const target=units.find(t=>t.id===table);
  const issue=chairProblem(plan.units,party,seats);
  const changed=JSON.stringify(seats)!==JSON.stringify(saved.seats)||!!party.source&&seats.length>0;
  const enabled=editor.enabled&&!busy&&note===null;
  const occupied=(n:number)=>seats.some(s=>s.table===table&&s.slot===n&&s.guest!==guest);
  const canPlace=target&&Number.isSafeInteger(+slot)&&+slot>0&&+slot<=target.capacity&&!occupied(+slot);
  const code=(id:number)=>units.find(t=>t.id===id)?.code;
  const label=(n:number)=>'Guest '+n+(party.names?.[n]?' · '+party.names[n]:'');
  const selected=saved.seats.find(s=>s.guest===guest);
  const savedNote=party.chairNotes?.[guest]??'';
  useEffect(()=>preview(seats),[preview,seats]);
  useImperativeHandle(selection,()=>({pick(id,n){
    if(!enabled||confirm)return;
    selectTable(id);selectSlot(String(n));
    warn(seats.some(s=>s.table===id&&s.slot===n&&s.guest!==guest)?'Choose a free chair.':'');
  }}));
  function apply(list:Seat[]){
    change({past:[...past,seats].slice(-100),seats:list.sort((a,b)=>a.guest-b.guest),next:[]});
    selectSlot('');
    warn('');
    setConfirm(false);
  }
  function place(destination=table,chair=+slot){
    if(!enabled||!units.some(t=>t.id===destination&&chair>0&&chair<=t.capacity))return;
    if(seats.some(s=>s.table===destination&&s.slot===chair&&s.guest!==guest)){
      warn('Choose a free chair.');return;
    }
    const list=[...seats.filter(s=>s.guest!==guest),{guest,table:destination,slot:chair}];
    selectTable(destination);
    apply(list);
    const unseated=Array.from({length:party.guests},(_,i)=>i+1).find(n=>!list.some(s=>s.guest===n));
    if(unseated)selectGuest(unseated);
  }
  function locate(e:PointerEvent){
    const map=document.getElementById('floor-studio-map');
    if(!(map instanceof SVGSVGElement))return;
    const transform=map.getScreenCTM();
    if(!transform)return;
    const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(transform.inverse());
    return closestChair(units,point.x,point.y);
  }
  function cancel(){drag.current=null;setHint('');}
  return <>
    <div><b>{party.name}</b><p>{party.ref} · {zones[party.zone as Zone]}</p></div>
    {editor.controls}
    {saved.sources.length>0&&<p>Current tables · {saved.sources.map(code).join(', ')}</p>}
    {party.source!==undefined&&<p>Saving replaces the whole-table assignment with your selection.</p>}
    <strong>{seats.length} of {party.guests} guests seated</strong>
    {note!==null&&selected?<div className={style.form}>
      <label>Seat note · {label(guest)}
        <textarea value={note} rows={4} maxLength={1000} disabled={busy} onChange={e=>setNote(e.target.value)}/></label>
      <p>Staff only. This note follows the guest until their seat is released.</p>
      <button className="primary" disabled={!editor.enabled||busy||note.trim()===savedNote} onClick={()=>{
        const identity=editor.identity();
        if(identity?.lockId)void submit({action:'seat-note',party:party.id,version:saved.version,...selected,note},identity);
      }}>Save seat note</button>
      <button className="secondary" disabled={busy} onClick={()=>setNote(null)}>Cancel note</button>
    </div>:!confirm&&<>
      <label>Guest<select disabled={!enabled} value={guest} onChange={e=>{selectGuest(+e.target.value);selectSlot('');warn('');}}>
        {Array.from({length:party.guests},(_,i)=>{
          const current=seats.find(s=>s.guest===i+1);
          return <option key={i+1} value={i+1}>{label(i+1)}{current?' · '+code(current.table)+' / '+current.slot:''}</option>;
        })}
      </select></label>
      {selected&&!changed&&<button className="secondary" disabled={!enabled} onClick={()=>setNote(savedNote)}>
        {savedNote?'Edit seat note':'Add seat note'}</button>}
      <div className={style.grip} onPointerDown={e=>{
        if(!enabled||!e.isPrimary||e.button!==0)return;
        e.currentTarget.setPointerCapture(e.pointerId);drag.current=e.pointerId;warn('');
      }} onPointerMove={e=>{
        if(drag.current!==e.pointerId)return;
        const current=locate(e);
        setHint(current?'Table '+code(current.table)+' · Chair '+current.slot:'');
      }} onPointerUp={e=>{
        if(drag.current!==e.pointerId)return;
        const current=locate(e);cancel();
        if(!current){warn('Drop onto an available chair in the booked zone.');return;}
        place(current.table,current.slot);
      }} onPointerCancel={cancel} onLostPointerCapture={cancel}>
        <Grip size={16}/><span>{hint||'Drag guest '+guest+' to a chair'}</span>
      </div>
      <p>Or pick a chair on the map or below.</p>
      {warning&&<p role="alert">{warning}</p>}
      <label>Destination table<select value={table} disabled={!enabled} onChange={e=>{selectTable(+e.target.value);selectSlot('');warn('');}}>
        <option value="0" disabled>Choose a table</option>
        {units.map(t=><option key={t.id} value={t.id}>{t.code} · {t.capacity} chairs · Min {t.min}</option>)}
      </select></label>
      {target&&(target.capacity<=100?<label>Chair<select value={slot} disabled={!enabled} onChange={e=>{selectSlot(e.target.value);warn('');}}>
        <option value="" disabled>Choose a chair</option>
        {Array.from({length:target.capacity},(_,i)=><option key={i+1} value={i+1} disabled={occupied(i+1)}>
          {i+1}{occupied(i+1)?' · Taken':''}</option>)}
      </select></label>:<label>Chair<input type="number" min="1" max={target.capacity} value={slot}
        disabled={!enabled} onChange={e=>selectSlot(e.target.value)}/></label>)}
      <button className="secondary" disabled={!enabled||!canPlace} onClick={()=>place()}>Place guest</button>
      <div className={style.coords}>
        <button className="secondary" disabled={!enabled||!past.length}
          onClick={()=>change({past:past.slice(0,-1),seats:past.at(-1)!,next:[seats,...next]})}>Undo</button>
        <button className="secondary" disabled={!enabled||!next.length}
          onClick={()=>change({past:[...past,seats],seats:next[0],next:next.slice(1)})}>Redo</button>
      </div>
    </>}
    {seats.map(s=><div key={s.guest} className={style.row}>
      <span>{label(s.guest)} · Table {code(s.table)} · Chair {s.slot}
        {party.chairNotes?.[s.guest]&&<small>{party.chairNotes[s.guest]}</small>}</span>
      {!confirm&&<button type="button" className={style.back} disabled={!enabled}
        aria-label={'Remove guest '+s.guest} onClick={()=>apply(seats.filter(v=>v!==s))}>Remove</button>}
    </div>)}
    {issue&&<p role="alert">{issue}</p>}
    {saved.seats.some(s=>party.chairNotes?.[s.guest]&&!seats.some(t=>t.guest===s.guest))&&
      <p>Releasing a guest clears their seat note.</p>}
    {seats.length>0&&seats.length<party.guests&&<p>Selected tables will be held for this booking. {party.guests-seats.length} still to seat.</p>}
    {confirm?<>
      {!seats.length&&<p>Release every table held for this booking?</p>}
      <button className="primary" disabled={!enabled||!!issue||!changed} onClick={()=>{
        const identity=editor.identity();
        if(identity?.lockId)void submit({action:'seats',party:party.id,...saved,seats},identity);
      }}>{seats.length?'Save seating':'Confirm release'}</button>
      <button className="secondary" disabled={busy} onClick={()=>setConfirm(false)}>Back to selection</button>
    </>:<>
      {seats.length>0&&<button className="secondary" disabled={!enabled} onClick={()=>apply([])}>Clear selection</button>}
      <button className="primary" disabled={!enabled||!changed||!!issue} onClick={()=>setConfirm(true)}>
        {seats.length?'Review seating':'Release all tables'}</button>
    </>}
  </>;
}
