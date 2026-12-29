'use client';

import {ShowEditor} from './ShowEditor';
import {CalendarPlus,CalendarClock,ReceiptText} from 'lucide-react';
import {DateField} from '../picker';
import {Series} from './Series';
import {useState} from 'react';
import {money,venues,zones,type Show,type Venue,type Zone} from '../../lib/common';
import type {configuration} from '../../lib/calendar-configuration';
import s from '../desk.module.css';
import c from './calendar.module.css';
import w from '../bookings/workspace.module.css';

type Current=Show & {revision:number};
type Props={action:'create';venues:Venue[]}|{action:'schedule'|'pricing';show:Current;configuration:ReturnType<typeof configuration>};

export function PerformanceForm(props:Props){
  const {action}=props;
  const [review,setReview]=useState<{body:object;lines:string[]}|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [series,toggleSeries]=useState(false);
  const show=props.action==='create'?null:props.show;
  const prices=props.action==='pricing'?props.configuration.prices:null;
  const dates=props.action==='create'||props.configuration.editableSchedule;
  const title=action==='create'?'Add show':action==='schedule'?dates?'Schedule and status':'Change status':'Prices and payment policy';
  function prepare(form:FormData,holder?:{editor:string;id:string}){
    setError('');
    const identity={action,request:crypto.randomUUID(),...(show?{show:show.id,revision:show.revision,...holder}:{venue:String(form.get('venue'))})};
    if(prices){
      const enabled=form.get('enabled')==='yes';
      const paymentPolicy=form.get('paymentPolicy')??prices.paymentPolicy;
      const zonePrices=Object.fromEntries(Object.keys(zones).filter(z=>form.get(z)).map(z=>[z,Number(form.get(z))]));
      if(enabled&&!Object.keys(zonePrices).length){setError('Enter at least one custom price.');return;}
      const lines=[enabled?'Custom pricing':'Venue pricing',paymentPolicy==='standard'?'Standard deposit':'Full payment only',
        ...Object.entries(zonePrices).map(([z,price])=>zones[z as Zone]+' · '+money(Math.round(price*100)))];
      setReview({body:{...identity,enabled,paymentPolicy,zonePrices},lines});
    }else{
      const date=String(form.get('date')??show?.date),time=String(form.get('time')??show?.time),status=String(form.get('status')??'inactive');
      setReview({body:{...identity,date,time,status},lines:[venues[show?.venue??String(form.get('venue')) as Venue],
        date+' · '+time,status.replaceAll('_',' ')]});
    }
  }
  async function commit(){
    if(!review||busy)return;
    setBusy(true);setError('');
    try{
      const response=await fetch('/api/calendar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(review.body)});
      const result=await response.json();
      if(!response.ok){setError(result.error||'Refresh and review the show.');setBusy(false);return;}
      const target=new URL(window.location.href);
      target.searchParams.set('show',String(result.show));
      target.searchParams.set('month',result.date.slice(0,7));
      target.searchParams.delete('status');
      if(!show)target.searchParams.delete('venue');
      window.location.assign(target);
    }catch{setError('Save could not be confirmed. Retry or refresh.');setBusy(false);}
  }
  const Icon=action==='create'?CalendarPlus:action==='schedule'?CalendarClock:ReceiptText;
  return <ShowEditor show={show} title={title} busy={busy} icon={<Icon size={15} aria-hidden/>}
    reset={()=>{setReview(null);setError('');toggleSeries(false)}}>
    {holder=><>
    {props.action==='create'&&!review&&<div className={s.actions}>
      <button type="button" className="secondary" aria-pressed={!series} disabled={busy} onClick={()=>toggleSeries(false)}>Single show</button>
      <button type="button" className="secondary" aria-pressed={series} disabled={busy} onClick={()=>toggleSeries(true)}>Recurring shows</button>
    </div>}
    {series&&props.action==='create'?<Series choices={props.venues} busy={busy} setBusy={setBusy}/>:<>
    {props.action==='schedule'&&props.configuration.details&&<details>
      <summary>{props.configuration.details.title}</summary>
      {[props.configuration.details.tagline,props.configuration.details.address,props.configuration.details.description]
        .map((value,i)=>value?<p key={i} className={s.sub}>{value}</p>:null)}
    </details>}
    <div hidden={!!review}>
      <form className={w.fields+' '+c.configure} onSubmit={e=>{e.preventDefault();prepare(new FormData(e.currentTarget),holder);}}>
        {props.action==='create' && <label>Show venue<select name="venue" className="field">
          {props.venues.map(v=><option key={v} value={v}>{venues[v]}</option>)}
        </select></label>}
        {props.action!=='pricing'?<>
          {dates?<><label>Show date<DateField name="date" required type="date" className="field" defaultValue={show?.date}/></label>
          <label>Local time<input name="time" required type="time" className="field" defaultValue={show?.time}/></label></>:
            <p className={s.sub}>{show?.date} · {show?.time} · Schedule locked</p>}
          {show?<label>Show status<select name="status" className="field" defaultValue={show.status}>
            <option value="active">Open</option><option value="inactive">Closed to public</option>
            <option value="sold_out">Sold out</option><option value="blackout">Blackout</option>
            <option value="special_event">Special event</option>
            <option value="venue_closure" disabled={props.action!=='create'&&!props.configuration.canCloseVenue}>Venue closed</option>
          </select></label>:<p className={s.sub}>New shows start inactive.</p>}
          {show&&<p className={s.sub}>Blackout blocks public sales only. A venue closure also stops internal bookings.</p>}
        </>:<>
          <label>Pricing<select name="enabled" className="field" defaultValue={prices?.enabled?'yes':'no'}>
            <option value="no">Venue prices</option><option value="yes">Custom prices</option>
          </select></label>
          {(Object.keys(zones) as Zone[]).map(zone=><label key={zone}><span className="zone-key" data-zone={zone}>{zones[zone]} (R)</span>
            <input name={zone} className="field" type="number" min="0.01" max={1000000} step="0.01"
              placeholder={money(props.configuration.defaults[zone])} defaultValue={prices?.zonePrices[zone]}/>
          </label>)}
          <label>Payment policy<select name="paymentPolicy" className="field" defaultValue={prices?.paymentPolicy}
            disabled={!props.configuration.editablePolicy}>
            <option value="standard">Standard deposit</option><option value="full-payment-only">Full payment only</option>
          </select></label>
          <p className={s.sub}>Blank prices use venue rates. Existing agreements and checkout holds retain their prices.</p>
        </>}
        <button className="secondary">Review changes</button>
      </form>
    </div>
    {review && <div className={s.form}>
      {review.lines.map(line=><p key={line}>{line}</p>)}
      <div className={s.actions}><button className="primary" disabled={busy} onClick={commit}>{busy?'Saving…':'Save show'}</button>
        <button className="secondary" disabled={busy} onClick={()=>{setError('');setReview(null);}}>Back to edit</button></div>
    </div>}
    {error && <p className={s.error} role="alert">{error}</p>}
    </>}
    </>}
  </ShowEditor>;
}
