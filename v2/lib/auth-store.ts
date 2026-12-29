import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { TOTP, Secret } from 'otpauth';
import type { Actor } from './common';
import {throttleCategory} from './security-alerts';

const minute = 60_000;
const challengeTtl = 5 * minute;
export const sessionTtl = 8 * 60 * minute;
export const idleTtl = 30 * minute;

type Account = Actor & { salt:string; verifier:string; factor:string|null; last_step:number|null; version:number; enabled:number };
type Challenge = Account & { pending:string|null; ticket:string; expires:number };
type Operations = {
  db: () => DatabaseSync;
  atomic: <T>(fn:()=>T)=>T;
  audit: (actor:string,action:string,target:string)=>void;
  key: ()=>Buffer;
  clock?: ()=>number;
};

export class AuthError extends Error {
  constructor(public status=401, message='Check your details and try again.') { super(message); }
}

const token = () => randomBytes(32).toString('base64url');
const digest = (value:string) => createHash('sha256').update(value).digest('hex');
const derive = (password:string,salt:string) => new Promise<Buffer>((resolve,reject) =>
  scrypt(password,salt,32,{N:131072,r:8,p:1,maxmem:160*1024*1024},(error,result)=> error ? reject(error) : resolve(result))
);
const recoveryDigest = (code:string) => digest('recovery:'+code.toLowerCase().replace(/[- ]/g,''));
const validToken = (value:string) => /^[\w-]{43}$/.test(value);
export const validLogin = (value:string) => /^[a-z][a-z0-9-]{1,31}$/.test(value);

function seal(key:Buffer, actor:string, secret:string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from(actor));
  const ciphertext = Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),ciphertext]).toString('base64url');
}

function open(key:Buffer,actor:string,value:string) {
  const sealed = Buffer.from(value,'base64url');
  const cipher = createDecipheriv('aes-256-gcm',key,sealed.subarray(0,12));
  cipher.setAAD(Buffer.from(actor));
  cipher.setAuthTag(sealed.subarray(12,28));
  return Buffer.concat([cipher.update(sealed.subarray(28)),cipher.final()]).toString('utf8');
}

export function authenticator(id:string, secret:string) {
  return new TOTP({issuer:'Zingara',label:id,secret,period:30,digits:6});
}

// Only the private local provisioner applies this schema. Server reads never seed accounts.
export function installAuth(db:DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_accounts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','reviewer')),
      salt TEXT NOT NULL, verifier TEXT NOT NULL, factor TEXT, last_step INTEGER,
      version INTEGER NOT NULL DEFAULT 1, enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))
    );
    -- Provisioned out of band only. Local role management cannot populate this
    -- binding. A new account generation or assignment invalidates it.
    CREATE TABLE IF NOT EXISTS staff_profile_bindings (
      actor TEXT PRIMARY KEY REFERENCES auth_accounts, profile TEXT NOT NULL UNIQUE,
      account_version INTEGER NOT NULL, grant_revision INTEGER NOT NULL,
      active INTEGER NOT NULL CHECK(active IN (0,1))
    );
    CREATE TABLE IF NOT EXISTS auth_challenges (
      ticket TEXT PRIMARY KEY, actor TEXT NOT NULL UNIQUE REFERENCES auth_accounts,
      pending TEXT, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      ticket TEXT PRIMARY KEY, actor TEXT NOT NULL REFERENCES auth_accounts,
      expires INTEGER NOT NULL, seen INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_actor ON auth_sessions(actor);
    CREATE TABLE IF NOT EXISTS auth_recovery (
      actor TEXT NOT NULL REFERENCES auth_accounts, code TEXT NOT NULL, PRIMARY KEY(actor,code)
    );
    CREATE TABLE IF NOT EXISTS auth_limits (
      scope TEXT PRIMARY KEY, attempts INTEGER NOT NULL, until INTEGER NOT NULL
    );
    -- Credential replacement never preserves an established session or a
    -- partially completed sign-in, even when an operator changes the account
    -- through a separate provisioning path. Ordinary TOTP use updates last_step.
    CREATE TRIGGER IF NOT EXISTS auth_credential_revocation
    AFTER UPDATE OF version,enabled,salt,verifier,factor,role ON auth_accounts
    WHEN OLD.version<>NEW.version OR OLD.enabled<>NEW.enabled OR OLD.salt<>NEW.salt OR
         OLD.verifier<>NEW.verifier OR OLD.factor IS NOT NEW.factor OR
         (OLD.role<>NEW.role AND NEW.role='owner')
    BEGIN
      DELETE FROM auth_sessions WHERE actor=NEW.id;
      DELETE FROM auth_challenges WHERE actor=NEW.id;
    END;
  `);
}

export function authStore({db,atomic,audit,key,clock=Date.now}:Operations) {
  function revoke(id:string) {
    db().prepare('DELETE FROM auth_sessions WHERE actor=?').run(id);
    db().prepare('DELETE FROM auth_challenges WHERE actor=?').run(id);
  }

  async function provision(id:string, reset=false) {
    if (!validLogin(id)) throw new AuthError(400,'Use a short account ID.');
    const password = token();
    const salt = token();
    const verifier = (await derive(password,salt)).toString('hex');
    atomic(()=>{
      if (reset) {
        const changed = db().prepare(`UPDATE auth_accounts SET salt=?,verifier=?,factor=NULL,last_step=NULL,
          version=version+1 WHERE id=? AND enabled=1`).run(salt,verifier,id);
        if (!changed.changes) throw new AuthError(404,'No active account with this ID.');
        revoke(id);
        db().prepare('DELETE FROM auth_recovery WHERE actor=?').run(id);
      } else {
        const owner = id==='owner';
        db().prepare('INSERT INTO auth_accounts(id,name,role,salt,verifier) VALUES (?,?,?,?,?)')
          .run(id, owner?'Owner':id,owner?'owner':'reviewer',salt,verifier);
      }
      audit('local-operator',reset?'auth.reset':'auth.provision',id);
    });
    return {login:id,password};
  }

  function disable(id:string) {
    if (id==='owner') throw new AuthError(403,'Keep owner recovery available.');
    atomic(()=>{
      const changed = db().prepare('UPDATE auth_accounts SET enabled=0,version=version+1 WHERE id=? AND enabled=1').run(id);
      if (!changed.changes) throw new AuthError(404,'No active account with this ID.');
      revoke(id);
      db().prepare('DELETE FROM auth_recovery WHERE actor=?').run(id);
      audit('local-operator','auth.disabled',id);
    });
  }

  // Charge before expensive work, in a separate committed transaction even on failure.
  function limit(scope:string,maximum:number) {
    const now=clock();
    const allowed=atomic(()=>{
      db().prepare('DELETE FROM auth_limits WHERE until<=?').run(now);
      const row=db().prepare(`INSERT INTO auth_limits(scope,attempts,until) VALUES (?,1,?)
        ON CONFLICT(scope) DO UPDATE SET attempts=attempts+1 RETURNING attempts`).get(scope,now+minute);
      if (Number(row?.attempts)===maximum+1) audit('access-control','auth.rate-limit',throttleCategory(scope));
      return Number(row?.attempts)<=maximum;
    });
    if (!allowed) throw new AuthError(429,'Too many attempts. Try again in a minute.');
  }

  function challenge(id:string, enrol:boolean) {
    const ticket=token();
    const secret=enrol ? new Secret({size:20}).base32 : null;
    db().prepare(`INSERT INTO auth_challenges(ticket,actor,pending,expires) VALUES (?,?,?,?)
      ON CONFLICT(actor) DO UPDATE SET ticket=excluded.ticket,pending=excluded.pending,expires=excluded.expires`)
      .run(digest(ticket),id,secret && seal(key(),id,secret),clock()+challengeTtl);
    return {ticket,secret,id};
  }

  async function start(login:string,password:string) {
    const id=login.toLowerCase().trim();
    limit('login',24);
    if (!validLogin(id)||!password||password.length>256) throw new AuthError();
    limit('login:'+digest(id),6);
    const account=db().prepare('SELECT * FROM auth_accounts WHERE id=? AND enabled=1').get(id) as Account|undefined;
    const verifier=await derive(password,account?.salt??token());
    const valid=timingSafeEqual(verifier,account ? Buffer.from(account.verifier,'hex') : randomBytes(32));
    if (!valid||!account) throw new AuthError();
    return atomic(()=>{
      if (!db().prepare(`SELECT 1 FROM auth_accounts WHERE id=? AND enabled=1 AND version=? AND role=?
          AND (role='reviewer' OR id='owner') AND salt=? AND verifier=? AND factor IS ?`)
          .get(id,account.version,account.role,account.salt,account.verifier,account.factor))
        throw new AuthError();
      return challenge(id,!account.factor);
    });
  }

  // WebAuthn is an alternative first factor. A verified assertion cannot issue a session.
  function passkeyChallenge(id:string,version:number,keyId:string) {
    limit('login:'+digest(id),6);
    return atomic(()=>{
      if (!db().prepare(`SELECT 1 FROM auth_accounts a
        JOIN auth_passkeys k ON k.actor=a.id AND k.version=a.version
        WHERE a.id=? AND a.version=? AND a.enabled=1 AND a.factor IS NOT NULL AND k.id=?
        AND (a.role='reviewer' OR a.id='owner')`).get(id,version,keyId))
        throw new AuthError();
      const next=challenge(id,false);
      audit(id,'auth.passkey-verified',id);
      return {...next,secret:null};
    });
  }

  function current(ticket:string) {
    const now=clock();
    const row=validToken(ticket) && db().prepare(`SELECT a.*, c.pending, c.ticket, c.expires
      FROM auth_challenges c JOIN auth_accounts a ON a.id=c.actor
      WHERE c.ticket=? AND c.expires>? AND c.expires<=? AND a.enabled=1
      AND (a.role='reviewer' OR a.id='owner')`).get(digest(ticket),now,now+challengeTtl) as Challenge|undefined;
    if (!row) throw new AuthError(410,'Sign in again to continue.');
    return row;
  }

  function recover(ticket:string,code:string) {
    const pending=current(ticket);
    limit('factor:'+pending.id,6);
    return atomic(()=>{
      const row=current(ticket);
      if (row.pending || !row.factor) throw new AuthError();
      const used=db().prepare('DELETE FROM auth_recovery WHERE actor=? AND code=?').run(row.id,recoveryDigest(code));
      if (!used.changes) throw new AuthError(401,'Check your recovery code.');
      revoke(row.id);
      audit(row.id,'auth.recovery-started',row.id);
      return challenge(row.id,true);
    });
  }

  async function verify(ticket:string,code:string,password:string) {
    const pending=current(ticket);
    limit('factor:'+pending.id,6);
    if (!/^\d{6}$/.test(code)) throw new AuthError(401,'Enter a six-digit code.');
    if (pending.pending && (password.trim().length<14||password.length>256))
      throw new AuthError(400,'Use a password of 14 to 256 characters.');
    if (pending.pending && timingSafeEqual(await derive(password,pending.salt),Buffer.from(pending.verifier,'hex')))
      throw new AuthError(400,'Choose a new password.');
    const salt=token();
    const verifier=pending.pending ? (await derive(password,salt)).toString('hex') : null;
    return atomic(()=>{
      const account=current(ticket);
      const sealed=account.pending || account.factor;
      if (!sealed) throw new AuthError();
      const otp=authenticator(account.id,open(key(),account.id,sealed));
      const now=clock();
      const delta=otp.validate({token:code,timestamp:now,window:1,afterCounter:account.pending?null:account.last_step});
      if (delta===null) throw new AuthError(401,'Use a new code from your authenticator.');
      const step=otp.counter({timestamp:now})+delta;
      let recoveryCodes:string[]|undefined;
      if (account.pending && verifier) {
        revoke(account.id);
        db().prepare(`UPDATE auth_accounts SET salt=?,verifier=?,factor=?,version=version+1 WHERE id=?`)
          .run(salt,verifier,account.pending,account.id);
        db().prepare('DELETE FROM auth_recovery WHERE actor=?').run(account.id);
        recoveryCodes=Array.from({length:8},()=>randomBytes(16).toString('hex').match(/.{8}/g)!.join('-'));
        const save=db().prepare('INSERT INTO auth_recovery(actor,code) VALUES (?,?)');
        for (const code of recoveryCodes) save.run(account.id,recoveryDigest(code));
        audit(account.id,'auth.enrolled',account.id);
      }
      db().prepare('UPDATE auth_accounts SET last_step=? WHERE id=?').run(step,account.id);
      db().prepare('DELETE FROM auth_challenges WHERE ticket=?').run(account.ticket);
      db().prepare('DELETE FROM auth_sessions WHERE expires<=? OR seen<=?').run(now,now-idleTtl);
      const session=token();
      db().prepare('INSERT INTO auth_sessions(ticket,actor,expires,seen) VALUES (?,?,?,?)')
        .run(digest(session),account.id,now+sessionTtl,now);
      audit(account.id,'auth.signed-in',account.id);
      return {session,recoveryCodes};
    });
  }

  function resolve(session:string,touch=true): Actor|null {
    if (!validToken(session)) return null;
    const now=clock();
    const ticket=digest(session);
    const account=db().prepare(`SELECT a.id,a.name,a.role,s.seen FROM auth_sessions s
      JOIN auth_accounts a ON a.id=s.actor
      WHERE s.ticket=? AND s.expires>? AND s.expires<=? AND s.seen>? AND s.seen<=?
      AND a.enabled=1 AND a.factor IS NOT NULL AND (a.role='reviewer' OR a.id='owner')`)
      .get(ticket,now,now+sessionTtl,now-idleTtl,now);
    if (!account) return null;
    if (touch&&Number(account.seen)<now-minute) db().prepare('UPDATE auth_sessions SET seen=? WHERE ticket=? AND seen<?').run(now,ticket,now);
    return {id:String(account.id),name:String(account.name),role:account.role as Actor['role']};
  }

  // Bind a request to the ticket and permissions seen before reading its body.
  function access(session:string,touch=true) {
    const user=resolve(session,touch);
    if (!user) return null;
    const {id,role}=user;
    function check() {
      const current=resolve(session,touch);
      if (!current || current.id!==id) throw new AuthError(401,'Sign in again to continue.');
      if (current.role!==role) throw new AuthError(403,'Access has changed. Sign in again.');
    }
    function checkFresh() {
      check();
      if(!fresh(session,touch))throw new AuthError(403,'Sign in again to continue.');
    }
    return {user,check,checkFresh};
  }

  function logout(session:string,ticket:string) {
    atomic(()=>{
      const row=db().prepare('DELETE FROM auth_sessions WHERE ticket=? RETURNING actor').get(digest(session));
      db().prepare('DELETE FROM auth_challenges WHERE ticket=?').run(digest(ticket));
      if (row) audit(String(row.actor),'auth.signed-out',String(row.actor));
    });
  }

  // Absolute expiry is fixed at issue. Activity can refresh idle time only.
  function fresh(session:string,touch=true) {
    if (!resolve(session,touch)) return false;
    const until=db().prepare('SELECT expires FROM auth_sessions WHERE ticket=?').get(digest(session));
    return !!until && Number(until.expires)-sessionTtl>clock()-5*minute;
  }

  function revokeOthers(session:string) {
    return atomic(()=>{
      const actor=resolve(session);
      if (!actor || !fresh(session)) throw new AuthError(403,'Sign in again to continue.');
      db().prepare('DELETE FROM auth_sessions WHERE actor=? AND ticket<>?').run(actor.id,digest(session));
      db().prepare('DELETE FROM auth_challenges WHERE actor=?').run(actor.id);
      audit(actor.id,'auth.other-sessions-revoked',actor.id);
    });
  }

  return {provision,disable,start,verify,recover,resolve,access,logout,limit,fresh,passkeyChallenge,revokeOthers};
}

export {seal as sealLocal,open as openLocal};
