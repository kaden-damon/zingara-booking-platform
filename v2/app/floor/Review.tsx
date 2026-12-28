'use client';

import {useState} from 'react';
import {zones} from '../../lib/common';
import type {FloorAction,Party,Plan} from '../../lib/floor-model';
import type {FloorReview} from '../../lib/floor-planning';
import {useFloorEditor} from './Manual';
import style from './floor.module.css';

type Area=FloorReview['zones'][number];
type Offer=Area['proposals'][number];
type Choice={area:Area;offer:Offer;party:Party};
type Submit=(data:FloorAction,identity?:{editor:string;lockId?:string})=>Promise<void>;
type Props={plan:Plan;review:FloorReview;busy:boolean;submit:Submit;refresh:()=>void;openTables:(zone:Area['zone'])=>void};

function Single({choice,plan,review,busy,submit,back}:Omit<Props,'refresh'|'openTables'>&{choice:Choice;back:()=>void}){
  const {area,offer,party}=choice;
  const editor=useFloorEditor(party.ref);
  const [table,select]=useState(offer.recommended??0);
  const options=offer.choices.map(id=>plan.units.find(t=>t.id===id)).filter(t=>!!t);
  const target=options.find(t=>t.id===table);
  const version=party.contract?.version??party.tableSet?.version;
  const enabled=!busy&&editor.enabled;
  return <>
    <div><b>{party.name}</b>
      <p>{party.ref} · {zones[area.zone]} · {offer.pax} guests</p>
    </div>
    {editor.controls}
    <label>Available table<select disabled={!enabled} value={table} onChange={e=>select(Number(e.target.value))}>
      <option disabled value={0}>Choose a table</option>
      {options.map((t,i)=><option key={t.id} value={t.id}>
        {t.code} · Fits {t.min}–{t.max}{i===0?' · Best fit':''}{t.kind?' · '+t.kind:''}
      </option>)}
    </select></label>
    {target&&<div className={style.card}>
      <strong>Table {target.code} · {offer.pax} guests</strong>
      {area.proposals.filter(p=>p.ref!==party.ref&&p.recommended===table).map(p=>
        <p key={p.ref}>Also recommended for {p.ref}. Their options will be recalculated.</p>)}
      {party.contract&&<p>The agreement and other zones stay unchanged.</p>}
    </div>}
    <button className="primary" disabled={!target||!enabled||!version} onClick={()=>{
      const identity=editor.identity();
      if(!identity?.lockId||!version||!target)return;
      const selection={reviewedPlan:review.snapshot,party:party.id,version,sources:[],tables:[table]};
      if(party.contract)void submit({...selection,action:'zone-tables',zone:area.zone},identity);
      else void submit({...selection,action:'table-set'},identity);
    }}>Assign table</button>
    <button className="secondary" disabled={busy} onClick={back}>Back to review</button>
  </>;
}

export function Review({plan,review,busy,submit,refresh,openTables}:Props){
  const [choice,choose]=useState<Choice>();
  const [adding,confirm]=useState<Area>();
  if(choice)return <Single {...{choice,plan,review,busy,submit}} back={()=>choose(undefined)}/>;
  if(adding){
    const capacities=adding.proposals.flatMap(p=>p.extra);
    return <>
      <div><b className="zone-key" data-zone={adding.zone}>{zones[adding.zone]} · {adding.extra} seats</b>
        {adding.suggested.map(t=><p key={t.capacity}>{t.count} × {t.capacity}-seat temporary table{t.count===1?'':'s'}</p>)}
        <p>{adding.unused} unused seats · Public availability stays unchanged.</p>
      </div>
      <div className={style.card}>
        {adding.proposals.filter(p=>p.extra.length).map(p=><p key={p.ref}>{p.ref} · {p.pax} guests → {p.extra[0]} seats</p>)}
        <p>No booking will be assigned automatically.</p>
      </div>
      <button className="primary" disabled={busy}
        onClick={()=>submit({action:'capacity',confirm:true,zone:adding.zone,snapshot:review.snapshot,capacities})}>
        Confirm temporary tables
      </button>
      <button className="secondary" disabled={busy} onClick={()=>confirm(undefined)}>Back to review</button>
    </>;
  }
  return <>
    <div><h3>{review.waiting} bookings · {review.guests} guests to seat</h3>
      <p>Includes active demand and partial holds.</p>
    </div>
    <button className="secondary" disabled={busy} onClick={refresh}>Refresh seating plan</button>
    <div><h3>Single-table assignments</h3>
      <p>{review.assignments.length} ready · {review.unresolved.length} without a fit</p>
      {review.assignments.map(a=><p key={a.party}>{a.ref} · {a.pax} guests → {a.code}</p>)}
      {review.unresolved.map(p=><p key={p.bookingReference}>{p.bookingReference} · {p.reason}</p>)}
    </div>
    {!!review.assignments.length&&<button className="primary" disabled={busy}
      onClick={()=>submit({action:'allocate',snapshot:review.snapshot})}>Approve assignments</button>}
    <h3>Capacity by zone</h3>
    {review.zones.map(area=><div key={area.zone} className={style.card}>
      <b className="zone-key" data-zone={area.zone}>{zones[area.zone]}</b>
      <p>{area.active} of {area.capacity} seats · {area.guests} waiting · {area.shortfall} without a fit</p>
      <p>{area.available} assignable seats · {area.reserved} reserved</p>
      {!!area.unconfigured&&<p>Tables with seats not set · {area.unconfigured}</p>}
      {area.insufficient&&<p>Insufficient capacity for current commitments.</p>}
      {area.partial.map(p=><p key={p.ref}>{p.ref} · {p.remaining} still to seat on a partial hold</p>)}
      {!!area.proposals.length&&<details>
        <summary>Review {area.waiting} booking{area.waiting===1?'':'s'}</summary>
        {area.proposals.map(offer=>{
          const p=plan.parties.find(p=>p.id===offer.party);
          return <div className={style.row} key={offer.ref}>
            <span>
              <b>{offer.ref} · {offer.pax} guests</b>
              <small>{!offer.recommended&&offer.choices.length?'Suitable tables are proposed for other bookings.':
                offer.reason||'Recommended · Table '+offer.existing.join(', ')}</small>
              {p&&!!offer.choices.length?<button className="secondary" disabled={busy}
                aria-label={'Review tables for '+p.ref+' · '+zones[area.zone]} onClick={()=>choose({area,offer,party:p})}>
                {offer.choices.length} suitable {offer.choices.length===1?'table':'tables'}
              </button>:offer.party===null&&<small>Review booking before assignment</small>}
            </span>
          </div>;
        })}
        {!area.insufficient&&!!area.suggested.length&&<button className="secondary" disabled={busy} onClick={()=>confirm(area)}>
          Review temporary tables · {area.extra} seats
        </button>}
      </details>}
      {(area.shortfall>0||area.unconfigured>0)&&<button className="secondary" disabled={busy}
        onClick={()=>openTables(area.zone)}>Manage {zones[area.zone]} tables</button>}
    </div>)}
  </>;
}
