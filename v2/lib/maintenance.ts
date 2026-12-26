import {randomBytes} from 'node:crypto';
import {
  isPublicMaintenanceBlocking, normalizePlatformMaintenanceConfig, validatePlatformMaintenanceConfig,
  type PlatformMaintenanceConfig, type PublicMaintenanceAction, type MaintenanceEnquiryStatus
} from '@/lib/platformMaintenance';
import {type Access,expectInput} from './access';
import {atomic,audit,db} from './db';
import type {Actor} from './common';
import {canPreview,requireGrantOwner} from './scam-access';
import {staffAuthority} from './staff';

function exists(table:string){
  return !!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table);
}

function install(){
  db().exec(`CREATE TABLE IF NOT EXISTS maintenance_revisions(
    revision INTEGER PRIMARY KEY CHECK(revision>0), actor TEXT NOT NULL, changed TEXT NOT NULL,
    config TEXT NOT NULL CHECK(json_valid(config)));
  CREATE TRIGGER IF NOT EXISTS maintenance_revision_update BEFORE UPDATE ON maintenance_revisions
    BEGIN SELECT RAISE(ABORT,'Immutable maintenance revision'); END;
  CREATE TRIGGER IF NOT EXISTS maintenance_revision_delete BEFORE DELETE ON maintenance_revisions
    BEGIN SELECT RAISE(ABORT,'Immutable maintenance revision'); END;
  CREATE TABLE IF NOT EXISTS maintenance_enquiries(
    reference TEXT PRIMARY KEY NOT NULL, actor TEXT NOT NULL, request TEXT NOT NULL,
    revision INTEGER NOT NULL REFERENCES maintenance_revisions(revision),
    details TEXT NOT NULL CHECK(json_valid(details)), submitted TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','contacted','resolved')),
    version INTEGER NOT NULL DEFAULT 1 CHECK(version>0), updated TEXT NOT NULL, reviewer TEXT, UNIQUE(actor,request));
  CREATE INDEX IF NOT EXISTS maintenance_queue ON maintenance_enquiries(submitted DESC,reference);
  CREATE TRIGGER IF NOT EXISTS maintenance_enquiry_update BEFORE UPDATE OF reference,actor,request,revision,details,submitted ON maintenance_enquiries
    BEGIN SELECT RAISE(ABORT,'Immutable maintenance enquiry'); END;
  CREATE TRIGGER IF NOT EXISTS maintenance_enquiry_delete BEFORE DELETE ON maintenance_enquiries
    BEGIN SELECT RAISE(ABORT,'Immutable maintenance enquiry'); END;`);
}

function validConfig(input:unknown){
  const error=validatePlatformMaintenanceConfig(input);
  expectInput(!error,error??'Check the maintenance settings.');
  const cfg=input as PlatformMaintenanceConfig;
  expectInput(typeof cfg.staff.enabled==='boolean'&&typeof cfg.public.enabled==='boolean'&&
    typeof cfg.public.enquiryFormEnabled==='boolean'&&typeof cfg.public.scope==='string'&&
    cfg.public.heading.length<=240&&cfg.public.contactEmail.length<=254&&
    cfg.public.message.length<=4000&&cfg.staff.message.length<=4000,'Check the maintenance settings.');
  return normalizePlatformMaintenanceConfig(cfg);
}

export function maintenanceState(){
  const row=exists('maintenance_revisions')&&db().prepare(
    'SELECT revision,config FROM maintenance_revisions ORDER BY revision DESC LIMIT 1').get();
  if(!row)return {revision:0,config:normalizePlatformMaintenanceConfig(null)};
  try{
    const config=validConfig(JSON.parse(String(row.config)));
    for(const item of [config.public,config.staff])if(item.enabled&&(!item.enabledAt||!Number.isFinite(Date.parse(item.enabledAt))||!item.enabledBy))
      throw Error('Missing maintenance activation');
    return {revision:Number(row.revision),config};
  }catch{
    expectInput(false,'Maintenance status is temporarily unavailable.',503);
  }
}

// The estimate is display-only. Only a confirmed save can reopen a service.
export function assertPublicAvailable(action:PublicMaintenanceAction){
  const {config}=maintenanceState();
  expectInput(!isPublicMaintenanceBlocking(config,action),config.public.message,503);
}
export function staffMaintenance(user:Actor){
  if(user.role==='owner')return null;
  const staff=staffAuthority(user);
  if(staff?.role==='super-admin'||(!staff&&!canPreview(user)))return null;
  try{
    const {config,revision}=maintenanceState();
    const {enabled,enabledAt,message}=config.staff;
    return {actor:user.id,revision,enabled,enabledAt,message:enabled?message:''};
  }catch{
    // Do not let a bad operational setting take down recovery or personal pages.
    return {actor:user.id,revision:-1,enabled:true,enabledAt:null,
      message:'The Zingara Admin platform is temporarily unavailable. Please try again shortly.'};
  }
}
export function assertStaffAvailable(user:Actor){
  const status=staffMaintenance(user);
  if(status)expectInput(!status.enabled,status.message,503);
}

export function publicMaintenance(){
  const {config:{public:p},revision}=maintenanceState();
  return {revision,enabled:p.enabled,enabledAt:p.enabledAt,scope:p.scope,heading:p.heading,
    message:p.message,contactEmail:p.contactEmail,enquiryFormEnabled:p.enquiryFormEnabled};
}
export type PublicStatus=ReturnType<typeof publicMaintenance>;

export function saveMaintenance(access:Access,input:Record<string,unknown>){
  requireGrantOwner(access.user);
  expectInput(input?.confirmed===true,'Explicit maintenance confirmation is required.');
  const config=validConfig(input.config);
  return atomic(()=>{
    const {revision,config:before}=maintenanceState();
    expectInput(revision===input.revision,'Maintenance state changed. Reload and review it again.',409);
    const now=new Date().toISOString();
    for(const group of ['staff','public'] as const){
      const next=config[group],prior=before[group];
      next.enabledAt=next.enabled?(prior.enabledAt??now):null;
      next.enabledBy=next.enabled?(prior.enabledBy??access.user.name):null;
    }
    if(JSON.stringify(config)===JSON.stringify(before))return {config,revision};
    install();
    db().prepare('INSERT INTO maintenance_revisions(revision,actor,changed,config) VALUES(?,?,?,?)')
      .run(revision+1,access.user.id,now,JSON.stringify(config));
    for(const group of ['staff','public'] as const){
      const prior=before[group],next=config[group];
      const fields=Object.keys(next).filter(k=>Reflect.get(prior,k)!==Reflect.get(next,k));
      if(!fields.length)continue;
      const change=prior.enabled===next.enabled?'updated':next.enabled?'enabled':'disabled';
      audit(access.user.id,'platform.'+group+'_maintenance_'+change,'system_maintenance',
        {revision:revision+1,fields,...(group==='public'?{scope:config.public.scope}:{})});
    }
    return maintenanceState();
  },access.checkFresh);
}

function enquiryDetails(input:Record<string,unknown>){
  function field(key:string,max:number,min=0){
    const value=input[key]??'';
    expectInput(typeof value==='string'&&value.trim().length>=min&&value.length<=max&&!value.includes('\0'),
      'Complete all required enquiry fields with valid details.');
    return value.trim();
  }
  const fullName=field('fullName',160,2),mobile=field('mobile',40,7),email=field('email',254,5).toLowerCase();
  const preferredCity=field('preferredCity',40,1),pax=input.pax;
  expectInput(/^[^\s@]+@(?:[a-z0-9-]+\.)+invalid$/.test(email),'Use a fictional email ending in .invalid.');
  expectInput(/^[+()\d .-]+$/.test(mobile)&&mobile.replace(/\D/g,'').length>=7&&
    ['Cape Town','Johannesburg'].includes(preferredCity)&&typeof pax==='number'&&Number.isInteger(pax)&&pax>=1&&pax<=500,
    'Complete all required enquiry fields with valid details.');
  return {fullName,mobile,email,preferredCity,pax,preferredShowDate:field('preferredShowDate',240),
    seatingPreference:field('seatingPreference',160),notes:field('notes',2000)};
}

export function submitMaintenanceEnquiry(access:Access,input:Record<string,unknown>){
  const request=input?.request;
  expectInput(typeof request==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(request),'Refresh the enquiry form.');
  const details=enquiryDetails(input);
  return atomic(()=>{
    const {config,revision}=maintenanceState();
    expectInput(isPublicMaintenanceBlocking(config,'booking')&&config.public.enquiryFormEnabled,
      'The maintenance booking enquiry form is not active.',409);
    expectInput(revision===input.revision,'Maintenance state changed. Reload and review it again.',409);
    const actor=access.user.id;
    const prior=db().prepare('SELECT reference,submitted,details FROM maintenance_enquiries WHERE actor=? AND request=?').get(actor,request);
    if(prior){
      expectInput(prior.details===JSON.stringify(details),'This request has already been submitted. Review your enquiry.',409);
      return {reference:String(prior.reference),submittedAt:String(prior.submitted)};
    }
    // Loopback is the only transport. Limit each authenticated identity and each contact pair.
    const now=Date.now(),submittedAt=new Date(now).toISOString();
    const counts=db().prepare(`SELECT count(*) FILTER(WHERE actor=? AND submitted>=?) account,
      count(*) FILTER(WHERE json_extract(details,'$.email')=? AND json_extract(details,'$.mobile')=?) contact
      FROM maintenance_enquiries WHERE submitted>=?`).get(actor,new Date(now-900000).toISOString(),
        details.email,details.mobile,new Date(now-1800000).toISOString())!;
    expectInput(Number(counts.account)<5&&Number(counts.contact)<2,'Too many enquiries. Please try again later.',429);
    const reference='MBE-'+randomBytes(4).toString('hex').toUpperCase();
    db().prepare(`INSERT INTO maintenance_enquiries(reference,actor,request,revision,details,submitted,updated)
      VALUES(?,?,?,?,?,?,?)`).run(reference,actor,request,revision,JSON.stringify(details),submittedAt,submittedAt);
    audit(actor,'maintenance.enquiry-received',reference,{revision});
    return {reference,submittedAt};
  },access.check);
}

type EnquiryRow={reference:string;status:MaintenanceEnquiryStatus;version:number;submitted:string;updated:string;details:string};
export function maintenanceDesk(access:Access,page=1){
  requireGrantOwner(access.user);
  access.check();
  expectInput(Number.isSafeInteger(page)&&page>=1&&page<=1000000,'Check the enquiry page.');
  const state=maintenanceState();
  const rows=exists('maintenance_enquiries')?db().prepare(`SELECT reference,status,version,submitted,updated,details
    FROM maintenance_enquiries ORDER BY submitted DESC,reference LIMIT 26 OFFSET ?`).all((page-1)*25) as unknown as EnquiryRow[]:[];
  const enquiries=rows.slice(0,25).map(({details,...row})=>({...row,details:JSON.parse(details) as ReturnType<typeof enquiryDetails>}));
  return {...state,enquiries,page,more:rows.length>25};
}

export function updateMaintenanceEnquiry(access:Access,input:Record<string,unknown>){
  requireGrantOwner(access.user);
  const {reference,status,version}=input;
  expectInput(typeof reference==='string'&&/^MBE-[A-F0-9]{8}$/.test(reference)&&typeof status==='string'&&
    ['new','contacted','resolved'].includes(status)&&typeof version==='number'&&Number.isSafeInteger(version),'A valid enquiry and status are required.');
  return atomic(()=>{
    const previous=exists('maintenance_enquiries')&&db().prepare('SELECT status,version FROM maintenance_enquiries WHERE reference=?').get(reference);
    expectInput(previous&&previous.version===version,'The enquiry changed. Reload and review the current status.',409);
    if(previous.status===status)return {reference,status,version};
    db().prepare('UPDATE maintenance_enquiries SET version=version+1,status=?,updated=?,reviewer=? WHERE reference=? AND version=?')
      .run(status,new Date().toISOString(),access.user.id,reference,version);
    audit(access.user.id,'maintenance.enquiry-updated',reference,{from:previous.status,to:status,version:version+1});
    return {reference,status,version:version+1};
  },access.checkFresh);
}
