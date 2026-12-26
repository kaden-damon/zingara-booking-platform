import {redirect,notFound} from 'next/navigation';
import Link from 'next/link';
import {requestAccess} from '../../../lib/auth';
import {canOverrideTwoSeaterLimit} from '@/lib/twoSeaterOverrideServer';
import {corporateShow} from '../../../lib/corporate-desk';
import {TWO_SEATER_BOOKING_LIMIT} from '@/lib/twoSeaterBookingLimit';
import {canStaff,staffAuthority} from '../../../lib/staff';
import {RequestError} from '../../../lib/access';
import {compDesk} from '../../../lib/comp-desk';
import {normalizeShowCustomPricing} from '@/lib/showSpecificPricing';
import {db} from '../../../lib/db';
import {requiresFullPayment} from '../../../lib/availability';
import {effectivePricingSql} from '../../../lib/calendar-public';
import {staffExtraChoices} from '../../../lib/staff-sale-extras';
import {StaffSale} from './StaffSale';
import s from '../../desk.module.css';

export default async function NewBooking({searchParams}:{searchParams:Promise<{show?:string}>}){
  const {show}=await searchParams;
  if(show!==undefined&&(typeof show!=='string'||!/^[1-9]\d*$/.test(show)||!Number.isSafeInteger(Number(show))))notFound();
  const access=await requestAccess();
  if(!access)redirect('/login?next='+encodeURIComponent('/bookings/new'+(show?'?show='+show:'')));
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
  const performance=selected&&corporateShow(access.user,selected.id);
  const sale=selected&&performance&&{...selected,eligible:performance.direct,
    twoLimit:performance.review.filter(row=>row.guests===2).length>=TWO_SEATER_BOOKING_LIMIT,
    sections:selected.sections.map(a=>({...a,remaining:performance.sections.find(s=>s.zone===a.zone)?.remaining??0}))};
  const source=selected&&db().prepare(`SELECT ${effectivePricingSql()} pricing FROM shows WHERE id=?`).get(selected.id);
  const fullOnly=!!selected&&requiresFullPayment(selected.date,normalizeShowCustomPricing(JSON.parse(String(source?.pricing))));
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Box Office</p><h1>New Standard booking</h1></div>
      <Link prefetch={false} href="/bookings" className="secondary">Booking register</Link></div>
    {sale&&performance?<StaffSale key={sale.id} choices={choices} show={sale} restricted={performance.restricted}
      canOverride={canOverrideTwoSeaterLimit(staffAuthority(access.user)?.role??null)}
      choicesOfExtras={staffExtraChoices(performance)} fresh={fresh} fullOnly={fullOnly}/>:<p>No performances available.</p>}
  </div>;
}
