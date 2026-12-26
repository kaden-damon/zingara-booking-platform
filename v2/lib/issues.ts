import {createHash,randomUUID} from 'node:crypto';
import {canManageStaffIssues,getStaffIssueResolutionTime,isStaffIssueCategory,isStaffIssuePriority,
  isStaffIssueStatus,isValidStaffIssueResolutionNotes,type StaffIssueCategory,type StaffIssuePriority,type StaffIssueStatus} from '@/lib/staffIssues';
import {prepareScamEvidence} from '@/lib/scamEvidence';
import {staffIssueMediaMaxFiles} from '@/lib/staffIssueMedia';
import {atomic,audit,db} from './db';
import {expectInput,RequestError,type Access} from './access';
import {type Actor} from './common';
import {staffAuthority} from './staff';
import {installDaily} from './communications-daily';

const topic='staff-issue-resolution';
const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
const stale='The issue changed. Refresh and review the latest update.';
type Input=Record<string,unknown>;
type Change={id:string;venue:string;reporter:string;reference:string;created:string;updated:string;category:StaffIssueCategory;
  title:string;description:string;priority:StaffIssuePriority;status:StaffIssueStatus;adminNotes:string;resolutionNotes:string;
  scheduledAt:string;startedAt:string;completedAt:string;revision:number;verifiedBy:string};
function install(){
  installDaily();
  const store=db();
  store.exec(`CREATE TABLE IF NOT EXISTS issue_changes(
    id TEXT NOT NULL, revision INTEGER NOT NULL, venue TEXT NOT NULL, actor TEXT NOT NULL,
    reporter TEXT NOT NULL, request TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
    PRIMARY KEY(id,revision));
    CREATE INDEX IF NOT EXISTS issue_scope ON issue_changes(venue,reporter,id,revision DESC);
    CREATE TABLE IF NOT EXISTS issue_notices(
      issue TEXT NOT NULL, topic TEXT NOT NULL, revision INTEGER NOT NULL, recipient TEXT NOT NULL, cc TEXT,
      at TEXT NOT NULL, outcome TEXT NOT NULL, subject TEXT NOT NULL, message TEXT NOT NULL, PRIMARY KEY(issue,topic),
      FOREIGN KEY(issue,revision) REFERENCES issue_changes(id,revision));
    CREATE TABLE IF NOT EXISTS issue_evidence(
      id TEXT PRIMARY KEY, issue TEXT NOT NULL, revision INTEGER NOT NULL, actor TEXT NOT NULL, digest TEXT NOT NULL,
      image BLOB NOT NULL, UNIQUE(issue,digest),FOREIGN KEY(issue,revision) REFERENCES issue_changes(id,revision));`);
  for(const table of ['issue_changes','issue_notices','issue_evidence'])for(const verb of ['UPDATE','DELETE'])
    store.exec('CREATE TRIGGER IF NOT EXISTS '+table+'_'+verb+' BEFORE '+verb+' ON '+table+" BEGIN SELECT RAISE(ABORT,'Immutable issue evidence'); END;");
}
function scope(user:Actor){
  const authority=staffAuthority(user);
  expectInput(authority?.venues.length,'Staff access required.',403);
  return {venues:authority.venues,manager:canManageStaffIssues(authority.role)};
}
function subscription(actor:string){
  const row=db().prepare('SELECT enabled,revision FROM staff_subscriptions WHERE actor=? AND topic=?').get(actor,topic);
  return {enabled:!row||!!row.enabled,revision:Number(row?.revision??0)};
}
function load(user:Actor,id:unknown){
  const {venues,manager}=scope(user);
  expectInput(typeof id==='string'&&uuid.test(id),'Select a staff issue.',404);
  const row=db().prepare('SELECT data FROM issue_changes WHERE id=? ORDER BY revision DESC LIMIT 1').get(id);
  const item:Change=row&&JSON.parse(String(row.data));
  expectInput(item&&venues.includes(item.venue)&&(manager||item.reporter===user.id),'Issue unavailable.',404);
  return item;
}
export function issueDesk(user:Actor,input:Record<string,string|undefined>){
  const {manager,venues}=scope(user);
  install();
  const status=isStaffIssueStatus(input.status)?input.status:'';
  const venue=venues.find(v=>v===input.venue)??'';
  const page=/^[1-9]\d{0,5}$/.test(input.page??'')?Number(input.page):1;
  const items=db().prepare(`SELECT id,venue,json_extract(data,'$.title') title,json_extract(data,'$.status') status,
    json_extract(data,'$.reference') reference, json_extract(data,'$.priority') priority
    FROM issue_changes c WHERE venue IN (SELECT value FROM json_each(?)) AND (?=1 OR reporter=?)
      AND revision=(SELECT max(revision) FROM issue_changes WHERE id=c.id)
      AND (?='' OR json_extract(data,'$.status')=?)
    ORDER BY rowid DESC LIMIT 26 OFFSET ?`).all(JSON.stringify(venue?[venue]:venues),Number(manager&&input.mine!=='1'),user.id,status,status,(page-1)*25);
  const selected=input.id?load(user,input.id):null;
  const history=selected?db().prepare("SELECT actor,json_extract(data,'$.updated') at,json_extract(data,'$.status') status FROM issue_changes WHERE id=? ORDER BY revision DESC")
    .all(selected.id).map(r=>({actor:String(r.actor),at:String(r.at),status:String(r.status)})):[];
  const notice=selected?db().prepare('SELECT outcome,at,recipient,cc,subject,message FROM issue_notices WHERE issue=? AND topic=?')
    .get(selected.id,topic):undefined;
  const evidence=selected?db().prepare('SELECT id FROM issue_evidence WHERE issue=? ORDER BY rowid').all(selected.id).map(r=>String(r.id)):[];
  const item=selected?{...selected,adminNotes:manager?selected.adminNotes:'',elapsed:getStaffIssueResolutionTime(selected.created,selected.completedAt||null),
    allowUpload:selected.reporter===user.id&&selected.status==='logged'&&evidence.length<staffIssueMediaMaxFiles}:null;
  return {page,manager,venues,status,venue,more:items.length>25,subscription:subscription(user.id),history,evidence,item,
    notice:notice?{...notice}:null,items:items.slice(0,25).map(r=>({...r}))};
}
function line(text:unknown,max:number,required=false){
  expectInput(typeof text==='string'&&(!required||text.trim())&&text.length<=max&&!text.includes('\0'),'Check the issue details.');
  return text.trim();
}
function notify(item:Change,user:Actor){
  const store=db();
  if(store.prepare('SELECT 1 FROM issue_notices WHERE issue=? AND topic=?').get(item.id,topic))return;
  const reporter=store.prepare('SELECT name FROM auth_accounts WHERE id=? AND enabled=1 AND factor IS NOT NULL').get(item.reporter);
  const cc=item.reporter==='owner'?null:'owner';
  const outcome=!reporter?'recipient unavailable':subscription(item.reporter).enabled?'local inbox':'suppressed';
  // Frozen isolated copy. Never call the SMTP-bound release dispatcher.
  const subject=item.reference+' resolved';
  const message=outcome==='local inbox'?'Hello '+reporter!.name+',\n\n'+item.resolutionNotes:'';
  store.prepare('INSERT INTO issue_notices VALUES(?,?,?,?,?,?,?,?,?)')
    .run(item.id,topic,item.revision,item.reporter,cc,item.completedAt,outcome,subject,message);
  audit(user.id,'issue.notification',item.id,{atVenue:item.venue,outcome,recipient:item.reporter,cc,topic,revision:item.revision});
}
export function updateIssue(access:Access,input:Input,patch=false){
  const {user}=access;
  return atomic(()=>{
    const {manager,venues}=scope(user);
    install();
    if(!patch&&input.action==='preference'){
      expectInput(typeof input.enabled==='boolean'&&input.revision===subscription(user.id).revision,'Refresh your preference.',409);
      db().prepare(`INSERT INTO staff_subscriptions VALUES(?,?,?,1) ON CONFLICT(actor,topic)
        DO UPDATE SET enabled=excluded.enabled,revision=revision+1`).run(user.id,topic,Number(input.enabled));
      audit(user.id,'issue.preference',user.id,{enabled:input.enabled});
      return subscription(user.id);
    }
    const {request,priority}=input;
    expectInput(typeof request==='string'&&uuid.test(request)&&isStaffIssuePriority(priority),'Check the priority and submission.');
    expectInput(!patch||manager,'Issue management access required.',403);
    const fields=patch?['id','revision','priority','status','adminNotes','resolutionNotes','resolutionVerified','scheduledAt','request']:
      ['venue','category','title','description','priority','request'];
    expectInput(Object.keys(input).every(k=>fields.includes(k)),'Unexpected fields.');
    const fingerprint=createHash('sha256').update(JSON.stringify([patch,user.id,...fields.map(k=>input[k])])).digest('hex');
    const prior=db().prepare('SELECT fingerprint,id FROM issue_changes WHERE request=?').get(request);
    if(prior){
      expectInput(prior.fingerprint===fingerprint,stale,409);
      return {id:load(user,prior.id).id,replay:true};
    }
    const now=new Date().toISOString();
    let item:Change,complete=false;
    if(!patch){
      const {category,venue}=input;
      expectInput(typeof venue==='string'&&venues.includes(venue),'Venue access required.',403);
      expectInput(isStaffIssueCategory(category),'Choose a category.');
      const id=randomUUID();
      item={id,venue,reporter:user.id,reference:'BUG-'+id.slice(0,8).toUpperCase(),created:now,updated:now,
        title:line(input.title,180,true),description:line(input.description,5000,true),category,priority,
        status:'logged',scheduledAt:'',startedAt:'',completedAt:'',revision:1,resolutionNotes:'',adminNotes:'',verifiedBy:''};
    }else{
      const before=load(user,input.id);
      expectInput(input.revision===before.revision,stale,409);
      const status=input.status;
      expectInput(isStaffIssueStatus(status),'Choose a valid status.');
      complete=status==='completed'&&before.status!=='completed';
      const resolutionNotes=line(input.resolutionNotes,300);
      expectInput(!resolutionNotes||isValidStaffIssueResolutionNotes(resolutionNotes),'Use up to two short, plain sentences for the reporter.');
      expectInput(status!=='completed'||resolutionNotes&&(!complete||input.resolutionVerified===true),'Verify the fix and add resolution notes first.');
      const scheduledAt=line(input.scheduledAt,16);
      expectInput(!scheduledAt||/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(scheduledAt)&&Number.isFinite(Date.parse(scheduledAt+'+02:00')),'Check the scheduled time.');
      item={...before,revision:before.revision+1,status,priority,updated:now,scheduledAt,resolutionNotes,
        adminNotes:line(input.adminNotes,5000),startedAt:before.startedAt||(status==='in_progress'?now:''),
        completedAt:complete?now:status==='completed'?before.completedAt:'',
        verifiedBy:complete?user.id:status==='completed'?before.verifiedBy:''};
    }
    db().prepare('INSERT INTO issue_changes VALUES(?,?,?,?,?,?,?,?)').run(item.id,item.revision,item.venue,user.id,item.reporter,
      request,fingerprint,JSON.stringify(item));
    audit(user.id,patch?'issue.updated':'issue.logged',item.id,{atVenue:item.venue,revision:item.revision,status:item.status,priority});
    if(complete)notify(item,user);
    return {id:item.id,replay:false};
  },patch?access.checkFresh:access.check);
}
function uploadable(user:Actor,id:unknown){
  const item=load(user,id);
  expectInput(item.reporter===user.id&&item.status==='logged','This report no longer accepts attachments.',409);
  return item;
}
export async function addIssueImage(access:Access,id:unknown,bytes:Uint8Array,type:string){
  access.check();scope(access.user);install();
  uploadable(access.user,id);
  let image;
  try{image=await prepareScamEvidence(bytes,'issue',type)}catch{throw new RequestError('Choose a single JPEG, PNG or WebP image up to 4 MB.')}
  return atomic(()=>{
    const item=uploadable(access.user,id);
    const digest=createHash('sha256').update(image.preview).digest('hex');
    const existing=db().prepare('SELECT id FROM issue_evidence WHERE issue=? AND digest=?').get(item.id,digest);
    if(existing)return {id:String(existing.id)};
    const count=db().prepare('SELECT count(*) n FROM issue_evidence WHERE issue=?').get(item.id)!;
    expectInput(Number(count.n)<staffIssueMediaMaxFiles,'Up to five images per issue.',409);
    const key=randomUUID();
    db().prepare('INSERT INTO issue_evidence VALUES(?,?,?,?,?,?)').run(key,item.id,item.revision,access.user.id,digest,image.preview);
    audit(access.user.id,'issue.attached',item.id,{atVenue:item.venue,revision:item.revision});
    return {id:key};
  },access.check);
}
export function issueImage(access:Access,id:string,image:string){
  access.checkFresh();
  scope(access.user);install();
  const item=load(access.user,id);
  const row=db().prepare('SELECT image,digest FROM issue_evidence WHERE issue=? AND id=?').get(item.id,image);
  expectInput(row?.image instanceof Uint8Array&&createHash('sha256').update(row.image).digest('hex')===row.digest,'Image unavailable.',404);
  access.checkFresh();
  return new Uint8Array(row.image);
}
