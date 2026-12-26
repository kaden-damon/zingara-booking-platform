import {createHash,randomUUID} from 'node:crypto';
import {canManageStaffTraining,getTrainingStatus,normalizeCompetencies,trainingPageSize,trainingRecordReference,
  trainingStatusLabels,type TrainingStatus} from '@/lib/staffTraining';
import {getQuickStartSectionIds} from '@/lib/quickStartGuide';
import {rolePermissions,adminRoleLabels} from '@/lib/zingaraAccess';
import {expectInput,validDate,type Access} from './access';
import {atomic,audit,db} from './db';
import {staffAuthority} from './staff';
import {answer,lessonFor,lessons,prompt} from './training-lessons';
import type {Actor,Venue} from './common';

const idPattern=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;
const conflict='Training changed. Refresh and review the saved record.';
function install(){
  db().exec(`CREATE TABLE IF NOT EXISTS training_records(
    id TEXT PRIMARY KEY,request TEXT UNIQUE NOT NULL,digest TEXT NOT NULL,
    subject TEXT NOT NULL,student TEXT NOT NULL,trainer TEXT NOT NULL,instructor TEXT NOT NULL,venue TEXT NOT NULL,
    title TEXT NOT NULL,day TEXT NOT NULL,start TEXT NOT NULL,minutes INTEGER NOT NULL CHECK(minutes BETWEEN 1 AND 1440),
    description TEXT NOT NULL,competencies TEXT NOT NULL CHECK(json_valid(competencies)),demonstrated INTEGER NOT NULL,
    previous TEXT UNIQUE REFERENCES training_records(id),reason TEXT,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK(demonstrated IN(0,1) AND (trainer<>subject OR demonstrated=0))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS training_original ON training_records(subject,trainer,day,start,lower(title))
    WHERE previous IS NULL;
  CREATE INDEX IF NOT EXISTS training_subject ON training_records(subject,venue);
  CREATE TABLE IF NOT EXISTS training_acknowledgements(
    record TEXT PRIMARY KEY REFERENCES training_records(id),request TEXT UNIQUE NOT NULL,digest TEXT NOT NULL,
    subject TEXT NOT NULL,choice TEXT NOT NULL CHECK(choice IN ('understood','further_training')),
    status TEXT NOT NULL,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS training_progress(
    id INTEGER PRIMARY KEY,request TEXT UNIQUE NOT NULL,digest TEXT NOT NULL,subject TEXT NOT NULL,
    module TEXT NOT NULL,version TEXT NOT NULL,cursor INTEGER NOT NULL,answers TEXT NOT NULL CHECK(json_valid(answers)),
    action TEXT NOT NULL,completed INTEGER NOT NULL CHECK(completed IN (0,1)),created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS training_by_learner ON training_progress(subject,module,version,id);`);
  for(const table of ['training_records','training_acknowledgements','training_progress'])db().exec(`
    CREATE TRIGGER IF NOT EXISTS ${table}_fixed BEFORE UPDATE ON ${table}
      BEGIN SELECT RAISE(ABORT,'Training history is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS ${table}_keep BEFORE DELETE ON ${table}
      BEGIN SELECT RAISE(ABORT,'Training history is immutable'); END;`);
}

function authority(user:Actor){
  const grant=staffAuthority(user);
  expectInput(grant?.venues.length,'Staff access required.',403);
  return {id:user.id,role:grant.role,venues:grant.venues as Venue[],manager:canManageStaffTraining(grant.role)};
}
type Authority=ReturnType<typeof authority>;
function contacts(person:Authority){
  const rows=db().prepare(`SELECT id,name,role FROM auth_accounts WHERE enabled=1 AND factor IS NOT NULL
    AND (?=1 OR id=?) ORDER BY name,id`).all(Number(person.manager),person.id);
  return rows.flatMap(row=>{
    const staff={id:String(row.id),name:String(row.name),role:row.role as Actor['role']};
    const permitted=staffAuthority(staff)?.venues??[];
    const venues=person.venues.filter(v=>permitted.includes(v));
    return venues.length?[{id:staff.id,name:staff.name,venues}]:[];
  });
}
type Contact=ReturnType<typeof contacts>[number];
function current(subject:string,module:string,version:string){
  const row=db().prepare(`SELECT id,cursor,answers,completed,action FROM training_progress
    WHERE subject=? AND module=? AND version=? ORDER BY id DESC LIMIT 1`).get(subject,module,version);
  return {revision:Number(row?.id??0),cursor:Number(row?.cursor??0),completed:!!row?.completed,
    skipped:row?.action==='skip',answers:JSON.parse(String(row?.answers??'{}')) as Record<string,string>};
}
function learning(person:Authority,exercise:string){
  const modules=lessons.map(lesson=>{
    const {id,title,version,steps}=lesson;
    const {cursor,revision,completed,skipped,answers}=current(person.id,id,version);
    const evidence=db().prepare(`SELECT min(created) first,count(*) times FROM training_progress
      WHERE subject=? AND module=? AND version=? AND completed=1`).get(person.id,id,version);
    return {id,title,version,count:steps.length,cursor,revision,completed,skipped,earned:Number(evidence?.times??0),
      earnedAt:evidence?.first?String(evidence.first):null,
      step:exercise===id&&!completed&&!skipped?prompt(lesson,cursor,answers):undefined};
  });
  const history=db().prepare(`SELECT module,version,action,created FROM training_progress
    WHERE subject=? AND (completed=1 OR action='skip') ORDER BY id DESC LIMIT 30`)
    .all(person.id).map(r=>({module:String(r.module),version:String(r.version),action:String(r.action),date:String(r.created)}));
  return {modules,history};
}

type Query={staffId:string;status:string;search:string;page:number};
function filters(input:Record<string,unknown>):Query{
  const {staffId='',status='',search='',page='1'}=input;
  expectInput(typeof staffId==='string'&&staffId.length<80&&typeof status==='string'&&(!status||Object.hasOwn(trainingStatusLabels,status))
    &&typeof search==='string'&&search.length<=120&&typeof page==='string'&&/^[1-9]\d{0,6}$/.test(page),'Check the register filters.');
  return {staffId,status,search:search.trim(),page:Number(page)};
}
function visible(person:Authority,people:Contact[],query:Query){
  const where=`FROM training_records r LEFT JOIN training_acknowledgements a ON a.record=r.id
    WHERE r.subject IN (SELECT value FROM json_each(?)) AND r.venue IN (SELECT value FROM json_each(?))
    AND (?='' OR r.subject=?) AND (?='' OR coalesce(a.status,'awaiting_confirmation')=?)
    AND instr(lower(r.title||' '||r.description||' '||r.student||' '||r.instructor||' '||r.competencies),lower(?))>0`;
  const params=[JSON.stringify(people.map(p=>p.id)),JSON.stringify(person.venues),query.staffId,query.staffId,
    query.status,query.status,query.search];
  return {where,params};
}
function records(person:Authority,people:Contact[],query:Query,full=false){
  const {where,params}=visible(person,people,query);
  const counts=db().prepare(`SELECT coalesce(a.status,'awaiting_confirmation') state,count(*) n ${where} GROUP BY state`)
    .all(...params);
  const stats=Object.fromEntries(Object.keys(trainingStatusLabels).map(k=>[k,Number(counts.find(row=>row.state===k)?.n??0)]));
  const count=counts.reduce((n,row)=>n+Number(row.n),0);
  const pages=Math.max(1,Math.ceil(count/trainingPageSize)),page=Math.min(query.page,pages);
  const rows=db().prepare(`SELECT r.*,a.choice,a.created acknowledged,
    (SELECT c.id FROM training_records c WHERE c.previous=r.id) correction
    ${where} ORDER BY r.rowid DESC LIMIT ? OFFSET ?`)
    .all(...params,full?count:trainingPageSize,full?0:(page-1)*trainingPageSize);
  const entries=rows.map(row=>{
    const demonstrated=!!row.demonstrated,choice=row.choice as 'understood'|'further_training'|null;
    const status=getTrainingStatus({choice,demonstratedIndependently:demonstrated});
    return {id:String(row.id),ref:trainingRecordReference(String(row.id)),subject:String(row.subject),student:String(row.student),
      trainer:String(row.trainer),instructor:String(row.instructor),venue:row.venue as Venue,title:String(row.title),
      date:String(row.day),start:String(row.start),minutes:Number(row.minutes),description:String(row.description),
      competencies:JSON.parse(String(row.competencies)) as string[],demonstrated,status,choice,
      previous:row.previous?trainingRecordReference(String(row.previous)):null,
      correction:row.correction?trainingRecordReference(String(row.correction)):null,reason:row.reason?String(row.reason):null,
      created:String(row.created),acknowledged:row.acknowledged?String(row.acknowledged):null};
  });
  return {entries,count,stats,page,pages};
}

export function academy(access:Access,input:Record<string,unknown>={}){
  return atomic(()=>{
    const person=authority(access.user);
    install();
    const people=contacts(person);
    const query=filters(input);
    const exercise=input.exercise??'';
    expectInput(typeof exercise==='string'&&(!exercise||lessonFor(exercise)),'Choose a training module.');
    return {me:person.id,role:adminRoleLabels[person.role],manager:person.manager,people,query,
      ...records(person,people,query),...learning(person,exercise),
      sections:getQuickStartSectionIds({role:person.role,permissions:rolePermissions[person.role],canProcessRefund:false})};
  },access.check);
}
export type Academy=ReturnType<typeof academy>;
export type RegisterEntry=Academy['entries'][number];

function exercise(person:Authority,input:Record<string,unknown>,request:string,digest:string){
  const {module,version,action,revision,control,value}=input;
  const lesson=typeof module==='string'?lessonFor(module):null;
  expectInput(lesson&&version===lesson.version&&['next','restart','back','skip'].includes(String(action)),conflict,409);
  const state=current(person.id,lesson.id,lesson.version);
  expectInput(state.revision===revision,conflict,409);
  let {cursor,answers}=state;
  if(action==='restart'){cursor=0;answers={};}
  else{
    expectInput(!state.completed&&!state.skipped,conflict,409);
    if(action==='back'){
      expectInput(cursor>0,'This is the first step.');
      delete answers[lesson.steps[--cursor].key];
    }else if(action==='skip')expectInput(lesson.id==='welcome','Guided exercises cannot be skipped.');
    else{
      const step=lesson.steps[cursor];
      answers[step.key]=answer(lesson,cursor,answers,control,value);
      cursor++;
    }
  }
  const completed=cursor===lesson.steps.length;
  db().prepare(`INSERT INTO training_progress(request,digest,subject,module,version,cursor,answers,action,completed)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(request,digest,person.id,lesson.id,lesson.version,cursor,JSON.stringify(answers),String(action),Number(completed));
  return lesson.id;
}
const str=(value:unknown,min:number,max:number)=>{
  expectInput(typeof value==='string'&&value.trim().length>=min&&value.trim().length<=max&&!value.includes(String.fromCharCode(0)),
    'Check the training details and text lengths.');
  return value.trim();
};
function create(person:Authority,input:Record<string,unknown>,request:string,digest:string){
  expectInput(person.manager,'Training management access required.',403);
  const {staffId,venue,demonstrated,minutes,previous}=input;
  const people=contacts(person);
  const staff=people.find(p=>p.id===staffId);
  const trainer=people.find(p=>p.id===person.id);
  expectInput(staff&&trainer&&typeof venue==='string'&&staff.venues.some(v=>v===venue),'Choose staff at a permitted venue.',403);
  const title=str(input.title,3,160),description=str(input.description,3,4000);
  const date=str(input.date,10,10),start=str(input.start,5,5);
  expectInput(validDate(date)&&/^([01]\d|2[0-3]):[0-5]\d$/.test(start)&&typeof minutes==='number'&&Number.isInteger(minutes)&&
    minutes>=1&&minutes<=1440&&typeof demonstrated==='boolean','Check the date, time and duration.');
  expectInput(!demonstrated||person.id!==staff.id,'Independent demonstration needs a different trainer.',403);
  const competencies=normalizeCompetencies(input.competencies);
  expectInput(Array.isArray(input.competencies)&&input.competencies.every(v=>typeof v==='string')&&
    input.competencies.length===competencies.length,'Use up to 30 distinct competencies of 120 characters each.');
  const store=db();
  let reason:string|null=null,prior:string|null=null;
  if(previous!==undefined){
    prior=str(previous,36,36);
    reason=str(input.reason,3,1000);
    expectInput(store.prepare(`SELECT 1 FROM training_records r WHERE id=? AND subject=? AND venue=?
      AND NOT EXISTS(SELECT 1 FROM training_records c WHERE c.previous=r.id)`).get(prior,staff.id,venue),conflict,409);
  }else{
    expectInput(!store.prepare(`SELECT 1 FROM training_records WHERE subject=? AND trainer=? AND day=? AND start=?
      AND lower(title)=lower(?) AND previous IS NULL`).get(staff.id,person.id,date,start,title),'This training was already recorded.',409);
  }
  const id=randomUUID();
  store.prepare(`INSERT INTO training_records(id,request,digest,subject,student,trainer,instructor,venue,title,
    day,start,minutes,description,competencies,demonstrated,previous,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id,request,digest,staff.id,staff.name,person.id,trainer.name,venue,title,date,start,minutes,description,
      JSON.stringify(competencies),Number(demonstrated),prior,reason);
  audit(person.id,prior?'training.corrected':'training.recorded',trainingRecordReference(id),
    {atVenue:venue,subject:staff.id,previous:prior,demonstrated,minutes});
  return id;
}

function acknowledge(person:Authority,input:Record<string,unknown>,request:string,digest:string){
  const {id,choice}=input;
  expectInput(typeof id==='string'&&idPattern.test(id)&&(choice==='understood'||choice==='further_training'),'Choose a response.');
  const store=db();
  const row=store.prepare(`SELECT r.venue,r.demonstrated,(SELECT choice FROM training_acknowledgements WHERE record=r.id) choice,
    (SELECT c.id FROM training_records c WHERE c.previous=r.id) correction FROM training_records r
    WHERE r.id=? AND r.subject=? AND r.venue IN (SELECT value FROM json_each(?))`).get(id,person.id,JSON.stringify(person.venues));
  expectInput(row,'Only the trained staff member can respond.',403);
  expectInput(!row.choice&&!row.correction,conflict,409);
  const status:TrainingStatus=getTrainingStatus({choice,demonstratedIndependently:!!row.demonstrated});
  store.prepare(`INSERT INTO training_acknowledgements(record,request,digest,subject,choice,status)
    VALUES(?,?,?,?,?,?)`).run(id,request,digest,person.id,choice,status);
  audit(person.id,'training.'+status,trainingRecordReference(id),{atVenue:row.venue,status});
  return id;
}

export function saveTraining(access:Access,body:unknown){
  expectInput(body&&typeof body==='object'&&!Array.isArray(body),'Check the training request.');
  const input=body as Record<string,unknown>;
  const {action,request}=input;
  expectInput(typeof request==='string'&&idPattern.test(request)&&typeof action==='string','Check the training action.');
  const guided=['next','restart','back','skip'].includes(action);
  const allowed=guided?['module','version','revision',...(action==='next'?['control','value']:[])]:
    action==='record'?['staffId','venue','title','date','start','minutes','description','demonstrated','competencies','previous','reason']:
      action==='acknowledge'?['id','choice']:[];
  expectInput(allowed.length&&Object.keys(input).every(key=>['action','request',...allowed].includes(key)),'Check the training fields.');
  return atomic(()=>{
    const person=authority(access.user);
    if(action==='record')expectInput(person.manager,'Training management access required.',403);
    install();
    const digest=createHash('sha256').update(JSON.stringify([person.id,input])).digest('hex');
    const replay=db().prepare(`SELECT digest,id FROM training_records WHERE request=?
      UNION ALL SELECT digest,record FROM training_acknowledgements WHERE request=?
      UNION ALL SELECT digest,module FROM training_progress WHERE request=?`).get(request,request,request);
    if(replay){
      expectInput(replay.digest===digest,conflict,409);
      return {id:String(replay.id),replay:true};
    }
    const id=guided?exercise(person,input,request,digest):
      action==='record'?create(person,input,request,digest):acknowledge(person,input,request,digest);
    return {id,replay:false};
  },guided||action==='acknowledge'?access.check:access.checkFresh);
}

export function trainingExportRows(access:Access,input:Record<string,unknown>){
  return atomic(()=>{
    const person=authority(access.user);
    expectInput(person.manager,'Training management access required.',403);
    install();
    const query=filters(input);
    const people=contacts(person);
    return records(person,people,query,true).entries;
  },access.checkFresh);
}
