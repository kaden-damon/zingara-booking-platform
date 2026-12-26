import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff,staffList} from '../lib/staff';
import {placeGuest,reserveGuest,reviewGuest} from '../lib/guest';
import {decideLocalCheckout,expireHolds} from '../lib/checkout';
import {actOnLink,linkPanel} from '../lib/balance-links';
import type {GuestDraft} from '../lib/guest-types';
import {readReconciliationCsv} from '../lib/reconciliation-csv';
import {importHistory,reconciliationDesk,reviewHistory,sampleHistory} from '../lib/reconciliation';
import type {Access} from '../lib/access';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config=structuredClone(defaultVenueSettings);
Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
store.exec("INSERT INTO shows VALUES(1,'cape-town','2099-06-01','19:30','active',0,'{}','{}','{}')");
const access:Access={user:{id:'owner',name:'Owner',role:'owner'},check(){},checkFresh(){}};
const staff:Access={...access,user:{id:'finance',name:'QA staff',role:'reviewer'}};
const venue='cape-town';
function guest(){
  const draft:GuestDraft={kind:'booking',showId:1,venue,zone:'golden-circle',guests:3,first:'QA',last:'Fictional',
    email:'fixture@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',
    meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  return draft;
}
function order(){
  const draft=guest();
  return placeGuest('person',draft,randomUUID(),reviewGuest(draft).version,true);
}
const snapshot=()=>JSON.stringify(['bookings','receipts','tickets','outbox','checkout_decisions'].map(t=>
  store.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()));
const ingest=(csv:string,actor=access)=>importHistory(actor,{csv,venue,fictional:true});
const rows=(id:number)=>reconciliationDesk(access,{venue,id:String(id)}).rows;
const header='Date,Type,Gross,Fee,Net,M Payment ID,PF Payment ID,Currency';
const line=(ref:string,identity='QA-ID',gross='1660.00',fee='-4.25',net='1655.75',type='Funds Received')=>
  ['2026-12-26 10:00:00',type,gross,fee,net,ref,identity,'ZAR'].join(',');

test('approved checkout, separate fee, sample file replay and immutable review do not post money',async()=>{
  const booking=order();
  const before=snapshot();
  const sample=sampleHistory(access,venue);
  assert.equal(sample,sampleHistory(access,venue));
  const {id}=await ingest(sample);
  assert.deepEqual(await ingest(sample),{id,replay:true});
  const [matched,unmatched]=rows(id);
  assert.equal(matched.result,'matched');
  assert.equal(matched.ref,booking.ref);
  assert.equal(matched.applied,booking.payment);
  assert.equal(matched.fee,1000);
  assert.equal(matched.gross,booking.payment+1000);
  assert.equal(unmatched.result,'unmatched');
  const note={venue,row:unmatched.id,decision:'investigate',request:randomUUID(),note:'Review source evidence',revision:0};
  assert.equal(reviewHistory(access,note).replay,false);
  assert.equal(reviewHistory(access,note).replay,true);
  assert.throws(()=>reviewHistory(access,{...note,request:randomUUID()}),{status:409});
  assert.throws(()=>reviewHistory(access,{...note,note:'Different note'}),{status:409});
  assert.equal(rows(id)[1].reviews.length,1);
  for(const table of ['reconciliation_rows','reconciliation_files','reconciliation_reviews']){
    assert.throws(()=>store.exec('UPDATE '+table+' SET id=id'),/Immutable/);
    assert.throws(()=>store.exec('DELETE FROM '+table),/Immutable/);
  }
  assert.ok(before===snapshot());
});

test('reversals, duplicate, conflict, altered amount, identity-only candidates and ambiguity remain evidence only',async()=>{
  const booking=order();
  const {ref}=booking;
  const b=store.prepare(`SELECT b.id,d.transaction_id FROM bookings b JOIN checkout_decisions d ON d.booking_id=b.id
    WHERE b.ref=?`).get(ref)!;
  const provider=String(b.transaction_id);
  const mixed=[header,line(ref,provider,'1661.00','-4.25','1656.75'),
    line(ref,provider,'-1660.00','4.25','-1655.75','Funds Received (Reversal)'),
    line(ref,'qa-unbound'),line(ref,'qa-unbound'),line(ref,provider),
    line('ZNG-MISS01','no-receipt'),line('OTHER','ignore')].join('\r\n');
  const before=snapshot();
  const file=await ingest(mixed);
  assert.deepEqual(rows(file.id).map(r=>r.result),['amount-mismatch','provider-reversal','identity-required',
    'duplicate','conflict','unmatched']);
  assert.equal(rows(file.id)[1].processing,425);
  assert.equal(rows(file.id)[2].receipt,null);
  assert.ok(before===snapshot());
  store.prepare("INSERT INTO receipts(booking_id,amount,fee,status) VALUES(?,?,1000,'deposit_paid')").run(b.id,booking.payment);
  const ambiguous=await ingest([header,line(ref,'qa-different')].join('\n'));
  assert.equal(rows(ambiguous.id)[0].result,'ambiguous');
  assert.equal(rows(ambiguous.id)[0].candidates,2);
  const duplicate=await ingest([header,line(ref,'qa-unbound')].join('\n'));
  assert.equal(rows(duplicate.id)[0].result,'duplicate');
});

test('invalid headers, dates, currency, decimals and row imbalance fail closed without persisting source bytes',async()=>{
  const correct=line('ZNG-SOURCE');
  const before=store.prepare('SELECT count(*) n FROM reconciliation_files').get()?.n;
  for(const csv of ['',header,'invalid',header+'\n'+correct.replace('1660.00','1660.00xyz'),
    header+'\n'+correct.replace('1660.00','1660.004'),header+'\n'+correct.replace('ZAR','USD'),
    header+'\n'+correct.replace('2026-12-26','2026-02-29'),header+'\n'+correct.replace('1655.75','1655.70'),
    header+'\n'+correct.replace('QA-ID',''),header+'\n'+correct+'\n'+'x'.repeat(66000)]){
    await assert.rejects(ingest(csv));
  }
  await assert.rejects(importHistory(access,{venue,csv:header+'\n'+correct,fictional:false}));
  const quoted=await readReconciliationCsv('\uFEFF'+header+',Party\r\n'+correct+',"QA ""Guest"", Example"');
  assert.equal(quoted.transactions.length,1);
  assert.ok(!JSON.stringify(quoted).includes('Example'));
  assert.equal(store.prepare('SELECT count(*) n FROM reconciliation_files').get()?.n,before);
});

function transaction(){
  const {ref,payment}=order();
  const id=String(store.prepare(`SELECT d.transaction_id FROM bookings b JOIN checkout_decisions d ON d.booking_id=b.id
    WHERE b.ref=?`).get(ref)?.transaction_id);
  assert.equal(id.length,36);
  return {ref,payment,id,paid:line(ref,id),reversal:line(ref,id,'-1660.00','4.25','-1655.75','Funds Received (Reversal)')};
}
const desk=(file:number)=>reconciliationDesk(access,{venue,id:String(file)});
const zero={count:0,applied:0,fee:0};
test('current matching excludes related reversals across files and retains the immutable import and review evidence',async()=>{
  const original=transaction(),other=transaction();
  const before=snapshot();
  const file=await ingest([header,original.paid,other.paid].join('\n'));
  const initial=desk(file.id);
  assert.deepEqual(initial.matched,{count:2,applied:original.payment+other.payment,fee:2000});
  const duplicate=await ingest([header,original.paid].join('\n'));
  assert.equal(rows(duplicate.id)[0].currentResult,'duplicate');
  const local=desk(file.id);
  assert.deepEqual(local.rows,initial.rows);
  const csv=header+'\n'+original.reversal;
  await importHistory(access,{venue:'johannesburg',csv,fictional:true});
  assert.deepEqual(desk(file.id),local);
  const reversal=await ingest(csv);
  assert.equal(rows(reversal.id)[0].currentResult,'provider-reversal');
  assert.deepEqual(await ingest(csv),{id:reversal.id,replay:true});
  const result=desk(file.id);
  assert.deepEqual(result.matched,{count:1,applied:other.payment,fee:1000});
  const [disputed,clean]=result.rows;
  assert.deepEqual([disputed.result,disputed.currentResult,disputed.related],['matched','reversal-review',reversal.id]);
  assert.deepEqual(clean,initial.rows[1]);
  assert.ok(!JSON.stringify(result).includes(original.id));
  reviewHistory(access,{venue,row:disputed.id,revision:0,note:'Inspect reversal evidence',
    request:randomUUID(),decision:'reviewed'});
  assert.equal(rows(file.id)[0].reviews.length,1);
  assert.deepEqual(desk(file.id).matched,result.matched);
  assert.ok(before===snapshot());
});

test('incorrect reversal gross, changed references and conflicting payment history never count towards current totals',async()=>{
  const short=transaction(),wrong=transaction(),changed=transaction(),early=transaction(),same=transaction();
  const before=snapshot();
  const evidence=[header,short.reversal.replace('-1660.00','-1650.00').replace('-1655.75','-1645.75'),
    wrong.reversal.replace(wrong.ref,'ZNG-MISS99'),early.reversal].join('\n');
  const source=await ingest(evidence);
  assert.deepEqual(rows(source.id).map(r=>r.currentResult),['amount-mismatch','unmatched','provider-reversal']);
  const file=await ingest([header,short.paid,wrong.paid,changed.paid,early.paid,same.paid,same.reversal].join('\n'));
  assert.deepEqual(rows(file.id).map(r=>r.currentResult),
    ['conflict','conflict','matched','reversal-review','reversal-review','provider-reversal']);
  assert.deepEqual(desk(file.id).matched,{count:1,applied:changed.payment,fee:1000});
  const conflict=await ingest([header,changed.paid.replace('10:00:00','10:05:00')].join('\n'));
  assert.equal(rows(conflict.id)[0].result,'conflict');
  assert.deepEqual(desk(file.id).matched,zero);
  assert.ok(before===snapshot());
});

test('a balance reversal only disputes its own receipt, and stale link or altered receipt evidence fails closed',async()=>{
  const pay=()=>{
    const sale=transaction();
    const {ref}=sale;
    const {id}=actOnLink(access,{ref,action:'create',revision:linkPanel(access.user,ref)!.revision,request:randomUUID()});
    actOnLink({...staff,user:{...staff.user,id:'person'}},{ref,action:'pay',id,request:randomUUID()});
    const detail=store.prepare(`SELECT a.gross,x.id FROM balance_actions a JOIN balance_transactions x ON x.receipt=a.receipt
      WHERE a.link=? AND a.action='pay'`).get(id)!;
    const gross=(Number(detail.gross)/100).toFixed(2);
    return {sale,id,paid:line(ref,String(detail.id),gross,'0.00',gross),
      reversal:line(ref,String(detail.id),'-'+gross,'0.00','-'+gross,'Funds Received (Reversal)')};
  };
  const original=pay(),stale=pay(),altered=transaction();
  store.prepare("UPDATE balance_links SET status='stale' WHERE id=?").run(stale.id);
  store.prepare('UPDATE receipts SET amount=amount-1,fee=fee+1 WHERE booking_id=(SELECT id FROM bookings WHERE ref=?)').run(altered.ref);
  const before=snapshot();
  const csv=[header,original.sale.paid,original.paid,original.reversal,stale.reversal,altered.reversal].join('\n');
  const file=await ingest(csv);
  const result=desk(file.id);
  assert.deepEqual(result.rows.map(r=>r.currentResult),['matched','reversal-review','provider-reversal','amount-mismatch','amount-mismatch']);
  assert.deepEqual(result.matched,{count:1,applied:original.sale.payment,fee:1000});
  const sample=sampleHistory(access,venue);
  assert.ok(!sample.includes(stale.paid.split(',')[6])&&!sample.includes(altered.id));
  assert.ok(before===snapshot());
});

test('pending and closed holds expose missing or late payment evidence without assigning unverified funds',async()=>{
  const draft=guest();
  const reserve=()=>{
    const key=randomUUID();
    const ref=reserveGuest('person',draft,key,reviewGuest(draft).version,true);
    return {key,ref};
  };
  const cancelled=reserve(),failed=reserve(),expired=reserve();
  decideLocalCheckout('person',cancelled.key,'cancelled');
  decideLocalCheckout('person',failed.key,'failed');
  expireHolds(Date.now()+1800001);
  const pending=reserve(),approved=reserve();
  decideLocalCheckout('person',approved.key,'approved');
  const before=snapshot();
  const file=await ingest([header,...[cancelled,failed,expired,pending,approved].map(({ref})=>line(ref,randomUUID())),
    line(expired.ref,randomUUID(),'1650.00','0.00','1650.00')].join('\n'));
  const result=desk(file.id);
  assert.deepEqual(result.rows.map(r=>r.currentResult),
    ['late-payment','late-payment','late-payment','missing-receipt','missing-receipt','unmatched']);
  assert.ok(result.rows.every(r=>r.receipt===null&&r.applied===null&&r.fee===null));
  assert.deepEqual(result.matched,zero);
  assert.ok(before===snapshot());
});

test('fresh reconciliation grants are scoped on upload, review and read, with rollback on expiry',async()=>{
  installAuth(store);
  store.exec("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES('finance','QA','reviewer','local','unused','paired')");
  const grant=(role:string)=>{
    const {id,version,revision}=staffList(access.user)[0];
    changeStaff(access,{target:id,version,revision,role,venues:[venue]});
  };
  const csv=header+'\n'+line('ZNG-GRANTS','QA-PERM');
  grant('box-office');
  await assert.rejects(ingest(csv,staff),{status:403});
  grant('box-office-manager');
  assert.throws(()=>sampleHistory(staff,'johannesburg'),{status:403});
  assert.throws(()=>reconciliationDesk(staff,{venue:'johannesburg'}),{status:403});
  let checks=0;
  await assert.rejects(ingest(csv,{...staff,checkFresh(){if(++checks===4)throw Error('expired')}}),/expired/);
  const result=await ingest(csv,staff);
  assert.equal(result.replay,false);
  store.exec("UPDATE auth_accounts SET enabled=0 WHERE id='finance'");
  await assert.rejects(ingest(csv,staff),{status:403});
  assert.throws(()=>reviewHistory(staff,{venue}),{status:403});
});
