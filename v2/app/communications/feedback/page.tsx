import Link from 'next/link';
import {redirect} from 'next/navigation';
import {FilePenLine,MessageSquareText,Send} from 'lucide-react';
import {requireActor} from '../../../lib/auth';
import {canStaff} from '../../../lib/staff';
import {venues,showDate,type Venue} from '../../../lib/common';
import {bookingFeedback,installBookingFeedback} from '../../../lib/communications-feedback';
import {Detail,DetailPanel} from '../../bookings/detail';
import {SettingsModule} from '../../settings/module';
import {Pagination} from '../../pagination';
import {FilterPanel} from '../../filter-panel';
import {FilterChips} from '../../filter-chips';
import {Template,Preview,FollowUp} from './actions';
import {confidence,devices,scores} from './labels';
import grid from '../../settings/settings.module.css';
import c from '../mail.module.css';
import s from '../../desk.module.css';

const path='/communications/feedback';
const stamp=(at:number)=>new Date(at).toLocaleString('en-ZA',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Johannesburg'});
const ease={easy:'Easy',neutral:'Neutral',difficult:'Difficult'};
export default async function Feedback({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const user=await requireActor();
  if(!canStaff(user,'communications:manage'))redirect('/');
  const params=await searchParams;
  const get=(key:string)=>typeof params[key]==='string'?params[key].slice(0,64):'';
  installBookingFeedback();
  const labels:Record<string,string>={venue:'Venue',rating:'Rating',device:'Device',showDateDifficulty:'Show and date',
    seatingDifficulty:'Seating',checkoutDifficulty:'Checkout',paymentConfidence:'Payment confidence',
    contactRequest:'Contact request',contacted:'Contact',reply:'Reply',status:'Status'};
  const filters=Object.fromEntries(Object.keys(labels).filter(key=>get(key)).map(key=>[key,get(key)]));
  const {items,scope,total,page,pages,template,revision,approval}=bookingFeedback(user,{...filters,id:get('id'),page:get('page')});
  const options:Record<string,Record<string,string>>={venue:Object.fromEntries(scope.map(v=>[v,venues[v as Venue]])),
    rating:Object.fromEntries([5,4,3,2,1].map(n=>[n,n+' ★'])),device:devices,showDateDifficulty:ease,seatingDifficulty:ease,
    checkoutDifficulty:ease,paymentConfidence:confidence,contactRequest:{requested:'Requested',not_requested:'Not requested'},
    contacted:{contacted:'Contacted',not_contacted:'Not contacted'},reply:{replied:'Replied',not_replied:'No reply'},
    status:{submitted:'Submitted',resolved:'Resolved'}};
  const link=(n:number,id='')=>path+'?'+new URLSearchParams({...filters,page:String(n),...(id?{id}:{})});
  const focus=items.find(row=>row.detail);
  const detail=focus?.detail;
  return <div className={s.wrap}>
    <div className={s.top}><h1>Booking feedback</h1><span className={s.sub}>Private · Awaiting campaign approval</span></div>
    <div className={grid.modules}>
      <SettingsModule title="Invitation template" symbol={<FilePenLine aria-hidden/>} caption={revision?'v'+revision:'Default'}
        summary={<b>{template.subject}</b>}>
        <Template key={revision} template={template} revision={revision}/>
      </SettingsModule>
      {approval&&<SettingsModule title="Approval preview" symbol={<Send aria-hidden/>} caption="Staff only"
        summary={<><b>{approval.eligibleCount} eligible</b><span>Customer delivery off</span></>}>
        <Preview approvers={approval.approvers} revision={revision}/>
      </SettingsModule>}
    </div>
    <div className={c.head}><h2>Guest responses</h2><span>{total} results</span></div>
    <FilterPanel><form className={c.tools} key={link(1)} action={path}>
      {Object.entries(labels).map(([key,label])=><select key={key} name={key} className="field" aria-label={label} defaultValue={filters[key]??''}>
        <option value="">{label}</option>
        {Object.entries(options[key]).map(([value,name])=><option key={value} value={value}>{name}</option>)}
      </select>)}
      <button className="secondary">Apply</button><Link href={path} className={s.link}>Clear</Link>
    </form></FilterPanel>
    <FilterChips path={path} params={new URLSearchParams(filters)} labels={labels}
      values={Object.fromEntries(Object.entries(filters).map(([key,value])=>[key,options[key]?.[value]]))}/>
    <div className={s.list}>
      {!items.length&&<p className={c.empty}><MessageSquareText size={20} aria-hidden/>No matching feedback.</p>}
      {items.map(row=><Link key={row.id} href={link(page,row.id)} className={s.row} prefetch={false} scroll={false}>
        <div><b>{row.ref} · {row.content.rating} / 5</b><small>{venues[row.venue]} · {showDate(row.date)} · {row.time}</small></div>
        <span>{devices[row.content.bookingDevice]}</span>
        <span>{row.replied?'Replied':row.contacted?'Contacted':row.content.contactRequested?'Contact requested':options.status[row.status]}</span>
        <small>{stamp(row.submitted)}</small>
      </Link>)}
      <Pagination page={page} pages={pages} total={total} href={link} label="Feedback pages"/>
    </div>
    {focus&&detail&&<Detail key={focus.id} back={link(page)} id="feedback" heading={<h2>{focus.ref} · Booking feedback</h2>}
      label="Booking feedback" tabs={['Response','Contact','History']}>
      <DetailPanel name="Response">
        <p>{venues[focus.venue]} · {showDate(focus.date)} · {focus.time}</p>
        {Object.entries(scores).map(([key,label])=><p key={key}>{label} · {focus.content[key as keyof typeof scores]} / 5</p>)}
        <p>Device · {devices[focus.content.bookingDevice]}</p><p>Payment confidence · {confidence[focus.content.paymentConfidence]}</p>
        <p className={s.copy}>{focus.content.comment||'No written feedback.'}</p>
      </DetailPanel>
      <DetailPanel name="Contact">
        <p>{focus.content.contactRequested?'Contact requested':'No contact request'}</p>
        {detail.contact?<p>{detail.contact.name}<br/>{detail.contact.email}<br/>{detail.contact.phone}</p>:<p>Current guest contact unavailable.</p>}
        <FollowUp id={detail.id} revision={detail.revision} contacted={detail.contacted} canReply={!!detail.contact}/>
      </DetailPanel>
      <DetailPanel name="History">
        {detail.actions.map((entry,index)=><section className={s.card} key={index}>
          <b>{entry.kind==='reply'?'Reply filed':entry.kind==='mark'?'Contacted':'Contact mark removed'}</b>
          <small>{entry.staff} · {stamp(entry.at)}</small>
          {entry.message&&<p className={s.copy}>{entry.message}</p>}
        </section>)}
        <p>Submitted · {stamp(focus.submitted)}</p>
      </DetailPanel>
    </Detail>}
  </div>;
}
