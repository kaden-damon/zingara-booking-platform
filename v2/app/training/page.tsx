import {EditorAction} from '../settings/editor';
import {History} from 'lucide-react';
import {ArrowRight,CircleCheck} from 'lucide-react';
import c from './academy.module.css';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {trainingStatusLabels,type TrainingStatus} from '@/lib/staffTraining';
import {requestAccess,signInPath} from '../../lib/auth';
import {RequestError,todaySA} from '../../lib/access';
import {staffAuthority} from '../../lib/staff';
import {venues} from '../../lib/common';
import {academy} from '../../lib/training';
import {DownloadTraining,Exercise,RecordTraining,Respond} from './Controls';
import {QuickStart} from './QuickStart';
import s from '../desk.module.css';

const timestamp=(value:string)=>new Date(value.replace(' ','T')+'Z').toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'});
export default async function Training({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const access=await requestAccess();
  if(!access)redirect(await signInPath());
  if(!staffAuthority(access.user)?.venues.length)redirect('/');
  const input=await searchParams;
  let data;
  try{data=academy(access,input);}
  catch(error){
    if(!(error instanceof RequestError))throw error;
    return <div className={s.wrap}><h1>Academy</h1><p role="alert">{error.message}</p>
      <Link className={s.link} href="/training">Return to Academy</Link></div>;
  }
  const {modules,people,manager,me,entries,page,pages,count,query,role,history}=data;
  const exercise=modules.find(m=>m.id===input.exercise);
  const register=input.register==='1';
  const path=(n:number)=>'/training?'+new URLSearchParams({...query,register:'1',page:String(n)});
  const today=todaySA();
  return <div className={s.wrap}>
    <div className={s.top}><div><p className="eyebrow">{role}</p><h1>{register?'Training register':'Academy'}</h1></div>
      <div className={s.actions}>
        {register&&manager&&!!count&&<DownloadTraining query={query}/>}
        {!exercise&&!register&&<Link className="secondary" href="/training?register=1" prefetch={false}>Training register</Link>}
      </div>
    </div>
    {exercise?<>
      <p className={s.sub}>Training only · No operational records, payments or messages are created.</p>
      <Exercise key={exercise.id+':'+exercise.revision} lesson={exercise}/>
    </>:register?<>
      {manager&&<RecordTraining people={people} me={me} today={today}/>}
      <form className={s.tools} method="get">
        <input name="register" type="hidden" value="1"/>
        <input className="field" type="search" name="search" maxLength={120} defaultValue={query.search} aria-label="Search training" placeholder="Topic, staff or competency"/>
        {manager&&<select className="field" aria-label="Filter staff" name="staffId" defaultValue={query.staffId}>
          <option value="">All staff</option>{people.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
        <select className="field" aria-label="Filter status" name="status" defaultValue={query.status}>
          <option value="">All statuses</option>{Object.entries(trainingStatusLabels).map(([key,label])=>
            <option key={key} value={key}>{label}</option>)}
        </select>
        <button className="primary">Filter</button><Link className={s.link} href="/training?register=1">Reset</Link>
      </form>
      <div className={s.tiles}>{Object.entries(data.stats).map(([k,v])=><div key={k} className={s.tile}>
        <span>{trainingStatusLabels[k as TrainingStatus]}</span><strong>{v}</strong></div>)}</div>
      {!count&&<p>No matching training records.</p>}
      {entries.map(record=><article className={s.card} key={record.id}>
        <div className={s.bar}><h2>{record.title}</h2><span className={s.pill}>{trainingStatusLabels[record.status]}</span></div>
        <p>{record.student} · {venues[record.venue]} · {record.date} · {record.start} SAST · {record.minutes} min</p>
        <div><p className={s.copy}>{record.description}</p>
          {!!record.competencies.length&&<p>{record.competencies.join(' · ')}</p>}
          {record.demonstrated&&<p>Demonstrated independently</p>}
        </div>
        <div className={s.sub}><p>{record.ref} · Recorded by {record.instructor} · {timestamp(record.created)}</p>
          {record.acknowledged&&<p>Response by {record.student} · {timestamp(record.acknowledged)}</p>}
          {record.previous&&<p>Corrects {record.previous} · {record.reason}</p>}
          {record.correction&&<p>Superseded by {record.correction}</p>}
        </div>
        {!record.correction&&!record.acknowledged&&record.subject===me&&<Respond id={record.id}/>}
        {manager&&!record.correction&&<RecordTraining people={people} me={me} today={today} previous={record}/>}
      </article>)}
      {pages>1&&<nav className={s.bar} aria-label="Training register pages">{page>1&&<Link className="secondary" href={path(page-1)}>Previous</Link>}
        <span>Page {page} of {pages}</span>{page<pages&&<Link className="secondary" href={path(page+1)}>Next</Link>}</nav>}
    </>:<>
      <h2>Guided training</h2>
      <div className={c.modules}>{modules.map(m=><Link key={m.id} data-complete={m.completed} prefetch={false} className={s.card} href={'/training?exercise='+m.id}>
        <h3>{m.title}{m.completed?<CircleCheck size={18} aria-hidden/>:<ArrowRight size={18} aria-hidden/>}</h3><p className={s.sub}>{m.completed?'Completed':m.skipped?'Skipped':m.cursor?'Resume at step '+(m.cursor+1):'Start'}
          {' · '}{m.count} steps{m.earned>0?' · '+m.earned+' completed':''}</p>
        <progress value={m.completed?m.count:m.earned} max={m.count} aria-label={m.title+' progress'}/>
      </Link>)}</div>
      {!!history.length&&<EditorAction title="Training history" icon={<History size={15} aria-hidden/>}>
        {history.map((item,i)=><p key={i}>{modules.find(m=>m.id===item.module)?.title??item.module} · {item.version} · {item.action==='skip'?'Skipped':'Completed'} · {timestamp(item.date)}</p>)}
      </EditorAction>}
      <h2>Quick Start</h2><QuickStart sections={data.sections}/>
    </>}
  </div>;
}
