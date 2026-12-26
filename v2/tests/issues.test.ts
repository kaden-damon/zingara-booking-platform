import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {NextRequest} from 'next/server';
import {proxy} from '../proxy';
import {staffIssueMediaMaxFileSize} from '@/lib/staffIssueMedia';
import sharp from 'sharp';
import {installAuth} from '../lib/auth-store';
import {db} from '../lib/db';
import {staffList,changeStaff} from '../lib/staff';
import {addIssueImage,addIssueMedia,issueImage,issueMedia,serveIssueMedia,issueDesk,updateIssue} from '../lib/issues';
import {assertIssueRoom,issueMediaResponse,mediaDigest} from '../lib/issue-media';
import {boundedBytes} from '../lib/request-size';
process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
for(const id of ['owner','reporter','peer','supervisor','foreign'])store.prepare(`INSERT INTO auth_accounts(id,name,role,salt,verifier,factor)
  VALUES(?,?,?,'local','unused','paired')`).run(id,id,id==='owner'?'owner':'reviewer');
const access=(id:string)=>({user:{id,name:id,role:id==='owner'?'owner' as const:'reviewer' as const},check(){},checkFresh(){}});
const owner=access('owner'),reporter=access('reporter'),manager=access('supervisor');
for(const {id:target,version,revision} of staffList(owner.user))changeStaff(owner,{target,version,revision,
  role:['supervisor','foreign'].includes(target)?'venue-manager':'box-office',venues:[target==='foreign'?'johannesburg':'cape-town']});
const input={title:'Fictional ticket',description:'Fictional details',category:'tickets_qr',venue:'cape-town',priority:'normal',request:randomUUID()};
const created=updateIssue(reporter,input);
if(!('id' in created))throw Error();
const id=created.id;
const complete={id,priority:'high',adminNotes:'Internal',scheduledAt:'',resolutionVerified:true,revision:1,
  resolutionNotes:'The correct ticket is available. Reopen the booking.',status:'completed',request:randomUUID()};

test('Reporter, venue and management authority, bound retry, no forged timestamps or invented completion',()=>{
  assert.deepEqual(updateIssue(reporter,input),{id,replay:true});
  assert.throws(()=>updateIssue(reporter,{...input,title:'Edited'}),{status:409});
  for(const actor of ['peer','foreign']){
    assert.equal(issueDesk(access(actor).user,{}).items.length,0);
    assert.throws(()=>issueDesk(access(actor).user,{id}),{status:404});
  }
  assert.throws(()=>updateIssue(reporter,complete,true),{status:403});
  for(const override of [{completedAt:'2001-01-01'},{resolutionVerified:false},{resolutionNotes:'API deployed.'},{resolutionNotes:'One. Two. Three.'}]){
    assert.throws(()=>updateIssue(manager,{...complete,...override},true),{status:400});
  }
  assert.equal(issueDesk(manager.user,{id}).item?.status,'logged');
});
test('Private image is decoded, stripped, deduplicated and inaccessible outside scope',async()=>{
  const bytes=await sharp({create:{width:16,height:12,channels:3,background:'#883377'}}).png().toBuffer();
  const image=await addIssueImage(reporter,id,bytes,'image/png');
  assert.deepEqual(await addIssueImage(reporter,id,bytes,'image/png'),image);
  await assert.rejects(addIssueImage(reporter,id,bytes,'image/webp'),{status:400});
  assert.throws(()=>issueImage(access('foreign'),id,image.id),{status:404});
  assert.equal((await sharp(issueImage(manager,id,image.id)).metadata()).width,16);
  assert.equal(issueDesk(reporter.user,{id}).evidence.length,1);
});
test('A late revocation rolls back completion and notice. Verified closure freezes one local copy across edits and reopen',()=>{
  let checks=0;
  assert.throws(()=>updateIssue({...manager,checkFresh(){if(++checks===2)throw Error('revoked')}},complete,true),/revoked/);
  assert.equal(issueDesk(reporter.user,{id}).notice,null);
  updateIssue(manager,complete,true);
  const saved=issueDesk(reporter.user,{id});
  assert.equal(saved.item?.verifiedBy,manager.user.id);
  assert.equal(saved.item?.adminNotes,'');
  assert.equal(saved.notice?.cc,'owner');
  assert.ok(String(saved.notice?.message).includes(complete.resolutionNotes));
  assert.equal(issueDesk(manager.user,{id}).item?.adminNotes,'Internal');
  assert.deepEqual(updateIssue(manager,complete,true),{id,replay:true});
  assert.throws(()=>updateIssue(manager,{...complete,request:randomUUID()},true),{status:409});
  for(const [i,status] of ['completed','in_progress','completed'].entries()){
    updateIssue(manager,{...complete,request:randomUUID(),status,revision:i+2,resolutionNotes:'Updated.'},true);
    assert.deepEqual(issueDesk(reporter.user,{id}).notice,saved.notice);
  }
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='issue.notification' AND target=?").get(id)?.n,1);
  assert.throws(()=>store.exec('DELETE FROM issue_notices'));
});
test('Preference suppression retains outcome, avoids self-CC and discloses no queued content',()=>{
  updateIssue(owner,{action:'preference',enabled:false,revision:0});
  const result=updateIssue(owner,{...input,request:randomUUID()});
  assert.ok('id' in result);
  updateIssue(manager,{...complete,id:result.id,request:randomUUID()},true);
  const report=issueDesk(owner.user,{id:result.id});
  assert.equal(report.notice?.outcome,'suppressed');
  assert.equal(report.notice?.cc,null);
  assert.equal(report.notice?.message,'');
});

// One 16x16, one-second, solid grey AVC frame in each local container.
// No recordings, remote fixtures, sound, personal information or device access.
const mp4=readFileSync(new URL('./issues-sample.mp4',import.meta.url));
const mov=readFileSync(new URL('./issues-sample.mov',import.meta.url));
const picture=()=>sharp({create:{width:24,height:20,channels:3,background:'#1e5582'}});
const report=()=>{
  const result=updateIssue(reporter,{...input,request:randomUUID()});
  assert.ok('id' in result);
  return result.id;
};

test('Mixed uploads preserve restricted originals and stripped previews; retries remain unique across five files and legacy evidence',async()=>{
  const issue=report(),other=report();
  const old=await picture().png().toBuffer(),oldId=randomUUID();
  store.prepare('INSERT INTO issue_evidence VALUES(?,?,1,?,?,?)').run(oldId,issue,'reporter',mediaDigest(old),old);
  const original=await picture().withMetadata({orientation:6}).jpeg().toBuffer();
  const upload=()=>addIssueMedia(reporter,issue,original,'image/jpeg','../original\nname.EXE',1);
  const [first,replayed]=await Promise.all([upload(),upload()]);
  assert.deepEqual(first,replayed);
  const {id:clip}=await addIssueMedia(reporter,issue,mp4,'video/mp4','sample.mp4');
  const {id:quicktime}=await addIssueMedia(reporter,issue,mov,'video/quicktime','sample.mov');
  await addIssueMedia(reporter,issue,await picture().webp().toBuffer(),'image/webp','sample.webp');
  const desk=issueDesk(manager.user,{id:issue});
  assert.equal(desk.evidence.length,5);
  assert.equal(desk.evidence[0].original,false);
  assert.equal(desk.evidence[1].original,true);
  assert.equal(desk.item?.availableFiles,0);
  assert.equal(issueDesk(reporter.user,{id:issue}).item?.allowUpload,false);
  assert.deepEqual(await upload(),first);
  await assert.rejects(addIssueMedia(reporter,issue,old,'image/png','new.png'),{status:409});
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='issue.attached'").get(issue)?.n,4);
  assert.deepEqual(Buffer.from(issueImage(manager,issue,oldId)),old);
  assert.throws(()=>issueMedia(manager,issue,oldId,'attachment'),{status:404});
  const file=issueMedia(manager,issue,first.id,'attachment');
  assert.match(file.filename,/\.jpg$/);
  assert.doesNotMatch(file.filename,/\.exe|[\n/]/i);
  assert.deepEqual(Buffer.from(file.bytes),original);
  const preview=await sharp(issueImage(reporter,issue,first.id)).metadata();
  assert.equal(preview.format,'png');
  assert.equal(preview.exif,undefined);
  assert.equal(preview.width,20);
  const video=issueMedia(manager,issue,clip,'preview');
  assert.equal(video.type,'video/mp4');
  assert.equal(issueMedia(reporter,issue,quicktime,'attachment').type,'video/quicktime');
  assert.deepEqual(Buffer.from(video.bytes),mp4);
  assert.throws(()=>issueImage(reporter,issue,clip),{status:404});
  assert.throws(()=>issueMedia(manager,other,first.id,'attachment'),{status:404});
  for(const who of ['peer','foreign']){
    for(const mode of ['preview','attachment'] as const){
      assert.throws(()=>issueMedia(access(who),issue,first.id,mode),{status:404});
      assert.throws(()=>issueMedia(access(who),issue,clip,mode),{status:404});
    }
  }
  const download=issueMediaResponse(file,false,null);
  assert.match(download.headers.get('Content-Disposition')!,/^attachment;.*\.jpg/);
  assert.equal(download.headers.get('Cache-Control'),'private, no-store');
  assert.equal(download.headers.get('X-Content-Type-Options'),'nosniff');
  for(const [range,start,end] of [['bytes=0-7',0,7],['bytes=2-',2,mp4.length-1],['bytes=-8',mp4.length-8,mp4.length-1]] as const){
    const response=issueMediaResponse(video,true,range);
    assert.equal(response.status,206);
    assert.equal(response.headers.get('Content-Range'),'bytes '+start+'-'+end+'/'+mp4.length);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),mp4.subarray(start,end+1));
  }
  for(const range of ['bytes=0-2,5-8','bytes=4-2','bytes=-0','bytes=999999-','bytes=-']){
    assert.equal(issueMediaResponse(video,true,range).status,416);
  }
  assert.throws(()=>store.exec("UPDATE issue_media SET filename='other'"),/Immutable/);
  assert.throws(()=>store.exec('DELETE FROM issue_media'),/Immutable/);
  assert.deepEqual(store.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('Truncated, disguised and non-video media, stale revisions and cancelled access cannot persist evidence',async()=>{
  const issue=report();
  const upload=(data:Uint8Array,type:string)=>addIssueMedia(reporter,issue,data,type,'clip.mp4',1);
  const fakeTrack=Buffer.from(mp4);
  fakeTrack.write('soun',fakeTrack.indexOf('vide'));
  const fakeBrand=Buffer.from(mp4);
  fakeBrand.write('avif',8);
  for(const bytes of [mp4.subarray(0,12),mp4.subarray(0,-8),fakeTrack,fakeBrand,await picture().png().toBuffer()]){
    await assert.rejects(upload(bytes,'video/mp4'),{status:400});
  }
  await assert.rejects(upload(mp4,'image/png'),{status:400});
  await assert.rejects(upload(mp4,'application/octet-stream'),{status:400});
  await assert.rejects(addIssueMedia(manager,issue,mp4,'video/mp4','manager.mp4'),{status:409});
  await assert.rejects(addIssueMedia(reporter,issue,mp4,'video/mp4','stale.mp4',3),{status:409});
  let checks=0;
  await assert.rejects(addIssueMedia({...reporter,check(){if(++checks===3)throw Error('revoked')}},issue,mp4,'video/mp4','denied.mp4'),/revoked/);
  assert.equal(issueDesk(reporter.user,{id:issue}).evidence.length,0);
  const concurrent=upload(await picture().png().toBuffer(),'image/png');
  updateIssue(manager,{...complete,id:issue,request:randomUUID(),status:'in_progress'},true);
  await assert.rejects(concurrent,{status:409});
  assert.equal(issueDesk(reporter.user,{id:issue}).evidence.length,0);
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE target=? AND action='issue.attached'").get(issue)?.n,0);
  const other=report();
  const allowed=await addIssueMedia(reporter,other,mov,'video/quicktime','evidence.mov');
  let reads=0;
  assert.throws(()=>issueMedia({...manager,checkFresh(){if(++reads===2)throw Error('revoked')}},other,allowed.id,'attachment'),/revoked/);
});

test('A range is authorised and checked before reading a blob, and even a short valid range verifies the full stored digest',async()=>{
  const issue=report(),key=randomUUID();
  store.prepare(`INSERT INTO issue_media(id,issue,revision,actor,filename,mime,digest,original)
    VALUES(?,?,1,'reporter','fictional.mp4','video/mp4',?,?)`).run(key,issue,mediaDigest(mov),mp4);
  const invalid='bytes='+mp4.length+'-';
  for(const mode of ['preview','attachment'] as const){
    assert.throws(()=>serveIssueMedia(access('foreign'),issue,key,mode,invalid),{status:404});
    const response=serveIssueMedia(manager,issue,key,mode,invalid);
    assert.equal(response.status,416);
    assert.equal(response.headers.get('Content-Range'),'bytes */'+mp4.length);
    assert.equal(response.body,null);
    assert.throws(()=>serveIssueMedia(manager,issue,key,mode,'bytes=0-4'),{status:404});
  }
  const good=await addIssueMedia(reporter,issue,mp4,'video/mp4','valid.mp4');
  const part=serveIssueMedia(manager,issue,good.id,'preview','bytes=0-11');
  assert.equal(part.status,206);
  assert.deepEqual(Buffer.from(await part.arrayBuffer()),mp4.subarray(0,12));
});

test('Only the staff media route allows up to 25 MiB per request, with 50 MiB combined and exact body length',async()=>{
  const max=staffIssueMediaMaxFileSize;
  assert.doesNotThrow(()=>assertIssueRoom([{size:max}],max));
  assert.throws(()=>assertIssueRoom([{size:max},{size:max}],1),{status:409});
  assert.throws(()=>assertIssueRoom(Array(5).fill({size:1}),1),{status:409});
  const original=process.env.Z2_LOCAL;
  process.env.Z2_LOCAL='1';
  const url='http://localhost:4270';
  const issue='/api/admin/issues?upload=true',scam='/api/admin/scam-reports/submit?upload=true';
  function check(path:string,bytes:number,type:string,origin=url){
    const headers={host:'localhost:4270',origin,'content-type':type,'content-length':String(bytes)};
    return proxy(new NextRequest(url+path,{method:'POST',headers})).status;
  }
  try{
    for(const mime of ['image/webp','image/jpeg','image/png','video/mp4','video/quicktime']){
      assert.equal(check(issue,max,mime),200);
      assert.equal(check(issue,max+1,mime),403);
      assert.equal(check(issue,max,mime,'null'),403);
    }
    assert.equal(check(issue,200,'text/html'),403);
    assert.equal(check(scam,1024,'video/mp4'),403);
    assert.equal(check(scam,4194304,'image/png'),200);
    assert.equal(check(scam,4194305,'image/png'),403);
    assert.equal(check('/api/admin/issues',131073,'application/json'),403);
    assert.equal(check('/api/quotes',1024*1024,'application/json'),200);
    assert.equal(check('/api/quotes',1024*1024+1,'application/json'),403);
    for(const size of [max+1,mp4.length+1,mp4.length-1]){
      const request=new Request(url+issue,{method:'POST',body:mp4,headers:{'content-length':String(size)}});
      await assert.rejects(boundedBytes(request,max),{status:size===mp4.length+1?400:413});
    }
  }finally{
    if(original===undefined)delete process.env.Z2_LOCAL;
    else process.env.Z2_LOCAL=original;
  }
});
