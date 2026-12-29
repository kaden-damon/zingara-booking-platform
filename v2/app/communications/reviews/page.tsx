import {Pagination} from '../../pagination';
import {EditorAction} from '../../settings/editor';
import {MailPlus} from 'lucide-react';
import {FilterChips} from '../../filter-chips';
import c from '../mail.module.css';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {RequestError} from '../../../lib/access';
import {requireActor} from '../../../lib/auth';
import {canStaff} from '../../../lib/staff';
import {showDate,venues,type Venue} from '../../../lib/common';
import {installReviews,publication,reviewContent,type Review} from '../../../lib/communications-reviews';
import {reviewList} from '../../../lib/communications-report';
import {Bulk,Invite,Moderate,ShareReview} from './actions';
import s from '../../desk.module.css';

const path='/communications/reviews';
const filters={
  status:[['needs_review','Needs review'],['published','Published'],['not_published','Not published'],['all','All statuses']],
  rating:[['all','All ratings'],...[5,4,3,2,1].map(n=>[String(n),n+' ★'])],
  contact:[['all','All contacts'],['contact_requested','Contact requested'],['contacted','Contacted'],['not_contacted','Not contacted']],
  reply:[['all','All replies'],['replied','Replied'],['not_replied','Not replied']],
  privacy:[['all','All privacy settings'],['private','Private'],['public','Public']],
};
function choices(item:Review,hasReply:boolean){
  const allowed=publication(item);
  const actions=[];
  if(allowed.named)actions.push(['publish','Publish with name']);
  if(allowed.anonymous)actions.push(['publish_anonymous','Publish anonymously']);
  if(item.status==='published'){
    actions.push(['unpublish','Unpublish'],item.featured?['unfeature','Remove feature']:['feature','Feature']);
  }else if(item.status==='needs_review')actions.push(['do_not_publish','Do not publish']);
  if(!item.contacted)actions.push(['contact','Mark contacted']);
  else if(!hasReply)actions.push(['undo_contact','Undo contact']);
  return actions;
}
export default async function Reviews({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const user=await requireActor();
  if(!canStaff(user,'communications:manage'))redirect('/');
  installReviews();
  const params=await searchParams,query=new URLSearchParams();
  for(const key of [...Object.keys(filters),'venue','q','page','id']){
    const value=params[key];
    if(value&&typeof value==='string')query.set(key,value.slice(0,100));
  }
  let data;
  try{data=reviewList(user,query)}
  catch(e){
    if(e instanceof RequestError)return <div className={s.wrap}><p role="alert">{e.message}</p><Link href={path}>Clear filters</Link></div>;
    throw e;
  }
  const {item,rows,count,pages,page,history,replies}=data;
  const content=item?reviewContent(item):null;
  const shared=query.size===1&&!!query.get('id');
  function link(id='',p=page){
    if(shared&&!id)return path;
    const next=new URLSearchParams(query);
    next.set('page',String(p));
    if(id)next.set('id',id);else next.delete('id');
    return path+'?'+next+(id?'#review':'');
  }
  const options={...filters,venue:[['all','All venues'],...data.venues.map(v=>[v,venues[v as Venue]])]};
  const selectedFilters=new URLSearchParams(query);
  selectedFilters.delete('id');selectedFilters.delete('page');
  const bulk=rows.filter(r=>publication(r).named||publication(r).anonymous);
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">Communications</p><h1>Guest reviews</h1></div>
      <div className={s.actions}>
        <EditorAction title="Invite a guest" compact icon={<MailPlus size={15} aria-hidden/>}><Invite/></EditorAction>
        <Link href={path+'/notifications'} className="secondary">Review notifications</Link>
        {canStaff(user,'analytics:read')&&<Link href={path+'/report'} className="secondary">Monthly report</Link>}
        <Link href={path+'/published'} className={s.link}>Published reviews</Link>
      </div>
    </div>
    <form action={path} className={c.tools} key={link('',1)}>
      <input className="field" name="q" type="search" maxLength={100} placeholder="Name, reference or review" aria-label="Search reviews" defaultValue={query.get('q')??''}/>
      {Object.entries(options).map(([key,list])=><select className="field" name={key} aria-label={'Filter by '+key} defaultValue={query.get(key)??(shared&&key==='status'?'all':list[0][0])} key={key}>
        {list.map(([value,label])=><option value={value} key={value}>{label}</option>)}
      </select>)}
      <button className="secondary">Search</button><Link className={s.link} href={path}>Clear</Link>
    </form>
    <FilterChips path={path} params={selectedFilters}
      labels={{q:'Search',status:'Status',rating:'Rating',contact:'Contact',reply:'Reply',privacy:'Privacy',venue:'Venue'}}
      skip={Object.entries(options).filter(([key,list])=>query.get(key)===list[0][0]).map(([key])=>key)}
      values={Object.fromEntries(Object.entries(options).map(([key,list])=>[key,list.find(([value])=>value===query.get(key))?.[1]]))}/>
    <div className={item?s.grid+' '+c.split+' '+c.reviewBoard:c.reviewBoard}>
      <div className={s.list}>
        <div className={s.row}><b>{count} {count===1?'review':'reviews'}</b>{!!bulk.length&&<Bulk/>}</div>
        {rows.map(row=>{
          const allowed=publication(row),response=reviewContent(row);
          const action=allowed.named?'publish':allowed.anonymous?'publish_anonymous':null;
          return <div className={s.row} key={row.id} data-selected={item?.id===row.id}>
            <div><Link className={s.link} href={link(item?.id===row.id?'':row.id)} prefetch={false}>{row.ref} · {row.display}</Link>
              <small>{row.alert}</small><small>{venues[row.venue]} · {showDate(row.date)} · {row.status.replaceAll('_',' ')}
                {row.contacted?' · Contacted':response.contactRequested?' · Contact requested':''}{row.featured?' · Featured':''}</small>
            </div>
            {action&&<label><input type="checkbox" form="bulk-publish" name="selected"
              value={JSON.stringify({action,id:row.id,revision:row.revision})}/> {allowed.named?'Named':'Anonymous'}</label>}
          </div>
        })}
        <Pagination label="Review pages" page={page} pages={pages} total={count} href={n=>link('',n)}/>
      </div>
      {item&&content&&<article className={s.card} id="review" tabIndex={-1}>
        <div className={s.top}><h2>{item.display} · {content.rating} ★</h2><div className={s.actions}><ShareReview key={item.id} id={item.id}/><Link className="secondary" href={link()}>Close</Link></div></div>
        <p className={s.sub}>{item.verified?'Verified':'Invited'} · {content.privacyRequested?'Private':'Public'} · {item.mode??'Unpublished'}</p>
        <p className={s.copy+' '+c.content}>{content.reviewText}</p>
        <p>Food {content.foodRating} · Value {content.valueRating} · Service {content.serviceRating} · Ambience {content.ambienceRating}</p>
        {content.contactRequested&&<p>Contact requested · {item.email}</p>}
        {item.note&&<p>Internal note · {item.note}</p>}
        {!!publication(item).warnings.length&&<p className={s.error}>Check identifying details · {publication(item).warnings.join(', ')}</p>}
        <Moderate id={item.id} revision={item.revision} key={item.id+'-'+item.revision} actions={choices(item,!!replies.length)}/>
        {replies.map((reply,index)=><div key={index}><h3>{String(reply.signed)} · {new Date(Number(reply.sent)).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})}</h3>
          <p className={s.copy}>{String(reply.message)}</p></div>)}
        <details><summary>History</summary>{history.map((entry,index)=><div className={s.row} key={index}>
          <span>{String(entry.action)}</span><small>{String(entry.actor)} · {String(entry.created)} UTC</small>
        </div>)}</details>
      </article>}
    </div>
  </div>
}
