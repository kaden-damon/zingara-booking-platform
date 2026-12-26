import {calculateReviewRatingAverage,isReviewAttentionRating} from '@/lib/reviews/reviewRating';
import {buildImmediateReviewSubject} from '@/lib/reviews/reviewNotificationSubject';
import {expectInput,type Access} from './access';
import {venues,type Actor,type Venue} from './common';
import {atomic,audit,db} from './db';
import {requireGrantOwner} from './scam-access';
import {lastReviewSequence,prepareNotice,reviewRouting,staffNotices,type ReviewTopic} from './communications-staff';

const locations=Object.keys(venues) as Venue[];
const topics:ReviewTopic[]=['review-alert','daily-review'];
type Config={topic:ReviewTopic;revision:number;enabled:boolean;time:string;activation:number;after:number};
type Row={sequence:number;venue:Venue;date:string;rating:number;display:string;submitted:number;private:number;
  contact:number;status:string;anonymous:number};
const reviewRows=`SELECT e.id sequence,i.venue,i.date,i.display,r.submitted,r.status,r.mode='anonymous' anonymous,
  json_extract(r.content,'$.rating') rating,json_extract(r.content,'$.privacyRequested') private,
  json_extract(r.content,'$.contactRequested') contact FROM guest_reviews r JOIN review_invitations i ON i.id=r.id
  JOIN events e ON e.action='review.submitted' AND e.target=r.id`;

function install(){
  db().exec(`CREATE TABLE IF NOT EXISTS review_notice_runs(
    topic TEXT NOT NULL CHECK(topic IN ('review-alert','daily-review')),venue TEXT NOT NULL,event TEXT NOT NULL,
    revision INTEGER NOT NULL,route INTEGER NOT NULL,started INTEGER NOT NULL,ended INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('filed','empty','no-primary')),total INTEGER NOT NULL,
    subject TEXT NOT NULL,detail TEXT NOT NULL,processed INTEGER NOT NULL,PRIMARY KEY(topic,venue,event)
  );
  CREATE INDEX IF NOT EXISTS review_summary_dates ON review_notice_runs(topic,venue,ended DESC);
  CREATE INDEX IF NOT EXISTS review_configuration ON events(target,id) WHERE action='notification.review-configuration';
  CREATE INDEX IF NOT EXISTS review_submission_event ON events(target,id) WHERE action='review.submitted';
  CREATE TRIGGER IF NOT EXISTS review_run_keep BEFORE DELETE ON review_notice_runs BEGIN SELECT RAISE(ABORT,'Retain review delivery'); END;
  CREATE TRIGGER IF NOT EXISTS review_run_fixed BEFORE UPDATE ON review_notice_runs BEGIN SELECT RAISE(ABORT,'Immutable review delivery'); END;`);
}
function read(topic:ReviewTopic):Config{
  const row=db().prepare("SELECT 1 FROM sqlite_schema WHERE name='review_notice_runs' AND type='table'").get()&&
    db().prepare(`SELECT data FROM events WHERE action='notification.review-configuration'
    AND target=? ORDER BY id DESC LIMIT 1`).get(topic);
  return row?JSON.parse(String(row.data)):{topic,revision:0,enabled:false,time:'08:00',activation:0,after:0};
}
function routes(topic:ReviewTopic){
  return locations.map(venue=>({venue,...reviewRouting(venue,topic)}));
}
export function saveReviewWorkflow(access:Access,input:Record<string,unknown>,now=Date.now()){
  requireGrantOwner(access.user);
  const {topic,enabled,time}=input;
  expectInput((topic==='review-alert'||topic==='daily-review')&&typeof enabled==='boolean'&&
    (topic==='review-alert'?time===undefined:typeof time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time)),
    'Check the review delivery settings.');
  return atomic(()=>{
    install();
    const before=read(topic),current=routes(topic);
    expectInput(input.revision===before.revision&&Array.isArray(input.routes)&&
      JSON.stringify(current.map(row=>row.revision))===JSON.stringify(input.routes),
      'Review notification settings changed. Refresh before saving.',409);
    expectInput(!enabled||current.some(row=>row.primary),'Choose an active primary recipient with an enabled subscription.');
    if(before.enabled===enabled&&(topic==='review-alert'||before.time===time))return;
    const next:Config={topic,revision:before.revision+1,enabled,time:typeof time==='string'?time:before.time,
      activation:enabled?(before.enabled?before.activation:now):0,after:before.enabled&&enabled?before.after:lastReviewSequence()};
    audit(access.user.id,'notification.review-configuration',topic,next);
  },access.checkFresh);
}

const displayTime=(time:number)=>new Date(time).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'});
function render(topic:ReviewTopic,rows:Row[],start:number,end:number){
  if(topic==='review-alert'){
    const row=rows[0];
    const subject=buildImmediateReviewSubject({publicDisplayName:row.private||row.anonymous?'Anonymous':row.display,
      reviewPrivacyRequested:!!row.private,rating:row.rating});
    return {subject,detail:[venues[row.venue]+' · '+row.date,row.rating+'/5',
      isReviewAttentionRating(row.rating)?'Needs attention':'',row.contact?'Guest requested contact':''].filter(Boolean).join('\n')};
  }
  const average=calculateReviewRatingAverage(rows.map(row=>row.rating));
  const subject='Daily Review Summary - '+rows.length+' new '+(rows.length===1?'review':'reviews');
  const detail=['Reviews: '+rows.length,'Average rating: '+(average?.toFixed(1)??'-'),
    'Needs attention: '+rows.filter(row=>isReviewAttentionRating(row.rating)).length,
    'Published: '+rows.filter(row=>row.status==='published').length,
    'Awaiting review: '+rows.filter(row=>row.status==='needs_review').length,
    'Reporting period: '+displayTime(start)+' to '+displayTime(end)+' SAST'].join('\n');
  return {subject,detail};
}

// Local staff copy and final status are one transaction. Free text, customer
// details and invitation links remain in their original authorised reader.
function record(config:Config,venue:Venue,event:string,start:number,end:number,rows:Row[],now:number,route:number){
  const {topic,revision}=config;
  const file=rows.length?prepareNotice(venue,topic,event,null,now):undefined;
  const state=!rows.length?'empty':file?'filed':'no-primary';
  const {subject,detail}=file?render(topic,rows,start,end):{subject:'',detail:''};
  const inserted=db().prepare(`INSERT INTO review_notice_runs VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(topic,venue,event) DO NOTHING`)
    .run(topic,venue,event,revision,route,start,end,state,rows.length,subject,detail,now);
  if(!inserted.changes)return;
  file?.();
  audit('local-scheduler','notification.review-'+state,topic,{venue,revision,route,total:rows.length,event});
  return state;
}

function alerts(now:number,sequence?:number){
  const config=read('review-alert');
  if(!config.enabled||config.activation<=0||config.activation>now)return 0;
  install();
  const rows=db().prepare(reviewRows+` WHERE r.submitted>=? AND r.submitted<=? AND e.id>?
    AND (? IS NULL OR e.id=?) AND NOT EXISTS(SELECT 1 FROM review_notice_runs n
      WHERE n.venue=i.venue AND n.topic='review-alert' AND n.event='review-'||e.id)
    ORDER BY r.submitted,e.id LIMIT 100`).all(config.activation,now,config.after,sequence??null,sequence??null) as unknown as Row[];
  let filed=0;
  for(const row of rows){
    const current=reviewRouting(row.venue,config.topic);
    if(row.sequence<=current.after){
      // A route edit never transfers a pending alert to the new audience.
      record(config,row.venue,'review-'+row.sequence,row.submitted,row.submitted,[],now,current.revision);
    }else if(record(config,row.venue,'review-'+row.sequence,row.submitted,row.submitted,[row],now,current.revision)==='filed')filed++;
  }
  return filed;
}
export function notifySubmittedReview(now:number){
  expectInput(db().isTransaction,'Review submission transaction required.',409);
  const sequence=lastReviewSequence();
  db().exec('SAVEPOINT immediate_review_notice');
  try{
    alerts(now,sequence);
    db().exec('RELEASE immediate_review_notice');
  }catch{
    // A staff inbox failure must not discard a guest's submission. The next
    // bounded worker pass retries only an event that never committed.
    db().exec('ROLLBACK TO immediate_review_notice; RELEASE immediate_review_notice');
    audit('local-scheduler','notification.review-pending','review-alert',{event:'review-'+sequence});
  }
}
export function runReviewNotices(now:number){
  expectInput(db().isTransaction,'Review dispatch transaction required.',409);
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='review_notice_runs' AND type='table'").get())return 0;
  db().exec('SAVEPOINT staff_review_batch');
  try{
    const filed=reviewBatch(now);
    db().exec('RELEASE staff_review_batch');
    return filed;
  }catch{
    db().exec('ROLLBACK TO staff_review_batch; RELEASE staff_review_batch');
    // Keep a bounded failure record without stopping unrelated guest deliveries.
    const slot=String(Math.floor(now/900000));
    if(!db().prepare("SELECT 1 FROM events WHERE action='notification.review-batch-pending' AND target=?").get(slot))
      audit('local-scheduler','notification.review-batch-pending',slot);
    return 0;
  }
}
function reviewBatch(now:number){
  let filed=alerts(now);
  const config=read('daily-review');
  if(!config.enabled||config.activation<=0)return filed;
  const date=new Date(now+7200000).toISOString().slice(0,10);
  const end=Date.parse(date+'T'+config.time+':00+02:00');
  if(now<end||now>=end+3600000||config.activation>=end)return filed;
  install();
  for(const venue of locations){
    const last=db().prepare("SELECT ended,event FROM review_notice_runs WHERE topic='daily-review' AND venue=? ORDER BY ended DESC LIMIT 1").get(venue);
    const start=Math.max(config.activation,Number(last?.ended??0));
    if(last?.event===date||start>=end)continue;
    const current=reviewRouting(venue,config.topic);
    const rows=db().prepare(reviewRows+` WHERE i.venue=? AND r.submitted>=? AND r.submitted<? AND e.id>?
      ORDER BY r.submitted,e.id`).all(venue,start,end,Math.max(config.after,current.after)) as unknown as Row[];
    if(record(config,venue,date,start,end,rows,now,current.revision)==='filed')filed++;
  }
  return filed;
}

export function reviewNoticeDesk(user:Actor){
  const {history,subscriptions,routes:recipientRoutes}=staffNotices(user,'reviews');
  const manager=user.id==='owner'&&user.role==='owner';
  const settings=manager?topics.map(topic=>({...read(topic),routes:routes(topic)})):[];
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='review_notice_runs'").get())
    return {settings,routes:recipientRoutes,subscriptions,history:[],runs:[]};
  const runs=manager?db().prepare(`SELECT topic,venue,state,total,processed FROM review_notice_runs ORDER BY processed DESC,rowid DESC LIMIT 20`)
    .all().map(row=>({topic:String(row.topic),venue:row.venue as Venue,state:String(row.state),total:Number(row.total),processed:Number(row.processed)})):[];
  const readCopy=db().prepare(`SELECT subject,detail FROM review_notice_runs WHERE topic=? AND venue=? AND event=? AND state='filed'`);
  const personal=history.flatMap(item=>{
    const row=readCopy.get(item.topic,item.venue,item.event);
    if(!row)return [];
    let link='/communications/reviews?status=all&venue='+item.venue;
    if(item.topic==='review-alert'){
      const found=db().prepare(`SELECT i.id,(SELECT count(*) FROM guest_reviews g JOIN review_invitations j ON j.id=g.id
        WHERE j.venue=i.venue AND (g.submitted>r.submitted OR (g.submitted=r.submitted AND j.id<i.id))) earlier
        FROM guest_reviews r JOIN review_invitations i ON i.id=r.id JOIN events e ON e.target=r.id AND e.action='review.submitted'
        WHERE i.venue=? AND e.id=?`)
        .get(item.venue,Number(item.event.slice(7)));
      if(found)link+='&page='+(Math.floor(Number(found.earlier)/20)+1)+'&id='+encodeURIComponent(String(found.id))+'#review';
    }
    return [{...item,subject:String(row.subject),detail:String(row.detail),link}];
  });
  return {settings,routes:recipientRoutes,subscriptions,history:personal,runs};
}
