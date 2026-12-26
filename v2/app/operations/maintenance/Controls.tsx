'use client';

import Link from 'next/link';
import {useState} from 'react';
import type {PlatformMaintenanceConfig,PublicMaintenanceScope} from '@/lib/platformMaintenance';
import type {maintenanceDesk} from '../../../lib/maintenance';
import c from '../operations.module.css';
import s from '../../desk.module.css';

type Desk=ReturnType<typeof maintenanceDesk>;
const dateTime=(date:string)=>new Date(date).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'});
function Enabled({item}:{item:PlatformMaintenanceConfig['staff']}){
  return item.enabled&&item.enabledAt?<p className={s.sub}>Enabled by {item.enabledBy} · {dateTime(item.enabledAt)}</p>:null;
}

export default function Controls({initial}:{initial:Desk}){
  const [saved,setSaved]=useState(initial);
  const [draft,setDraft]=useState(initial.config);
  const [busy,setBusy]=useState(false);
  const [review,setReview]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const {page,more,config}=saved;
  const dirty=JSON.stringify(draft)!==JSON.stringify(config);

  function edit(group:keyof PlatformMaintenanceConfig,change:Partial<PlatformMaintenanceConfig['public']>){
    setDraft({...draft,[group]:{...draft[group],...change}});
    setMessage('');setError('');setReview(false);
  }
  async function submit(action:'save'|'status',input:Record<string,unknown>){
    if(busy)return;
    setBusy(true);setError('');setMessage('');
    try{
      const response=await fetch('/api/maintenance',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action,...input})});
      const result=await response.json();
      if(!response.ok){
        setError(response.status===401||response.status===403?'reauth':result.error||'Refresh and review the current settings.');
        return;
      }
      if(action==='save'){
        setSaved({...saved,config:result.config,revision:result.revision});
        setDraft(result.config);setReview(false);
        setMessage('Maintenance saved.');
      }else{
        setSaved({...saved,enquiries:saved.enquiries.map(row=>row.reference===result.reference
          ?{...row,status:result.status,version:result.version}:row)});
        setMessage('Updated '+result.reference+'.');
      }
    }catch{setError('Could not confirm the change. Refresh to check the saved record.');}
    finally{setBusy(false);}
  }
  const confirmations=[];
  if(config.staff.enabled!==draft.staff.enabled)confirmations.push(draft.staff.enabled
    ?'Enable Staff Maintenance? Normal staff will immediately lose access to operational Admin functions.'
    :'Disable Staff Maintenance and restore normal staff operations?');
  if(config.public.enabled!==draft.public.enabled)confirmations.push(draft.public.enabled
    ?'Enable Public Maintenance? Customers will be prevented from completing the selected booking or payment actions.'
    :'Disable Public Maintenance and restore the selected public actions?');
  const disabled=busy||review;
  return <>
    <form className={s.form} onSubmit={event=>{
      event.preventDefault();
      if(!dirty||disabled)return;
      setReview(true);setError('');setMessage('');
    }}>
      <div className={s.grid+' '+c.controls}>
        <section className={s.card}>
          <div className={s.bar}><h2>Public Maintenance</h2><span className={s.pill}>{config.public.enabled?'Active':'Off'}</span></div>
          <label><span className={s.actions}><input type="checkbox" disabled={disabled} checked={draft.public.enabled}
            onChange={e=>edit('public',{enabled:e.target.checked})}/>Enable Public Maintenance</span></label>
          <label>Scope<select className="field" disabled={disabled} value={draft.public.scope}
            onChange={e=>edit('public',{scope:e.target.value as PublicMaintenanceScope})}>
            <option value="bookings">Bookings</option>
            <option value="payments">Payments</option>
            <option value="full">Full Booking Journey</option>
          </select></label>
          <label><span className={s.actions}><input type="checkbox" disabled={disabled} checked={draft.public.enquiryFormEnabled}
            onChange={e=>edit('public',{enquiryFormEnabled:e.target.checked})}/>Booking Enquiry Form</span></label>
          <label>Heading<input className="field" required disabled={disabled} value={draft.public.heading} maxLength={240}
            onChange={e=>edit('public',{heading:e.target.value})}/></label>
          <label>Message<textarea className="field" rows={5} required disabled={disabled} value={draft.public.message} maxLength={4000}
            onChange={e=>edit('public',{message:e.target.value})}/></label>
          <label>Public contact<input type="email" className="field" required disabled={disabled} maxLength={254} value={draft.public.contactEmail}
            onChange={e=>edit('public',{contactEmail:e.target.value})}/></label>
          <Enabled item={config.public}/>
        </section>
        <section className={s.card}>
          <div className={s.bar}><h2>Staff Maintenance</h2><span className={s.pill}>{config.staff.enabled?'Active':'Off'}</span></div>
          <label><span className={s.actions}><input type="checkbox" disabled={disabled} checked={draft.staff.enabled}
            onChange={e=>edit('staff',{enabled:e.target.checked})}/>Enable Staff Maintenance</span></label>
          <label>Message / reason<textarea className="field" required rows={4} disabled={disabled} value={draft.staff.message} maxLength={4000}
            onChange={e=>edit('staff',{message:e.target.value})}/></label>
          <Enabled item={config.staff}/>
          <p className={s.sub}>The owner and Super Admins retain access. Maintenance stays active until disabled.</p>
        </section>
      </div>
      {review?<section className={s.card+' '+c.confirm}>
        <h2>Confirm maintenance changes</h2>
        {confirmations.map(prompt=><p key={prompt}>{prompt}</p>)}
        <p>Public · {draft.public.enabled?draft.public.scope==='full'?'Full Booking Journey':draft.public.scope==='payments'?'Payments':'Bookings':'Off'} · Staff · {draft.staff.enabled?'On':'Off'}</p>
        <div className={s.actions}>
          <button type="button" className="primary" disabled={busy}
            onClick={()=>submit('save',{config:draft,revision:saved.revision,confirmed:true})}>Confirm changes</button>
          <button type="button" className="secondary" disabled={busy} onClick={()=>setReview(false)}>Back</button>
        </div>
      </section>:<div className={s.actions+' '+c.save} data-dirty={dirty}>
        <button className="primary" disabled={busy||!dirty}>Save Maintenance</button>
        {dirty&&<button type="button" className="secondary" disabled={busy}
          onClick={()=>{setDraft(config);setError('');setMessage('');}}>Discard changes</button>}
        <span className={s.sub}>Revision {saved.revision}</span>
      </div>}
    </form>
    {error==='reauth'?<a className={s.link} target="_blank" rel="noopener" href="/login?reauth=1">Sign in again to continue</a>:
      error?<p className={s.error} role="alert">{error}</p>:message?<p className={s.ok} role="status">{message}</p>:null}
    <div className={s.top}>
      <div><h2>Maintenance Booking Enquiries</h2>
        <p className={s.sub}>Operational enquiries only. These are not bookings and do not create payments or tickets.</p></div>
      {!dirty&&!busy&&<button className="secondary" onClick={()=>window.location.reload()}>Refresh</button>}
    </div>
    {!saved.enquiries.length&&<p>No maintenance enquiries.</p>}
    {saved.enquiries.map(({reference,status,version,submitted,details})=><article className={s.card} key={reference}>
      <div className={s.top}>
        <div><h3>{details.fullName} · {reference}</h3><small>{dateTime(submitted)}</small></div>
        <div className={s.form}><label>Status
          <select className="field" disabled={disabled} value={status}
            onChange={e=>submit('status',{reference,version,status:e.target.value})}>
            <option value="new">New</option>
            <option value="contacted">Contacted</option>
            <option value="resolved">Resolved</option>
          </select></label></div>
      </div>
      <div>
        <p>{details.email} · {details.mobile}</p>
        <p>{details.preferredCity} · {details.preferredShowDate||'Date not specified'} · {details.pax} pax</p>
        {details.seatingPreference&&<p>Seating · {details.seatingPreference}</p>}
        {details.notes&&<p className={s.copy}>{details.notes}</p>}
      </div>
    </article>)}
    {!dirty&&!busy&&<div className={s.actions}>
      {page>1&&<Link className="secondary" href={'/operations/maintenance?page='+(page-1)}>Previous</Link>}
      {more&&<Link className="secondary" href={'/operations/maintenance?page='+(page+1)}>Next</Link>}
    </div>}
  </>;
}
