import {redirect,notFound} from 'next/navigation';
import Link from 'next/link';
import {calendarSlot} from '../../../lib/calendar-launch';
import {requestAccess,signInPath} from '../../../lib/auth';
import {staffPrices} from '../../../lib/staff-pricing';
import {corporateShow} from '../../../lib/corporate-desk';
import {canStaff} from '../../../lib/staff';
import {RequestError} from '../../../lib/access';
import {compDesk} from '../../../lib/comp-desk';
import {staffExtraChoices} from '../../../lib/staff-sale-extras';
import {StaffSale} from './StaffSale';
import s from '../../desk.module.css';

export default async function NewBooking({searchParams}:{searchParams:Promise<{show?:string;slot?:string}>}){
  const {show,slot}=await searchParams;
  if(show!==undefined&&(typeof show!=='string'||!/^[1-9]\d*$/.test(show)||!Number.isSafeInteger(Number(show))))notFound();
  const access=await requestAccess();
  if(!access)redirect(await signInPath());
  if(!canStaff(access.user,'bookings:manage'))redirect('/');
  let data;
  try{data=compDesk(access.user,show?Number(show):undefined)}
  catch(error){
    if(error instanceof RequestError&&error.status===409)return <p role="alert">{error.message}</p>;
    if(error instanceof RequestError||error instanceof Error&&'status' in error&&error.status===403)notFound();
    throw error;
  }
  let fresh=true;
  try{access.checkFresh()}catch{fresh=false}
  const {choices,selected}=data;
  if(slot!==undefined&&(!show||!selected||calendarSlot(selected)!==slot))return <div className={s.wrap}>
    <p role="alert">The show changed. Select it again in the calendar.</p><Link className={s.link} href="/calendar">Show calendar</Link></div>;
  const performance=selected&&corporateShow(access.user,selected.id,0,true);
  const rates=performance?.direct?staffPrices(access.user,performance):[];
  const sale=selected&&performance&&{...selected,eligible:performance.direct,
    twoLimit:performance.pairLimit,
    sections:selected.sections.map(a=>{
      const section=performance.sections.find(s=>s.zone===a.zone);
      return {...a,remaining:section?.remaining??0,base:section?.base??0};
    })};

  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Box Office</p><h1>New Standard booking</h1></div>
      {slot?<Link prefetch={false} href={'/calendar?show='+show} className="secondary">Show calendar</Link>:
      <Link prefetch={false} href="/bookings" className="secondary">Booking register</Link>}</div>
    {sale&&performance?<StaffSale key={sale.id} choices={choices} show={sale} restricted={performance.restricted}
      directSave={performance.directSave} canOverride={performance.pairOverride} rates={rates}
      choicesOfExtras={staffExtraChoices(performance)} fresh={fresh} fullOnly={performance.fullOnly}/>:<p>No shows available.</p>}
  </div>;
}
