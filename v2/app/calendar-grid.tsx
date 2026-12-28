import type {ReactNode} from 'react';
import {calendarDate,monthDays} from './calendar-days';

// Keep guest Monday-first and staff Sunday-first layouts. The caller owns
// availability, navigation and the actual link or button for each civil day.
const weekdays=['Su','Mo','Tu','We','Th','Fr','Sa'];
export function CalendarGrid({month,monday=false,children}:{
  month:string;monday?:boolean;children:(day:string,index:number)=>ReactNode
}){
  const shift=monday?1:0;
  const offset=(calendarDate(month+'-01').getUTCDay()+7-shift)%7;
  return <>
    {weekdays.map((_,i)=><span key={'heading-'+i} data-weekday="">{weekdays[(i+shift)%7]}</span>)}
    {Array.from({length:offset},(_,i)=><span key={'space-'+i} aria-hidden/>)}
    {monthDays(month).map(children)}
  </>;
}
