'use client';

import {TicketPlus} from 'lucide-react';
import {Surface} from '../settings/surface';
import {ModuleTrigger} from '../settings/module';
import {Editor} from '../settings/editor';
import grid from '../settings/settings.module.css';
import {ShowField} from '../picker';
import {StaffAgreement} from '../book/agreement';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useRef,useState,useTransition,type FormEvent} from 'react';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {getComplimentaryInternalValue} from '@/lib/internalComplimentaryBooking';
import {formatGuestAllocationSummary} from '@/lib/bookingGuestAllocations';
import type {CompAllocation} from '../../lib/comp-proof';
import type {CompDesk} from '../../lib/comp-desk';
import {money,showDate,venues,zones} from '../../lib/common';
import s from '../desk.module.css';
import w from '../bookings/workspace.module.css';

const categories={standard:'Standard',media:'Media',tradex:'Tradex'} as const;
type Performance=NonNullable<CompDesk['selected']>;
const count=(rows:CompAllocation[])=>rows.reduce((sum,row)=>sum+row.complimentaryPax,0);
function allocation(zoneId:CompAllocation['zoneId']):CompAllocation{
  return {zoneId,paidPax:0,complimentaryPax:1,complimentaryCategory:'standard'};
}
function AllocationFields({show,rows,change,busy}:{show:Performance;rows:CompAllocation[];change:(value:CompAllocation[])=>void;busy:boolean}){
  const next=show.sections.find(s=>s.remaining>0&&!rows.some(r=>r.zoneId===s.zone));
  function update(i:number,patch:Partial<CompAllocation>){
    change(rows.map((row,index)=>i===index?{...row,...patch}:row));
  }
  return <>
    {rows.map((row,i)=><div className={s.form+' '+w.panel} key={i}>
      <label>Section {i+1}<select className="field" value={row.zoneId} disabled={busy}
        onChange={e=>update(i,{zoneId:e.target.value as CompAllocation['zoneId']})}>
        {show.sections.map(area=><option key={area.zone} value={area.zone}
          disabled={rows.some((r,k)=>k!==i&&r.zoneId===area.zone)}>{zones[area.zone]}</option>)}
      </select></label>
      <div className={s.grid}>
        <label>Guests {i+1}<input type="number" min={1} max={19} className="field" required disabled={busy}
          value={row.complimentaryPax||''} onChange={e=>update(i,{complimentaryPax:Number(e.target.value)})}/></label>
        <label>Category {i+1}<select className="field" value={row.complimentaryCategory} disabled={busy}
          onChange={e=>update(i,{complimentaryCategory:e.target.value as CompAllocation['complimentaryCategory']})}>
          {Object.entries(categories).map(([key,value])=><option key={key} value={key}>{value}</option>)}
        </select></label>
      </div>
      {rows.length>1&&<button type="button" className="secondary" disabled={busy} onClick={()=>change(rows.filter((_,k)=>i!==k))}>Remove section {i+1}</button>}
    </div>)}
    {next&&<button className="secondary" type="button" disabled={busy||count(rows)>=19}
      onClick={()=>change([...rows,allocation(next.zone)])}>Add section</button>}
    <p className={s.sub}>{count(rows)} guests · Assign tables in Floor Studio</p>
  </>;
}

function Approvals({show,guests,previous}:{show:Performance;guests:number;previous?:number}){
  return <>
    {show.restricted&&!show.directSave&&<label>Management approval reason<input className="field" name="restrictedShowApprovalReason" required minLength={3} maxLength={500}/></label>}
    {guests===2&&previous!==2&&show.twoLimit&&(!show.pairOverride?<p role="alert">This show has reached its two-guest limit.</p>:
      !show.directSave&&<label>Two-guest override reason<input className="field" name="twoSeaterOverrideReason" required minLength={3} maxLength={500}/></label>)}
  </>;
}
function blocked(show:Performance,guests:number,previous?:number){
  return guests===2&&previous!==2&&show.twoLimit&&!show.pairOverride;
}

function EditGuests({previous,refCode,show,busy,save}:{previous:number;refCode:string;show:Performance;busy:boolean;save:(data:Record<string,unknown>)=>void}){
  const [guests,setGuests]=useState(previous);
  return <form className={s.tools} onSubmit={e=>{
    e.preventDefault();
    save({...Object.fromEntries(new FormData(e.currentTarget)),guests});
  }}>
    <input type="number" className="field" aria-label={'Guest count for '+refCode} required min={1} max={19} name="guests"
      value={guests||''} onChange={e=>setGuests(Number(e.target.value))}/>
    <Approvals show={show} guests={guests} previous={previous}/>
    <button className="secondary" disabled={busy||blocked(show,guests,previous)}>Update guests</button>
  </form>;
}

function EditAllocation({initial,show,busy,save}:{initial:CompAllocation[];show:Performance;busy:boolean;save:(data:Record<string,unknown>)=>void}){
  const [rows,change]=useState(initial);
  return <details><summary>Edit allocation</summary>
    <form className={s.form} onSubmit={e=>{e.preventDefault();save({...Object.fromEntries(new FormData(e.currentTarget)),allocations:rows,guests:count(rows)})}}>
      <AllocationFields show={show} rows={rows} change={change} busy={busy}/>
      <Approvals show={show} guests={count(rows)} previous={count(initial)}/>
      <button className="secondary" disabled={busy||count(rows)>19||blocked(show,count(rows),count(initial))||JSON.stringify(rows)===JSON.stringify(initial)}>Update allocation</button>
    </form>
  </details>;
}

export function Desk({data,fresh}:{data:CompDesk;fresh:boolean}){
  const router=useRouter();
  const [pending,transition]=useTransition();
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [rows,change]=useState<CompAllocation[]>([]);
  const [cancel,setCancel]=useState('');
  const [size,setSize]=useState(2);
  const requested=rows.length?count(rows):size;
  const retry=useRef({payload:'',request:''});
  const [adding,open]=useState(false);
  const form=useRef<HTMLFormElement>(null);
  const {selected:show,bookings,totals,guests,cashUp}=data;
  const busy=saving||pending;
  async function run(action:string,input:Record<string,unknown>){
    if(!show||busy)return;
    const body={action,show:show.id,...input};
    const payload=JSON.stringify(body);
    if(retry.current.payload!==payload)retry.current={payload,request:crypto.randomUUID()};
    setError('');setMessage('');setSaving(true);
    try{
      const response=await fetch('/api/complimentary',{method:'POST',headers:{'Content-Type':'application/json'},
        body:action==='download'?payload:JSON.stringify({...body,version:show.version,request:retry.current.request})});
      if(!response.ok){
        const data=await response.json();
        setError(data.error||'Reopen this booking before trying again.');
        return;
      }
      if(action==='download'){
        const file=await response.blob();
        const a=document.createElement('a');
        a.href=URL.createObjectURL(file);
        a.download=String(input.ref)+(file.type==='application/zip'?'.zip':'.pdf');
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),30000);
        return;
      }
      const {ref}=await response.json();
      setMessage(ref+(action==='create'?' confirmed.':action==='cancel'?' cancelled.':' updated.'));
      retry.current={payload:'',request:''};
      setCancel('');
      if(action==='create'){form.current?.reset();change([]);open(false)}
      transition(()=>router.refresh());
    }catch{setError('The request could not be confirmed. Retry to check the saved result.')}
    finally{setSaving(false)}
  }
  function create(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    void run('create',{...Object.fromEntries(fields),guests:Number(fields.get('guests')),
      ...(rows.length?{allocations:rows,guests:count(rows),category:rows[0].complimentaryCategory,zone:rows[0].zoneId}:{}),
      consent:fields.has('consent'),ageVersion:ageRestrictionPolicy.version});
  }
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Box Office</p><h1>Complimentary bookings</h1></div>
      <Link href="/bookings" className="secondary">Booking register</Link></div>
    {show&&bookings&&totals?<>

      <form className={s.tools} action="/complimentary" method="get">
        <ShowField className="field" name="show" aria-label="Show" defaultValue={show.id}>
          {data.choices.map(item=><option data-day={item.date} key={item.id} value={item.id}>{showDate(item.date)} · {item.time.slice(0,5)} · {venues[item.venue]}</option>)}
        </ShowField>
        <button className="secondary" disabled={busy}>Open show</button>
      </form>
      <section className={s.tiles} aria-label="Internal cash-up">
        {Object.entries(totals).map(([key,count])=><div className={s.tile} key={key}>
          <span>{categories[key as keyof typeof categories]} · {count}</span>
          <strong>{money(getComplimentaryInternalValue(count)*100)}</strong></div>)}
        <div className={s.tile}><span>Internal cash-up · {guests}</span><strong>{money(cashUp)}</strong></div>
      </section>
      {message&&<p role="status" className={s.ok}>{message}</p>}
      {error&&!adding&&<p role="alert" className={s.error}>{error}</p>}
      {!fresh&&<Link className={s.link} href={'/login?reauth=1&next='+encodeURIComponent('/complimentary?show='+show.id)}>Sign in again to manage bookings</Link>}
      <div className={grid.modules}>
        {(!show.eligible||show.fullOnly||!fresh)?
          <Surface title="New booking" icon={<TicketPlus aria-hidden/>} status={<small>{money(0)}</small>}>
            {!show.eligible||show.fullOnly?'This show is unavailable for new bookings.':'Sign in again to continue.'}
          </Surface>:
          <ModuleTrigger title="New booking" icon={TicketPlus} expanded={adding} onOpen={()=>{setSize(2);setError('');open(true)}}
            summary={<><b>Guest payable {money(0)}</b><span>Choose seating and add guest details</span></>}/>}
      </div>
      {adding&&fresh&&show.eligible&&!show.fullOnly&&<Editor title="New booking" busy={busy} onDismiss={()=>{open(false);change([]);setError('')}}>
        <div className={grid.task}>
          <form className={s.form} onSubmit={create} ref={form}>
            {rows.length?<><AllocationFields show={show} rows={rows} change={change} busy={busy}/>
              <button type="button" className="secondary" disabled={busy} onClick={()=>change([])}>Use one section</button>
            </>:<>
            <h3>Seating</h3>
            <div className={w.fields}>
              <label>Category<select name="category" className="field" required defaultValue="">
                <option value="" disabled>Choose category</option>
                {Object.entries(categories).map(([key,value])=><option key={key} value={key}>{value}</option>)}
              </select></label>
              <label>Guests<input className="field" name="guests" type="number" required min="1" max="19" value={size||''} onChange={e=>setSize(Number(e.target.value))}/></label>
            </div>
            <label>Section<select name="zone" className="field" required>
              {show.sections.map(area=><option key={area.zone} value={area.zone} disabled={area.remaining<(show.directSave?1:area.min)}>
                {zones[area.zone]} · {area.remaining} available</option>)}
            </select></label>
            {show.sections.filter(a=>a.remaining>0).length>1&&<button type="button" className="secondary" disabled={busy}
              onClick={()=>{
                const values=new FormData(form.current!);
                const category=String(values.get('category')||'standard') as CompAllocation['complimentaryCategory'];
                const area=show.sections.find(a=>a.zone===values.get('zone'))??show.sections.find(a=>a.remaining>0)!;
                const next=show.sections.find(a=>a.zone!==area.zone&&a.remaining>0)!;
                change([{...allocation(area.zone),complimentaryCategory:category,
                  complimentaryPax:Math.max(1,Number(values.get('guests'))-1)},allocation(next.zone)]);
              }}>Split by section</button>}
            </>}
            <h3>Guest details</h3>
            <div className={w.fields}>
              <label>First name<input className="field" name="first" required maxLength={120}/></label>
              <label>Last name<input className="field" name="last" required maxLength={120}/></label>
            </div>
            <div className={w.fields}>
            <label>Email<input type="email" className="field" name="email" maxLength={254}/></label>
            <label>Mobile<input type="tel" className="field" name="phone" maxLength={40}/></label>
            </div>
            <Approvals show={show} guests={requested}/>
            <StaffAgreement age={ageRestrictionPolicy.acknowledgement}/>
            <button className="primary" disabled={busy||blocked(show,requested)||(rows.length?count(rows)>19:!show.sections.some(a=>a.remaining>=(show.directSave?1:a.min)))}>Create complimentary booking</button>
          </form>
          {error&&<p role="alert" className={s.error}>{error}</p>}
        </div>
      </Editor>}
        <section className={w.reservations}><div className={s.bar}><h2>Reservations</h2><span className={s.pill}>{bookings.length}</span></div>
          {!bookings.length&&<p className={s.card}>No internal complimentary bookings for this show.</p>}
          {bookings.map(b=>{
            const identity={ref:b.ref,revision:b.revision};
            return <article key={b.ref+'-'+b.revision} className={s.card}>
              <div className={s.bar}><Link href={'/bookings?selected='+b.ref} className={s.link}>{b.ref}</Link>
                <span className={s.pill}>{b.status.replace('_',' ')}</span></div>
              <div><b>{b.name}</b><p className={s.sub}>{b.allocations?formatGuestAllocationSummary(b.allocations):categories[b.category]+' · '+zones[b.zone]+' · '+b.guests+' guests'}</p></div>
              {fresh&&b.editable&&<>
                {show.fullOnly?null:!b.assigned?b.allocations?
                  <EditAllocation initial={b.allocations} busy={busy} show={show}
                    save={values=>run('amend',{...identity,...values})}/>:
                  <EditGuests previous={b.guests} refCode={b.ref} busy={busy} show={show}
                    save={values=>run('amend',{...identity,...values})}/>:<p className={s.sub}>Release the table in Floor Studio to change guest numbers.</p>}
                <div className={s.actions}>
                  <button className="secondary" disabled={busy} onClick={()=>run('download',identity)}>Tickets</button>
                  {cancel===b.ref?<form className={s.tools} onSubmit={e=>{
                    e.preventDefault();
                    void run('cancel',{...identity,...Object.fromEntries(new FormData(e.currentTarget))});
                  }}>
                    <Approvals show={show} guests={0}/>
                    <button type="button" className="secondary" disabled={busy} onClick={()=>setCancel('')}>Keep booking</button>
                    <button className="primary" disabled={busy}>Confirm cancellation</button></form>:
                    <button className="secondary" disabled={busy} onClick={()=>setCancel(b.ref)}>Cancel booking</button>}
                </div>
              </>}
            </article>;
          })}
        </section>
    </>:<p>No shows available.</p>}
  </div>;
}
