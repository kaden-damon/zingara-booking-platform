import {redirect} from 'next/navigation';
import {requireActor} from '../../lib/auth';
import {canStaff,staffVenues} from '../../lib/staff';
import {shows} from '../../lib/availability';
import {canManifest,exclusiveBooking} from '../../lib/manifest-scope';
import {ArrivalRuntime} from './runtime';
import {CheckIn} from './check-in';
import s from '../desk.module.css';
import css from './check-in.module.css';

export const metadata={title:'Arrivals · Zingara'};
export default async function Arrivals({searchParams}:{searchParams:Promise<{show?:string}>}){
  const staff=await requireActor();
  const scope=staffVenues(staff,'tickets:validate');
  if(!scope.length)redirect('/');
  const params=await searchParams;
  const choices=shows().filter(s=>scope.includes(s.venue)&&!['archived','venue_closure'].includes(s.status)
    &&(!s.buyout||exclusiveBooking(s.id)));
  const selected=choices.find(s=>s.id===Number(params.show));
  return <section className={s.wrap+' '+css.wrap}>
    <ArrivalRuntime/>
    <div className={s.top}><div><p className="eyebrow">Performances</p><h1>Arrivals</h1></div>
      {canManifest(staff,'floor')&&<a className={s.link} href="/communications/operations">Operational notices</a>}
    </div>
    {choices.length?<CheckIn manage={canStaff(staff,'bookings:manage')} owner={staff.role==='owner'} floor={canManifest(staff,'floor')}
      shows={choices} initial={selected?.id??0}/>:<div className={s.card}><h2>No performances available</h2></div>}
  </section>;
}
