'use client';

import {ShowField,DateField} from '../../picker';
import {FilterPanel} from '../../filter-panel';
import {useState,type ReactNode} from 'react';
import type {TicketSalesReport,TicketSalesFilters} from '@/lib/ticketSalesReport';
import {venues,type Venue} from '../../../lib/common';
import {Download} from '../financial/Download';
import r from '../reports.module.css';
import s from '../../desk.module.css';

type Props={
  permitted:Venue[];filters:TicketSalesFilters;performances:TicketSalesReport['performances'];
  ranges:Record<string,{from:string;to:string}>;pageSize:number;children:ReactNode;
};

export function SalesFilters({permitted,filters,performances,ranges,pageSize,children}:Props){
  const [draft,setDraft]=useState(filters);
  const current=Object.entries(filters).every(([key,value])=>draft[key as keyof TicketSalesFilters]===value);
  const options=performances.filter(p=>draft.venue==='all'||p.venue===draft.venue);
  function update(key:keyof TicketSalesFilters,value:string){
    setDraft(d=>({...d,[key]:value,...(key==='venue'?{performanceId:''}:{})}));
  }
  return <>
    <FilterPanel label="Report filters" summary={filters.from+' – '+filters.to}>
      <form className={s.form+' '+r.filters} action="/reports/tickets">
        <div className={s.actions}>
          {Object.entries(ranges).map(([label,days])=>
            <button key={label} type="button" className="secondary"
              aria-pressed={draft.from===days.from&&draft.to===days.to}
              onClick={()=>setDraft(d=>({...d,...days}))}>{label}</button>)}
        </div>
        <div className={s.tools}>
          <label>From<DateField type="date" name="from" className="field" required value={draft.from}
            onChange={e=>update('from',e.target.value)}/></label>
          <label>To<DateField type="date" name="to" className="field" required value={draft.to}
            onChange={e=>update('to',e.target.value)}/></label>
          <label>Venue<select className="field" name="venue" value={draft.venue} onChange={e=>update('venue',e.target.value)}>
            {permitted.length>1&&<option value="all">All venues</option>}
            {permitted.map(v=><option key={v} value={v}>{venues[v]}</option>)}
          </select></label>
          <label>Booking type<select className="field" name="bookingType" value={draft.bookingType} onChange={e=>update('bookingType',e.target.value)}>
            <option value="all">All types</option><option value="standard">Standard</option>
            <option value="corporate">Corporate</option><option value="buyout">Buyout</option>
          </select></label>
          <label>Payment status<select className="field" name="paymentStatus" value={draft.paymentStatus} onChange={e=>update('paymentStatus',e.target.value)}>
            <option value="all">All payment states</option><option value="paid">Paid</option>
            <option value="partially-paid">Partially paid</option><option value="unpaid">Unpaid</option>
          </select></label>
        </div>
        <div className={s.tools}>
          <label>Show<ShowField className="field" name="performanceId" value={draft.performanceId} onChange={e=>update('performanceId',e.target.value)}>
            <option value="">All shows</option>
            {draft.performanceId&&!options.some(p=>p.id===draft.performanceId)&&<option value={draft.performanceId}>No sales in this range</option>}
            {options.map(p=><option data-day={p.date} key={p.id} value={p.id}>{p.label}</option>)}
          </ShowField></label>
          {pageSize!==25&&<input name="pageSize" type="hidden" value={pageSize}/>}
          <button className="primary" type="submit">Generate Report</button>
        </div>
      </form>
    </FilterPanel>
    {current?<><div className={s.bar}><h2>Ticket sales summary</h2><Download kind="tickets" filters={filters}/></div>
      {children}</>:<p className={s.sub} role="status">Generate the report to apply these filters.</p>}
  </>;
}
