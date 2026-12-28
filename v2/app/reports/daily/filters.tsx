'use client';

import {DateField} from '../../picker';
import {FilterPanel} from '../../filter-panel';
import {useState,type ReactNode} from 'react';
import type {dailyAnalytics} from '../../../lib/daily-analytics';
import {venues} from '../../../lib/common';
import {Download} from '../financial/Download';
import r from '../reports.module.css';
import s from '../../desk.module.css';

type Props=Omit<Awaited<ReturnType<typeof dailyAnalytics>>,'report'>&{children:ReactNode};
export function Filters({first,last,permitted,selected,children}:Props){
  const [date,setDate]=useState(selected.date);
  const [venue,setVenue]=useState<string>(selected.venue);
  const current=date===selected.date&&venue===selected.venue;
  return <>
    <FilterPanel label="Report filters">
      <form className={s.form+' '+r.filters} action="/reports/daily">
        <div className={s.tools}>
          <label>Reporting date<DateField className="field" type="date" name="date" required min={first} max={last}
            value={date} onChange={e=>setDate(e.target.value)}/></label>
          <label>Venue<select className="field" name="venue" value={venue} onChange={e=>setVenue(e.target.value)}>
            {permitted.length>1&&<option value="all">All venues</option>}
            {permitted.map(v=><option key={v} value={v}>{venues[v]}</option>)}
          </select></label>
          <button className="primary" type="submit">Generate Report</button>
          <a className={s.link} href="/reports/daily">Clear</a>
        </div>
      </form>
    </FilterPanel>
    {current?<><div className={s.bar}><h2>{date} · {selected.venue==='all'?'All venues':venues[selected.venue]}</h2>
      <Download kind="daily" filters={selected}/></div>{children}</>:<p className={s.sub} role="status">Generate the report to apply these filters.</p>}
  </>;
}
