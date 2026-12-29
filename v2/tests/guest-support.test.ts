import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {db} from '../lib/db';
import {guestReporter,limitSubmission,submitCase,uploadEvidence} from '../lib/scam-reports';
import {checkGuestPost} from '../lib/guest-support';
import {verifyGuest} from '../lib/verification';
import {verificationContact,verificationResult} from '../lib/verification-records';
import {POST} from '../app/api/scam-reports/route';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const key=()=>randomBytes(32).toString('base64url');
const submission={contactEmail:'guest@example.invalid',description:'Fictional ticket listing.',acknowledged:true,submissionKey:randomUUID()};
const request=(origin='http://localhost:4270')=>new Request('http://localhost:4270/api/scam-reports',
  {method:'POST',headers:{origin,host:'localhost:4270'}});

test('guest entry points require the isolated runtime, explicit opt-in and local origin',async()=>{
  process.env.Z2_LOCAL='1';
  delete process.env.Z2_GUEST_SUPPORT;
  assert.equal((await POST(request())).status,503);
  assert.throws(()=>submitCase(guestReporter,submission),{status:503});
  process.env.Z2_LOCAL='0';
  process.env.Z2_GUEST_SUPPORT='1';
  assert.throws(()=>verifyGuest(key(),'',{}),{status:503});
  assert.equal((await POST(request())).status,503);
  process.env.Z2_LOCAL='1';
  assert.throws(()=>checkGuestPost(request('https://invalid.example')),{status:403});
  assert.throws(()=>submitCase(guestReporter,{...submission,dataset:'live'}),{status:403});
});

test('guest verification uses only fixtures and a browser-bound one-use proof with minimal output',()=>{
  process.env.Z2_LOCAL=process.env.Z2_GUEST_SUPPORT='1';
  const scope=key(),start={action:'request-code',email:'guest@example.invalid',reference:'PREVIEW-PAID-JHB'};
  const run=(body:Record<string,unknown>,token='')=>verifyGuest(scope,token,body);
  assert.equal(verificationContact(null,'ZNG-ABC123'),null);
  assert.equal(verificationResult(null,'ZNG-ABC123','ticket',new Date()),null);
  assert.throws(()=>run({...start,dataset:'live'}),{status:403});
  const unknown=run({...start,reference:'ZNG-ABC123'}),mismatch=run({...start,email:'wrong@example.invalid'});
  assert.equal(unknown.body.message,mismatch.body.message);
  assert.ok(!unknown.body.previewCode&&!mismatch.body.previewCode);
  const {challengeId,previewCode}=run(start).body;
  assert.ok(previewCode);
  const read={action:'verify',challengeId,ticket:'PREVIEW-TICKET-PAID'};
  const proof={action:'confirm-code',challengeId,code:previewCode};
  assert.equal(run(read).status,401);
  assert.equal(verifyGuest(key(),'',proof).status,400);
  const token=run(proof).cookie;
  assert.ok(token);
  assert.equal(run(proof).status,400);
  assert.equal(verifyGuest(key(),token,read).status,401);
  const result=run(read,token);
  assert.equal(result.status,200);
  assert.deepEqual(Object.keys(result.body).sort(),['badges','presentation','ticketChecked']);
  assert.doesNotMatch(JSON.stringify(result.body),/PREVIEW-|example.invalid|ZNG-|[0-9]{3}/);
  run({action:'clear'});
  assert.equal(run(read,token).status,401);
  assert.ok(run(start).body.previewCode);
  assert.equal(verifyGuest(key(),'',start).body.previewCode,undefined);
});

test('guest intake keeps one simulation and one private image on retry, rejects forged evidence and bounds anonymous attempts',async()=>{
  process.env.Z2_LOCAL=process.env.Z2_GUEST_SUPPORT='1';
  assert.throws(()=>submitCase(guestReporter,{...submission,acknowledged:false}),{status:400});
  const saved=submitCase(guestReporter,submission);
  assert.deepEqual(submitCase(guestReporter,submission),saved);
  assert.throws(()=>submitCase(guestReporter,{...submission,description:'Changed'}),{status:409});
  const rows=store.prepare('SELECT * FROM scam_alert_simulations WHERE report_id=?').all(saved.id);
  assert.equal(rows.length,3);
  assert.doesNotMatch(JSON.stringify(rows),/example.invalid|Fictional ticket|https:/);
  const bytes=await sharp({create:{width:10,height:10,channels:3,background:'#FFFFFF'}}).png().toBuffer();
  const attach=(secret:string,mime='image/png')=>uploadEvidence(guestReporter,saved.id,secret,bytes,mime,'image.png');
  await assert.rejects(attach(randomUUID()),{status:403});
  await assert.rejects(attach(submission.submissionKey,'image/jpeg'),{status:400});
  await attach(submission.submissionKey);
  await attach(submission.submissionKey);
  assert.equal(store.prepare('SELECT count(*) n FROM scam_evidence').get()?.n,1);
  assert.equal(store.prepare('SELECT count(*) n FROM outbox').get()?.n,0);
  store.prepare('UPDATE scam_reports SET upload_until=0 WHERE id=?').run(saved.id);
  await assert.rejects(attach(submission.submissionKey),{status:403});
  for(let i=0;i<12;i++)limitSubmission(guestReporter);
  assert.throws(()=>limitSubmission(guestReporter),{status:429});
});
