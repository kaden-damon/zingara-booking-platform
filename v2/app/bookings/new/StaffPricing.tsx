import type {StaffPrice} from '../../../lib/staff-pricing';
import {money,type Zone} from '../../../lib/common';

import {getStaffAvailabilityPresentation} from '@/lib/staffBookingCreationPresentation';

export function saleSection<T extends {zone:Zone;remaining:number;base:number}>(area:T,rates:StaffPrice[],key:string){
  const chosen=rates.find(r=>r.key===key&&r.table?.zone===area.zone)?.table;
  const limit=chosen?Math.min(chosen.capacity,area.remaining):area.remaining;
  const {extraSeatsLabel}=getStaffAvailabilityPresentation({baseRemaining:area.base,operationalRemaining:limit,isCorporate:false});
  const hint=chosen?' · '+chosen.code:extraSeatsLabel?' · '+extraSeatsLabel:'';
  return {...area,limit,hint};
}

export function StaffPricing({choices,zone,guests,value,change}:{choices:StaffPrice[];zone:Zone;guests:number;value:string;change:(key:string)=>void}){
  const options=choices.filter(c=>!c.table||c.table.zone===zone&&c.table.capacity>=guests);
  if(!options.length)return null;
  return <label>Staff pricing<select className="field" value={value} onChange={e=>change(e.target.value)}>
    <option value="">Standard zone pricing</option>
    {options.map(c=><option key={c.key} value={c.key}>{c.table?'Table '+c.table.code:'Friends & Family'} · {money(c.price)} per person</option>)}
  </select></label>;
}
