'use client';
import {ShowField} from '../picker';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Camera,CheckCircle2,ImagePlus,Search,ScanLine,ClipboardList,LayoutGrid} from 'lucide-react';
import {importedTicketCode,issuedTicketCode,money,showDate,venues,type Show} from '../../lib/common';
import type {AdmissionResult} from '../../lib/admission';
import s from '../desk.module.css';
import css from './check-in.module.css';

type Selection=number|'remaining';
type Attempt={request:string;selection:Selection};
const ticketFormat=(code:string)=>issuedTicketCode.test(code)||importedTicketCode.test(code);

export function CheckIn({shows,initial,owner,manage,floor}:{shows:Show[];initial:number;owner:boolean;manage:boolean;floor:boolean}) {
  const [show,setShow]=useState(initial);
  const [text,setText]=useState('');
  const [camera,setCamera]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [retry,setRetry]=useState<Attempt|null>(null);
  const [result,setResult]=useState<AdmissionResult|null>(null);
  const video=useRef<HTMLVideoElement>(null);
  const file=useRef<HTMLInputElement>(null);
  const input=useRef<HTMLInputElement>(null);
  const last=useRef('');
  const running=useRef(false);
  const current=result?.record;

  function reset(){
    setText('');setCamera(false);setResult(null);setRetry(null);setError('');last.current='';
  }

  const check=useCallback(async (entry:string,attempt?:Attempt)=>{
    if(running.current || !show || !entry.trim())return;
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
    if(!ticketFormat(code)){
      setError('This QR is not a Zingara ticket. Scan the admission QR or type a booking reference.');
      return;
    }
    return check(code);
  },[check]);

  useEffect(()=>{
    if(!camera || !video.current)return;
    let cancelled=false;
    let stream:MediaStream|undefined;
    let stopReader:(()=>void)|undefined;
    const preview=video.current;
    const end=()=>{
      if(cancelled)return;
      cancelled=true;
      stream?.getTracks().forEach(t=>t.removeEventListener('ended',disconnect));
      stopReader?.();
      stream?.getTracks().forEach(t=>{if(t.readyState!=='ended')t.stop()});
      preview.pause();
      preview.srcObject=null;
    };
    const close=()=>{end();setCamera(false)};
    const hide=()=>{if(document.hidden)close()};
    function disconnect(){
      if(cancelled)return;
      close();setError('Camera disconnected. Choose a QR image or enter the ticket code.');
    }
    document.addEventListener('visibilitychange',hide);
    window.addEventListener('pagehide',close);
    preview.addEventListener('error',disconnect);
    (async()=>{
      try{
        if(document.hidden){close();return}
        stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{
          facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}
        }});
        if(cancelled){stream.getTracks().forEach(t=>t.stop());return}
        const tracks=stream.getVideoTracks();
        if(!tracks.some(t=>t.readyState==='live')){disconnect();return}
        tracks.forEach(t=>t.addEventListener('ended',disconnect));
        const {TicketReader,canRetryFrame}=await import('../../lib/qr-reader');
        if(cancelled)return;
        const controls=await new TicketReader().decodeFromStream(stream,preview,(value,error,control)=>{
          if(cancelled)return;
          if(!value){
            if(error&&!canRetryFrame(error))disconnect();
            return;
          }
          // A reader can call back on the first frame, before the promise resolves.
          stopReader=()=>control.stop();
          end();
          void scan(value.getText());
        });
        if(cancelled){if(!stopReader)controls.stop();return}
        stopReader=()=>controls.stop();
      }catch(error){
        if(cancelled)return;
        close();
        const reason=error instanceof DOMException?error.name:'';
        const message=reason==='NotAllowedError'||reason==='SecurityError'?'Camera permission denied.':
          reason==='NotFoundError'||reason==='OverconstrainedError'?'No usable camera found.':'Camera unavailable.';
        setError(message+' Choose a QR image or enter the ticket code.');
      }
    })();
    return ()=>{
      document.removeEventListener('visibilitychange',hide);
      window.removeEventListener('pagehide',close);
      preview.removeEventListener('error',disconnect);
      end();
    };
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

  return <div className={css.desk}>
    <div className={s.card+' '+css.reader}>
      <form className={s.form} onSubmit={e=>{e.preventDefault();void check(text);}}>
        <label>Show<ShowField className="field" required value={show} disabled={busy}
          onChange={e=>{reset();setShow(Number(e.target.value));}}>
          <option value={0} disabled>Choose a show</option>
          {shows.map(p=><option data-day={p.date} key={p.id} value={p.id}>{venues[p.venue]} · {showDate(p.date)} · {p.time}</option>)}
        </ShowField></label>
        <label>Ticket code or booking reference
          <input ref={input} className="field" required disabled={!show||busy||camera} autoComplete="off" autoCapitalize="off"
            autoCorrect="off" spellCheck={false} maxLength={50} value={text} onChange={e=>{reset();setText(e.target.value);}}
            onKeyDown={e=>{
              // A keyboard scanner can end with Enter or Tab. Keep normal Tab
              // navigation for incomplete scans, manual references and Shift+Tab.
              if(e.nativeEvent.isComposing||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
              const value=e.currentTarget.value.trim();
              if(e.key!=='Enter'&&!(e.key==='Tab'&&ticketFormat(value)))return;
              e.preventDefault();
              if(!e.repeat)void check(value);
            }}/>
        </label>
        <button className="primary" disabled={busy||!show||camera||!text.trim()}><Search size={16}/>Check ticket</button>
      </form>
      <div className={css.scan}>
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
      {show>0&&(manage||floor)&&<nav className={css.manifests} aria-label="Show manifests">
        {manage&&<a className={s.link} href={'/arrivals/manifest?show='+show}><ClipboardList size={16}/>Daily manifest</a>}
        {floor&&<a className={s.link} href={'/arrivals/manifest?show='+show+'&kind=floor'}><LayoutGrid size={16}/>Floor manifest</a>}
      </nav>}
    </div>
    {!current&&<div className={css.ready}>
      <ScanLine size={38} aria-hidden/>
      <h2>{show?'Ticket details':'Choose a show'}</h2>
      <p>{show?'Scan a ticket or enter a booking reference to review the guest list and check-in status.':'Select the venue and date before scanning tickets.'}</p>
    </div>}
    {current && result && <section className={s.list} aria-label="Ticket details">
      <div className={s.card}>
        <div className={s.top}>
          <div><p className="eyebrow">{current.ref}</p><h2>{current.name}</h2></div>
          {current.balance>0?<strong className={css.balance}>Balance Due · <span className="money">{money(current.balance)}</span></strong>:<strong className={s.ok}>Paid in full</strong>}
        </div>
        <div><p>{current.zone} · {current.tables.length?'Tables '+current.tables.join(', '):'Unassigned'}</p>
          <p className={s.sub}>{current.entered} of {current.guests} checked in</p></div>
        {result.admitted>0?<p role="status" className={s.ok}><CheckCircle2 size={16}/> {result.replay?'Previously saved':'Check-in saved'} · {result.admitted}</p>:
          (current.entered===current.guests || current.tickets.some(t=>t.status==='checked_in'&&current.matched===t.id))&&
          <p role="status">Already checked in. Duplicate admission blocked.</p>}
        <div className={s.actions}>
          {manage&&<a className={s.link} href={'/bookings?selected='+encodeURIComponent(current.ref)}>Booking details</a>}
          {owner&&current.balance>0 && !current.imported && <a className={s.link} href={'/payments?ref='+encodeURIComponent(current.ref)}>Payments</a>}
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
        <button className={s.link} disabled={busy} onClick={()=>{reset();input.current?.focus()}}>Next booking</button>
      </div>
    </section>}
  </div>;
}
