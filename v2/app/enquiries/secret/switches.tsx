'use client';
import {Bell,Mail,Ticket} from 'lucide-react';
import grid from '../../settings/settings.module.css';
import {Surface} from '../../settings/surface';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import type {secretSettings} from '../../../lib/enquiry-secret';
import s from '../../desk.module.css';

type Settings=ReturnType<typeof secretSettings>;
const labels={'secret-guest-list':'The Secret Guest List','secret-acknowledgement':'Customer acknowledgement','secret-staff':'Box Office notification'};
export function Switches({initial}:{initial:Settings}){
  const [rows,setRows]=useState(initial),[error,setError]=useState(''),[saving,busy]=useState(false);
  const router=useRouter();
  async function change(row:Settings[number]){
    if(saving)return;
    const path='/api/enquiries/secret';
    busy(true);setError('');
    try{
      const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...row,enabled:!row.enabled})});
      const result=await response.json().catch(()=>null);
      if(!response.ok)throw Error(result?.error??'The setting could not be saved.');
      setRows(result);router.refresh();
    }catch(error){
      const message=error instanceof Error?error.message:'The setting could not be saved.';
      const current=await fetch(path,{cache:'no-store'}).catch(()=>null);
      const restored=current?.ok?await current.json().catch(()=>null):null;
      if(restored){setRows(restored);setError(message+' The saved setting has been restored.')}
      else setError(message+' Refresh the page to reload the saved setting.');
    }finally{busy(false)}
  }
  const icons={'secret-guest-list':<Ticket aria-hidden/>,'secret-acknowledgement':<Mail aria-hidden/>,'secret-staff':<Bell aria-hidden/>};
  const captions={'secret-guest-list':'Guest list enquiries','secret-acknowledgement':'Reply to the guest','secret-staff':'Alert the Box Office'};
  return <div className={grid.modules}>
    {rows.map(row=><Surface title={labels[row.topic]} icon={icons[row.topic]} key={row.topic}
      status={<button role="switch" aria-checked={row.enabled} aria-label={labels[row.topic]} className="secondary"
        disabled={saving} onClick={()=>change(row)}>{row.enabled?'On':'Off'}</button>}>{captions[row.topic]}</Surface>)}
    {error&&<div className={s.row}><span className={s.error} role="alert">{error}</span>
      <a className={s.link} href="/login?reauth=1" target="_blank" rel="noopener">Sign in again ↗</a></div>}
  </div>
}
