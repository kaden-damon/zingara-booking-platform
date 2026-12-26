import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtempDisposableSync,readFileSync,writeFileSync,mkdirSync,renameSync,chmodSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,randomUUID} from 'node:crypto';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {importedFixture,sample} from './imported-fixture';
import {db} from '../lib/db';
import {admissionCode,processAdmission} from '../lib/admission';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';

// Node's test runner isolates this file in a process. Only use our newly created private dataset.
test('key loss blocks new issuance, the matching key restores access and racing processes admit each native or imported ticket once',async()=>{
  const original=process.cwd();
  const tmp=mkdtempDisposableSync(join(tmpdir(),'z2-admission-'));
  const schema=readFileSync('lib/schema.sql','utf8');
  const children:ReturnType<typeof spawn>[]=[];
  try{
    process.chdir(tmp.path);
    process.env.Z2_MEMORY='0';
    process.env.Z2_QA='1';
    mkdirSync('.state',{mode:0o700});
    const file='.state/qa.sqlite';
    const seed=new DatabaseSync(file);
    seed.exec(schema);
    const config=structuredClone(defaultVenueSettings);
    Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
    seed.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
    seed.exec("INSERT INTO shows VALUES(1,'cape-town','2099-05-14','19:30','active',0,'{}','{}','{}')");
    seed.close();
    chmodSync(file,0o600);
    const draft:GuestDraft={kind:'booking',showId:1,venue:'cape-town',zone:'golden-circle',guests:2,
      first:'Disk',last:'Test',email:'test@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,
      attending:'',requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
    const order=()=>placeGuest('guest',draft,randomUUID(),reviewGuest(draft).version,true);
    const {ref,tickets,balance}=order();
    const id=tickets[0].id;
    const pass=admissionCode(id,1);
    assert.ok(pass);
    const access={user:{id:'operator',name:'Operator',role:'owner' as const},check(){},checkFresh(){}};
    const path='.state/qa-admission-key';
    renameSync(path,path+'.saved');
    for(const missing of [true,false]){
      if(!missing)writeFileSync(path,randomBytes(32),{flag:'wx',mode:0o600});
      assert.equal(admissionCode(id,1),null);
      assert.throws(order,{status:503});
      assert.equal(db().prepare('SELECT count(*) n FROM bookings').get()?.n,1);
      assert.equal(db().prepare('SELECT count(*) n FROM tickets').get()?.n,2);
      assert.equal(processAdmission(access,{action:'inspect',show:1,entry:pass}).record.matched,id);
    }
    renameSync(path+'.saved',path);
    assert.ok(admissionCode(id,1)===pass);
    assert.equal(order().tickets.length,2);
    async function race(entry:string,show:number){
      const attempts=[1,2].map(n=>{
        const child=spawn(process.execPath,['--import','tsx','--input-type=module','-e',`
          import {processAdmission} from './lib/admission.ts';
          import {randomUUID} from 'node:crypto';
          process.chdir(process.argv[1]);
          const access={user:{id:'staff-'+process.argv[2],name:'Door',role:'owner'},check(){},checkFresh(){}};
          const body={show:Number(process.argv[4]),entry:process.argv[3]};
          const {record}=processAdmission(access,{...body,action:'inspect'});
          process.stdout.write('ready');
          process.stdin.once('data',()=>{
            try{
              processAdmission(access,{...body,action:'admit',selection:record.tickets[0].id,version:record.version,request:randomUUID()});
              process.exitCode=0;
            }catch(error){process.exitCode=error.status===409?2:3;}
          });
        `,tmp.path,String(n),entry,String(show)],{cwd:original,stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH,Z2_QA:'1',Z2_MEMORY:'0'}});
        children.push(child);
        const done=once(child,'exit').then(([code])=>code);
        const ready=Promise.race([once(child.stdout,'data').then(([data])=>String(data)),done.then(()=>'closed')]);
        return {child,done,ready};
      });
      assert.deepEqual(await Promise.all(attempts.map(x=>x.ready)),['ready','ready']);
      for(const {child} of attempts)child.stdin.end('go');
      assert.deepEqual((await Promise.all(attempts.map(x=>x.done))).sort(),[0,2]);
    }
    await race(ref,1);
    const result=processAdmission(access,{action:'inspect',entry:ref,show:1}).record;
    assert.equal(result.entered,1);
    assert.equal(result.balance,balance);
    assert.equal(db().prepare("SELECT count(*) n FROM events WHERE action='ticket.admitted'").get()?.n,1);
    assert.equal(db().prepare('SELECT count(*) n FROM admissions').get()?.n,1);
    const imported=importedFixture();
    await race(sample.codes[0],imported.show);
    const read=processAdmission(access,{action:'inspect',entry:sample.codes[0],show:imported.show}).record;
    assert.equal(read.entered,1);
    assert.equal(read.balance,140000);
    assert.equal(db().prepare("SELECT count(*) n FROM events WHERE action='ticket.admitted' AND target=?").get(sample.ref)?.n,1);
    assert.equal(db().prepare('SELECT count(*) n FROM admissions WHERE booking_id=?').get(imported.id)?.n,1);
    assert.equal(db().prepare("SELECT count(*) n FROM tickets WHERE booking_id=? AND status='valid'").get(imported.id)?.n,2);
  }finally{
    for(const child of children)if(child.exitCode===null)child.kill();
    process.chdir(original);
    tmp.remove();
  }
});
