import {createHash,randomUUID} from 'node:crypto';
import {getStaffIssueResolutionTime,isStaffIssueCategory,isStaffIssuePriority,
  isStaffIssueStatus,isValidStaffIssueResolutionNotes,type StaffIssueCategory,type StaffIssuePriority,type StaffIssueStatus} from '@/lib/staffIssues';
import {isStaffIssueMediaType,staffIssueMediaMaxFiles,staffIssueMediaMaxFileSize,staffIssueMediaMaxTotalSize,
  type StaffIssueMediaType} from '@/lib/staffIssueMedia';
import {assertIssueRoom,issueMediaResponse,issueRange,mediaDigest,prepareIssueMedia,type IssueFile} from './issue-media';
import {atomic,audit,db} from './db';
import {expectInput,type Access} from './access';
import {type Actor} from './common';
import {issueIdentity,issueScope as scope} from './issue-identity';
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
      image BLOB NOT NULL, UNIQUE(issue,digest),FOREIGN KEY(issue,revision) REFERENCES issue_changes(id,revision));
    CREATE TABLE IF NOT EXISTS issue_media(
      id TEXT PRIMARY KEY, issue TEXT NOT NULL, revision INTEGER NOT NULL, actor TEXT NOT NULL,
      filename TEXT NOT NULL, mime TEXT NOT NULL, digest TEXT NOT NULL,
      original BLOB NOT NULL CHECK(length(original) BETWEEN 1 AND ${staffIssueMediaMaxFileSize}),
      preview_digest TEXT, preview BLOB, created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')),
      CHECK((mime IN ('image/jpeg','image/png','image/webp') AND preview IS NOT NULL AND preview_digest IS NOT NULL)
        OR (mime IN ('video/mp4','video/quicktime') AND preview IS NULL AND preview_digest IS NULL)),
      UNIQUE(issue,digest),FOREIGN KEY(issue,revision) REFERENCES issue_changes(id,revision));`);
  for(const table of ['issue_changes','issue_notices','issue_evidence','issue_media'])for(const verb of ['UPDATE','DELETE'])
    store.exec('CREATE TRIGGER IF NOT EXISTS '+table+'_'+verb+' BEFORE '+verb+' ON '+table+" BEGIN SELECT RAISE(ABORT,'Immutable issue evidence'); END;");
}
function attachments(issue:string){
  const legacy=db().prepare('SELECT id,length(image) size FROM issue_evidence WHERE issue=? ORDER BY rowid').all(issue);
  const media=db().prepare('SELECT id,filename,mime,length(original) size FROM issue_media WHERE issue=? ORDER BY rowid').all(issue);
  return [
    ...legacy.map((r,i)=>({id:String(r.id),size:Number(r.size),type:'image/png' as const,filename:'Image '+(i+1),original:false})),
    ...media.map(r=>({id:String(r.id),size:Number(r.size),type:r.mime as StaffIssueMediaType,filename:String(r.filename),original:true}))
  ];
}
function subscription(actor:string){
  const row=db().prepare('SELECT enabled,revision FROM staff_subscriptions WHERE actor=? AND topic=?').get(actor,topic);
  return {enabled:!row||!!row.enabled,revision:Number(row?.revision??0)};
}
function load(user:Actor,id:unknown){
  const {venues,manager,generation}=scope(user);
  expectInput(typeof id==='string'&&uuid.test(id),'Select a staff issue.',404);
  // Old issues without a verified reporter binding remain available to venue
  // managers. Never infer personal ownership or expose identity digests to clients.
  const row=db().prepare(`SELECT json_remove(data,'$.reporterGeneration','$.ccGeneration') data,
    json_extract(data,'$.reporterGeneration') binding FROM issue_changes WHERE id=? ORDER BY revision DESC LIMIT 1`).get(id);
  const item:Change=row&&JSON.parse(String(row.data));
  const own=item?.reporter===user.id&&row?.binding===generation;
  expectInput(item&&venues.includes(item.venue)&&(manager||own),'Issue unavailable.',404);
  return {item,own,reporterGeneration:typeof row?.binding==='string'?row.binding:undefined};
}
export function issueDesk(user:Actor,input:Record<string,string|undefined>){
  const {manager,venues,generation}=scope(user);
  install();
  const status=isStaffIssueStatus(input.status)?input.status:'';
  const venue=venues.find(v=>v===input.venue)??'';
  const page=/^[1-9]\d{0,5}$/.test(input.page??'')?Number(input.page):1;
  const items=db().prepare(`SELECT id,venue,json_extract(data,'$.title') title,json_extract(data,'$.status') status,
    json_extract(data,'$.reference') reference, json_extract(data,'$.priority') priority
    FROM issue_changes c WHERE venue IN (SELECT value FROM json_each(?))
      AND (?=1 OR (reporter=? AND json_extract(data,'$.reporterGeneration')=?))
      AND revision=(SELECT max(revision) FROM issue_changes WHERE id=c.id)
      AND (?='' OR json_extract(data,'$.status')=?)
    ORDER BY rowid DESC LIMIT 26 OFFSET ?`).all(JSON.stringify(venue?[venue]:venues),Number(manager&&input.mine!=='1'),user.id,generation,status,status,(page-1)*25);
  const visible=input.id?load(user,input.id):null;
  const selected=visible?.item;
  const history=selected?db().prepare("SELECT actor,json_extract(data,'$.updated') at,json_extract(data,'$.status') status FROM issue_changes WHERE id=? ORDER BY revision DESC")
    .all(selected.id).map(r=>({actor:String(r.actor),at:String(r.at),status:String(r.status)})):[];
  const notice=selected?db().prepare('SELECT outcome,at,recipient,cc,subject,message FROM issue_notices WHERE issue=? AND topic=?')
    .get(selected.id,topic):undefined;
  const evidence=selected?attachments(selected.id):[];
  const availableBytes=staffIssueMediaMaxTotalSize-evidence.reduce((n,file)=>n+file.size,0);
  const item=selected?{...selected,adminNotes:manager?selected.adminNotes:'',elapsed:getStaffIssueResolutionTime(selected.created,selected.completedAt||null),
    availableBytes,availableFiles:staffIssueMediaMaxFiles-evidence.length,
    allowUpload:!!visible?.own&&selected.status==='logged'&&availableBytes>0&&evidence.length<staffIssueMediaMaxFiles}:null;
  return {page,manager,venues,status,venue,more:items.length>25,subscription:subscription(user.id),history,evidence,item,
    notice:notice?{...notice}:null,items:items.slice(0,25).map(r=>({...r}))};
}
function line(text:unknown,max:number,required=false){
  expectInput(typeof text==='string'&&(!required||text.trim())&&text.length<=max&&!text.includes('\0'),'Check the issue details.');
  return text.trim();
}
function notify(item:Change,user:Actor,reporterGeneration?:string,ccGeneration?:string){
  const store=db();
  if(store.prepare('SELECT 1 FROM issue_notices WHERE issue=? AND topic=?').get(item.id,topic))return;
  const reporter=issueIdentity(item.reporter);
  const cc=ccGeneration?'owner':null;
  const available=reporter&&reporter.generation===reporterGeneration&&reporter.venues.includes(item.venue);
  const outcome=!available?'recipient unavailable':subscription(item.reporter).enabled?'local inbox':'suppressed';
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
    const {manager,venues,generation}=scope(user);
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
    const fingerprint=createHash('sha256').update(JSON.stringify([patch,user.id,generation,...fields.map(k=>input[k])])).digest('hex');
    const prior=db().prepare('SELECT fingerprint,id FROM issue_changes WHERE request=?').get(request);
    if(prior){
      expectInput(prior.fingerprint===fingerprint,stale,409);
      return {id:load(user,prior.id).item.id,replay:true};
    }
    const now=new Date().toISOString();
    let item:Change,complete=false;
    let reporterGeneration:string|undefined=generation;
    if(!patch){
      const {category,venue}=input;
      expectInput(typeof venue==='string'&&venues.includes(venue),'Venue access required.',403);
      expectInput(isStaffIssueCategory(category),'Choose a category.');
      const id=randomUUID();
      item={id,venue,reporter:user.id,reference:'BUG-'+id.slice(0,8).toUpperCase(),created:now,updated:now,
        title:line(input.title,180,true),description:line(input.description,5000,true),category,priority,
        status:'logged',scheduledAt:'',startedAt:'',completedAt:'',revision:1,resolutionNotes:'',adminNotes:'',verifiedBy:''};
    }else{
      const previous=load(user,input.id);
      const before=previous.item;
      reporterGeneration=previous.reporterGeneration;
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
    const copy=complete&&item.reporter!=='owner'?issueIdentity('owner'):null;
    const ccGeneration=copy?.role==='owner'&&copy.venues.includes(item.venue)?copy.generation:undefined;
    db().prepare('INSERT INTO issue_changes VALUES(?,?,?,?,?,?,?,?)').run(item.id,item.revision,item.venue,user.id,item.reporter,
      request,fingerprint,JSON.stringify({...item,reporterGeneration,ccGeneration}));
    audit(user.id,patch?'issue.updated':'issue.logged',item.id,{atVenue:item.venue,revision:item.revision,status:item.status,priority});
    if(complete)notify(item,user,reporterGeneration,ccGeneration);
    return {id:item.id,replay:false};
  },patch?access.checkFresh:access.check);
}
function uploadable(user:Actor,id:unknown){
  const {item,own}=load(user,id);
  expectInput(own&&item.status==='logged','This report no longer accepts attachments.',409);
  return item;
}
export function issueUploadAccess(access:Access,id:unknown){
  access.check();
  scope(access.user);
  expectInput(db().prepare("SELECT 1 FROM sqlite_schema WHERE name='issue_changes' AND type='table'").get(),'Issue unavailable.',404);
  return uploadable(access.user,id);
}
export function addIssueImage(access:Access,id:unknown,bytes:Uint8Array,type:string){
  return addIssueMedia(access,id,bytes,type,'issue');
}
export async function addIssueMedia(access:Access,id:unknown,bytes:Uint8Array,type:string,filename:string,revision?:number){
  const initial=issueUploadAccess(access,id);
  expectInput(revision===undefined||initial.revision===revision,stale,409);
  const digest=mediaDigest(bytes);
  const media=await prepareIssueMedia(bytes,type,filename);
  return atomic(()=>{
    const item=uploadable(access.user,id);
    expectInput(item.revision===initial.revision&&mediaDigest(bytes)===digest,stale,409);
    install();
    const existing=db().prepare('SELECT id FROM issue_media WHERE issue=? AND digest=?').get(item.id,digest);
    if(existing)return {id:String(existing.id)};
    assertIssueRoom(attachments(item.id),bytes.length);
    const key=randomUUID();
    db().prepare(`INSERT INTO issue_media(id,issue,revision,actor,filename,mime,digest,original,preview_digest,preview)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(key,item.id,item.revision,access.user.id,media.filename,media.type,digest,bytes,media.previewDigest,media.preview);
    audit(access.user.id,'issue.attached',item.id,{atVenue:item.venue,revision:item.revision,attachment:key,mime:media.type,size:bytes.length});
    return {id:key};
  },access.check);
}
type MediaMode='preview'|'attachment'|'image';
function readMedia(access:Access,id:string,key:string,mode:MediaMode,range:string|null):IssueFile|Response{
  const unavailable='Attachment unavailable.';
  access.checkFresh();
  scope(access.user);
  const tables=db().prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('issue_changes','issue_evidence','issue_media')").all().map(t=>t.name);
  expectInput(uuid.test(key)&&tables.includes('issue_changes'),unavailable,404);
  const {item}=load(access.user,id);
  // SQLite can read length(BLOB) from the record header. A malformed or
  // unsatisfiable range never needs to allocate or hash the original file.
  const original=mode==='attachment';
  const current=tables.includes('issue_media')?db().prepare(`SELECT filename,mime,digest,preview_digest,
    length(original) size,length(preview) preview_size FROM issue_media WHERE issue=? AND id=?`).get(item.id,key):undefined;
  const legacy=!current&&!original&&tables.includes('issue_evidence')?
    db().prepare('SELECT digest,length(image) size FROM issue_evidence WHERE issue=? AND id=?').get(item.id,key):undefined;
  expectInput(legacy||current&&isStaffIssueMediaType(current.mime),unavailable,404);
  const derived=!!current&&!original&&current.mime!=='video/mp4'&&current.mime!=='video/quicktime';
  const size=Number(legacy?.size??(derived?current?.preview_size:current?.size));
  const digest=legacy?.digest??(derived?current?.preview_digest:current?.digest);
  const type=legacy||derived?'image/png':current?.mime;
  expectInput(isStaffIssueMediaType(type)&&(mode!=='image'||type==='image/png')&&
    Number.isSafeInteger(size)&&size>0&&size<=staffIssueMediaMaxFileSize,unavailable,404);
  if(range!==null){
    const bounds=issueRange(size,range);
    if(bounds instanceof Response){access.checkFresh();return bounds}
  }
  const source=legacy?'image FROM issue_evidence':derived?'preview FROM issue_media':'original FROM issue_media';
  const row=db().prepare('SELECT '+source+' WHERE issue=? AND id=?').get(item.id,key);
  const bytes=row?.image??row?.preview??row?.original;
  expectInput(bytes instanceof Uint8Array&&bytes.length===size&&mediaDigest(bytes)===digest,unavailable,404);
  access.checkFresh();
  return {bytes:new Uint8Array(bytes),type,filename:legacy||derived?'issue.png':String(current?.filename)};
}
export function serveIssueMedia(access:Access,id:string,key:string,mode:MediaMode,range:string|null){
  const file=readMedia(access,id,key,mode,range);
  return file instanceof Response?file:issueMediaResponse(file,mode==='preview',range);
}
export function issueMedia(access:Access,id:string,key:string,mode:MediaMode){
  const file=readMedia(access,id,key,mode,null);
  expectInput(!(file instanceof Response),'Attachment unavailable.',404);
  return file;
}
export function issueImage(access:Access,id:string,image:string){
  return issueMedia(access,id,image,'image').bytes;
}
