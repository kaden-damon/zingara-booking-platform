'use client';

import {FileDown,LoaderCircle} from 'lucide-react';
import {useState} from 'react';
import s from '../desk.module.css';

export function TablePlan({show}:{show:number}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function download(){
    setBusy(true);setError('');
    try{
      const response=await fetch('/api/calendar/table-plan',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({show})});
      if(!response.ok){
        const result=await response.json().catch(()=>null);
        setError(response.status===401||response.status===403?'reauth':result?.error||'Could not prepare the table plan.');
        return;
      }
      const link=document.createElement('a');
      link.href=URL.createObjectURL(await response.blob());
      link.download=response.headers.get('content-disposition')?.split('"')[1]||'Table_Plan.xlsx';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }catch{setError('Could not prepare the table plan. Try again.');}
    finally{setBusy(false);}
  }
  return <>
    <button className="icon" title="Table plan (XLSX)" aria-label={busy?'Preparing…':'Table plan (XLSX)'} disabled={busy} onClick={download}>
      {busy?<LoaderCircle size={18}/>:<FileDown size={18}/>}
    </button>
    {error==='reauth'?<a className={s.link} href="/login?reauth=1" target="_blank" rel="noopener">Sign in again to download</a>:
      error&&<p className={s.error} role="alert">{error}</p>}
  </>;
}
