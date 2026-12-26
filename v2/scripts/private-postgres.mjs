// Native release tests always create their own server. No configuration file,
// connection string, TCP listener, inherited PG* variables or shared cluster.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempDisposableSync,statSync,readFileSync,realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {userInfo} from 'node:os';
import {fileURLToPath} from 'node:url';

export async function privatePostgres(){
  assert.equal(process.env.Z2_QA,'1');
  assert.equal(process.platform,'darwin');
  assert.equal(process.arch,'arm64');
  const fixture=new URL('../../local-evidence/native-pg/',import.meta.url);
  const dependencies=JSON.parse(readFileSync(new URL('package.json',fixture),'utf8')).dependencies;
  assert.equal(dependencies['@embedded-postgres/darwin-arm64'],'17.12.0-beta.19');
  assert.equal(dependencies.pg,'8.23.1');
  const {Client,types}=createRequire(fixture.href+'package.json')('pg');
  const bin=fileURLToPath(new URL('node_modules/@embedded-postgres/darwin-arm64/native/bin/',fixture));
  const temp=mkdtempDisposableSync('/private/tmp/z2-qa-');
  const host=temp.path,data=host+'/cluster',user=userInfo().username;
  assert.equal(statSync(host).mode&0o077,0);
  const clients=new Set();
  const run=(binary,...args)=>execFileSync(bin+binary,args,{cwd:host,timeout:35000,
    stdio:['ignore','pipe','pipe'],env:{PATH:'/usr/bin:/bin',HOME:host,LC_ALL:'C',TZ:'UTC'}});
  let started=false;
  async function close(){
    await Promise.all([...clients].map(client=>client.end()));
    if(started)run('pg_ctl','-D',data,'-m','fast','-w','stop');
    temp.remove();
  }
  async function connect(){
    const int8=value=>{const n=Number(value);assert.ok(Number.isSafeInteger(n));return n};
    const client=new Client({types:{getTypeParser:(oid,format)=>oid===20&&format!=='binary'?int8:types.getTypeParser(oid,format)},host,port:5432,user,database:'postgres',password:'',ssl:false,connectionTimeoutMillis:3500,
      options:'-c statement_timeout=15000 -c lock_timeout=8000 -c timezone=UTC',application_name:'z2-offline-fixture'});
    clients.add(client);
    await client.connect();
    const {rows:[proof]}=await client.query(`SELECT current_setting('listen_addresses')='' offline,
      inet_server_addr() IS NULL socket,current_setting('data_directory') folder,pg_backend_pid() pid`);
    assert.ok(proof.offline&&proof.socket&&proof.folder===realpathSync(data));
    await client.query('set search_path to public,extensions');
    const db={
      pid:proof.pid,
      rollback:()=>client.query('ROLLBACK'),
      query:(sql,args)=>client.query(sql,args),
      exec:sql=>client.query(sql),
      async transaction(fn){
        await client.query('BEGIN');
        try{const value=await fn(db);await client.query('COMMIT');return value}
        catch(error){await client.query('ROLLBACK');throw error}
      }
    };
    return db;
  }
  try{
    run('initdb','--auth-local=peer','--auth-host=reject','--no-locale','--encoding=UTF8','-D',data);
    run('pg_ctl','-D',data,'-l',host+'/log','-o',"-k "+host+" -p 5432 -c listen_addresses='' -c unix_socket_permissions=0700 -c max_connections=8 -c shared_buffers=16MB",'-w','start');
    started=true;
    return {...await connect(),connect,close};
  }catch(error){
    const hint=String(error.stderr||'').split('\n').find(line=>line.includes('error:')||line.includes('FATAL:'));
    if(hint)console.error(hint.slice(0,150));
    await close();
    throw error;
  }
}
