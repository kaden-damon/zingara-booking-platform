import { redirect } from 'next/navigation';
import { requireActor } from '../../lib/auth';
import { shows } from '../../lib/availability';
import { readFloor } from '../../lib/floor-store';
import Studio from './Studio';

export default async function Floor({searchParams}: {searchParams: Promise<{show?:string;booking?:string}>}) {
  const staff = await requireActor();
  if (staff.role !== 'owner') redirect('/');
  const {show,booking} = await searchParams;
  const reference=typeof booking==='string' && /^ZNG-[A-Z0-9]{6}$/.test(booking)?booking:'';
  const choices = shows().filter(s=>!['archived','venue_closure'].includes(s.status));
  const now = new Date().getTime();
  const selected = show ? choices.find(s=>s.id===Number(show)) :
    choices.find(s=>s.status==='active' && Date.parse(s.date+'T'+s.time+':00+02:00')>now) ?? choices.at(-1);
  if (!selected) return <section><h1>Performance unavailable</h1><a href="/floor">See upcoming shows</a></section>;
  return <Studio key={selected.id+reference} reference={reference} shows={choices} staff={staff.id} initial={readFloor(staff,selected.id)}/>;
}
