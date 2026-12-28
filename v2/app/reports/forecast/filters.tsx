'use client';

import {ShowField,DateField} from '../../picker';
import {FilterPanel} from '../../filter-panel';
import {useState,type ReactNode} from 'react';
import type {ForecastFilters,forecast} from '../../../lib/forecast';
import {venues,zones} from '../../../lib/common';
import {weekdayNames} from '@/lib/managementAnalytics';
import {Download} from '../financial/Download';
import r from '../reports.module.css';
import s from '../../desk.module.css';

type Props=Omit<ReturnType<typeof forecast>,'rows'>&{children:ReactNode;activity?:{bookingCreatedFrom:string;bookingCreatedTo:string}};
export function Filters({selected,permitted,options,children,activity}:Props){
  const [draft,setDraft]=useState(selected);
  const path=activity?'/reports/management':'/reports/forecast';
  const [range,setRange]=useState(activity);
  const current=range?.bookingCreatedFrom===activity?.bookingCreatedFrom&&range?.bookingCreatedTo===activity?.bookingCreatedTo&&Object.entries(selected).every(([key,value])=>draft[key as keyof ForecastFilters]===value);
  const period=selected.performanceFrom&&selected.performanceTo?selected.performanceFrom+' – '+selected.performanceTo:
    selected.performanceFrom?'From '+selected.performanceFrom:selected.performanceTo?'Until '+selected.performanceTo:
    selected.scope==='future'?'Current & future':'All matching dates';
  const choices=options.filter(o=>draft.venue==='all'||o.venue===draft.venue);
  function update(name:keyof ForecastFilters,value:string){
    setDraft(previous=>({...previous,[name]:value,...(name==='venue'?{performanceId:''}:{})}));
  }
  const refinements=[draft.seatingZone,draft.bookingType,draft.bookingStatus,draft.paymentStatus,draft.source].filter(value=>value!=='all').length;
  const days=draft.dayOfWeek?draft.dayOfWeek.split(',').map(Number):[];
  function select(name:keyof ForecastFilters,label:string,values:Record<string,string>){
    return <label>{label}<select name={name} className="field" value={draft[name]} onChange={e=>update(name,e.target.value)}>
      {Object.entries(values).map(([key,value])=><option key={key} value={key}>{value}</option>)}
    </select></label>;
  }
  return <>
    <FilterPanel label="Report filters" summary={period}>
      <form className={s.form+' '+r.filters} action={path}>
        <div className={s.tools}>
          <label>Venue<select name="venue" className="field" value={draft.venue} onChange={e=>update('venue',e.target.value)}>
            {permitted.length>1&&<option value="all">All venues</option>}
            {permitted.map(v=><option key={v} value={v}>{venues[v]}</option>)}
          </select></label>
          {range?<>{(['bookingCreatedFrom','bookingCreatedTo'] as const).map(name=><label key={name}>{name==='bookingCreatedFrom'?'Booking from':'Booking to'}
            <DateField type="date" className="field" name={name} value={range[name]} onChange={e=>setRange({...range,[name]:e.target.value})}/></label>)}</>:
            select('scope','Show scope',{future:'Current & future',all:'All matching dates'})}
          <label>Show from<DateField type="date" className="field" name="performanceFrom" value={draft.performanceFrom}
            onChange={e=>update('performanceFrom',e.target.value)}/></label>
          <label>Show to<DateField type="date" className="field" name="performanceTo" value={draft.performanceTo}
            onChange={e=>update('performanceTo',e.target.value)}/></label>
          <label>Show<ShowField className="field" name="performanceId" value={draft.performanceId}
            onChange={e=>update('performanceId',e.target.value)}>
            <option value="">All shows</option>
            {choices.map(o=><option data-day={o.date} value={o.id} key={o.id}>{o.date} · {o.time.slice(0,5)} · {venues[o.venue]}</option>)}
          </ShowField></label>
        </div>
        <details className={r.refine} open={!!activity||refinements>0||undefined}>
          <summary>Seating, booking and payment filters{refinements>0?' · '+refinements:''}</summary>
          <div className={s.tools}>
          {select('seatingZone','Seating zone',{all:'All',...Object.fromEntries(Object.values(zones).map(z=>[z,z]))})}
          {select('bookingType','Booking type',{all:'All',standard:'Standard',corporate:'Corporate'})}
          {select('bookingStatus','Booking status',{all:activity?'All':'Active bookings',confirmed:'Confirmed',checked_in:'Checked in',
            pending_payment:'Pending payment',cancelled:'Cancelled'})}
          {select('paymentStatus','Payment status',{all:'All',fully_paid:'Fully paid',deposit_paid:'Deposit paid',
            pending_payment:'Pending payment',comp_vip:'Complimentary'})}
          {select('source','Booking source',{all:'All',public:'Public online',staff:'Staff / Manual',corporate:'Corporate',imported:'Imported legacy'})}
          </div>
        </details>
        <input type="hidden" name="dayOfWeek" value={draft.dayOfWeek}/>
        <div className={r.filterActions}>
          <div className={r.week} role="group" aria-label="Day of week">
          {[1,2,3,4,5,6,0].map(day=><button type="button" key={day} className="secondary" aria-label={weekdayNames[day]}
            aria-pressed={days.includes(day)} onClick={()=>update('dayOfWeek',(days.includes(day)?
              days.filter(d=>d!==day):[...days,day]).sort().join(','))}>{weekdayNames[day].slice(0,3)}</button>)}
          </div>
          <div className={s.actions}>
            <button className="primary" type="submit">Generate Report</button>
            <a className={s.link} href={path}>Clear</a>
          </div>
        </div>
      </form>
    </FilterPanel>
    {current?<>{!activity&&<div className={s.bar}><h2>Show demand</h2><Download kind="forecast" filters={selected}/></div>}
      {children}</>:<p className={s.sub} role="status">Generate the report to apply these filters.</p>}
  </>;
}
