import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import sharp from 'sharp';
import JSZip from 'jszip';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {canPreview,changePreview,previewGrants} from '../lib/scam-access';
import {exportCase,heldAlert,limitSubmission,listCases,openCase,readEvidence,saveCase,submitCase,uploadEvidence} from '../lib/scam-reports';
import type {Access} from '../lib/access';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const owner:Access={user:{id:'owner',role:'owner',name:'Owner'},check(){},checkFresh(){}};
const reviewer:Access={...owner,user:{id:'reviewer',role:'reviewer',name:'Reviewer'}};
for(const {user} of [owner,reviewer])store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'test','test','paired')").run(user.id,user.name,user.role);
function grant(access:Access,granted=true){
  const {version,revision,id}=previewGrants(owner.user).find(g=>g.id===access.user.id)!;
  return changePreview(owner,{target:id,version,revision,granted});
}
function sample(){
  return {submissionKey:randomUUID(),contactName:'Alex',contactEmail:'case@example.invalid',description:'Fictional case only.',
    website:'https://www.listing.example.invalid/offer',reportedPhone:'00 1 202 555 0101',reportedEmail:'test@example.invalid',
    paymentMethod:'EFT',amountPaid:'550.25',acknowledged:true};
}
function noOtherWork(){
  for(const table of ['outbox','tickets','bookings','receipts','customers'])assert.equal(store.prepare('SELECT count(*) n FROM '+table).get()?.n,0);
}

test('MFA paired alone cannot read cases, only the local provisioner manages explicit, versioned fictional access',()=>{
  assert.equal(canPreview(owner.user),false);
  assert.throws(()=>listCases(owner,{}),{status:403});
  assert.throws(()=>changePreview(reviewer,{}),{status:403});
  assert.throws(()=>changePreview({...reviewer,user:{...reviewer.user,role:'owner'}},{}),{status:403});
  assert.throws(()=>changePreview(owner,{target:'owner',version:1,revision:0,granted:true,live:true}));
  assert.throws(()=>changePreview({...owner,checkFresh(){throw Error('expired')}},{target:'owner',version:1,revision:0,granted:true}));
  assert.equal(canPreview(owner.user),false);
  grant(owner);
  assert.throws(()=>changePreview(owner,{target:'owner',version:1,revision:0,granted:false}),{status:409});
  assert.equal(canPreview(owner.user),true);
  assert.throws(()=>grant(owner,false),{status:403});
  assert.equal(canPreview(reviewer.user),false);
  assert.throws(()=>submitCase(owner,{...sample(),dataset:'live'}),{status:403});
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE action='verification.preview-granted'").get()?.n,1);
});
test('acknowledgement, bounded fields and retries produce one durable case, with only a held reference-based alert',()=>{
  const body=sample();
  for(const changes of [{acknowledged:false},{description:''},{contactEmail:'invalid'},{website:'file:///test'},{website:'https://name@example.invalid'},{amountPaid:'0.015'},{reportedPhone:'123'},{submissionKey:''}])
    assert.throws(()=>submitCase(owner,{...body,...changes}),{status:400});
  const saved=submitCase(owner,body);
  assert.deepEqual(submitCase(owner,body),saved);
  assert.equal(saved.message,'Your report has been received. This does not confirm a booking, guarantee admission, establish fraud or guarantee recovery of money. Contact your bank or payment provider promptly, and consider reporting suspected criminal activity to the police.');
  assert.throws(()=>submitCase(owner,{...body,amountPaid:'500'}),{status:409});
  grant(reviewer);
  assert.throws(()=>submitCase(reviewer,body),{status:409});
  assert.throws(()=>heldAlert(reviewer,saved.id),{status:403});
  const alert=heldAlert(owner,saved.id);
  assert.equal(alert.enabled,false);
  assert.equal(alert.subject,'New scam report: '+saved.reference);
  assert.doesNotMatch(alert.message,/example.invalid|Fictional|550|Alex|EFT/);
  const result=openCase(owner,saved.id);
  assert.equal(result.activity.filter(a=>a.action==='alert-withheld').length,1);
  assert.equal(result.report.amount_paid,'550.25');
  assert.ok(!JSON.stringify(result).includes(body.submissionKey));
  assert.throws(()=>store.prepare("UPDATE scam_reports SET dataset='live' WHERE id=?").run(saved.id));
  assert.throws(()=>store.prepare('DELETE FROM scam_reports WHERE id=?').run(saved.id));
  noOtherWork();
});
test('review, legal hold and notes use an atomic revision and preserve historical closure without inventing review evidence',()=>{
  const {id}=submitCase(owner,sample());
  const input={action:'review',id,revision:1,legalHold:true,note:'Private follow-up'};
  assert.deepEqual(saveCase(reviewer,input),{saved:true,revision:2});
  assert.throws(()=>saveCase(owner,{...input,note:'stale'}),{status:409});
  const first=openCase(owner,id);
  assert.equal(first.report.reviewed_by,'reviewer');
  assert.equal(first.report.legal_hold,true);
  assert.equal(first.report.closed_at,first.report.reviewed_at);
  saveCase(owner,{...input,revision:2,note:'continued'});
  assert.equal(openCase(owner,id).report.closed_at,first.report.closed_at);
  assert.equal(openCase(owner,id).activity.filter(a=>a.action==='report-reviewed').length,1);
  assert.throws(()=>store.exec("UPDATE scam_activity SET note='changed'"));
  assert.throws(()=>store.exec('DELETE FROM scam_activity'));
  assert.throws(()=>store.prepare("UPDATE scam_reports SET closed_at='changed' WHERE id=?").run(id));
  assert.equal(store.prepare("SELECT count(*) n FROM events WHERE data LIKE '%Private follow-up%'").get()?.n,0);
  const legacy=submitCase(owner,sample());
  const stamp='2026-12-24T15:00:00.000Z';
  store.prepare("UPDATE scam_reports SET status='closed',closed_at=? WHERE id=?").run(stamp,legacy.id);
  saveCase(owner,{...input,id:legacy.id});
  const past=openCase(owner,legacy.id).report;
  assert.deepEqual([past.status,past.closed_at,past.reviewed_at,past.reviewed_by],['closed',stamp,null,null]);
  assert.equal(listCases(reviewer,{status:'reviewed',search:legacy.reference}).total,1);
  assert.equal(listCases(reviewer,{status:'new',search:legacy.reference}).total,0);
});
test('search is literal, non-empty related details are normalised and page boundaries are stable',()=>{
  for(let n=0;n<11;n++)submitCase(reviewer,{...sample(),contactName:'Test cohort '+n,reportedPhone:'+1 202 555 0101',reportedEmail:'',website:''});
  const filters={search:'TEST COHORT',status:'new'};
  const one=listCases(owner,filters),two=listCases(owner,{...filters,page:2});
  assert.equal(one.rows.length,10);
  assert.equal(two.rows.length,1);
  assert.equal(new Set([...one.rows,...two.rows].map(r=>r.id)).size,11);
  assert.ok(one.rows.every(r=>r.related_count>=13));
  assert.equal(listCases(owner,{search:'%'}).total,0);
  for(const bad of [{page:0},{status:'forged'},{search:'x'.repeat(201)}])assert.throws(()=>listCases(owner,bad));
  assert.throws(()=>listCases(reviewer,{page:2.1}));
});
test('image uploads verify actor, key, declared type, bounds, lifetime, identity and per-report capacity',async()=>{
  const body=sample(),{id}=submitCase(owner,body);
  const images=await Promise.all(Array.from({length:6},(_,k)=>sharp({create:{width:10+k,height:16,channels:3,background:'red'}}).withMetadata().png().toBuffer()));
  const upload=(bytes:Uint8Array,access=owner,key:string=body.submissionKey,mime='image/png')=>uploadEvidence(access,id,key,bytes,mime,'test.png');
  await assert.rejects(upload(images[0],reviewer),{status:403});
  await assert.rejects(upload(images[0],owner,randomUUID()),{status:403});
  await assert.rejects(upload(images[0],owner,body.submissionKey,'image/jpeg'),{status:400});
  await assert.rejects(upload(new Uint8Array(4194305)),{status:400});
  await assert.rejects(upload(await sharp({create:{width:6001,height:1,channels:3,background:'red'}}).png().toBuffer()),{status:400});
  await assert.rejects(upload(await sharp({create:{width:4000,height:3001,channels:3,background:'red'}}).png().toBuffer()),{status:400});
  await Promise.all([upload(images[0]),upload(images[0])]);
  await Promise.all(images.slice(1,5).map(image=>upload(image)));
  await assert.rejects(upload(images[5]),{status:409});
  await upload(images[0]);
  const files=openCase(owner,id).evidence;
  assert.equal(files.length,5);
  const preview=readEvidence(owner,files[0].id,true);
  assert.equal((await sharp(preview).metadata()).exif,undefined);
  assert.deepEqual(readEvidence(reviewer,files[0].id,false),preview);
  store.prepare('UPDATE scam_reports SET upload_until=0 WHERE id=?').run(id);
  await assert.rejects(upload(images[0]),{status:403});
  for(let n=0;n<501;n++)readEvidence(owner,files[0].id,true);
  assert.equal(openCase(owner,id).activity.length,500);
  assert.equal(openCase(owner,id).historyLimited,true);
  const archive=await JSZip.loadAsync((await exportCase(owner,id)).bytes);
  const history=JSON.parse(await archive.file('activity-history.json')!.async('string'));
  assert.ok(history.length>500);
  assert.equal(history[0].action,'report-submitted');
  const manifest=JSON.parse(await archive.file('evidence-manifest.json')!.async('string'));
  for(const item of manifest){
    const source=await archive.file(item.id+'/source.bin')!.async('nodebuffer');
    assert.equal(createHash('sha256').update(source).digest('hex'),item.sha256);
  }
  assert.doesNotMatch(await archive.file('report.json')!.async('string'),/key_digest|upload_until|fingerprint/);
  grant(reviewer,false);
  assert.throws(()=>readEvidence(reviewer,files[0].id,true),{status:403});
  assert.throws(()=>openCase(reviewer,id),{status:403});
  await assert.rejects(exportCase(reviewer,id),{status:403});
  assert.throws(()=>saveCase(reviewer,{action:'review',revision:1,note:'',legalHold:false,id}),{status:403});
  assert.throws(()=>store.exec('DELETE FROM scam_evidence'));
  noOtherWork();
});
test('limits are durable and actor scoped, revoked or reset grants cannot read or finish a write',()=>{
  grant(reviewer);
  for(let n=0;n<12;n++)limitSubmission(reviewer);
  assert.throws(()=>limitSubmission(reviewer),{status:429});
  limitSubmission(owner);
  let calls=0;
  const before=listCases(owner,{}).total;
  assert.throws(()=>submitCase({...reviewer,check(){if(++calls===3)throw Error('session ended')}},sample()));
  assert.equal(listCases(owner,{}).total,before);
  store.exec("UPDATE auth_accounts SET version=version+1 WHERE id='reviewer'");
  assert.equal(canPreview(reviewer.user),false);
  noOtherWork();
});
