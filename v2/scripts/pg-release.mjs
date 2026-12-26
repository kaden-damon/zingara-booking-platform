// Reconstruct release DDL in disposable, isolated PostgreSQL. This is a test
// fixture, never a migration runner. Do not use the business data or repair
// statements as seeds. No URLs, connection options or queries arrive from callers.
import {readFileSync,readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';

const root=new URL('../../',import.meta.url);
const req=createRequire(new URL('local-evidence/fixture/package.json',root));
const {PGlite}=req('@electric-sql/pglite');
const {pgcrypto}=req('@electric-sql/pglite/contrib/pgcrypto');
const fixtures=new WeakSet();
const directory=new URL('supabase/migrations/',root);

// A semicolon inside a PL/pgSQL block, string or comment never ends a
// top-level statement. Refuse a new unclosed token instead of guessing.
function split(source){
  const statements=[];
  let pending='',pos=0;
  function finish(){
    if(pending.trim())statements.push(pending.trim());
    pending='';
  }
  const dollar=/\$(?:[a-z_]\w*)?\$/iy;
  while(pos<source.length){
    if(source.startsWith('--',pos)){
      const end=source.indexOf('\n',pos+2);
      pos=end<0?source.length:end;
      continue;
    }
    if(source.startsWith('/*',pos)){
      let nesting=1;
      pos+=2;
      while(nesting&&pos<source.length){
        if(source.startsWith('/*',pos)){nesting++;pos+=2}
        else if(source.startsWith('*/',pos)){nesting--;pos+=2}
        else pos++;
      }
      assert.equal(nesting,0);
      pending+=' ';
      continue;
    }
    dollar.lastIndex=pos;
    const tag=source[pos]==='$'&&dollar.exec(source)?.[0];
    if(tag){
      const end=source.indexOf(tag,pos+tag.length);
      assert.ok(end>=0,'Unclosed SQL block');
      pending+=source.slice(pos,end+tag.length);pos=end+tag.length;
      continue;
    }
    const quote=source[pos];
    if(quote==="'"||quote==='"'){
      const escape=quote==="'"&&/\be$/i.test(pending);
      const start=pos++;
      for(;;){
        assert.ok(pos<source.length,'Unclosed SQL string');
        if(escape&&source[pos]==='\\'){pos+=2;continue}
        if(source[pos++]!==quote)continue;
        if(source[pos]!==quote)break;
        pos++;
      }
      pending+=source.slice(start,pos);
      continue;
    }
    if(source[pos]===';')finish();
    else pending+=source[pos];
    pos++;
  }
  finish();
  return statements;
}
export function releases(){
  return readdirSync(directory).filter(s=>s.endsWith('.sql')).sort().map(file=>{
    const source=readFileSync(new URL(file,directory),'utf8');
    return {version:file.split('_')[0],file,statements:split(source)};
  });
}

export async function database(){
  return initialise(new PGlite({extensions:{pgcrypto}}));
}
export async function nativeDatabase(){
  const {privatePostgres}=await import('./private-postgres.mjs');
  const pg=await privatePostgres();
  try{return await initialise(pg)}catch(error){await pg.close();throw error}
}
async function initialise(pg){
  await pg.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA extensions;
    CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
      AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text UNIQUE,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    GRANT USAGE ON SCHEMA auth,extensions TO anon,authenticated,service_role;
    SET search_path TO public,extensions;
  `);
  fixtures.add(pg);
  return pg;
}

// Include the DDL-only conditional blocks in addition to the release patches
// of installed procedure bodies. Exclude every case-specific DO and data check.
const ddlBlocks=['20260811120000','20260813170000','20261007224500','20261014150000','20261207190000'];
function include(version,sql){
  if(/^do\b/i.test(sql))return ddlBlocks.includes(version)||/pg_get_functiondef/i.test(sql);
  if(/^(?:create temporary|begin|commit|delete|insert|update|select|with)\b/i.test(sql))return false;
  assert.match(sql,/^(create|drop|alter|grant|revoke|comment)\b/i);
  return true;
}
export function assertFixture(pg){
  assert.ok(fixtures.has(pg),'Only a new disposable release fixture may be used');
}
export async function install(pg,after=()=>{}){
  assertFixture(pg);
  const counts={versions:0,statements:0,omitted:0};
  for(const {version,statements} of releases()){
    counts.versions++;
    for(const [index,sql] of statements.entries()){
      if(!include(version,sql)){counts.omitted++;continue}
      try{
        await pg.exec(sql+';');
        counts.statements++;
      }catch(e){
        throw Error(`Release ${version} statement ${index} ${e.code}`);
      }
    }
    await after(version);
  }
  return counts;
}
