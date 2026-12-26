import {createHash} from 'node:crypto';
import {canManageStaffIssues} from '@/lib/staffIssues';
import {expectInput} from './access';
import type {Actor} from './common';
import {db} from './db';
import {staffAuthority} from './staff';

// Bind personal issue history to the same paired account generation used for
// staff terms. A restored business database never establishes identity.
export function issueIdentity(id:string){
  const row=db().prepare(`SELECT name,role,version,salt FROM auth_accounts
    WHERE id=? AND enabled=1 AND factor IS NOT NULL`).get(id);
  if(!row||!(row.role==='reviewer'||row.role==='owner'&&id==='owner'))return null;
  const name=String(row.name);
  const grant=staffAuthority({id,name,role:row.role});
  if(!grant?.venues.length)return null;
  const generation=createHash('sha256').update(JSON.stringify([id,row.version,row.salt])).digest('hex');
  return {name,role:row.role,venues:grant.venues,manager:canManageStaffIssues(grant.role),generation};
}

export function issueScope(user:Actor){
  const current=issueIdentity(user.id);
  expectInput(current&&current.role===user.role,'Staff access required.',403);
  return current;
}
