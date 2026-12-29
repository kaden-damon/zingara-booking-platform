import {existsSync, readdirSync, lstatSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {spawn,execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';

const action=process.argv[2];
const dedicated=existsSync('.state/isolated-qa');
if(dedicated&&action!=='build'&&process.env.Z2_QA!=='1')throw Error('This copy requires Z2_QA=1.');
if(!['start','dev','build'].includes(action) || process.argv.length!==3)throw Error('Choose build, start or dev.');
if(Number(process.versions.node.split('.')[0])!==24 || !existsSync('lib/schema.sql') ||
  readdirSync('.').some(f=>/^\.env($|\.)/.test(f)) || existsSync('.vercel') || existsSync('../supabase/.temp/project-ref'))
  throw Error('Use the isolated v2 directory on Node 24 with no provider configuration.');
process.umask(0o077);
// The inherited Daily Analytics generator resolves this single asset from
// the process root. Never copy source code or follow an output symlink.
const template='src/templates/Zingara_Daily_Analytics_Master_Template.xlsx';
const original=readFileSync('../'+template);
for(const dir of ['src','src/templates']){
  if(!existsSync(dir))mkdirSync(dir,{mode:0o700});
  if(!lstatSync(dir).isDirectory())throw Error('Invalid template folder.');
}
if(!existsSync(template))writeFileSync(template,original,{flag:'wx'});
if(!lstatSync(template).isFile()||!original.equals(readFileSync(template)))
  throw Error('The Daily Analytics workbook template differs from the isolated source.');
// The existing Mac launch agent does not inject per-review flags. Its local,
// ignored opt-in stays outside source, compiled output and the owner database.
const guestSupport=process.env.Z2_GUEST_SUPPORT ??
  (action==='start'&&!dedicated&&process.env.Z2_QA!=='1'&&
    existsSync('../local-evidence/guest-support/enabled')?'1':'0');
const env={PATH:process.env.PATH, HOME:resolve('.state'), TMPDIR:process.env.TMPDIR,
  Z2_QA_FUNNEL:dedicated&&action!=='build'&&process.env.Z2_QA==='1'&&process.env.Z2_QA_FUNNEL==='1'?'1':'0',
  Z2_GUEST_SUPPORT:action!=='build'&&guestSupport==='1'?'1':'0',
  Z2_SEATING_DEMO:action!=='build'&&process.env.Z2_SEATING_DEMO==='1'?'1':'0',
  Z2_SCHEDULER:action==='build'?'0':'1',NEXT_TELEMETRY_DISABLED:'1',Z2_LOCAL:'1', Z2_QA:process.env.Z2_QA==='1'?'1':'0',
  NODE_OPTIONS:'--require "' + resolve('scripts/loopback.cjs') + '"'};
if(action!=='start')execFileSync(process.execPath,['build.mjs','--guest'],{
  cwd:resolve('../experience-3d'),env,stdio:'inherit',
});
const args=[createRequire(import.meta.url).resolve('next/dist/bin/next'),action];
if(action!=='start')args.push('--webpack');
if(action!=='build')args.push('-H','127.0.0.1','-p',env.Z2_QA==='1'&&(dedicated||process.env.Z2_SIDE_BY_SIDE==='1')?'4289':'4270');
const proc=spawn(process.execPath,args,{stdio:'inherit',env});
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>proc.kill(signal));
proc.on('exit',code=>{process.exitCode=code??1});
