'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import type {secretSettings} from '../../../lib/enquiry-secret';
import s from '../../desk.module.css';
import styles from '../enquiries.module.css';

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
  return <div className={s.list}>
    {rows.map(row=><div className={s.row} key={row.topic}>
      <b>{labels[row.topic]}</b>
      <button role="switch" aria-checked={row.enabled} aria-label={labels[row.topic]} className={styles.switch}
        disabled={saving} onClick={()=>change(row)}>{row.enabled?'ON':'OFF'}</button>
    </div>)}
    {error&&<div className={s.row}><span className={s.error} role="alert">{error}</span>
      <a className={s.link} href="/login?reauth=1" target="_blank" rel="noopener">Sign in again ↗</a></div>}
  </div>
}
