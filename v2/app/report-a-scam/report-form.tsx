'use client';

import {usePrivateView} from '../verification/use-private-view';
import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CircleCheck, CreditCard, Images, LockKeyhole, ShieldCheck } from 'lucide-react';
import { parseScamReport, scamPrivacyNotice, scamReportDisclaimer } from '@/lib/scamReports';
import desk from '../desk.module.css';
import safety from '../verification/verify.module.css';
import styles from './report.module.css';

const retry='Your report could not be saved. Please try again.';
const images='Your report is saved, but some images could not be added. Retry the remaining images within 30 minutes.';
const types=['image/png','image/jpeg','image/webp'];
type Report={id:string|number;reference:string};

async function save(endpoint:string,form:HTMLFormElement,submissionKey:string):Promise<Report> {
  const fields=new FormData(form);
  const payload={...Object.fromEntries(fields),acknowledged:fields.get('acknowledged')==='on',submissionKey};
  parseScamReport(payload);
  const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
    redirect:'error',mode:'same-origin',body:JSON.stringify(payload)}).catch(()=>null);
  const data=await response?.json().catch(()=>null);
  if (!response?.ok) throw new Error(typeof data?.error==='string'?data.error:retry);
  if (!(typeof data?.id==='string' && data.id || Number.isSafeInteger(data?.id)) ||
      typeof data?.reference!=='string' || !data.reference) throw new Error(retry);
  return {id:data.id,reference:data.reference};
}

export function ReportForm({guest=false}:{guest?:boolean}) {
  const endpoint=guest?'/api/scam-reports':'/api/admin/scam-reports/submit';
  usePrivateView();
  const router=useRouter();
  const key=useRef('');
  const [files,setFiles]=useState<File[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [report,setReport]=useState<Report|null>(null);
  const [complete,setComplete]=useState(false);
  const heading=useRef<HTMLHeadingElement>(null);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || complete) return;
    setBusy(true);
    setError('');
    try {
      // Keep the same key across an unanswered save and all image retries.
      // The report, key and original image bytes stay out of URLs and browser storage.
      key.current ||= crypto.randomUUID();
      const current=report??await save(endpoint,event.currentTarget,key.current);
      setReport(current);
      const pending:File[]=[];
      for (const file of files) {
        const result=await fetch(endpoint+'?upload=true',{method:'POST',body:file,cache:'no-store',
          mode:'same-origin',redirect:'error',headers:{'Content-Type':file.type,
            'x-report-id':String(current.id),'x-submission-key':key.current}}).catch(()=>null);
        if (!result?.ok) pending.push(file);
      }
      setFiles(pending);
      if (pending.length) {setError(images);return;}
      key.current='';
      setComplete(true);
    } catch (err) {setError(err instanceof Error?err.message:retry);}
    finally {
      setBusy(false);
      requestAnimationFrame(()=>heading.current?.focus());
    }
  }

  const back=<button type="button" className="secondary" disabled={busy} onClick={()=>router.replace(guest?'/contact':'/scam-reports')}><ArrowLeft size={16} aria-hidden/>{guest?'Support':'Back'}</button>;
  return <article className={desk.wrap+' '+styles.wrap+' '+safety.assistance}>
    <div className={desk.top}><div>
      <p className="eyebrow"><LockKeyhole size={14} aria-hidden/>{guest?'Preview · Fictional details only':'Private preview · Fictional information only'}</p>
      <h1 tabIndex={-1} ref={heading}>{complete?'Report Received':'Report a Scam'}</h1>
    </div></div>
    {complete && report ? <section role="status" className={desk.card}>
      <h2><CircleCheck color="var(--success)" size={19} aria-hidden/> {report.reference}</h2>
      <p>Your report has been received. {guest?'This is a simulation. No email was sent.':'Keep this reference for follow-up.'}</p>
      <p>{scamReportDisclaimer}</p>
      <div className={desk.actions}>{back}</div>
    </section> : <form className={desk.card} onSubmit={submit} autoComplete="off" method="post" action={endpoint}>
      {!report ? <fieldset className={desk.form} disabled={busy}>
        <div className={desk.grid}>
          <label>Your name<input className="field" name="contactName" maxLength={120}/></label>
          <label>Your email<input className="field" type="email" name="contactEmail" required maxLength={254}/></label>
        </div>
        <label>What happened?<textarea className="field" name="description" aria-describedby="safety-note" required maxLength={3000} rows={4}/></label>
        <p className={desk.sub+' '+styles.notice} id="safety-note"><ShieldCheck size={16} aria-hidden/>Do not include passwords, PINs, card or banking details.</p>
        <details>
          <summary><CreditCard size={17} aria-hidden/>Contact and payment details (optional)</summary>
          <label>Website or listing<input className="field" type="url" name="website" maxLength={1000} placeholder="https://"/></label>
          <div className={desk.grid}>
            <label>Telephone or WhatsApp<input className="field" type="tel" name="reportedPhone" maxLength={50}/></label>
            <label>Reported email<input className="field" type="email" name="reportedEmail" maxLength={254}/></label>
            <label>Amount paid (R)<input className="field" name="amountPaid" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" maxLength={14}/></label>
            <label>Payment method<input className="field" name="paymentMethod" maxLength={80}/></label>
          </div>
        </details>
        <details>
          <summary><Images size={17} aria-hidden/>Supporting images (optional)</summary>
          <label><input aria-label="Supporting images (optional)" aria-describedby="attachment-guide" className="field" type="file" multiple accept={types.join(',')} onChange={event=>{
            const selected=Array.from(event.currentTarget.files??[]);
            const problem=selected.length>5 || selected.some(file=>file.size>4194304)?
              'Choose up to five images, each smaller than 4 MB.':
              selected.some(file=>!file.size || !types.includes(file.type))?'Choose a JPEG, PNG or WebP image smaller than 4 MB.':'';
            if (problem) event.currentTarget.value='';
            setFiles(problem?[]:selected);
            setError(problem);
          }}/></label>
          <p className={desk.sub} id="attachment-guide">Up to five JPEG, PNG or WebP images, 4 MB each. Use screenshots of PDF tickets.</p>
        </details>
        <details>
          <summary><LockKeyhole size={17} aria-hidden/>Privacy and safety</summary>
          <p className={desk.sub}>{scamPrivacyNotice} <a href={guest?'/contact?policy=privacy-policy':'/book?policy=privacy-policy'} target="_blank" rel="noreferrer">Privacy Policy</a></p>
        </details>
        <label className={styles.check}><input type="checkbox" required name="acknowledged"/>I understand that a report does not verify a booking, guarantee admission or establish fraud.</label>
      </fieldset> : <p role="status">Report saved: {report.reference}</p>}
      {error && <p className={desk.error} role="alert">{error}</p>}
      <div className={desk.actions+' '+styles.actions}>
        {back}
        <button className="primary" type="submit" disabled={busy}>{busy?'Saving...':report?'Retry images':'Submit report'}</button>
      </div>
    </form>}
  </article>;
}
