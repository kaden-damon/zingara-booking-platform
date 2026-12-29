'use client';

import {directPreview,inCents} from '../../lib/direct-reduction';
import {ShowField} from '../picker';
import {Editor as Drawer} from '../settings/editor';
import {Surface} from '../settings/surface';
import {Gift,CalendarDays,Building2} from 'lucide-react';
import {SettingsModule} from '../settings/module';
import c from '../settings/settings.module.css';
import {EftFields} from '../payments/eft-fields';
import {saleSection,StaffPricing} from '../bookings/new/StaffPricing';
import {StaffAgreement} from '../book/agreement';
import {useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import type {CorporateBuyoutPackage} from '@/lib/corporateBuyouts';
import type {BookingAddon} from '@/lib/zingaraDemo';
import {getBookingAddonCatalogue,getBookingAddonSuggestions,getBookingDietaryAddonId} from '@/lib/bookingAddons';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {corporateChecklistItems,getChecklistStatusLabel,type CorporateBookingOperations} from '@/lib/corporateBookingOperations';
import {corporateTerms,showPreference} from '../../lib/corporate-request';
import type {corporateCreate,corporateRecord} from '../../lib/corporate-desk';
import type {Split,Terms} from '../../lib/corporate-proof';
import {money,showDate,venues,zones,type Venue,type Zone} from '../../lib/common';
import {useEditorAccess} from '../bookings/editor-access';
import s from '../desk.module.css';
import w from '../bookings/workspace.module.css';
import {Agreement} from './agreement';

type NewData=ReturnType<typeof corporateCreate>;
type RecordData=ReturnType<typeof corporateRecord>;
type Form=FormEvent<HTMLFormElement>;
type Commit=(input:Record<string,unknown>)=>void;
const toCents=(value:string)=>Math.round(Number(value)*100);
const rands=(amount:number)=>(amount/100).toFixed(2);
const form=(e:Form)=>{e.preventDefault();return Object.fromEntries(new FormData(e.currentTarget)) as Record<string,string>};
const fields=s.card+' '+s.form;

function useSave(lock?:ReturnType<typeof useEditorAccess>){
  const router=useRouter();
  const [busy,wait]=useState(false),[error,setError]=useState(''),[reauth,recheck]=useState(false);
  const active=useRef(false);
  const key=useRef<{fingerprint:string;request:string;duplicateReview?:string}|null>(null);
  async function save(data:Record<string,unknown>){
    if(active.current||lock&&!lock.enabled)return;
    const payload={...data,...lock?.identity()};
    const fingerprint=JSON.stringify(payload);
    if(key.current?.fingerprint!==fingerprint)key.current={fingerprint,request:crypto.randomUUID()};
    active.current=true;wait(true);setError('');recheck(false);
    try{
      const attempt=key.current;
      async function post(){
        const response=await fetch('/api/corporate',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({...payload,request:attempt.request,duplicateReview:attempt.duplicateReview})});
        return {response,result:await response.json().catch(()=>null)};
      }
      let {response,result}=await post();
      if(data.action==='create'&&response.status===409&&result?.duplicateReview&&Array.isArray(result.duplicates)&&!attempt.duplicateReview){
        if(!window.confirm('Potential duplicate booking found.\n\nA '+data.guests+'-guest booking already exists for this customer and show ('+
          result.duplicates.join(', ')+').\n\nReview the existing booking before continuing. Select OK only if this is a legitimate separate booking.')){
          setError('Booking creation stopped for duplicate review.');
          return;
        }
        attempt.duplicateReview=result.duplicateReview;
        ({response,result}=await post());
      }
      if(!response.ok||!result){
        if(result?.lockLost)lock?.lost();
        if(response.status===401||response.status===403)recheck(true);
        setError(result?.error||'Check the saved agreement before retrying.');
        return;
      }
      lock?.dispose();
      if(data.action==='package'||lock)router.refresh();
      else router.push('/corporate?ref='+encodeURIComponent(result.ref));
    }catch{setError('Connection lost. Retry with the same details to check the saved record.')}
    finally{active.current=false;wait(false)}
  }
  return {save,busy,message:<>{error&&<p role="alert" className={s.error}>{error}</p>}
    {reauth&&<a href="/login?reauth=1" className={s.link} target="_blank" rel="noreferrer">Sign in again ↗</a>}</>};
}

export function PackageEditor({venue,item}:{venue:Venue;item:CorporateBuyoutPackage}){
  const {save,message,busy}=useSave();
  function submit(e:Form){
    const v=form(e);
    save({action:'package',venue,package:item.id,displayName:v.title,description:v.description,total:toCents(v.total)});
  }
  return <SettingsModule title={item.displayName} icon={Gift} caption={'v'+item.version}
    context={item.venueKey==='all'?'Shared package':venues[venue]} busy={busy}
    summary={<><b className="money">{money(Math.round(item.totalAmount*100))}</b>
      <span>{item.includedGuestCount} guests included</span></>}>
    <p className={s.sub}>{venues[venue]} · Version {item.version} · {item.includedGuestCount} guests included</p>
    <form key={item.version} className={s.form} onSubmit={submit}>
      <label>Package name<input className="field" required name="title" defaultValue={item.displayName} maxLength={120}/></label>
      <label>Package total (R)<input className="field" name="total" type="number" required min="0.01" step="0.01" defaultValue={item.totalAmount}/></label>
    <label>Description<textarea className="field" rows={4} maxLength={1000} name="description" defaultValue={item.description}/></label>
    {message}<div className={c.footer}><button className="primary" disabled={busy}>{busy?'Saving…':'Save new version'}</button></div>
    </form>
  </SettingsModule>;
}

type SeatingProps={show:Pick<NewData['show'],'sections'>;seating:Split[];set:(value:Split[])=>void;assigned?:string[];rates?:NewData['rates'];rateKey?:string};
function Seating({show,seating,set,assigned,rates=[],rateKey=''}:SeatingProps){
  function update(zoneId:Zone,pax:number){
    const kept=seating.filter(a=>a.zoneId!==zoneId);
    if(!pax)set(kept);
    else if(!seating.some(a=>a.zoneId===zoneId))set([...kept,{zoneId,pax}]);
    else set(seating.map(a=>a.zoneId===zoneId?{zoneId,pax}:a));
  }
  return <><h3>Seating · {seating.reduce((n,a)=>n+a.pax,0)} allocated</h3>
    <div className={w.fields}>{show.sections.map(a=>saleSection(a,rates,rateKey)).map(({zone,limit,hint})=><label key={zone}><span className="zone-key" data-zone={zone}>{zones[zone]} · {limit} available{hint}</span>
      <input className="field" type="number" min={0} max={limit} readOnly={assigned?.includes(zone)} aria-label={zones[zone]} value={seating.find(a=>a.zoneId===zone)?.pax??''}
        onChange={e=>update(zone,Number(e.target.value))}/></label>)}</div>
    {seating.length>1&&<label>Primary seating<select className="field" value={seating[0].zoneId}
      onChange={e=>set([...seating].sort((a,b)=>Number(b.zoneId===e.target.value)-Number(a.zoneId===e.target.value)))}>
      {seating.map(a=><option key={a.zoneId} value={a.zoneId}>{zones[a.zoneId]}</option>)}</select></label>}
  </>;
}

function Extras({show,items,change,fromEnquiry}:{show:NewData['show'];items:BookingAddon[];change:(v:BookingAddon[])=>void;fromEnquiry:boolean}){
  const catalogue=getBookingAddonCatalogue(show.venue,{includeCorporateBarTab:true});
  const [query,search]=useState('');
  const choices=(query?getBookingAddonSuggestions(query,catalogue):catalogue)
    .filter(a=>!items.some(i=>i.id===a.id)&&(!fromEnquiry||!getBookingDietaryAddonId(a)));
  const update=(id:string,data:Partial<BookingAddon>)=>change(items.map(a=>a.id===id?{...a,...data}:a));
  return <>
    <h3>Meals and add-ons</h3>
    {items.map(a=>{
      const source=fromEnquiry&&!!getBookingDietaryAddonId(a);
      const bar=a.id==='corporate-bar-tab';
      return <div className={w.panel} key={a.id}>
        <div className={s.bar}><b>{a.name}</b>{!source&&<button type="button" className="secondary" onClick={()=>change(items.filter(i=>i.id!==a.id))}>Remove</button>}</div>
        <div className={s.grid}>
          {!bar&&<label>Quantity<input className="field" required type="number" min="1" max="10000" readOnly={source} value={a.quantity||''}
            onChange={e=>update(a.id,{quantity:Number(e.target.value)})}/></label>}
          <label>{bar?'Total bar tab (R)':'Unit price (R)'}<input className="field" required type="number" step="0.01" min="0" defaultValue={a.unitPrice}
            readOnly={source||!bar&&!show.prices} onChange={e=>update(a.id,{unitPrice:Number(e.target.value)})}/></label>
        </div>
        <label>Item notes<input className="field" maxLength={500} value={a.description??''} readOnly={source}
          onChange={e=>update(a.id,{description:e.target.value})}/></label>
      </div>;
    })}
    <div className={s.grid}>
      <label>Find an add-on<input className="field" maxLength={120} value={query} onChange={e=>search(e.target.value)}/></label>
      <label>Catalogue<select className="field" value="" onChange={e=>{
        const next=choices.find(a=>a.id===e.target.value);
        if(next){change([...items,next]);search('')}
      }}>
        <option value="">Add an item</option>
        {choices.map(a=><option value={a.id} key={a.id}>{a.name} · {money(Math.round(a.price*100))}</option>)}
      </select></label>
    </div>
    {query.trim()&&show.prices&&<button type="button" className="secondary" onClick={()=>{
      change([...items,{id:'custom-'+crypto.randomUUID(),name:query.trim(),kind:'custom',price:0,quantity:1,unitPrice:0}]);search('');
    }}>Add custom item</button>}
  </>;
}

function DirectTerms({show,record,source,save,busy,data}:{data?:NewData;show:NewData['show'];record?:RecordData;source?:NewData['source'];save:Commit;busy:boolean}){
  const state=record?.state;
  const primary=(Object.keys(zones) as Zone[]).find(z=>zones[z]===source?.section);
  const [seating,set]=useState<Split[]>(state?.seating??(source&&primary?[{zoneId:primary,pax:source.guests}]:[]));
  const [ticket,price]=useState(state?rands(state.ticket):'');
  const [discount,reduce]=useState(rands(state?.discount??0)),[gratuity,service]=useState(rands(state?.gratuity??0));
  const [extras,change]=useState<BookingAddon[]>(state?.extras??source?.meals??[]);
  const addonTotal=extras.reduce((sum,a)=>sum+Math.round((a.unitPrice??0)*100)*(a.quantity??1),0);
  const [mixed,enable]=useState(false),[count,setCount]=useState(String(state?.guests??source?.guests??''));
  const [basis,selectBasis]=useState('unpaid');
  const online=basis==='deposit'||basis==='full';
  const [rateKey,setRate]=useState('');
  const priced=mixed||online||!!rateKey;
  const limited=show.pairLimit&&Number(count)===2&&record?.state.guests!==2;
  const pairOverride=!record&&show.pairOverride;
  const [promoCode,setPromoCode]=useState('');
  const promo={...(promoCode.trim()?{promoCode:promoCode.trim()}:{}),...(rateKey?{rateKey}:{})};
  const [counts,assign]=useState<Record<string,{comp:number;category:string}>>({});
  const [checking,wait]=useState(false),[message,warn]=useState('');
  const [checked,review]=useState<{selection:string;ticket:number;gratuity:number;total:number;discount:number;promoCode?:string;checkout?:Terms['checkout'];proof:string}>();
  const allocations=seating.map(({zoneId,pax})=>{
    const {comp=0,category='standard'}=mixed?counts[zoneId]??{}:{};
    return {zoneId,paidPax:pax-comp,complimentaryPax:comp,complimentaryCategory:category};
  });
  const selection=JSON.stringify({action:'review-allocation',show:show.id,version:data?.version,guests:Number(count),allocations,extras,...promo,...online?{option:basis}:{}});
  const result=priced&&selection===checked?.selection?checked:undefined;
  async function check(){
    if(checking)return;
    wait(true);warn('');review(undefined);
    try{
      const response=await fetch('/api/corporate',{method:'POST',headers:{'Content-Type':'application/json'},body:selection});
      const saved=await response.json();
      if(!response.ok){warn(saved.error||'Review the current allocation.');return}
      review({...saved,selection});
    }catch{warn('Unable to check the current amounts. Try again.')}
    finally{wait(false)}
  }
  const total=priced?(result?.total??0):toCents(ticket)+toCents(gratuity)-toCents(discount)+addonTotal;
  function submit(e:Form){
    const v=form(e);
    if(priced&&!result)return;
    save({guests:Number(v.guests),ticket:result?.ticket??toCents(ticket),discount:result?.discount??toCents(discount),
      gratuity:result?.gratuity??toCents(gratuity),extras,total,seating,...priced?{allocations,allocationProof:result?.proof,...promo}:{},
      ...record?{action:'amend'}:{action:'create',attending:v.attending,requests:v.requests,contact:v.contact,basis:online?'online':v.basis,
        ...(online?{option:basis}:{}),...(limited?{twoSeaterOverrideReason:v.override}:{}),
        ...(v.basis==='invoice-paid'?{eft:{amount:v.amount,received:v.received,bank:v.bank,note:v.note,confirmed:!!v.confirmed}}:{}),
        approval:v.approval,ageVersion:ageRestrictionPolicy.version,consent:!!v.consent}});
  }
  return <form className={fields} onSubmit={submit}>
    {data&&<Contact data={data}/>}
    <section className={w.group}>
    <label>Guests<input className="field" type="number" min="1" required name="guests" value={count} onChange={e=>{setCount(e.target.value);setRate('')}} readOnly={!!source?.quote}/></label>
    <Seating show={show} seating={seating} rates={!mixed&&seating.length<=1?data?.rates:undefined} rateKey={rateKey} set={value=>{set(value);setRate('')}}/>
    {data&&!source&&!mixed&&seating.length===1&&Number(count)===seating[0].pax&&<StaffPricing choices={data.rates} guests={Number(count)}
      zone={seating[0].zoneId} value={rateKey} change={key=>{setRate(key);setPromoCode('');warn('')}}/>}
    {!record&&!source&&<label><span><input type="checkbox" checked={mixed} onChange={e=>{enable(e.target.checked);setRate('');warn('');review(undefined)}}/> Split Zones / Paid + COMP</span></label>}
    {mixed&&seating.map(({zoneId,pax})=>{
      const {comp=0,category='standard'}=counts[zoneId]??{};
      return <div className={s.grid} key={zoneId}>
        <label>{zones[zoneId]} · COMP<input className="field" type="number" min={0} max={pax} value={comp}
          onChange={e=>assign({...counts,[zoneId]:{comp:Number(e.target.value),category}})}/></label>
        {!!comp&&<label>{zones[zoneId]} · Category<select className="field" value={category}
          onChange={e=>assign({...counts,[zoneId]:{comp,category:e.target.value}})}>
          <option value="standard">Standard COMP</option><option value="media">Media</option><option value="tradex">Tradex</option>
        </select></label>}
        <span>{Math.max(0,pax-comp)} Paid</span>
      </div>;
    })}
    </section>
    <section className={w.group}>
      <Extras show={show} items={extras} change={change} fromEnquiry={!!source}/>
      <p>Meals and add-ons · <strong className="money">{money(addonTotal)}</strong></p>
    </section>
    <section className={w.group}>
    <h3>Reviewed amounts</h3>
    <div className={w.fields}>{!priced&&<><label>Ticket total (R)<input className="field" type="number" min="0.01" step="0.01" required value={ticket}
      onChange={e=>price(e.target.value)}/></label>
      <label>Gratuity (R)<input className="field" type="number" min={0} step="0.01" required value={gratuity} onChange={e=>service(e.target.value)}/></label>
      {show.prices&&<label>Discount (R)<input className="field" type="number" min={0} step="0.01" required value={discount}
        onChange={e=>reduce(e.target.value)}/></label>}
      </>}
      {!record&&<label>Payment agreement<select className="field" name="basis" value={basis} onChange={e=>{selectBasis(e.target.value);warn('');if(!mixed)setPromoCode('')}}>
        <option value="unpaid">Unpaid</option>
        {!source&&<option value="full">Pay In Full Today</option>}
        {!source&&!show.fullOnly&&<option value="deposit">Deposit Only</option>}
        <option value="invoice-outstanding">Invoice outstanding</option>
        {show.reconcile&&<option value="invoice-paid">Invoiced – Paid In Full</option>}</select></label>}
    </div>
    {limited&&!(show.directSave&&pairOverride)&&(pairOverride?<label>Two-guest limit override reason<input className="field" required minLength={3} maxLength={500} name="override"/></label>:
      <p role="alert">The two-guest booking limit has been reached.</p>)}
    {priced&&rateKey!=='friends-family'&&<label>Promo code<input className="field" maxLength={80} autoComplete="off"
      value={promoCode} onChange={e=>{setPromoCode(e.target.value);warn('')}}/></label>}
    {priced&&!result&&<button type="button" className="secondary" disabled={busy||checking} onClick={check}>
      {checking?'Checking…':'Review allocation'}</button>}
    {priced&&message&&<p role="alert">{message}</p>}
    {result?.promoCode&&<p>Discount · {result.promoCode} · {money(result.discount)}</p>}
    {result&&<p>Tickets {money(result.ticket)} · Gratuity {money(result.gratuity)}</p>}
    {(!priced||result)&&<h2 className={s.bar}>Agreed total · <span className="money">{money(total)}</span></h2>}
    {result?.checkout&&<p>Payment {money(result.checkout.payment)} · Transaction fee {money(result.checkout.fee)} · Outstanding {money(total-result.checkout.payment)}</p>}
    {!!record?.paid&&<p className={s.sub}>Received {money(record.paid)} · {total<record.paid?'Unallocated '+money(record.paid-total):('Outstanding '+money(total-record.paid))}</p>}
    </section>
    {!record&&data&&show.reconcile&&basis==='invoice-paid'&&<EftFields today={data.today} key={total}/>}
    {!record&&<>
      {show.restricted&&!show.directSave&&<label>Management approval reason<input name="approval" className="field" minLength={3} maxLength={500} required/></label>}
      <StaffAgreement age={ageRestrictionPolicy.acknowledgement}/>
      <details><summary>Corporate payment terms</summary>{corporateTerms.map(line=><p key={line}>{line}</p>)}</details>
    </>}
    <button className="primary" disabled={busy||priced&&!result||limited&&!pairOverride}>{record?'Save agreement':source?'Convert enquiry':
      online&&result?.checkout?.payment===0?'Create booking':online?'Pay now · '+(result?.checkout?money(result.checkout.payment+result.checkout.fee)+' · ':'')+'Local only':'Create Corporate booking'}</button>
  </form>;
}


function Contact({data}:{data:NewData}){
  const source=data.source;
  return <section className={w.group}>
    <h3>Contact details</h3>
    <div className={w.fields}>
    <label>Company and Contact<select className="field" required name="contact" defaultValue={source&&data.contacts.length===1?data.contacts[0].key:''}>
      <option value="">Choose a linked contact</option>
      {data.contacts.map(c=><option key={c.key} value={c.key}>{c.company} · {c.name} · {c.email||c.phone}</option>)}
    </select></label>
    <label>Attending guest<input name="attending" maxLength={120} className="field" defaultValue={source?.attending}/></label>
    </div>
    <label>Requests<textarea name="requests" className="field" maxLength={2000} defaultValue={source?.requests}/></label>
  </section>;
}

function FullShow({data,save,busy}:{data:NewData;save:Commit;busy:boolean}){
  const [id,choose]=useState(data.packages[0]?.id);
  const pkg=data.packages.find(p=>p.id===id);
  if(!pkg)return <p>No active Buyout package is available.</p>;
  function submit(e:Form){
    const v=form(e);
    save({action:'buyout',contact:v.contact,attending:v.attending,requests:v.requests,package:id,
      expected:Number(v.expected),final:v.final?Number(v.final):null,agreed:v.agreed?toCents(v.agreed):null});
  }
  return <form onSubmit={submit} className={fields}>
    <Contact data={data}/>
    <label>Buyout package<select className="field" value={id} onChange={e=>choose(e.target.value)}>
      {data.packages.map(p=><option key={p.id} value={p.id}>{p.displayName} · {money(Math.round(p.totalAmount*100))}</option>)}
    </select></label>
    <p className={s.sub}>{pkg.description}</p>
    {pkg.exclusions.length>0&&<p>Excluded · {pkg.exclusions.join(', ')}</p>}
    <dl className={w.figures}>
      <dt>{pkg.includedGuestCount} guests included · Base</dt><dd>{money(Math.round(pkg.baseAmount*100))}</dd>
      <dt>Gratuity</dt><dd>{money(Math.round(pkg.gratuityAmount*100))}</dd><dt>VAT</dt><dd>{money(Math.round(pkg.vatAmount*100))}</dd>
    </dl>
    <div className={s.grid}>
      <label>Expected guests<input name="expected" type="number" min="1" className="field" required/></label>
      <label>Final guests<input name="final" type="number" min="1" className="field"/></label>
    </div>
    <label>Agreed package total (R)<input key={id} type="number" step="0.01" min="0.01" name="agreed" className="field" placeholder={pkg.totalAmount.toFixed(2)}/></label>
    {data.show.review.length>0&&<p>Existing bookings to review · {data.show.review.length} bookings · {data.show.review.reduce((n,b)=>n+b.guests,0)} guests</p>}
    <button disabled={busy} className="primary">Create Buyout</button>
  </form>;
}

export function Create({data,buyout}:{data:NewData;buyout:boolean}){
  const {show,source,contacts,version}=data;
  const {busy,message,save}=useSave();
  const submit:Commit=details=>save({...details,show:show.id,search:data.search,version,...source?{enquiry:source.ref}:{}});
  const allowed=buyout?show.buyoutAllowed:show.direct;
  return <>
    <h1>{source?'Convert enquiry':buyout?'Full Show Buyout':'Corporate Direct'}</h1>
    {source&&<section className={s.card}><h2>{source.company} · {source.ref}</h2>
      <p>{source.name} · {source.email} · {source.guests} guests · {source.section}</p>
      {source.preference&&showPreference(source.preference).map(([name,value])=><p className={s.sub} key={name}>{name} · {value}</p>)}
      {source.quote&&<Link className={s.link} prefetch={false} href={'/quotes?ref='+source.ref}>
        {source.quote.reference} · v{source.quote.version} · {money(source.quote.totalCents)} · {source.quote.status}</Link>}
    </section>}
    <div className={w.context}>
    <Surface title={showDate(show.date)+' · '+show.time} icon={<CalendarDays aria-hidden/>}
      status={<small>{show.buyout?'Buyout':show.status.replaceAll('_',' ')}</small>}>
      <form className={s.form} method="get" action="/corporate">
      {source&&<input type="hidden" name="enquiry" value={source.ref}/>}
      {buyout&&<input type="hidden" name="mode" value="buyout"/>}
        <label>Show<ShowField name="show" className="field" defaultValue={show.id}>
          {data.choices.map(c=><option data-day={c.date} key={c.id} value={c.id}>{showDate(c.date)} · {c.time} · {venues[c.venue]} · {c.buyout?'Buyout':c.status.replaceAll('_',' ')}</option>)}
        </ShowField></label>
        {!source&&<label>Find company or contact<input name="q" className="field" defaultValue={data.search} maxLength={160}/></label>}
      <div className={s.actions}><button className="secondary">Apply selection</button>
        {(!allowed||contacts.length>0)&&<Link className={s.link} href="/customers?tab=companies" prefetch={false}>Companies and contacts</Link>}</div>
      </form>
    </Surface>
    {data.more&&<p className={s.sub}>Showing 50 matches. Narrow your search.</p>}
    {!allowed?<p className={s.card} role="alert">Choose an eligible show.</p>:!contacts.length?
      <Surface title={data.search?'No matching contacts':'No linked contacts'} icon={<Building2 aria-hidden/>}>
        <p role="alert">Link the company and contact at this venue in Customers first.</p>
        <div className={s.actions}><Link className="secondary" href="/customers?tab=companies" prefetch={false}>Companies and contacts</Link>
          {data.search&&<Link prefetch={false} className={s.link} href={'/corporate?show='+show.id+(buyout?'&mode=buyout':'')+(source?'&enquiry='+encodeURIComponent(source.ref):'')}>Clear search</Link>}
        </div>
      </Surface>:null}
    </div>
    {allowed&&contacts.length>0&&(buyout?<FullShow data={data} busy={busy} save={submit}/>:<DirectTerms data={data} show={show} save={submit} source={source} busy={busy}/>)}
    {message}
  </>;
}

const notes={
  eventRequirements:'Event requirements',runningOrder:'Running order',dietaryNotes:'Dietary notes',accessibilityNotes:'Accessibility notes',
  gratuityAllocation:'Gratuity allocation',functionNotes:'Function notes',wristbandDetails:'Wristbands',alcoholRestrictions:'Alcohol restrictions',
  barLimitInstructions:'Bar limit instructions',settlementContact:'Settlement contact',barRequests:'Bar requests',
  specialRequests:'Special requests',employeeName:'Employee',managerName:'Manager',
};
type EditProps={record:RecordData;save:Commit;busy:boolean};
function FunctionPlan({record,save,busy}:EditProps){
  const plan=record.state.operations;
  function submit(e:Form){
    const values=form(e);
    const operations={...plan,...Object.fromEntries(Object.keys(notes).map(k=>[k,values[k]])),barServicePlan:values.barServicePlan,
      operationalBarLimit:values.limit===''?null:Number(values.limit),checklist:Object.fromEntries(corporateChecklistItems.map(item=>[
        item.id,{status:values[item.id],note:values[item.id+'-note']}]))};
    save({action:'operations',operations});
  }
  return <form onSubmit={submit} className={fields}>
    <h2>Function details</h2>
    {([
      ['Guest arrangements',['eventRequirements','runningOrder','dietaryNotes','accessibilityNotes','specialRequests','wristbandDetails']],
      ['Service and settlement',['barRequests','barLimitInstructions','alcoholRestrictions','settlementContact','gratuityAllocation','functionNotes']],
      ['Team',['employeeName','managerName']],
    ] as const).map(([name,keys])=><section key={name} className={w.group}>
      <h3>{name}</h3>
      <div className={s.grid}>
        {keys.map(k=><label key={k}>{notes[k]}
          <textarea className="field" name={k} defaultValue={plan[k]} maxLength={['managerName','employeeName'].includes(k)?200:
            ['wristbandDetails','settlementContact'].includes(k)?500:4000}/></label>)}
      </div>
    </section>)}
    <div className={w.group}><h3>Bar service</h3>
    <div className={w.fields}>
      <label>Bar service<select className="field" name="barServicePlan" defaultValue={plan.barServicePlan}>
        <option value="not-confirmed">Not confirmed</option><option value="limited">Limited</option>
        <option value="no-bar-tab">No Bar Tab</option><option value="open">Open Bar Tab</option>
      </select></label>
      <label>Operational bar limit (R)<input className="field" type="number" min="0" step="0.01" name="limit" defaultValue={plan.operationalBarLimit??''}/></label>
    </div>
    <p className={s.sub}>Service limits and checklist entries do not record a payment.</p>
    </div>
    <details className={w.disclosure}><summary>Function checklist</summary><div className={s.form}>
      {corporateChecklistItems.map(item=><div key={item.id} className={s.grid}>
        <label>{item.label}<select className="field" name={item.id} defaultValue={plan.checklist[item.id].status}>
          {(['needs-attention','complete','not-applicable'] as CorporateBookingOperations['checklist']['payment-full']['status'][]).map(status=>
            <option key={status} value={status}>{getChecklistStatusLabel(status)}</option>)}
        </select></label>
        <label>Note<input className="field" maxLength={1000} name={item.id+'-note'} defaultValue={plan.checklist[item.id].note}/></label>
      </div>)}
    </div></details>
    <button className="primary" disabled={busy}>Save function details</button>
  </form>;
}

function ZonePlan({record,save,busy}:EditProps){
  const [seating,set]=useState(record.state.seating);
  const direct=record.canReseat,remaining=record.state.guests-seating.reduce((sum,a)=>sum+a.pax,0);
  const count=record.state.guests-remaining;
  const resize=record.eligibleAttendance&&remaining!==0&&count>0;
  const unchanged=JSON.stringify(seating)===JSON.stringify(record.state.seating);
  const assigned=record.tables.map(t=>t.zone);
  return <form className={fields} onSubmit={e=>{e.preventDefault();save(resize?{action:'attendance',seating,count}:{action:direct?'zone-entitlements-updated':'allocation',seating})}}>
    <Seating show={direct?{sections:record.show.allocationSections}:record.show} seating={seating} set={set} assigned={assigned}/>
    {direct&&<p className={s.sub} aria-live="polite">{resize?`${record.state.guests} → ${count} guests · Agreed total unchanged`:<>{record.state.guests} guests · {remaining<0?-remaining+' over':remaining+' remaining'}</>}</p>}
    {assigned.length>0&&<p className={s.sub}>Release assigned tables in Floor Studio before changing their zone counts.</p>}
    <button className="primary" disabled={busy||unchanged||!resize&&(remaining<0||direct&&remaining!==0)}>{resize?'Save attendance':'Save seating allocation'}</button>
  </form>;
}

function ReduceGuests({record,save,busy}:EditProps){
  const {basis,fit}=record.reduction!;
  const [count,setCount]=useState(''),[disposition,choose]=useState('review-refund');
  const guests=Number(count);
  const preview=directPreview(basis,guests,disposition);
  const ordinary=directPreview(basis,guests,'review-refund');
  const blocked=guests===2&&record.show.pairLimit;
  const explain=!basis.operationalAuthority;
  return <form className={s.form} onSubmit={e=>{
    const data=form(e);
    if(preview&&!blocked)save({action:'reduce',count:guests,reason:data.reason,disposition,preview});
  }}>
    <p className={s.sub}>{record.ref} · {basis.guestCount} guests · {money(record.state.total)}</p>
    <label>New guest count<input className="field" type="number" required min={1} max={basis.guestCount-1}
      value={count} onChange={e=>{setCount(e.target.value);choose('review-refund')}}/></label>
    {blocked?<p role="alert">The show has reached its two-guest limit.</p>:ordinary&&<>
      <label>Released value<select className="field" value={disposition} onChange={e=>choose(e.target.value)}>
        <option value="review-refund">Review any refund</option>
        {directPreview(basis,guests,'bar-credit')&&<option value="bar-credit">Transfer to bar credit</option>}
        {directPreview(basis,guests,'outstanding-balance')&&<option value="outstanding-balance">Apply to balance</option>}
      </select></label>
      {!!preview?.gratuityTransferred&&<small>Includes {money(inCents(preview.gratuityTransferred))} eligible gratuity.</small>}
      {preview&&<div className={w.panel} role="status">
        <p className={s.sub}>{basis.guestCount} → {guests} guests · {preview.fullRefundWindow?'At least seven days’ notice':preview.operationalException?.waivePenalty?'Penalty waived':'Late cancellation'}</p>
        <dl className={w.figures}>
          <dt>New total</dt><dd>{money(inCents(preview.totalRetainedValue))}</dd>
          <dt>Outstanding</dt><dd>{money(inCents(preview.newOutstanding))}</dd>
          <dt>Bar tab</dt><dd>{money(inCents(preview.barTabAmount))}</dd>
          <dt>Refund review</dt><dd>{money(inCents(preview.refundReviewAmount))}</dd>
          <dt>Forfeited</dt><dd>{money(inCents(preview.forfeitedAmount)+inCents(preview.gratuityForfeitedAmount))}</dd>
        </dl>
        <p className={s.sub}>Original receipts and add-ons stay on file. No automatic refund.</p>
        {fit&&guests<fit.minimum&&<p>Assigned tables will be released to Floor Studio.</p>}
      </div>}
      {explain&&<label>Reason for change<input className="field" name="reason" maxLength={500} required minLength={record.show.restricted?3:1}/></label>}
    </>}
    <div className={s.actions}><button className="primary" disabled={busy||blocked||!preview}>Save reduction</button></div>
  </form>;
}

export function Editor({record}:{record:RecordData}){
  const [panel,select]=useState('');
  const [count,setCount]=useState('');
  const lock=useEditorAccess(record.ref);
  const {busy,message,save}=useSave(lock);
  const {show,state}=record;
  const props:EditProps={record,busy:busy||!lock.enabled,save:input=>save({...input,version:record.version})};
  const begin=(name:string)=>{select(name);lock.begin()};
  if(record.recovery)return <>
    {!panel?<button className="secondary" onClick={()=>begin('reinstate')}>Review reinstatement</button>:<>
      {lock.controls}
      <p>Restore {state.guests} guests. Tables will need assigning in Floor Studio.</p>
      <div className={s.actions}>
        <button className="secondary" disabled={busy} onClick={()=>{lock.dispose();select('')}}>Cancel</button>
        <button className="primary" disabled={props.busy} onClick={()=>props.save({action:'reinstate'})}>Reinstate booking</button>
      </div>
    </>}
    {message}
  </>;
  return <>
    {panel&&panel!=='reduce'?<div className={s.actions}><button className="secondary" disabled={busy} onClick={()=>{lock.dispose();select('')}}>Cancel editing</button>{lock.controls}</div>:
      <div className={w.actionGrid}>
        {record.active&&<button className="secondary" onClick={()=>begin('function')}>Edit function details</button>}
        {record.active&&!state.reduction&&!state.buyout&&!state.distribution&&show.prices&&show.direct&&<button className="secondary" onClick={()=>begin('amend')}>Edit agreement</button>}
        {record.reduction&&<button className="secondary" aria-haspopup="dialog" aria-expanded={panel==='reduce'} onClick={()=>begin('reduce')}>Reduce guests</button>}
        {record.increase&&<button className="secondary" onClick={()=>{setCount('');begin('increase')}}>Add guests</button>}
        {record.canReconcile&&<button className="secondary" onClick={()=>begin('components')}>Reconcile Buyout</button>}
        {(record.canReseat||state.buyout&&show.plan)&&<button className="secondary" onClick={()=>begin('allocation')}>Allocate zones</button>}
        {state.buyout&&show.manage&&state.entitlement<state.guests&&<button className="secondary" onClick={()=>begin('entitlement')}>Ticket entitlement</button>}
        {state.buyout&&show.manage&&!record.paid&&!record.tables.length&&<button className="secondary" onClick={()=>begin('release')}>Release Buyout</button>}
      </div>}
    {panel==='components'&&<Agreement {...props}/>}
    {panel==='function'&&<FunctionPlan {...props}/>}
    {panel==='reduce'&&record.reduction&&<Drawer title="Reduce guests" compact busy={busy} onDismiss={()=>{lock.dispose();select('')}}>
      <div className={c.task}>{lock.controls}<ReduceGuests {...props}/>{message}</div>
    </Drawer>}
    {panel==='increase'&&record.increase&&<form className={fields} onSubmit={e=>props.save({action:'increase',count:Number(count),reason:form(e).reason})}>
      <label>New guest count<input className="field" required type="number" min={record.increase.minimum}
        max={record.increase.limit} value={count} onChange={e=>setCount(e.target.value)}/></label>
      <p className={s.sub}>Current guests · {state.guests} · Agreed total stays {money(state.total)}</p>
      {record.increase.fit&&Number(count)>record.increase.fit.maximum&&
        <p role="status">The assigned tables will be released. Assign new tables in Floor Studio.</p>}
      {!show.directSave&&<label>{show.restricted?'Management approval reason':'Reason for change'}<input className="field" name="reason" maxLength={500} minLength={show.restricted?3:1} required/></label>}
      <button className="primary" disabled={props.busy}>Save guest count</button>
    </form>}
    {panel==='amend'&&<DirectTerms {...props} show={show}/>}
    {panel==='allocation'&&<ZonePlan {...props}/>}
    {panel==='entitlement'&&<form className={fields} onSubmit={e=>props.save({action:'entitlement',count:Number(form(e).count)})}>
      <label>Tickets for this Buyout<input className="field" required min={state.entitlement+1} max={state.guests} name="count" type="number"/></label>
      <button className="primary" disabled={props.busy}>{record.balance?'Set entitlement':'Issue tickets'}</button></form>}
    {panel==='release'&&<form className={fields} onSubmit={e=>props.save({action:'release',reason:form(e).reason})}>
      <label>Release reason<input className="field" required name="reason" maxLength={500}/></label>
      <button className="primary" disabled={props.busy}>Release show</button></form>}
    {panel!=='reduce'&&message}
  </>;
}
