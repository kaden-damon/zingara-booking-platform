import type {dateSignal} from '../availability-signal';
import s from './availability.module.css';

type State=ReturnType<typeof dateSignal>;
export const availabilityLabels:Record<State,string>={
  available:'Available',limited:'Limited','sold-out':'Sold out',unavailable:'Unavailable'
};

export function AvailabilityMark({state}:{state:State}){
  if(state==='unavailable')return null;
  return <svg viewBox="0 0 16 16" width="12" height="12" className={s.mark} data-availability={state} aria-hidden="true">
    <circle cx="8" cy="8" r="6.75" stroke="currentColor" strokeWidth="1.6"
      fill={state==='available'||state==='sold-out'?'currentColor':'none'}/>
    {state==='limited'&&<path d="M8 1.25a6.75 6.75 0 0 0 0 13.5Z" fill="currentColor"/>}
    {state==='sold-out'&&<path d="M4.5 8h7" stroke="var(--white)" strokeWidth="2" strokeLinecap="round"/>}
  </svg>;
}

export function AvailabilityLegend(){
  return <ul aria-label="Show availability" className={s.legend}>
    {(Object.keys(availabilityLabels) as State[]).map(state=>
      <li key={state}>
        {state==='unavailable'?<span aria-hidden="true" className={s.unavailableSample}>12</span>:<AvailabilityMark state={state}/>}
        {availabilityLabels[state]}
      </li>)}
  </ul>;
}
