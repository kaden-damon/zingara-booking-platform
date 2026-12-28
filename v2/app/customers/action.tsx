'use client';
import {EditorAction} from '../settings/editor';
import {Download} from 'lucide-react';
import {DateField} from '../picker';
import {useRef,useState,useTransition,type FormEvent,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {customerExportColumns,customerExportScopes} from '@/lib/customerExport';
import {archiveOptions,availableColumns,companyFields,defaultColumns,kinds,personFields,type DirectoryTab} from '../../lib/customer-fields';
import type {DirectoryFilter} from '../../lib/customers';
import {venues,type Venue} from '../../lib/common';
import s from '../desk.module.css';
import w from '../bookings/workspace.module.css';

type Payload=Record<string,unknown>;
type Props={tab:DirectoryTab;id:number|null;revision:number};
function useCommand(){
  const router=useRouter(),request=useRef<{payload:string;key:string}|null>(null);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[pending,start]=useTransition();
  async function save(body:Payload){
    if(busy||pending)return;
    setBusy(true);setError('');
    try{
      const payload=JSON.stringify(body);
      if(request.current?.payload!==payload)request.current={payload,key:crypto.randomUUID()};
      const response=await fetch('/api/customers',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...body,request:request.current.key})});
      if(response.status===401){setError('reauth');return}
      if(!response.ok){setError((await response.json()).error);return}
      if(body.action==='export'){
        const url=URL.createObjectURL(await response.blob());
        const link=document.createElement('a');link.href=url;link.download='Zingara_Customers.'+body.format;
        link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
        return;
      }
      const result=await response.json();
      start(()=>{
        if(body.action==='create')router.push('/customers?tab='+body.tab+'&id='+result.id+'#profile');
        router.refresh();
      });
    }catch{setError('Unable to confirm the request. Check the saved record before retrying.')}
    finally{setBusy(false)}
  }
  const feedback=error&&<div role="alert" className={s.error}>{error!=='reauth'&&error}{' '}
    <a className={s.link} href="/login?reauth=1" target="_blank" rel="noopener">Sign in again ↗</a></div>;
  return {save,feedback,busy:busy||pending};
}
export function EditProfile({tab,id,revision,scope,values}:{scope:string[];values:Record<string,string>} & Props){
  const {save,busy,feedback}=useCommand();
  const person=tab==='customers';
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const venue=form.get('venue');
    form.delete('venue');
    void save({action:id?'edit':'create',tab,id,revision,venue,values:Object.fromEntries(form)});
  }
  return <form className={s.form} onSubmit={submit}>
    {!id&&<label>Venue<select className="field" name="venue" required defaultValue={scope.length===1?scope[0]:''}>
      <option value="" disabled>Choose venue</option>
      {scope.map(v=><option value={v} key={v}>{venues[v as Venue]}</option>)}
    </select></label>}
    {(person?['Contact details','Guest preferences']:['Company details','Billing address']).map((section,index)=>
      <section className={w.group} key={section}>
      <h3>{section}</h3>
      <div className={w.fields}>{Object.entries(person?personFields:companyFields).filter(([key])=>{
        const secondary=person?['dietary','notes'].includes(key):key.startsWith('billing')&&key!=='billingEmail';
        return secondary===(index===1);
      }).map(([key,label])=><label className={['name','dietary','notes','billingCountry'].includes(key)?w.full:undefined} key={key}>{label}
      {['notes','dietary'].includes(key)?<textarea className="field" rows={3} maxLength={2000} name={key} defaultValue={values[key]}/>:
        <input className="field" name={key} type={key.toLowerCase().includes('email')?'email':'text'} required={['name','legalName'].includes(key)}
          maxLength={254} defaultValue={values[key]}/>}
    </label>)}</div>
      </section>)}
    <button className="primary" disabled={busy}>{id?'Save changes':person?'Create customer':'Create company'}</button>{feedback}
  </form>
}
export function Command({data,label,children}:{data:Payload;label:string;children?:ReactNode}){
  const {save,busy,feedback}=useCommand();
  return <form className={s.tools} onSubmit={e=>{
    e.preventDefault();
    void save({...data,...Object.fromEntries(new FormData(e.currentTarget))});
  }}>{children}<button className="secondary" disabled={busy}>{label}</button>{feedback}</form>
}
export function ExportCustomers({filter,crm}:{filter:DirectoryFilter;crm:boolean}){
  const {save,busy,feedback}=useCommand();
  const [warning,setWarning]=useState('');
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const selectedIds=form.get('selection')==='selected'?form.getAll('customer'):null;
    if(selectedIds&&!selectedIds.length){setWarning('Select at least one customer on this page.');return}
    setWarning('');
    void save({action:'export',columns:form.getAll('columns'),format:form.get('format'),search:filter.search??'',
      archived:filter.archived||'active',venue:filter.venue||'all',from:form.get('from'),to:form.get('to'),kind:form.get('kind'),
      selectedIds,marketing:false,scopes:[form.get('scope')]});
  }
  return <EditorAction title="Export customers" icon={<Download size={15} aria-hidden/>} busy={busy}>
    <form className={s.form} id="customers-export" onSubmit={submit}>
      <div className={w.fields}>
        <label>Export selection<select className="field" name="selection">
          <option value="all">All matching customers</option><option value="selected">Selected customers</option>
        </select></label>
        <label>Export scope<select className="field" name="scope">{Object.entries(customerExportScopes)
          .map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
        <label>Booking type<select className="field" name="kind">{Object.entries(kinds)
          .map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
        <label>Export format<select className="field" name="format"><option value="csv">CSV</option><option value="xlsx">Excel</option></select></label>
      </div>
      <div className={w.fields}><label>Show from<DateField className="field" name="from" type="date"/></label>
        <label>Show to<DateField className="field" name="to" type="date"/></label></div>
      <h3>Columns</h3><div className={w.choices}>{availableColumns(crm).map(key=><label key={key}>
        <input type="checkbox" name="columns" value={key} defaultChecked={defaultColumns.includes(key)}/> {customerExportColumns[key]}
      </label>)}</div>
      <p className={s.sub}>{archiveOptions[filter.archived as keyof typeof archiveOptions]??'Active'} · Refund data unavailable. Marketing consent unverified.</p>
      <div className={s.actions}><button className="primary" disabled={busy}>{busy?'Preparing…':'Download customers'}</button></div>
      {warning&&<p role="alert">{warning}</p>}{feedback}
    </form>
  </EditorAction>
}
