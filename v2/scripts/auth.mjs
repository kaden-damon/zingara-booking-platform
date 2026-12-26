// Run from v2 with node --import tsx scripts/auth.mjs <command> [account].
import { writeFileSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { db, atomic } from '../lib/db.ts';
import { installAuth, validLogin } from '../lib/auth-store.ts';
import { authPath, initializeKey, localAuth } from '../lib/auth-local.ts';

process.umask(0o077);
const [command, account, ...extra] = process.argv.slice(2);
const id = command==='create-owner' ? 'owner' : account ?? '';
if (!validLogin(id) || extra.length || (command==='create-owner' && account) ||
    (command==='create-reviewer' && id==='owner') ||
    !['create-owner','create-reviewer','reset','disable'].includes(command)) {
  throw new Error('Choose create-owner, create-reviewer <id>, reset <id> or disable <reviewer-id>.');
}

atomic(()=>installAuth(db()));
if (command==='disable') {
  localAuth.disable(id);
  console.log('Account disabled. Existing sessions revoked.');
} else {
  initializeKey();
  const credentials = await localAuth.provision(id,command==='reset');
  const path = authPath(id+'.json');
  const temp = authPath(randomUUID()+'.tmp');
  writeFileSync(temp,JSON.stringify(credentials,null,2)+'\n',{flag:'wx',mode:0o600});
  renameSync(temp,path);
  console.log('Use the one-time credentials in '+path+' to set up an authenticator and a new password.');
}
