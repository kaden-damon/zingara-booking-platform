'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {startVisiblePolling} from '@/lib/visiblePolling';
import type {BookingLockResult} from '../../lib/booking-locks';
import s from './register.module.css';

type Action='acquire'|'heartbeat'|'release'|'reclaim'|'request-takeover'|'accept-takeover'|'decline-takeover'|'force-takeover';
type Identity={ref:string;editor:string;lockId?:string};
const held=(result?:BookingLockResult)=>result?.status==='acquired'||result?.status==='declined';

async function command(action:Action,identity:Identity,expectedLastActivityAt?:number,takeoverId?:string|null){
  const response=await fetch('/api/bookings/locks',{method:'POST',keepalive:action==='release',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({...identity,action,expectedLastActivityAt,takeoverId})});
  const body=await response.json();
  if(!response.ok)throw new Error(body.error||'Editing access could not be confirmed.');
  return body as BookingLockResult;
}

export function useEditorAccess(ref:string){
  const [state,setState]=useState<BookingLockResult>();
  const [warning,warn]=useState('');
  const [pending,wait]=useState(false);
  const [stale,expired]=useState(false);
  const current=useRef<Identity|null>(null);
  const changing=useRef(false);
  const request=useRef<string|null>(null);
  const lock=state?.lock;
  const active=held(state)&&!!lock;
  const dispose=useCallback(()=>{
    const previous=current.current;
    current.current=null;
    changing.current=false;
    const withdrawal=request.current;
    request.current=null;
    if(previous?.lockId)void command('release',previous,undefined,withdrawal??undefined).catch(()=>{/* server expiry is authoritative */});
  },[]);
  useEffect(()=>{
    const onHide=()=>{dispose();setState(undefined);wait(false);};
    window.addEventListener('pagehide',onHide);
    return ()=>{window.removeEventListener('pagehide',onHide);dispose();};
  },[dispose]);
  const run=useCallback(async(action:Action,expected?:number,takeoverId?:string|null)=>{
    if(action==='acquire'&&!current.current)current.current={ref,editor:crypto.randomUUID()};
    const ticket=current.current;
    if(!ticket||changing.current)return;
    changing.current=true;
    if(action!=='heartbeat')wait(true);
    const identity=action==='acquire'?{ref:ticket.ref,editor:ticket.editor}:ticket;
    try{
      const result=await command(action,identity,expected,takeoverId);
      if(ticket!==current.current){
        if(result.lock&&(held(result)||result.lock.requestedByMe))void command('release',{...ticket,lockId:result.lock.id},
          undefined,result.lock.requestedByMe?result.lock.takeoverId:undefined).catch(()=>{});
        return;
      }
      ticket.lockId=result.lock?.id;
      request.current=result.lock?.requestedByMe?result.lock.takeoverId:null;
      setState(result);
      expired(false);
      warn('');
    }catch(error){
      if(ticket!==current.current)return;
      setState(undefined);
      warn(error instanceof Error?error.message:'Check editing access before saving.');
    }finally{
      if(ticket===current.current){changing.current=false;wait(false);}
    }
  },[ref]);
  const id=active?lock?.id:undefined;
  useEffect(()=>{
    if(!id)return;
    return startVisiblePolling(()=>run('heartbeat'),30000,{immediate:false});
  },[id,run]);
  useEffect(()=>{
    if(!lock?.canForce||state?.status!=='blocked')return;
    const timer=setTimeout(()=>expired(true),Math.max(0,lock.expiresAt-Date.now()));
    return ()=>clearTimeout(timer);
  },[state,lock]);

  function begin(){
    dispose();
    setState(undefined);warn('');expired(false);
    void run('acquire');
  }
  function lost(){
    setState(undefined);
    warn('');
  }
  const action=(name:string,op:Action)=><button type="button" className="secondary" disabled={pending}
    onClick={()=>void run(op,op==='reclaim'||op==='force-takeover'?lock?.lastActivityAt:undefined,
      op==='accept-takeover'||op==='decline-takeover'?lock?.takeoverId:undefined)}>{name}</button>;
  const recoverable=state?.status==='recoverable';
  const controls=active?<>{lock.takeoverRequestedByName&&<div className={s.actions}>
    <span role="status">{lock.takeoverRequestedByName} requested editing access.</span>
    {action('Accept','accept-takeover')}{action('Decline','decline-takeover')}
  </div>}</>:<div className={s.actions}>
    <span role="status">{pending?'Checking editing access…':warning||(recoverable?'This booking is open in another session.':
      state?.status==='blocked'&&lock?lock.staffName+' is editing this booking.':
      state?.status==='accepted'?'Editing access was transferred.':'Check editing access before saving.')}</span>
    {!pending&&<>
      {recoverable&&action('Resume / Reclaim','reclaim')}
      {state?.status==='blocked'&&lock&&(lock.requestedByMe?<span>Takeover Pending</span>:action('Request Takeover','request-takeover'))}
      {state?.status==='blocked'&&lock?.canForce&&stale&&action('Force Takeover','force-takeover')}
      {action('Check access','acquire')}
    </>}
  </div>;
  return {begin,dispose,lost,controls,enabled:active&&!pending,identity:()=>current.current};
}
