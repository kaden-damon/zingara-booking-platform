'use client';
import {useState} from 'react';
import {Download} from 'lucide-react';
import type {Filters} from '../../lib/register';
import s from '../desk.module.css';

export function DownloadReport({filters}:{filters:Filters}){
  const [busy,setBusy]=useState(''),[error,setError]=useState('');
  async function download(format:string){
    setBusy(format);setError('');
    try{
      const res=await fetch('/api/bookings/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({filters,format})});
      if(!res.ok){setError(res.status===401||res.status===403?'reauth':'failed');return}
      const file=URL.createObjectURL(await res.blob());
      const a=document.createElement('a');
      a.href=file;a.download=res.headers.get('content-disposition')?.split('"')[1]||'Bookings.'+format;
      a.click();setTimeout(()=>URL.revokeObjectURL(file),30000);
    }catch{setError('failed')}finally{setBusy('')}
  }
  return <div className={s.actions}>
    {['xlsx','csv'].map(format=><button key={format} className="secondary" disabled={!!busy} onClick={()=>download(format)}>
      <Download size={16}/>{busy===format?'Preparing…':format==='xlsx'?'Excel':'CSV'}</button>)}
    {error==='reauth'?<a className={s.link} target="_blank" href="/login?reauth=1" rel="noopener">Sign in again before downloading ↗</a>:
      error&&<p className={s.error} role="alert">Couldn’t prepare the download. Try again.</p>}
  </div>
}
