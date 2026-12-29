// Build in an independent private directory. No shell environment, auth files,
// owner database, generated routes or build products are copied into this tree.
import assert from 'node:assert/strict';
import {copyFileSync,cpSync,existsSync,lstatSync,mkdirSync,mkdtempSync,realpathSync,symlinkSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve,relative} from 'node:path';
import {fileURLToPath} from 'node:url';

process.umask(0o077);
const app=fileURLToPath(new URL('../',import.meta.url));
const source=resolve(app,'..'),evidence=resolve(source,'local-evidence');
assert.equal(process.cwd(),resolve(app));
assert.equal(realpathSync(source),source);
assert.ok(existsSync(resolve(source,'AGENTS.md'))&&existsSync(resolve(source,'.codex/CURRENT_TASK.md')));
assert.ok(!existsSync('.state/isolated-qa'));
if(!existsSync(evidence))mkdirSync(evidence,{mode:0o700});
for(const path of [evidence,'.state']){
  const entry=lstatSync(path);
  assert.ok(entry.isDirectory()&&!(entry.mode&0o077));
}
const fixture='.state/fixture.sqlite';
assert.ok(lstatSync(fixture).isFile()&&!(lstatSync(fixture).mode&0o077));
for(const suffix of ['-wal','-shm','-journal'])assert.ok(!existsSync(fixture+suffix));
const copy=mkdtempSync(evidence+'/qa-');
const root=resolve(copy,'v2');
for(const folder of ['v2/.state','local-evidence','public/brand'])mkdirSync(resolve(copy,folder),{recursive:true});
function include(file){
  const stat=lstatSync(file);
  assert.ok(stat.isFile()||stat.isDirectory(),'Refusing indirect files in the application snapshot');
  return true;
}
for(const name of ['experience-3d/build.mjs','experience-3d/src','experience-3d/package.json','public/brand/zingara-activator.svg',
  'package.json','tsconfig.json','vercel.json','public/brand/tickets','public/brand/payment',
  'v2/app','v2/lib','v2/scripts','v2/tests','v2/public','v2/next.config.ts','v2/proxy.ts','v2/instrumentation.ts',
  'v2/package.json','v2/package-lock.json','v2/postcss.config.mjs','v2/tsconfig.json']){
  cpSync(resolve(source,name),resolve(copy,name),{recursive:true,filter:include,errorOnExist:true,force:false});
}
// Reuse the same installed packages and inherited release source as the app.
for(const name of ['node_modules','src','v2/node_modules','experience-3d/node_modules'])symlinkSync(resolve(source,name),resolve(copy,name),'dir');
copyFileSync(fixture,resolve(root,fixture));
writeFileSync(resolve(root,'.state/isolated-qa'),'QA only\n',{mode:0o600,flag:'wx'});
const run=(...args)=>execFileSync(process.execPath,args,{cwd:root,stdio:'pipe',
  env:{PATH:process.env.PATH,TMPDIR:process.env.TMPDIR,HOME:resolve(root,'.state'),Z2_QA:'1',Z2_SIDE_BY_SIDE:'1'}});
run('scripts/fixture.mjs','create-qa');
run('--import','tsx','scripts/auth.mjs','create-owner');
assert.ok(!existsSync(resolve(root,'.state/preview.sqlite')));
console.log('Isolated QA copy prepared in '+relative(process.cwd(),root));
