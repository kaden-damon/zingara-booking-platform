'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
export function Acknowledge({id}:{id:number}){
  const router=useRouter();
  const [busy,setBusy]=useState(false),[error,setError]=useState(false);
  return <div>
    <button className="secondary" disabled={busy} onClick={async()=>{
      setBusy(true);setError(false);
      try{
        const response=await fetch('/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'acknowledge',id})});
        if(!response.ok)throw Error();
        router.refresh();
      }catch{setError(true)}
      finally{setBusy(false)}
    }}>Acknowledge</button>
    {error&&<p role="alert"><a href="/login?reauth=1&next=/audit">Sign in again</a> and check this event.</p>}
  </div>
}
