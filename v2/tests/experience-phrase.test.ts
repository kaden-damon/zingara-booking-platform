import test from 'node:test';
import assert from 'node:assert/strict';
import {db} from '../lib/db';
import {phraseDesk,savePhrase,performancePhrase} from '../lib/experience-phrase';
import type {Access} from '../lib/access';
import {getSecretPasswordLifecycleStatus} from '@/lib/secretPasswordLifecycle';
process.env.Z2_MEMORY='1';
const access:Access={user:{id:'owner',name:'Owner',role:'owner'},check(){},checkFresh(){}};
const venue='cape-town';
const setup=()=>phraseDesk(access.user,venue);
const save=(data:Record<string,unknown>)=>savePhrase(access,{venue,revision:setup().revision,...data});
const first={operation:'create',scopeType:'range',phrase:'Blue velvet',startDate:'2099-02-12',endDate:'2099-02-13',startTime:'19:00',endTime:'20:30'};
db().exec(`INSERT INTO shows VALUES(1,'cape-town','2099-02-12','19:00','active',0,'{}','{}','{}'),
 (2,'johannesburg','2099-02-12','19:00','active',0,'{}','{}','{}'),
 (3,'cape-town','2099-02-13','20:30','active',0,'{}','{}','{}'),
 (4,'cape-town','2099-02-13','20:31','active',0,'{}','{}','{}');`);

test('Theatrical wording is opt-in, venue-specific and independent of message preference',()=>{
  assert.equal(performancePhrase(1),null);
  save(first);
  assert.equal(performancePhrase(1),null);
  assert.equal(setup().config.heading,"Tonight's Secret Password");
  assert.equal(setup().config.instruction,'Whisper this to the doorman when you arrive.');
  save({...setup().config,operation:'config',enabled:true});
  assert.equal(performancePhrase(1)?.phrase,first.phrase);
  assert.equal(performancePhrase(3)?.phrase,first.phrase);
  assert.equal(performancePhrase(4),null);
  assert.equal(performancePhrase(2),null);
  assert.equal(performancePhrase(1,true),null);
  save({...setup().config,operation:'config',includeInCommunications:true});
  assert.equal(performancePhrase(1,true)?.phrase,first.phrase);
});
test('Override wins, same-record disable and edits stay disabled until explicit reactivation',()=>{
  save({operation:'create',scopeType:'show',showId:'1',phrase:'Green curtain'});
  const id=performancePhrase(1)?.scheduleId;
  assert.ok(id);
  save({...first,phrase:'Daily',scopeType:'date',endDate:first.startDate});
  assert.equal(performancePhrase(1)?.phrase,'Green curtain');
  save({operation:'disable',id});
  save({operation:'edit',id,scopeType:'show',showId:'1',phrase:'Blue curtain'});
  assert.equal(performancePhrase(1)?.phrase,'Daily');
  save({operation:'enable',id});
  assert.equal(performancePhrase(1)?.phrase,'Blue curtain');
  assert.equal(performancePhrase(1)?.scheduleId,id);
  assert.equal(setup().schedules.length,3);
  assert.equal(db().prepare("SELECT count(*) n FROM events WHERE data LIKE '%curtain%'").get()!.n,0);
  assert.equal(db().prepare('SELECT count(*) n FROM tickets').get()!.n,0);
});
test('Stale revision, unauthorised staff, time boundaries, invalid dates, wrong venue and post-write expiry',()=>{
  const revision=setup().revision;
  assert.throws(()=>save({...first,revision:0}));
  assert.throws(()=>save({...first,scopeType:'show',showId:'2',startTime:null,endTime:null}));
  assert.throws(()=>save({...first,endDate:'2099-02-30'}));
  assert.throws(()=>save({...first,endTime:'17:00'}));
  assert.throws(()=>save({...first,startDate:'2001-02-11',endDate:'2001-02-12'}));
  assert.throws(()=>savePhrase({...access,user:{...access.user,role:'reviewer'}},{...first,venue,revision}));
  let calls=0;
  assert.throws(()=>savePhrase({...access,checkFresh(){if(++calls===2)throw Error('expired')}},{...first,venue,revision}),/expired/);
  assert.equal(setup().revision,revision);
  assert.equal(getSecretPasswordLifecycleStatus({...first,enabled:true},new Date('2099-02-13T18:30:00Z')),'expired');
  assert.throws(()=>db().exec('DELETE FROM performance_phrases'));
});
