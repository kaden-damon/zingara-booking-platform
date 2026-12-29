import Link from 'next/link';
import {calendarSlot} from '../../lib/calendar-launch';
import {redirect,notFound} from 'next/navigation';
import {requestAccess,signInPath} from '../../lib/auth';
import {canStaff} from '../../lib/staff';
import {RequestError} from '../../lib/access';
import {compDesk} from '../../lib/comp-desk';
import {Desk} from './Desk';
import s from '../desk.module.css';

export default async function Complimentary({searchParams}:{searchParams:Promise<{show?:string;slot?:string}>}){
  const access=await requestAccess();
  if(!access)redirect(await signInPath());
  if(!canStaff(access.user,'bookings:manage'))redirect('/');
  const {show,slot}=await searchParams;
  if(show!==undefined&&(typeof show!=='string'||!/^[1-9]\d*$/.test(show)||!Number.isSafeInteger(Number(show))))notFound();
  let fresh=true;
  try{access.checkFresh()}catch{fresh=false}
  let data;
  try{data=compDesk(access.user,show?Number(show):undefined)}
  catch(error){
    if(error instanceof RequestError&&error.status===409)return <p role="alert">{error.message}</p>;
    if(error instanceof RequestError||error instanceof Error&&'status' in error&&error.status===403)notFound();
    throw error;
  }
  if(slot!==undefined&&(!show||!data.selected||calendarSlot(data.selected)!==slot))
    return <div className={s.wrap}><p role="alert">The show changed. Select it again in the calendar.</p><Link className={s.link} href="/calendar">Show calendar</Link></div>;
  return <Desk key={data.selected?.id} data={data} fresh={fresh}/>;
}
