import {redirect} from 'next/navigation';
import {requireActor} from '../../lib/auth';
import {canStaff,staffVenues} from '../../lib/staff';
import {shows} from '../../lib/availability';
import {ArrivalRuntime} from './runtime';
import {CheckIn} from './check-in';
import s from '../desk.module.css';

export const metadata={title:'Arrivals · Zingara'};
export default async function Arrivals({searchParams}:{searchParams:Promise<{show?:string}>}){
  const staff=await requireActor();
  const scope=staffVenues(staff,'tickets:validate');
  if(!scope.length)redirect('/');
  const params=await searchParams;
  const choices=shows().filter(s=>scope.includes(s.venue)&&!s.buyout && !['archived','venue_closure'].includes(s.status));
  const selected=choices.find(s=>s.id===Number(params.show));
  return <section className={s.wrap}>
    <ArrivalRuntime/>
    <div className={s.top}><div><p className="eyebrow">Box Office</p><h1>Arrivals</h1></div></div>
    {choices.length?<CheckIn manage={canStaff(staff,'bookings:manage')} owner={staff.role==='owner'} shows={choices} initial={selected?.id??0}/>:<div className={s.card}><h2>No performances available</h2></div>}
  </section>;
}
