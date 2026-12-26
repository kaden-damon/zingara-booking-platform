'use client';

import {useState} from 'react';
import type {BoxOfficeReportFilters} from '@/lib/boxOfficeFinancialReport';
import type {TicketSalesFilters} from '@/lib/ticketSalesReport';
import s from '../../desk.module.css';

type Props={filters:BoxOfficeReportFilters;kind?:'financial'}|{filters:TicketSalesFilters;kind:'tickets'};
export function Download({filters,kind='financial'}:Props){
  const ticketSales=kind==='tickets';
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function download(){
    setBusy(true);setError('');
    try{
      const response=await fetch('/api/reports/'+kind,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify(filters)});
      if(!response.ok){
        const result=await response.json().catch(()=>null);
        setError(response.status===401||response.status===403?'reauth':result?.error||'Could not prepare the workbook.');
        return;
      }
      const link=document.createElement('a');
      link.href=URL.createObjectURL(await response.blob());
      link.download=response.headers.get('content-disposition')?.split('"')[1]||(ticketSales?'Zingara_Ticket_Sales.xlsx':'Successful_Payments.xlsx');
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }catch{setError('Could not prepare the workbook. Try again.');}
    finally{setBusy(false);}
  }
  return <>
    <button className="secondary" type="button" disabled={busy} onClick={download}>{busy?'Preparing…':ticketSales?'Download Excel':'Successful payments (XLSX)'}</button>
    {error==='reauth'?<a className={s.link} href="/login?reauth=1" target="_blank" rel="noopener">Sign in again to download</a>:
      error&&<p className={s.error} role="alert">{error}</p>}
  </>;
}
