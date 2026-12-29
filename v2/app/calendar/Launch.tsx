import Link from 'next/link';
import {TicketPlus} from 'lucide-react';
import {isCorporateBuyoutShowEligible} from '@/lib/corporateBuyouts';
import {getInternalShowBookingDecision} from '@/lib/internalShowBookingPolicy';
import {canStaff,operationalProfile} from '../../lib/staff';
import {calendarSlot} from '../../lib/calendar-launch';
import {venues,showDate,type Actor,type Show} from '../../lib/common';
import {EditorAction} from '../settings/editor';
import s from '../desk.module.css';

export function Launch({actor,show,fullOnly}:{actor:Actor;show:Show;fullOnly:boolean}){
  if(show.buyout||!canStaff(actor,'bookings:manage',show.venue))return null;
  const rule=getInternalShowBookingDecision({status:show.status});
  const direct=rule.allowed&&(!rule.requiresManagementApproval||canStaff(actor,'bookings:reconcile',show.venue)||
    !!operationalProfile(actor,show.venue));
  const buyout=rule.allowed&&canStaff(actor,'settings:manage',show.venue)&&isCorporateBuyoutShowEligible(show.status,actor.role==='owner');
  if(!direct&&!buyout)return null;
  const query='?'+new URLSearchParams({show:String(show.id),slot:calendarSlot(show)});
  return <EditorAction title="New booking" compact icon={<TicketPlus size={16} aria-hidden/>}>
    <p>{venues[show.venue]} · {showDate(show.date)} · {show.time}</p>
    <div role="group" aria-label="Booking type" className={s.list}>
      {direct&&<Link className={s.row} href={'/bookings/new'+query} prefetch={false}>Standard</Link>}
      {direct&&!fullOnly&&<Link className={s.row} href={'/complimentary'+query} prefetch={false}>Complimentary</Link>}
      {direct&&<Link className={s.row} href={'/corporate'+query} prefetch={false}>Corporate Direct</Link>}
      {buyout&&<Link className={s.row} href={'/corporate'+query+'&mode=buyout'} prefetch={false}>Full Show Buyout</Link>}
    </div>
  </EditorAction>;
}
