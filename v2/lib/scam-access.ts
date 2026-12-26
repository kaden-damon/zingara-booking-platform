import type {Actor} from './common';
import {atomic,audit,db} from './db';
import {expectInput,owner,type Access} from './access';

// Private development grants are scoped to a provisioned identity generation.
// They cannot confer genuine-case, activation or delivery authority.
export function installPreviewAccess(){
  db().exec(`CREATE TABLE IF NOT EXISTS verification_grants(
    actor TEXT PRIMARY KEY REFERENCES auth_accounts, account_version INTEGER NOT NULL,
    granted INTEGER NOT NULL CHECK(granted IN (0,1)), revision INTEGER NOT NULL CHECK(revision>0)
  );`);
}

export function canPreview(user:Actor){
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='verification_grants'").get())return false;
  return !!db().prepare(`SELECT 1 FROM verification_grants g JOIN auth_accounts a ON a.id=g.actor
    WHERE g.actor=? AND a.enabled=1 AND a.factor IS NOT NULL AND a.version=g.account_version AND g.granted=1`).get(user.id);
}
export function requirePreview(access:Access){
  access.check();
  expectInput(canPreview(access.user),'Preview access required.',403);
}
export function requireGrantOwner(user:Actor){
  owner(user);
  expectInput(user.id==='owner','Local account administrator required.',403);
}
export function previewGrants(user:Actor){
  requireGrantOwner(user);
  installPreviewAccess();
  return db().prepare(`SELECT a.id,a.name,a.version,coalesce(g.revision,0) revision,
    coalesce(g.account_version=a.version AND g.granted=1,0) granted
    FROM auth_accounts a LEFT JOIN verification_grants g ON a.id=g.actor
    WHERE a.enabled=1 AND a.factor IS NOT NULL ORDER BY a.id`).all() as unknown as
    {id:string;name:string;version:number;revision:number;granted:number}[];
}
export function changePreview(access:Access,input:Record<string,unknown>){
  requireGrantOwner(access.user);
  const {target,granted,revision,version}=input;
  expectInput(typeof target==='string'&&typeof granted==='boolean'&&Number.isSafeInteger(revision)&&Number.isSafeInteger(version)
    &&Object.keys(input).every(k=>['action','target','granted','revision','version'].includes(k)),'Check the access request.');
  return atomic(()=>{
    const current=previewGrants(access.user).find(a=>a.id===target);
    expectInput(current&&current.version===version&&current.revision===revision,'Access changed. Refresh the list and try again.',409);
    expectInput(granted||target!==access.user.id,'Keep owner recovery access.',403);
    if(!!current.granted===granted)return current;
    db().prepare(`INSERT INTO verification_grants VALUES(?,?,?,1) ON CONFLICT(actor) DO UPDATE SET
      account_version=excluded.account_version,granted=excluded.granted,revision=revision+1`).run(target,version,Number(granted));
    audit(access.user.id,granted?'verification.preview-granted':'verification.preview-revoked',target,{revision:revision+1});
    return {...current,granted:Number(granted),revision:revision+1};
  },access.checkFresh);
}
