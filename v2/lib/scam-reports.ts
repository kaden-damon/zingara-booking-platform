import {requireGuestSupport} from './guest-support';
import {createHash,randomUUID} from 'node:crypto';
import {parseScamReport,isScamReportReviewed,scamAcknowledgement,scamStatuses} from '@/lib/scamReports';
import {scamAlertContent} from '@/lib/verificationEmailContent';
import {prepareScamEvidence,scamEvidenceMaxBytes} from '@/lib/scamEvidence';
import {atomic,db,audit} from './db';
import {RequestError,expectInput,type Access} from './access';
import {AuthError} from './auth-store';
import {requirePreview} from './scam-access';
import {installCases} from './scam-store';

export type ReportRow={
  id:string;reference:string;status:string;reviewed_at:string|null;reviewed_by:string|null;created_at:string;
  contact_name:string;website_host:string;reported_phone:string;reported_email:string;related_count:number;
};
type Report=ReportRow&{dataset:'preview';contact_email:string;description:string;website:string;amount_paid:string|null;
  payment_method:string;revision:number;legal_hold:boolean;closed_at:string|null};
type Values={status?:string;legal_hold?:boolean;reviewed?:boolean;evidenceId?:string};
type Event={id:string;actor_id:string;actor:{full_name:string};action:string;note:string;created_at:string;
  before_values:Values;after_values:Values};
export type Details={report:Report;activity:Event[];historyLimited:boolean;evidence:{id:string}[]};
type Input=Record<string,unknown>;
const digest=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function permitted<T>(access:Access,operation:()=>T,fresh=false){
  return atomic(operation,()=>{
    requirePreview(access);
    if(fresh){
      try{access.checkFresh()}catch(error){
        if(error instanceof AuthError&&error.status===403){
          requirePreview(access);
          throw new RequestError('Sign in again to continue.',428);
        }
        throw error;
      }
    }
  });
}
function log(access:Reporter,id:string,action:string,note='',before:Values={},after:Values={}){
  db().prepare(`INSERT INTO scam_activity(report_id,actor_id,actor_name,action,note,before_values,after_values)
    VALUES(?,?,?,?,?,?,?)`).run(id,access.user.id,access.user.name,action,note,JSON.stringify(before),JSON.stringify(after));
  // General activity intentionally excludes case contents, evidence and staff notes.
  audit(access.user.id,'scam.'+action,id);
}

// Intake has no staff role, grant, case reader or settings authority. A shared
// rate bucket bounds anonymous uploads even across new sessions. Each upload
// also requires its own 122-bit submission secret and matching case ID.
export const guestReporter={user:{id:'guest:preview',name:'Guest'},guest:true} as const;
type Reporter=Access|typeof guestReporter;
function checkIntake(access:Reporter){
  if('guest' in access)requireGuestSupport();
  else requirePreview(access);
}
function intakeWrite<T>(access:Reporter,operation:()=>T){
  return atomic(operation,()=>checkIntake(access));
}

// Simulated copies follow the proposed management route. No mailbox addresses,
// delivery jobs or report permissions are created. Never route personal details.
function localAlert(reference:string){
  const {subject,message}=scamAlertContent(reference);
  return {subject,message:message.replace(/https:\/\/\S+$/,'/scam-reports')};
}
function simulateAlert(id:string,reference:string){
  const {subject,message}=localAlert(reference);
  const copy=db().prepare('INSERT INTO scam_alert_simulations(report_id,recipient,copy,subject,message) VALUES(?,?,?,?,?)');
  for(const [recipient,kind] of [['Tracy','to'],['Fatima','to'],['Kaden','cc']])copy.run(id,recipient,kind,subject,message);
  log(guestReporter,id,'alert-simulated','Reference only. No email sent.');
}

export function limitSubmission(access:Reporter){
  const allowed=intakeWrite(access,()=>{
    installCases();
    const now=Date.now();
    db().prepare('DELETE FROM scam_limits WHERE attempted<=?').run(now-300000);
    if(Number(db().prepare('SELECT count(*) n FROM scam_limits WHERE actor=?').get(access.user.id)?.n)>=12)return false;
    db().prepare('INSERT INTO scam_limits VALUES(?,?)').run(access.user.id,now);
    return true;
  });
  expectInput(allowed,'Please wait a few minutes before trying again.',429);
}

export function submitCase(access:Reporter,body:Input){
  checkIntake(access);
  const {submissionKey}=body;
  expectInput(body.dataset===undefined||body.dataset==='preview','Preview only.',403);
  expectInput(typeof submissionKey==='string'&&uuid.test(submissionKey),'Please reload the form and try again.');
  let input;
  try{input=parseScamReport(body)}catch(e){throw new RequestError(e instanceof Error?e.message:'Please check the report.')}
  const fingerprint=digest(JSON.stringify(input)),key=digest(submissionKey.toLowerCase());
  return intakeWrite(access,()=>{
    installCases();
    const prior=db().prepare("SELECT id,reference,fingerprint,submitted_by FROM scam_reports WHERE key_digest=? AND dataset='preview'").get(key);
    if(prior){
      expectInput(prior.fingerprint===fingerprint&&prior.submitted_by===access.user.id,'This submission has already been used.',409);
      return {id:String(prior.id),reference:String(prior.reference),message:scamAcknowledgement};
    }
    const id=randomUUID(),next=Number(db().prepare('SELECT coalesce(max(rowid),0)+1 n FROM scam_reports').get()?.n);
    const reference='SCAM-'+String(next).padStart(6,'0');
    db().prepare(`INSERT INTO scam_reports(id,reference,submitted_by,key_digest,fingerprint,upload_until,contact_name,
      contact_email,description,website,website_host,reported_phone,phone_key,reported_email,payment_method,amount_paid)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,reference,access.user.id,key,fingerprint,Date.now()+1800000,
        input.contactName,input.contactEmail,input.description,input.website,input.websiteHost,input.reportedPhone,
        input.phoneKey,input.reportedEmail,input.paymentMethod,input.amountPaid);
    log(access,id,'report-submitted');
    if('guest' in access)simulateAlert(id,reference);
    else log(access,id,'alert-withheld');
    return {id,reference,message:scamAcknowledgement};
  });
}

function uploadAllowed(access:Reporter,id:string,key:string){
  expectInput(uuid.test(id)&&uuid.test(key)&&db().prepare(`SELECT 1 FROM scam_reports
    WHERE id=? AND submitted_by=? AND key_digest=? AND upload_until>? AND dataset='preview'`)
    .get(id,access.user.id,digest(key.toLowerCase()),Date.now()),'Evidence access could not be verified.',403);
}
export async function uploadEvidence(access:Reporter,id:string,key:string,bytes:Uint8Array,mime:string,filename:string){
  intakeWrite(access,()=>uploadAllowed(access,id,key));
  expectInput(bytes.length<=scamEvidenceMaxBytes,'Image too large.');
  let image;
  try{image=await prepareScamEvidence(bytes,filename,mime)}catch{
    throw new RequestError('Choose a single JPEG, PNG or WebP image smaller than 4 MB, up to 6000 pixels per side.');
  }
  return intakeWrite(access,()=>{
    uploadAllowed(access,id,key);
    if(db().prepare('SELECT 1 FROM scam_evidence WHERE report_id=? AND sha256=?').get(id,image.sha256))return {saved:true};
    expectInput(Number(db().prepare('SELECT count(*) n FROM scam_evidence WHERE report_id=?').get(id)?.n)<5,'Five images are already saved.',409);
    const evidenceId=randomUUID();
    db().prepare('INSERT INTO scam_evidence VALUES(?,?,?,?,?,?,?,?)')
      .run(evidenceId,id,image.type,image.sha256,digest(image.preview),bytes,image.preview,image.filename);
    log(access,id,'evidence-added','',{},{evidenceId});
    return {saved:true};
  });
}

const fields=`r.id,r.reference,r.status,r.reviewed_at,r.reviewed_by,r.created_at,r.contact_name,r.website_host,r.reported_phone,
  r.reported_email,(SELECT count(*) FROM scam_reports x WHERE x.dataset=r.dataset AND x.id<>r.id AND
  ((r.website_host<>'' AND x.website_host=r.website_host) OR (r.phone_key<>'' AND x.phone_key=r.phone_key)
    OR (r.reported_email<>'' AND x.reported_email=r.reported_email))) related_count`;

export function listCases(access:Access,{search='',status='',page=1}:Input){
  expectInput(typeof search==='string'&&search.length<=200&&typeof status==='string'&&['','reviewed',...scamStatuses].includes(status)
    &&typeof page==='number'&&Number.isInteger(page)&&page>=1&&page<=100000,'Please check the selected filters.');
  return permitted(access,()=>{
    installCases();
    const args:string[]=[];
    let source=" FROM scam_reports r WHERE r.dataset='preview'";
    if(status==='new')source+=" AND r.reviewed_at IS NULL AND r.status<>'closed'";
    else if(status==='reviewed')source+=" AND (r.reviewed_at IS NOT NULL OR r.status='closed')";
    else if(status){source+=' AND r.status=?';args.push(status)}
    if(search.trim()){
      source+=` AND instr(lower(concat_ws(' ',r.reference,r.website,r.reported_phone,r.reported_email,r.contact_name,
        r.contact_email,r.payment_method,r.description)),lower(?))>0`;
      args.push(search.trim());
    }
    const total=Number(db().prepare('SELECT count(*) n'+source).get(...args)?.n);
    const rows=db().prepare('SELECT '+fields+source+' ORDER BY r.created_at DESC,r.id DESC LIMIT 10 OFFSET ?')
      .all(...args,(page-1)*10) as unknown as ReportRow[];
    audit(access.user.id,'scam.list','preview',{page,total});
    return {rows,total,page,pageSize:10};
  });
}
function findCase(id:string):Report{
  const row=db().prepare(`SELECT ${fields},r.dataset,r.contact_email,r.description,r.website,r.amount_paid,r.payment_method,
    r.revision,r.legal_hold,r.closed_at FROM scam_reports r WHERE r.id=? AND r.dataset='preview'`).get(id) as unknown as Report|undefined;
  expectInput(row,'Report not found.',404);
  return {...row,legal_hold:!!row.legal_hold};
}
function history(id:string,all=false):Event[]{
  return db().prepare('SELECT * FROM scam_activity WHERE report_id=? ORDER BY id '+(all?'ASC':'DESC LIMIT 501')).all(id)
    .map(row=>({id:String(row.id),actor_id:String(row.actor_id),actor:{full_name:String(row.actor_name)},note:String(row.note),
      created_at:String(row.created_at),action:String(row.action),before_values:JSON.parse(String(row.before_values)),after_values:JSON.parse(String(row.after_values))}));
}
export function openCase(access:Access,id:string):Details{
  return permitted(access,()=>{
    installCases();
    const report=findCase(id);
    log(access,id,'case-viewed');
    const activity=history(id);
    const evidence=db().prepare('SELECT id FROM scam_evidence WHERE report_id=? ORDER BY rowid').all(id) as {id:string}[];
    return {report,activity:activity.slice(0,500),historyLimited:activity.length>500,evidence};
  });
}
export function saveCase(access:Access,{action,id,revision,legalHold,note}:Input){
  expectInput(typeof id==='string'&&typeof note==='string'&&note.length<=3000&&!note.includes('\0')&&typeof legalHold==='boolean'
    &&(action==='save'||action==='review')&&Number.isSafeInteger(revision),'Please check the report details.');
  return permitted(access,()=>{
    installCases();
    const report=findCase(id);
    expectInput(revision===report.revision,'This report changed elsewhere. Reload it before saving. Your note has not been sent.',409);
    const review=action==='review'&&!isScamReportReviewed(report);
    expectInput(review||note.trim()||legalHold!==report.legal_hold,'No changes to save.');
    const at=new Date().toISOString();
    db().prepare(`UPDATE scam_reports SET revision=revision+1,legal_hold=?,reviewed_at=?,reviewed_by=?,closed_at=?
      WHERE id=? AND dataset='preview' AND revision=?`).run(Number(legalHold),review?at:report.reviewed_at,
      review?access.user.id:report.reviewed_by,report.closed_at??(review?at:null),id,revision);
    log(access,id,'case-updated',note.trim(),{status:report.status,legal_hold:report.legal_hold},{status:report.status,legal_hold:legalHold});
    if(review)log(access,id,'report-reviewed','',{},{reviewed:true});
    return {saved:true,revision:revision+1};
  },true);
}

export function readEvidence(access:Access,id:string,preview:boolean){
  return permitted(access,()=>{
    installCases();
    const image=db().prepare(`SELECT e.preview,e.preview_digest,e.report_id FROM scam_evidence e JOIN scam_reports r
      ON e.report_id=r.id WHERE e.id=? AND r.dataset='preview'`).get(id);
    expectInput(image,'Evidence not found.',404);
    const bytes=new Uint8Array(image.preview as Uint8Array);
    expectInput(digest(bytes)===image.preview_digest,'Image integrity check failed.',503);
    log(access,String(image.report_id),preview?'evidence-viewed':'evidence-downloaded','',{},{evidenceId:id});
    return bytes;
  },!preview);
}

export async function exportCase(access:Access,id:string){
  const {default:JSZip}=await import('jszip');
  const zip=new JSZip();
  const {reference,last}=permitted(access,()=>{
    installCases();
    const report=findCase(id);
    zip.file('report.json',JSON.stringify(report,null,2));
    const activity=history(id,true);
    zip.file('activity-history.json',JSON.stringify(activity,null,2));
    const manifest=[];
    for(const e of db().prepare('SELECT * FROM scam_evidence WHERE report_id=? ORDER BY rowid').iterate(id)){
      const source=e.original as Uint8Array,preview=e.preview as Uint8Array;
      expectInput(digest(source)===e.sha256&&digest(preview)===e.preview_digest,'Evidence integrity check failed.',503);
      zip.file(e.id+'/source.bin',source);
      zip.file(e.id+'/preview.png',preview);
      manifest.push({id:e.id,originalFilename:e.original_filename,sha256:e.sha256});
    }
    zip.file('evidence-manifest.json',JSON.stringify(manifest,null,2));
    zip.file('READ-ME.txt','Confidential allegations, not findings of fraud. Authorised review only. source.bin preserves the submitted bytes and must be treated as untrusted. preview.png is the decoded image. Do not forward without authorised review. No external complaint has been submitted.');
    return {reference:report.reference,last:activity.at(-1)?.id};
  },true);
  const bytes=await zip.generateAsync({type:'arraybuffer'});
  permitted(access,()=>{
    const newest=db().prepare('SELECT max(id) n FROM scam_activity WHERE report_id=?').get(id);
    expectInput(String(newest?.n)===last,'Report activity changed. Download the report again.',409);
    log(access,id,'case-exported');
  },true);
  return {reference,bytes};
}

// The release never sends preview alerts. Only an owner can inspect the
// proposed template, using a reference and no case details.
export function heldAlert(access:Access,id:string){
  return permitted(access,()=>{
    expectInput(access.user.id==='owner'&&access.user.role==='owner','Owner access required.',403);
    installCases();
    const {reference}=findCase(id);
    log(access,id,'alert-previewed');
    const copies=db().prepare('SELECT recipient,copy FROM scam_alert_simulations WHERE report_id=? ORDER BY rowid').all(id);
    return {enabled:false,...(copies.length?localAlert(reference):scamAlertContent(reference)),copies};
  });
}
