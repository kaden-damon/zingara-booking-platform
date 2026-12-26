'use client';

import {useEffect,useRef,useState} from 'react';
import {ArrowLeft} from 'lucide-react';
import {venues} from '../../lib/common';
import type {AutomaticStatus} from '../../lib/floor-automatic';
import style from './floor.module.css';

const endpoint='/api/floor/automatic';
const states={disabled:'Off',enabled:'Enabled',manual_paused:'Paused by staff',threshold_paused:'Limit reached'};

export function Automatic({show,busy,lock,back}:{show:number;busy:boolean;lock:(b:boolean)=>void;back:()=>void}){
  const [status,setStatus]=useState<AutomaticStatus>();
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  const retry=useRef<{request:string;key:string}|null>(null);
  const changed=useRef(false);
  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      try{
        const response=await fetch(endpoint+'?show='+show,{cache:'no-store',signal:controller.signal});
        const body=await response.json();
        if(controller.signal.aborted)return;
        if(!response.ok)setError(body.error);
        else {setStatus(body);setError('');}
      }catch{if(!controller.signal.aborted)setError('Could not load automatic placement.');}
    }
    void load();
    return ()=>controller.abort();
  },[refresh,show]);

  async function save(action:string,fields:Record<string,unknown>={}){
    if(busy||!status)return;
    const body={action,show,version:status.version,...fields};
    const request=JSON.stringify(body);
    if(request!==retry.current?.request)retry.current={request,key:crypto.randomUUID()};
    setError('');lock(true);
    try{
      const response=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({...body,key:retry.current.key})});
      const next=await response.json();
      if(!response.ok){
        setError(response.status===401?'reauth':next.error||'Could not save. Refresh and try again.');
        return;
      }
      if(action==='resume'||action==='continue')changed.current=true;
      setStatus(next);
    }catch{setError('Save could not be confirmed. Try again or refresh the status.');}
    finally{lock(false);}
  }
  const {job,defaults}=status??{};
  return <div className={style.detail}>
    <button className={style.back} disabled={busy} onClick={()=>changed.current||job?.processed?window.location.reload():back()}>
      <ArrowLeft size={16}/> Back
    </button>
    <h2>Automatic placement</h2>
    {error==='reauth'?<a className="secondary" href="/login?reauth=1" target="_blank" rel="noopener">Sign in again</a>:
      error&&<p role="alert">{error}</p>}
    {status&&defaults?<div className={style.form} key={status.version}>
      <div className={style.card}>
        <b>{states[status.state]} · {status.percent}% occupied</b>
        <p>{status.guests} of {status.baseline} guests · {status.waiting} waiting</p>
        <p>{status.available} verified tables available · {status.seats} seats</p>
        {status.reminder&&<p role="status">This performance needs a seating review.</p>}
        {status.override&&<p>Box Office approved placement above the limit.</p>}
        {!status.global&&<p>Venue automation is off or needs renewed authorisation.</p>}
        {!status.editable&&<p>Performance unavailable for placement.</p>}
        {status.global&&status.editable&&status.state==='enabled'&&!status.active&&
          <p>Staff access has changed. Disable and enable again to authorise placement.</p>}
      </div>
      {job&&<div className={style.card}><b>Queue · {job.status}</b>
        <p>{job.processed} of {job.total} processed</p>
        <p>{job.assigned} seated · {job.manual} manual · {job.skipped} skipped</p>
        {job.processed<job.total&&status.active&&<button className="secondary" disabled={busy}
          onClick={()=>save('continue')}>{job.status==='failed'?'Retry remaining':'Continue queue'}</button>}
      </div>}
      {status.state==='disabled'?<>
        <p>Seat new confirmed parties at one matching table. Existing assignments and public sales stay unchanged.</p>
        {status.global&&status.editable&&!!status.available&&<button className="primary" disabled={busy}
          onClick={()=>save('enable')}>Enable for this show</button>}
      </>:<>
        {status.state==='enabled'?<button className="primary" disabled={busy} onClick={()=>save('pause')}>Pause placement</button>:
          status.editable&&status.global&&!!status.available&&<form className={style.form} onSubmit={e=>{
            e.preventDefault();
            void save('resume',{reason:new FormData(e.currentTarget).get('reason')});
          }}>
            <p>Resume seats eligible waiting parties and permits placement above the limit until the next control change.</p>
            <label>Reason for override<input name="reason" required maxLength={500} disabled={busy}/></label>
            <button className="primary" disabled={busy}>Resume placement</button>
          </form>}
        <form className={style.form} onSubmit={e=>{
          e.preventDefault();
          void save('threshold',{threshold:Number(new FormData(e.currentTarget).get('threshold'))});
        }}>
          <label>Show limit (%)<input name="threshold" required type="number" defaultValue={status.threshold} min="50" max="100" step="0.01" disabled={busy}/></label>
          <button className="secondary" disabled={busy}>Save limit</button>
        </form>
        <button className="secondary" disabled={busy} onClick={()=>save('disable')}>Disable for this show</button>
      </>}
      {status.canConfigure&&<details><summary>{venues[status.venue]} defaults</summary>
        <form className={style.form} onSubmit={e=>{
          e.preventDefault();
          const data=new FormData(e.currentTarget);
          void save('venue',{enabled:data.get('enabled')==='yes',threshold:Number(data.get('threshold')),
            days:Number(data.get('days')),reason:data.get('reason')});
        }}>
          <label>Venue automation<select name="enabled" defaultValue={defaults.enabled?'yes':'no'} disabled={busy}>
            <option value="no">Off</option><option value="yes">On</option>
          </select></label>
          <label>Default limit (%)<input name="threshold" required type="number" defaultValue={defaults.threshold} min="50" max="100" step="0.01" disabled={busy}/></label>
          <label>Review reminder (days)<input name="days" required type="number" defaultValue={defaults.days} min="1" max="60" disabled={busy}/></label>
          <label>Reason for venue change<input name="reason" required maxLength={500} disabled={busy}/></label>
          <button className="secondary" disabled={busy}>Save venue defaults</button>
        </form>
      </details>}
    </div>:!error&&<p role="status">Checking configuration…</p>}
    <button className="secondary" disabled={busy} onClick={()=>{setStatus(undefined);setError('');setRefresh(r=>r+1);}}>Refresh status</button>
  </div>;
}
