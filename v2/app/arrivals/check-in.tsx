'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {Camera,CheckCircle2,ImagePlus,Search} from 'lucide-react';
import {issuedTicketCode,money,showDate,venues,type Show} from '../../lib/common';
import type {AdmissionResult} from '../../lib/admission';
import s from '../desk.module.css';
import css from './check-in.module.css';

type Selection=number|'remaining';
type Attempt={request:string;selection:Selection};

export function CheckIn({shows,initial}:{shows:Show[];initial:number}) {
  const [show,setShow]=useState(initial);
  const [text,setText]=useState('');
  const [camera,setCamera]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [retry,setRetry]=useState<Attempt|null>(null);
  const [result,setResult]=useState<AdmissionResult|null>(null);
  const video=useRef<HTMLVideoElement>(null);
  const file=useRef<HTMLInputElement>(null);
  const last=useRef('');
  const running=useRef(false);
  const current=result?.record;

  function reset(){
    setText('');setCamera(false);setResult(null);setRetry(null);setError('');last.current='';
  }

  const check=useCallback(async (entry:string,attempt?:Attempt)=>{
    if(running.current || !show)return;
    running.current=true;
    setBusy(true);setCamera(false);setError('');setText('');
    if(!attempt){setResult(null);last.current='';}
    try{
      const res=await fetch('/api/arrivals',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:attempt?'admit':'inspect',entry,show,...attempt,version:current?.version})});
      const data=await res.json();
      if(!res.ok){
        if(res.status>=500)throw new Error();
        setResult(null);last.current='';setRetry(null);
        setError(data.error||'Check the ticket again.');
      }else{
        last.current=entry;
        setResult(data);setRetry(null);
      }
    }catch{
      setRetry(attempt??null);
      setError(attempt?'Check-in could not be confirmed. Retry to check the saved result.':'Ticket check unavailable. Try again.');
    }finally{running.current=false;setBusy(false);}
  },[show,current]);

  const scan=useCallback((code:string)=>{
    setCamera(false);
    if(!issuedTicketCode.test(code)){
      setError('This QR is not a Zingara ticket. Scan the admission QR or type a booking reference.');
      return;
    }
    return check(code);
  },[check]);

  useEffect(()=>{
    if(!camera || !video.current)return;
    let cancelled=false;
    let stop:(()=>void)|undefined;
    const preview=video.current;
    const end=()=>{
      cancelled=true;
      stop?.();
      if(preview.srcObject instanceof MediaStream)preview.srcObject.getTracks().forEach(t=>t.stop());
      preview.srcObject=null;
    };
    const hide=()=>{if(document.hidden){end();setCamera(false);}};
    document.addEventListener('visibilitychange',hide);
    (async()=>{
      try{
        const {TicketReader}=await import('../../lib/qr-reader');
        if(cancelled)return;
        const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'}}});
        stop=()=>stream.getTracks().forEach(t=>t.stop());
        if(cancelled){stop();return;}
        const controls=await new TicketReader().decodeFromStream(stream,preview,(value,_,control)=>{
          if(!value||cancelled)return;
          control.stop();
          void scan(value.getText());
        });
        stop=()=>controls.stop();
        if(cancelled)stop();
      }catch{
        if(!cancelled){setCamera(false);setError('Camera unavailable. Choose a QR image or enter the ticket code.');}
      }
    })();
    return ()=>{document.removeEventListener('visibilitychange',hide);end();};
  },[camera,scan]);

  async function imageTicket(input:File){
    reset();setBusy(true);
    let image:ImageBitmap|undefined;
    try{
      const {TicketReader}=await import('../../lib/qr-reader');
      image=await createImageBitmap(input,{resizeWidth:1000,resizeQuality:'high'});
      const canvas=document.createElement('canvas');
      canvas.width=image.width;canvas.height=image.height;
      const ctx=canvas.getContext('2d');
      if(!ctx)throw new Error();
      ctx.drawImage(image,0,0);
      const code=new TicketReader().decodeFromCanvas(canvas).getText();
      canvas.width=0;
      await scan(code);
    }catch{setError('No readable QR found. Try another image or enter the ticket code.');}
    finally{image?.close();setBusy(false);}
  }

  const admit=(selection:Selection)=>check(last.current,{request:crypto.randomUUID(),selection});
  const pending=!!retry||busy;

  return <div className={s.grid}>
    <div className={s.card}>
      <form className={s.form} onSubmit={e=>{e.preventDefault();void check(text);}}>
        <label>Performance<select className="field" required value={show} disabled={busy}
          onChange={e=>{reset();setShow(Number(e.target.value));}}>
          <option value={0} disabled>Choose a performance</option>
          {shows.map(p=><option key={p.id} value={p.id}>{venues[p.venue]} · {showDate(p.date)} · {p.time}</option>)}
        </select></label>
        <label>Ticket code or booking reference
          <input className="field" required disabled={!show||busy||camera} autoComplete="off" autoCapitalize="off"
            spellCheck={false} maxLength={50} value={text} onChange={e=>{reset();setText(e.target.value);}}/>
        </label>
        <button className="primary" disabled={busy||!show||camera||!text.trim()}><Search size={16}/>Check ticket</button>
      </form>
      <div className={s.tools}>
        {show>0 && <Link className={s.link} href={'/arrivals/manifest?show='+show} prefetch={false}>Daily manifest</Link>}
        <button className="secondary" disabled={!show||busy} onClick={()=>{reset();setCamera(!camera);}}><Camera size={16}/>{camera?'Stop camera':'Scan QR'}</button>
        <button className="secondary" disabled={!show||busy} onClick={()=>{setCamera(false);file.current?.click();}}><ImagePlus size={16}/>QR image</button>
        <input hidden type="file" accept="image/png,image/jpeg,image/webp" ref={file} onChange={e=>{
          const image=e.currentTarget.files?.[0];e.currentTarget.value='';if(image)void imageTicket(image);
        }}/>
      </div>
      {camera && <video ref={video} className={css.video} muted playsInline aria-label="Scan a ticket QR code"/>}
      {busy && <p role="status">Checking…</p>}
      {error && <p className={s.error} role="alert">{error}</p>}
      {retry && <button className="primary" disabled={busy} onClick={()=>check(last.current,retry)}>Retry check-in</button>}
    </div>

    {current && result && <section className={s.list} aria-label="Ticket details">
      <div className={s.card}>
        <div className={s.top}>
          <div><p className="eyebrow">{current.ref}</p><h2>{current.name}</h2></div>
          {current.balance>0?<strong className={css.balance}>Balance Due · {money(current.balance)}</strong>:<strong className={s.ok}>Paid in full</strong>}
        </div>
        <div><p>{current.zone} · {current.tables.length?'Tables '+current.tables.join(', '):'Unassigned'}</p>
          <p className={s.sub}>{current.entered} of {current.guests} checked in</p></div>
        {result.admitted>0?<p role="status" className={s.ok}><CheckCircle2 size={16}/> {result.replay?'Previously saved':'Check-in saved'} · {result.admitted}</p>:
          (current.entered===current.guests || current.tickets.some(t=>t.status==='checked_in'&&current.matched===t.id))&&
          <p role="status">Already checked in. Duplicate admission blocked.</p>}
        <div className={s.actions}>
          <Link className={s.link} href={'/bookings?selected='+encodeURIComponent(current.ref)} prefetch={false}>Booking details</Link>
          {current.balance>0 && <Link className={s.link} href={'/payments?ref='+encodeURIComponent(current.ref)} prefetch={false}>Payments</Link>}
        </div>
      </div>
      {current.tickets.map((t,index)=>(!current.matched||t.id===current.matched)&&
        <div key={t.id} className={s.row}>
          <div><b>Ticket {index+1}{t.name?' · '+t.name:''}</b>
            {t.at && <small>Checked in · {new Date(t.at.replace(' ','T')+'Z').toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'})}</small>}</div>
          {t.status==='valid' && <button className="primary" aria-label={'Check in ticket '+(index+1)} disabled={pending} onClick={()=>admit(t.id)}>Check in</button>}
        </div>)}
      <div className={s.row}>
        {!current.matched && current.guests-current.entered>1 &&
          <button className="secondary" disabled={pending} onClick={()=>admit('remaining')}>Check in all remaining ({current.guests-current.entered})</button>}
        <button className={s.link} disabled={busy} onClick={reset}>Next booking</button>
      </div>
    </section>}
  </div>;
}
