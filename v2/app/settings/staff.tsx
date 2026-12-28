'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {venues} from '../../lib/common';
import {adminRoleLabels} from '@/lib/zingaraAccess';
import type {StaffGrant} from '../../lib/staff';
import c from './settings.module.css';
import s from '../desk.module.css';

export function StaffForm({initial}:{initial:StaffGrant}){
  const router=useRouter();
  const [role,setRole]=useState<string>(initial.role),[scope,setScope]=useState(initial.venues);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  return <form aria-busy={busy} className={s.row+' '+c.staff} onSubmit={async e=>{
    e.preventDefault();setBusy(true);setError('');
    try{
      const response=await fetch('/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'staff',target:initial.id,version:initial.version,revision:initial.revision,role,venues:role?scope:[]})});
      if(!response.ok){setError((await response.json()).error||'Sign in again.');return}
      router.refresh();
    }catch{setError('Refresh and check the assignment.')}
    finally{setBusy(false)}
  }}>
    <label>{initial.id}<select className="field" aria-label={'Role · '+initial.id} disabled={busy} value={role} onChange={e=>setRole(e.target.value)}>
      <option value="">No staff access</option>
      {Object.entries(adminRoleLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
    </select></label>
    {role&&Object.entries(venues).map(([key,label])=><label key={key}><input type="checkbox" aria-label={label+' · '+initial.id}
      checked={scope.includes(key)} disabled={busy} onChange={e=>setScope(e.target.checked?[...scope,key]:scope.filter(v=>v!==key))}/> {label}</label>)}
    <button className="secondary" disabled={busy||!!role&&!scope.length||role===initial.role&&(!role||scope.slice().sort().join()===initial.venues.join())}>{role?'Save assignment':'Remove assignment'}</button>
    {error&&<p role="alert">{error}</p>}
  </form>
}
