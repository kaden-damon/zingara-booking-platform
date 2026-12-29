// Pack a completed review export only. No provider configuration, functions,
// build steps, store, account, project link or Git metadata in this output.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFileSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,resolve} from 'node:path';

process.umask(0o077);
const source=realpathSync(process.argv[2]);
assert.match(source,/\/local-evidence\/tent-preview-[a-zA-Z0-9]+\/out$/);
const review=mkdtempSync(resolve(tmpdir(),'zingara-tent-'));
const output=resolve(review,'.vercel/output');
const hashes=new Set();
const files=readdirSync(source,{recursive:true});
for(const name of files){
  const input=resolve(source,name);
  const stat=lstatSync(input);
  if(stat.isDirectory())continue;
  assert(stat.isFile());
  assert.match(name,/^(?:(?:book\/|404\/|_not-found\/)?[\w.-]+\.(?:html|txt)|(?:_next\/static|brand|tent)\/[\w./-]+\.(?:html|js|css|webp|png|svg|woff2|ttf))$/);
  const text=readFileSync(input,'utf8');
  assert.doesNotMatch(text,/\/Users\/|SUPABASE_SERVICE_ROLE_KEY|NEXT_PUBLIC_SUPABASE|BEGIN PRIVATE KEY|Demo pricing & availability|Demo tickets/);
  if(name.endsWith('.html')){
    for(const [,script] of text.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)){
      if(!script)continue;
      hashes.add("'sha256-"+createHash('sha256').update(script).digest('base64')+"'");
    }
  }
  const dest=resolve(output,'static',name);
  mkdirSync(dirname(dest),{recursive:true});
  copyFileSync(input,dest);
}
assert(readFileSync(resolve(source,'index.html'),'utf8').includes('Fictional shows and prices'));
assert(files.includes('tent/index.html')&&files.includes('tent/main.js'));
const policy=["default-src 'self'","script-src 'self' "+[...hashes].join(' '),"style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:","frame-ancestors 'self'","object-src 'none'","base-uri 'none'","form-action 'none'"];
const headers={'Content-Security-Policy':policy.join('; '),'Cache-Control':'private, no-store',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow, noarchive',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()'};
const routes=[{src:'/(.*)',headers,continue:true},{src:'^/$',dest:'/index.html'},
  {src:'/book/?$',dest:'/book/index.html'},{handle:'filesystem'},{src:'/(.*)',status:404,dest:'/404.html'}];
writeFileSync(resolve(output,'config.json'),JSON.stringify({version:3,routes},null,2));
console.log(review);
