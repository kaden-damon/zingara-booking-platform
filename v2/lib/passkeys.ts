import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { localAuth } from './auth-local';
import { AuthError } from './auth-store';
import { db, atomic, audit } from './db';

export const passkeyOrigin='http://localhost:4270';
export const passkeyTTL=120;
const rpID='localhost';
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const verification={expectedOrigin:passkeyOrigin,expectedRPID:rpID,requireUserVerification:true};
const active=`FROM auth_passkeys k JOIN auth_accounts a ON a.id=k.actor
  AND a.version=k.version AND a.enabled=1 AND a.factor IS NOT NULL`;

function storage() {
  const store=db();
  store.exec(`
    CREATE TABLE IF NOT EXISTS auth_passkeys(
      id TEXT PRIMARY KEY, actor TEXT NOT NULL REFERENCES auth_accounts, version INTEGER NOT NULL,
      handle TEXT NOT NULL, credential TEXT NOT NULL UNIQUE, public_key BLOB NOT NULL,
      counter INTEGER NOT NULL, backed_up INTEGER NOT NULL, created INTEGER NOT NULL, used INTEGER
    );
    CREATE INDEX IF NOT EXISTS passkeys_actor ON auth_passkeys(actor,version);
    CREATE TABLE IF NOT EXISTS auth_passkey_requests(
      ticket TEXT PRIMARY KEY, challenge TEXT NOT NULL, expires INTEGER NOT NULL,
      session TEXT, actor TEXT, version INTEGER, handle TEXT, eligible TEXT
    );
  `);
  return store;
}

export type PasskeyInfo={id:string;created:number;used:number|null;backed_up:number};
type Key=PasskeyInfo & {actor:string;version:number;credential:string;public_key:Uint8Array;counter:number};
type RequestRow={challenge:string;expires:number;session:string|null;actor:string|null;version:number|null;handle:string|null;eligible:string|null};

export function listPasskeys(session:string) {
  const actor=localAuth.resolve(session);
  if (!actor) throw new AuthError(403);
  const records=storage().prepare(`SELECT k.id,k.created,k.used,k.backed_up ${active}
    WHERE k.actor=? ORDER BY created DESC`).all(actor.id) as PasskeyInfo[];
  return records.map(row=>({...row}));
}

function recent(session:string) {
  const actor=localAuth.resolve(session);
  if (!actor || !localAuth.fresh(session)) throw new AuthError(403);
  const account=db().prepare('SELECT version FROM auth_accounts WHERE id=? AND enabled=1 AND factor IS NOT NULL').get(actor.id);
  if (!account) throw new AuthError(403);
  return {...actor,version:Number(account.version)};
}

// A discoverable sign-in has no account yet. Snapshot eligible key versions only on
// the server, so a key added or reset mid-ceremony cannot satisfy an earlier request.
export async function beginPasskey(action:'register-options'|'sign-in-options',session:string) {
  const account=action==='register-options' ? recent(session) : null;
  const store=storage();
  const options=account ? await generateRegistrationOptions({
    rpName:'Zingara',rpID,userName:account.id,userDisplayName:account.name,
    authenticatorSelection:{residentKey:'required',userVerification:'required'},
    attestationType:'none',
    excludeCredentials:store.prepare(`SELECT k.credential AS id ${active} WHERE k.actor=?`).all(account.id) as {id:string}[],
  }) : await generateAuthenticationOptions({rpID,userVerification:'required',allowCredentials:[]});
  const token=randomBytes(32).toString('base64url');
  atomic(()=>{
    if (account && recent(session).version!==account.version) throw new AuthError(403);
    const now=Date.now();
    store.prepare('DELETE FROM auth_passkey_requests WHERE expires<=?').run(now);
    const eligible=account ? null : JSON.stringify(store.prepare(`SELECT k.id,k.version ${active}`).all());
    store.prepare(`INSERT INTO auth_passkey_requests(ticket,challenge,expires,session,actor,version,handle,eligible)
      VALUES(?,?,?,?,?,?,?,?)`).run(digest(token),options.challenge,now+passkeyTTL*1000,account ? digest(session):null,
        account?.id??null,account?.version??null,'user' in options ? options.user.id : null,eligible);
  });
  return {options,token};
}

function consume(token:string) {
  // Commit consumption before parsing the response or attempting verification.
  const row=storage().prepare('DELETE FROM auth_passkey_requests WHERE ticket=? RETURNING *')
    .get(digest(token)) as RequestRow|undefined;
  if (!row || row.expires<=Date.now()) throw new AuthError();
  return row;
}

export async function registerPasskey(token:string,session:string,response:RegistrationResponseJSON) {
  const row=consume(token);
  const account=recent(session);
  if (row.session!==digest(session) || row.actor!==account.id || row.version!==account.version || !row.handle)
    throw new AuthError(403);
  const result=await verifyRegistrationResponse({...verification,response,expectedChallenge:row.challenge});
  if (!result.verified) throw new AuthError();
  const {credential,credentialBackedUp}=result.registrationInfo;
  if (response.id!==credential.id) throw new AuthError();
  atomic(()=>{
    const current=recent(session);
    if (current.id!==row.actor || current.version!==row.version || row.expires<=Date.now()) throw new AuthError(403);
    const id=randomUUID();
    db().prepare(`INSERT INTO auth_passkeys(id,actor,version,handle,credential,public_key,counter,backed_up,created)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(id,current.id,current.version,row.handle,credential.id,
        credential.publicKey,credential.counter,Number(credentialBackedUp),Date.now());
    audit(current.id,'auth.passkey-added',id);
  });
}

export async function verifyPasskey(token:string,response:AuthenticationResponseJSON) {
  const row=consume(token);
  if (!row.eligible || typeof response?.id!=='string' || typeof response.response?.userHandle!=='string')
    throw new AuthError();
  const key=db().prepare(`SELECT k.* ${active} WHERE k.credential=? AND k.handle=?`)
    .get(response.id,response.response.userHandle) as Key|undefined;
  const eligible=JSON.parse(row.eligible) as {id:string;version:number}[];
  if (!key || !eligible.some(item=>item.id===key.id && item.version===key.version)) throw new AuthError();
  const result=await verifyAuthenticationResponse({
    ...verification,response,expectedChallenge:row.challenge,
    credential:{id:key.credential,publicKey:new Uint8Array(key.public_key),counter:key.counter},
  });
  if (!result.verified) throw new AuthError();
  const {newCounter,credentialBackedUp}=result.authenticationInfo;
  atomic(()=>{
    if (row.expires<=Date.now()) throw new AuthError();
    const updated=db().prepare(`UPDATE auth_passkeys SET counter=?,backed_up=?,used=?
      WHERE id=? AND version=? AND counter=? AND id IN (SELECT k.id ${active})`)
      .run(newCounter,Number(credentialBackedUp),Date.now(),key.id,key.version,key.counter);
    if (!updated.changes) throw new AuthError();
  });
  return localAuth.passkeyChallenge(key.actor,key.version,key.id);
}

export function removePasskey(session:string,id:string) {
  const store=storage();
  atomic(()=>{
    const actor=recent(session);
    const result=store.prepare('DELETE FROM auth_passkeys WHERE actor=? AND version=? AND id=?')
      .run(actor.id,actor.version,id);
    if (!result.changes) throw new AuthError();
    store.prepare('DELETE FROM auth_challenges WHERE actor=?').run(actor.id);
    audit(actor.id,'auth.passkey-removed',id);
  });
}
