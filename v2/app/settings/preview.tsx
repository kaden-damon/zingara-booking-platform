'use client';
import {useRouter} from 'next/navigation';
import {useState} from 'react';
import type {previewGrants} from '../../lib/scam-access';
import s from '../desk.module.css';

export function VerificationCleanup(){
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[reauth,setReauth]=useState(false);
  async function clear(){
    if(busy)return;
    setBusy(true);setReauth(false);setMessage('');
    try{
      const response=await fetch('/api/admin/scam-reports',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'clear-expired-sessions'})});
      if([401,403].includes(response.status)){setReauth(true);return}
      const data=await response.json();
      if(!response.ok)throw Error();
      setMessage(`Removed ${data.sessions} sessions and ${data.challenges} challenges expired for more than 24 hours.`);
    }catch{setMessage('Couldn’t confirm cleanup. Check activity before retrying.')}
    finally{setBusy(false)}
  }
  return <div className={s.actions}>
    <button className="secondary" type="button" disabled={busy} onClick={clear}>Clear expired verification sessions</button>
    {reauth&&<a className={s.link} target="_blank" rel="noopener" href="/login?reauth=1">Sign in again ↗</a>}
    {message&&<p className={s.sub} role="status">{message}</p>}
  </div>;
}

export function PreviewGrant({initial}:{initial:ReturnType<typeof previewGrants>[number]}){
  const router=useRouter();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(initial);
  async function change(granted:boolean){
    if(busy)return;
    setBusy(true);setError('');
    try{
      const response=await fetch('/api/admin/scam-reports',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'grant',target:saved.id,revision:saved.revision,version:saved.version,granted})});
      if([401,403].includes(response.status)){setError('reauth');return}
      const result=await response.json();
      if(!response.ok){setError(result.error);return}
      setSaved(result);router.refresh();
    }catch{setError('Reload to confirm the saved access.')}
    finally{setBusy(false)}
  }
  return <div aria-busy={busy} className={s.row}>
    <b>{saved.name}</b>
    <label><input type="checkbox" checked={!!saved.granted} disabled={busy||(saved.id==='owner'&&!!saved.granted)} aria-label={'Preview Access · '+saved.name}
      onChange={e=>change(e.currentTarget.checked)}/> Preview Access</label>
    {error==='reauth'?<a className={s.link} target="_blank" rel="noopener" href="/login?reauth=1">Sign in again to save ↗</a>
      :error&&<p role="alert" className={s.error}>{error}</p>}
  </div>;
}
