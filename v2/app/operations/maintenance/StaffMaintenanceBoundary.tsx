'use client';

import {type ReactNode,useEffect,useState} from 'react';
import {usePathname,useSearchParams} from 'next/navigation';
import MaintenanceCountdown from '@/components/MaintenanceCountdown';
import {startVisiblePolling} from '@/lib/visiblePolling';
import type {staffMaintenance} from '../../../lib/maintenance';
import {staffScreen} from '../../../lib/maintenance-screen';
import s from '../../desk.module.css';

type Status=NonNullable<ReturnType<typeof staffMaintenance>>;
export default function StaffMaintenanceBoundary({initial,children}:{initial:Status;children:ReactNode}){
  const path=usePathname(),params=useSearchParams();
  const operational=staffScreen(path,params);
  const [status,setStatus]=useState(initial);
  const [expired,setExpired]=useState(false);
  const current=status.revision>=0&&initial.revision>status.revision?initial:status;
  useEffect(()=>{
    if(!operational||expired)return;
    let active=true,used=false;
    const interacted=()=>{used=true;};
    window.addEventListener('focus',interacted);
    window.addEventListener('keydown',interacted);
    window.addEventListener('pointerdown',interacted);
    const stop=startVisiblePolling(async()=>{
      // Maintain the release's 30 second cadence on an active staff screen.
      // Inactive, unpaused tabs do not need to keep making status requests.
      if(!current.enabled&&!used)return;
      used=false;
      try{
        const response=await fetch('/api/maintenance/staff',{cache:'no-store'});
        if(!active)return;
        if(response.status===401||response.status===403){setExpired(true);return;}
        if(!response.ok)return;
        const next:Status=await response.json();
        if(active){
          if(next.actor!==initial.actor){setExpired(true);return;}
          setStatus(previous=>next.revision<0||next.revision>previous.revision?next:previous);
        }
      }catch{/* Keep the last confirmed status. Staff writes check under the lock. */}
    },30000,{immediate:false});
    return ()=>{
      active=false;stop();
      window.removeEventListener('focus',interacted);
      window.removeEventListener('keydown',interacted);
      window.removeEventListener('pointerdown',interacted);
    };
  },[operational,current.enabled,initial.actor,expired]);
  if(!operational)return children;
  if(expired)return <div className={s.wrap}><a className="primary" href="/login">Sign in again</a></div>;
  if(!current.enabled)return children;
  return <div className={s.wrap}>
    <section className={s.card} aria-labelledby="staff-maintenance-heading">
      <h1 id="staff-maintenance-heading">Scheduled Maintenance</h1>
      <p className={s.copy}>{current.message}</p>
      <MaintenanceCountdown enabledAt={current.enabledAt} staff/>
    </section>
  </div>;
}
