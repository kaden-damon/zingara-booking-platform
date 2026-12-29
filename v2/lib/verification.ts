import {createHash,createHmac,randomBytes,randomInt,randomUUID,timingSafeEqual} from 'node:crypto';
import {unableToVerify} from '@/lib/bookingVerification';
import {type Access,expectInput} from './access';
import {openLocal,sealLocal} from './auth-store';
import {atomic,audit,db} from './db';
import {requirePreview,requireGrantOwner} from './scam-access';
import {requireGuestSupport} from './guest-support';
import {verificationContact,verificationResult} from './verification-records';

const minute=60_000;
export const verificationTtl=30*minute;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const generic='If those details match a booking, we have requested a code to its saved email address.';
const invalid=(status=400)=>({status,body:{error:unableToVerify}});
const text=(value:unknown)=>typeof value==='string'?value.trim():'';
type ResponseData={status:number;body:Record<string,unknown>;cookie?:string};

function install() {
  db().exec(`CREATE TABLE IF NOT EXISTS verification_challenges(
    id TEXT PRIMARY KEY,scope TEXT NOT NULL,ref TEXT NOT NULL,contact TEXT NOT NULL,code TEXT,
    expires INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 8)
  );
  CREATE INDEX IF NOT EXISTS verification_expiry ON verification_challenges(expires);
  CREATE TABLE IF NOT EXISTS verification_sessions(
    digest TEXT PRIMARY KEY,scope TEXT UNIQUE NOT NULL,challenge TEXT NOT NULL,ref TEXT NOT NULL,
    contact TEXT NOT NULL,expires INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS verification_session_expiry ON verification_sessions(expires);
  CREATE TABLE IF NOT EXISTS verification_limits(bucket TEXT NOT NULL,at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS verification_bucket ON verification_limits(bucket,at);
  CREATE INDEX IF NOT EXISTS verification_limit_expiry ON verification_limits(at);`);
}

// Release retention for expired verification records applies only to short-lived
// access material. Never remove reports, files, holds, history or rate limits.
export function clearExpiredVerification(access:Access,now=Date.now()){
  requireGrantOwner(access.user);
  return atomic(()=>{
    install();
    const deadline=now-24*60*minute;
    const sessions=Number(db().prepare('DELETE FROM verification_sessions WHERE expires<?').run(deadline).changes);
    const challenges=Number(db().prepare('DELETE FROM verification_challenges WHERE expires<?').run(deadline).changes);
    audit(access.user.id,'verification.expired-security-records-cleared','preview',{sessions,challenges});
    return {sessions,challenges};
  },access.checkFresh);
}

function allowed(identity:string,maximum:number,now:number) {
  const bucket=digest(identity);
  if (Number(db().prepare('SELECT count(*) n FROM verification_limits WHERE bucket=?').get(bucket)?.n)>=maximum) return false;
  db().prepare('INSERT INTO verification_limits VALUES(?,?)').run(bucket,now);
  return true;
}

export function verifyPreview(access:Access,session:string,token:string,input:Record<string,unknown>,now=Date.now()){
  return verifyScoped(access,session,token,input,now);
}

export function verifyGuest(session:string,token:string,input:Record<string,unknown>,now=Date.now()){
  return verifyScoped('fixtures',session,token,input,now);
}

// The code simulation is bound to one browser session, separate from its
// proof cookie. Guest scope cannot resolve any real order, email or ticket.
function verifyScoped(access:Access|'fixtures',session:string,token:string,input:Record<string,unknown>,now:number):ResponseData {
  expectInput(/^[A-Za-z0-9_-]{43}$/.test(session),unableToVerify,401);
  expectInput(input.dataset===undefined || input.dataset==='preview',unableToVerify,403);
  return atomic<ResponseData>(()=>{
    const guest=access==='fixtures';
    const store=db(),actor=guest?'guest:preview':access.user.id;
    const grant=guest?{revision:'fixtures'}:store.prepare('SELECT revision FROM verification_grants WHERE actor=? AND granted=1').get(actor);
    expectInput(grant,unableToVerify,403);
    const scope=digest(JSON.stringify([actor,grant.revision,session]));
    const bind=(value:unknown)=>createHmac('sha256',session).update(JSON.stringify(['verification',scope,value])).digest();
    const key=bind('code');
    const contact=(ref:string)=>{
      const record=verificationContact(guest?null:actor,ref);
      return record?.email ? {email:record.email,binding:bind([ref,record.identity,record.email]).toString('hex')}:null;
    };
    install();
    store.prepare('DELETE FROM verification_limits WHERE at<=?').run(now-5*minute);
    store.prepare('DELETE FROM verification_sessions WHERE expires<=?').run(now);
    // Keep only a consumed ID past expiry so retrying the same request cannot
    // silently mint a fresh code during the authenticated session.
    store.prepare('UPDATE verification_challenges SET code=NULL WHERE expires<=? AND code IS NOT NULL').run(now);
    store.prepare('DELETE FROM verification_challenges WHERE expires<=?').run(now-24*60*minute);
    if (input.action==='clear') {
      store.prepare('DELETE FROM verification_sessions WHERE scope=?').run(scope);
      store.prepare('UPDATE verification_challenges SET code=NULL WHERE scope=? AND code IS NOT NULL').run(scope);
      return {status:200,body:{cleared:true},cookie:''};
    }
    if (!allowed('actor:'+actor,120,now))
      return {status:429,body:{error:'Please wait a few minutes before trying again.'}};
    if (input.action==='request-code') {
      const ref=text(input.reference).toUpperCase(),email=text(input.email).toLowerCase();
      const id=typeof input.requestId==='string' && uuid.test(input.requestId)?input.requestId.toLowerCase():randomUUID();
      const body={challengeId:id,message:guest?'Only the fictional booking and its saved email can receive a preview code. No email was sent.':generic};
      const genericReply={status:200,body,cookie:''};
      store.prepare('DELETE FROM verification_sessions WHERE scope=?').run(scope);
      if (!/^[A-Z0-9-]{4,100}$/.test(ref) || email.length>254 || !email.includes('@') ||
          !allowed('reference:'+actor+':'+ref,3,now)) return genericReply;
      const current=contact(ref);
      if (!current || current.email!==email) return genericReply;
      const previous=store.prepare('SELECT * FROM verification_challenges WHERE id=?').get(id);
      if (previous) {
        if (previous.scope!==scope || previous.contact!==current.binding || !previous.code || Number(previous.attempts)>=8) return genericReply;
        return {...genericReply,body:{...body,previewCode:openLocal(key,id,String(previous.code))}};
      }
      const code=String(randomInt(0,1000000)).padStart(6,'0');
      store.prepare('INSERT INTO verification_challenges(id,scope,ref,contact,code,expires) VALUES(?,?,?,?,?,?)')
        .run(id,scope,ref,current.binding,sealLocal(key,id,code),now+10*minute);
      return {...genericReply,body:{...body,previewCode:code}};
    }
    if (input.action==='confirm-code') {
      const id=text(input.challengeId).toLowerCase();
      if (!uuid.test(id) || typeof input.code!=='string' || !/^\d{6}$/.test(input.code)) return invalid();
      const row=store.prepare('SELECT ref,code,contact,attempts FROM verification_challenges WHERE id=? AND scope=? AND code IS NOT NULL AND attempts<8').get(id,scope);
      if (!row) return invalid();
      const ref=String(row.ref);
      const unchanged=contact(ref)?.binding===row.contact;
      const accepted=unchanged && timingSafeEqual(Buffer.from(openLocal(key,id,String(row.code))),Buffer.from(input.code));
      // Returning a failure commits the attempt. Throwing here would undo the limit.
      store.prepare('UPDATE verification_challenges SET attempts=attempts+1,code=? WHERE id=?')
        .run(accepted || !unchanged || row.attempts===7?null:row.code,id);
      if (!accepted) return invalid();
      const cookie=randomBytes(32).toString('base64url');
      store.prepare('DELETE FROM verification_sessions WHERE scope=?').run(scope);
      store.prepare('INSERT INTO verification_sessions VALUES(?,?,?,?,?,?)')
        .run(digest(cookie),scope,id,ref,row.contact,now+verificationTtl);
      return {status:200,body:{verified:true},cookie};
    }
    if (input.action!=='verify') return invalid();
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return invalid(401);
    const row=store.prepare('SELECT ref,contact,challenge FROM verification_sessions WHERE digest=? AND scope=?').get(digest(token),scope);
    if (!row || row.challenge!==input.challengeId) return invalid(401);
    const ref=String(row.ref);
    if (contact(ref)?.binding!==row.contact) {
      store.prepare('DELETE FROM verification_sessions WHERE scope=?').run(scope);
      return {...invalid(401),cookie:''};
    }
    if (input.ticket!==undefined && (typeof input.ticket!=='string' || input.ticket.length>500)) return invalid();
    const result=verificationResult(guest?null:actor,ref,text(input.ticket),new Date(now));
    if(!result)return invalid(401);
    const {presentation,badges,ticketChecked}=result;
    return {status:200,body:guest?{presentation,badges,ticketChecked}:result};
  },()=>access==='fixtures'?requireGuestSupport():requirePreview(access));
}
