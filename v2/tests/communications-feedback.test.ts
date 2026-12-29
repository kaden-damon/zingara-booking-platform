import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {defaultPlatformFeedbackEmailTemplate as original} from '@/lib/platformFeedback';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import {changeStaff} from '../lib/staff';
import {ledger} from '../lib/guest';
import {noticeIdentity,verifiedReplyTo} from '../lib/communications-notice-storage';
import {privateMessageLink} from '../lib/guest-copy';
import {installCommunications,mailbox,rules} from '../lib/communications';
import {actOnFeedback,bookingFeedback,feedbackInvitation,simulateFeedbackBatch} from '../lib/communications-feedback';
import type {Access} from '../lib/access';

process.env.Z2_MEMORY='1';
const store=db(),now=Date.parse('2099-01-01T00:00:00+02:00');
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
ledger();
installCommunications();
function account(id:string):Access{
  const role=id==='owner'?'owner':'reviewer';
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'fixture','unused','paired')").run(id,id,role);
  return {user:{id,name:id,role},check(){},checkFresh(){}};
}
const owner=account('owner'),guest=account('guest'),other=account('other'),manager=account('manager');
changeStaff(owner,{target:'manager',version:1,revision:0,role:'super-admin',venues:['johannesburg']});
const action=(actor:Access,input:Record<string,unknown>)=>actOnFeedback(actor,input,now);
const values={action:'submit',rating:2,comment:'Seat selection',seatingEase:2,showDateEase:5,checkoutEase:4,
  contactRequested:true,paymentConfidence:'mostly',bookingDevice:'mobile'};
const invite=(user:Access)=>String(store.prepare('SELECT id FROM booking_feedback_invitations WHERE actor=?').get(user.user.id)?.id);

test('customer campaign stays held, versioned template and private staff approval links are scoped and retry-safe',()=>{
  const initial=bookingFeedback(owner.user,{});
  assert.equal(initial.status,'awaiting_approval');
  assert.deepEqual(initial.template,original);
  assert.equal(rules().some(r=>r.topic==='booking-feedback'),false);
  assert.throws(()=>action(owner,{action:'send_batch'}),{status:409});
  assert.throws(()=>action(guest,{action:'template',revision:0,template:original}),{status:403});
  assert.throws(()=>action(owner,{action:'template',revision:0,template:{...original,body:'No link'}}),{status:400});
  const update={action:'template',revision:0,template:{...original,subject:'Private invitation'}};
  action(owner,update);
  assert.throws(()=>action(owner,update),{status:409});
  const preview={action:'preview',request:randomUUID(),recipients:['owner'],revision:1};
  assert.throws(()=>action(owner,{...preview,recipients:['guest']}),{status:409});
  action(owner,preview);
  action(owner,preview);
  const id=invite(owner);
  const message=mailbox(owner.user,{topic:'booking-feedback',id:'1'},true);
  assert.equal(message.count,1);
  assert.equal(message.body?.subject,'Private invitation');
  const url='http://localhost:4270/communications/feedback/guest?invitation='+id;
  assert.ok(message.body?.html.includes(url));
  assert.ok(message.body?.message.includes(url));
  assert.equal(privateMessageLink('booking-feedback',url)?.href,'/communications/feedback/guest?invitation='+id);
  assert.equal(feedbackInvitation(other.user,id,now),null);
  assert.equal(feedbackInvitation(owner.user,id,now+14*86400000),null);
  assert.equal(feedbackInvitation(owner.user,id,now)?.preview,true);
  assert.deepEqual(action(owner,{...values,id}),{preview:true});
  assert.equal(bookingFeedback(owner.user,{}).total,0);
  assert.equal(mailbox(guest.user,{},true).count,0);
});

test('synthetic approved batch deduplicates eligible guests, rejects stale or foreign links and protects venue replies',()=>{
  store.exec("INSERT INTO shows VALUES(1,'cape-town','2099-01-20','18:00','active',0,'{}','{}','{}')");
  for(const n of [1,2,3,4]){
    const ref='ZNG-ABCDE'+n;
    store.prepare("INSERT INTO customers(id,name) VALUES(?,'Lake Guest')").run(n);
    store.prepare(`INSERT INTO bookings(id,ref,show_id,customer_id,source,guests,status,payment,total,paid,balance,details)
      VALUES(?,?,1,?, ?,2,?,'fully_paid',12300,12300,0,?)`).run(n,ref,n,n===3?'internal':'online',n===4?'cancelled':'confirmed',
      JSON.stringify({bookingOrigin:'customer_public',customer:{name:'Lake Guest',email:n===2?'Guest@EXAMPLE.invalid':'guest@example.invalid'}}));
    store.prepare("INSERT INTO guest_orders(actor,request,fingerprint,ref,booking_id,summary) VALUES('guest',?,'local',?,?,'{}')").run(randomUUID(),ref,n);
  }
  assert.equal(bookingFeedback(owner.user,{}).approval?.eligibleCount,1);
  assert.equal(bookingFeedback(manager.user,{}).approval?.eligibleCount,0);
  assert.deepEqual(simulateFeedbackBatch(now),{filed:1,held:0});
  assert.deepEqual(simulateFeedbackBatch(now),{filed:0,held:0});
  const id=invite(guest);
  assert.equal(feedbackInvitation(guest.user,id,now)?.preview,false);
  assert.equal(feedbackInvitation(guest.user,id,now+30*86400000),null);
  assert.throws(()=>action(other,{...values,id}),{status:404});
  assert.throws(()=>action(guest,{...values,id,comment:'<b>Blocked</b>'}),{status:400});
  assert.throws(()=>action(guest,{...values,id,rating:true}),{status:400});
  action(guest,{...values,id});
  action(guest,{...values,id});
  assert.throws(()=>action(guest,{...values,id,comment:'Duplicate'}),{status:409});
  assert.equal(bookingFeedback(owner.user,{rating:'2',seatingDifficulty:'difficult',device:'mobile',contactRequest:'requested'}).total,1);
  assert.equal(bookingFeedback(owner.user,{showDateDifficulty:'difficult'}).total,0);
  assert.equal(bookingFeedback(manager.user,{id}).total,0);
  assert.throws(()=>bookingFeedback(guest.user,{}),{status:403});
  assert.throws(()=>action(manager,{id,action:'mark',revision:1}),{status:404});
  action(owner,{id,action:'mark',revision:1});
  assert.throws(()=>action(owner,{id,action:'undo',revision:1}),{status:409});
  action(owner,{id,action:'undo',revision:2});
  const reply={id,action:'reply',revision:3,message:'Thank you, <Lake>',request:randomUUID()};
  const replies=()=>mailbox(guest.user,{topic:'booking-feedback-reply'},true);
  let checks=0;
  assert.throws(()=>action({...owner,checkFresh(){if(++checks===2)throw Error('Revoked')}},reply),/Revoked/);
  assert.equal(replies().count,0);
  const generation=noticeIdentity(owner.user)?.identity;
  const mailboxAddress='staff@example.invalid';
  store.prepare('INSERT INTO staff_reply_bindings VALUES(?,?,?,1)').run('owner',generation,mailboxAddress);
  assert.equal(verifiedReplyTo(owner.user),mailboxAddress);
  action(owner,reply);
  action(owner,reply);
  const envelope=mailbox(guest.user,{topic:'booking-feedback-reply',id:String(replies().rows[0].id)},true).body;
  assert.equal(envelope?.replyTo,mailboxAddress);
  assert.deepEqual(envelope?.from,{name:'Zingara',address:'bookings@zingara.co.za'});
  assert.ok(envelope?.message.endsWith('owner\n'+mailboxAddress));
  assert.doesNotMatch(envelope!.html,/<Lake>/);
  store.exec("UPDATE auth_accounts SET version=version+1 WHERE id='owner'");
  assert.equal(verifiedReplyTo(owner.user),undefined);
  assert.equal(replies().count,1);
  assert.equal(mailbox(other.user,{topic:'booking-feedback-reply'},true).count,0);
  assert.throws(()=>action(owner,{id,action:'undo',revision:4}),{status:409});
  const row=bookingFeedback(owner.user,{id,reply:'replied',contacted:'contacted'}).items[0];
  assert.equal(row.ref,'ZNG-ABCDE2');
  assert.equal(row.detail?.revision,4);
  assert.equal(row.detail?.actions.length,3);
  assert.equal(row.detail?.contact?.name,'Lake Guest');
  assert.equal(store.prepare('SELECT count(*) n FROM guest_reviews').get()?.n,0);
  store.exec("UPDATE bookings SET archived=1 WHERE id=2");
  assert.equal(feedbackInvitation(guest.user,id,now),null);
  assert.equal(bookingFeedback(owner.user,{id}).items[0].detail?.contact,null);
  assert.throws(()=>action(owner,{...reply,revision:4,request:randomUUID()}),{status:409});
  assert.throws(()=>store.exec("DELETE FROM booking_feedback_submissions"),/Retain feedback/);
  assert.deepEqual(store.prepare("PRAGMA foreign_key_check").all(),[]);
});
