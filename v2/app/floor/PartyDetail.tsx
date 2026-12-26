'use client';
import {useEffect,useRef,useState} from 'react';
import type {PartyDetails} from '../../lib/floor-details';
import type {Party} from '../../lib/floor-model';
import style from './floor.module.css';

export function PartyDetail({show,revision,party}:{show:number;revision:number;party:Party}){
  const pending=useRef<AbortController|null>(null);
  const [detail,setDetail]=useState<PartyDetails|null>(null);
  const [error,setError]=useState('');
  useEffect(()=>()=>pending.current?.abort(),[]);

  async function toggle(open:boolean){
    pending.current?.abort();
    setDetail(null);
    setError('');
    if(!open)return;
    const request=new AbortController();
    pending.current=request;
    const params=new URLSearchParams({show:String(show),revision:String(revision),party:String(party.id),reference:party.ref});
    try{
      const response=await fetch('/api/floor/detail?'+params,{cache:'no-store',signal:request.signal});
      const data=await response.json();
      if(request.signal.aborted)return;
      if(!response.ok){
        setError(data.error||'Booking details are unavailable.');
        return;
      }
      if(data.show!==show||data.revision!==revision||data.party!==party.id||data.reference!==party.ref){
        setError('This selection changed. Review the latest floor.');
        return;
      }
      setDetail(data);
    }catch{
      if(!request.signal.aborted)setError('Unable to load booking details.');
    }
  }
  const empty=detail?.imported?'Unavailable in import':'None recorded';
  return <details className={style.card} onToggle={event=>void toggle(event.currentTarget.open)}>
    <summary>Dietaries &amp; requests</summary>
    {error?<p role="alert">{error}</p>:!detail?<p role="status">Loading booking…</p>:<>
      <p><b>Attending guest</b><br/>{detail.attending||empty}</p>
      <p><b>Booking</b> · {detail.bookingStatus}<br/><b>Payment</b> · {detail.paymentStatus}</p>
      <p><b>Ordered meals</b></p>
      {detail.meals?.length?detail.meals.map(({name,quantity},i)=><p key={i}>{name} × {quantity}</p>):
        <p>{detail.meals===null?'Itemised orders unavailable':'None recorded'}</p>}
      <p style={{whiteSpace:'pre-line'}}><b>Dietary needs and other requests</b><br/>
        {[detail.dietary,detail.requests].filter(Boolean).join('\n')||empty}</p>
      {detail.notes&&<p style={{whiteSpace:'pre-line'}}><b>Operational notes</b><br/>{detail.notes}</p>}
    </>}
    {(error||detail)&&<button type="button" className="secondary" onClick={()=>void toggle(true)}>
      {error?'Try again':'Refresh details'}</button>}
  </details>;
}
