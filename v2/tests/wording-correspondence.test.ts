import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {htmlToPlainText} from '@/lib/email/html';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import type {Access} from '../lib/access';
import type {GuestDraft} from '../lib/guest-types';
import {placeGuest,reviewGuest} from '../lib/guest';
import {format,privateMessageLink,renderGuestMessage} from '../lib/guest-copy';
import {actOnLink,linkPanel} from '../lib/balance-links';
import {paymentRecord,recordEft} from '../lib/payments';
import {changeRule,dispatch,installCommunications,schedulePreview} from '../lib/communications';
import {compose} from '../lib/communications-compose';
import {actOnReview,guestInvitations} from '../lib/communications-reviews';
import {blankCorporate} from '../lib/corporate-request';
import {updateEnquiry} from '../lib/enquiry-actions';
import {changeSecret} from '../lib/enquiry-secret';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const owner:Access={user:{name:'Fictional Owner',role:'owner',id:'owner'},check(){},checkFresh(){}};
const buyer:Access={...owner,user:{name:'Fictional Guest',role:'reviewer',id:'guest'}};
for(const {user} of [owner,buyer])
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'test','unused','paired')").run(user.id,user.name,user.role);
const config=structuredClone(defaultVenueSettings);
for(const venue of ['cape-town','johannesburg'] as const)Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
let id=0;
function submit(date:string,patch:Partial<GuestDraft>={},actor=buyer.user.id){
  const draft:GuestDraft={kind:'booking',venue:'cape-town',showId:++id,zone:'golden-circle',guests:2,first:'Dawn',last:'Guest',
    email:'guest@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',
    meals:{},consent:true,ageVersion:ageRestrictionPolicy.version,...patch};
  store.prepare("INSERT INTO shows VALUES(?,?,?,'19:30',?,0,?,'{}','{}')")
    .run(draft.showId,draft.venue,date,draft.kind==='waitlist'?'sold_out':'active',JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{'golden-circle':1250}}));
  return placeGuest(actor,draft,randomUUID(),reviewGuest(draft).version,true).ref;
}
function delivery(ref:string,topic:string){
  return store.prepare('SELECT state,body,reason FROM message_deliveries WHERE ref=? AND topic=? ORDER BY outbox_id DESC').get(ref,topic)!;
}
function body(ref:string,topic:string){
  const row=delivery(ref,topic);
  assert.equal(row.state,'delivered',String(row.reason));
  return JSON.parse(String(row.body)) as ReturnType<typeof renderGuestMessage>;
}

// Pin final rendered text independently of the 4e676c08 template functions.
const origin='http://localhost:4270';
const age=['AGE RESTRICTION','No children under 13 will be admitted. Guests aged 13–18 require parental guidance.',
  'The Royal Countess is an adult-oriented dinner show and may include strong language, sexual innuendo and mature themes.'];
const brand=['ZINGARA','THE ROYAL COUNTESS'];
const legal=['Terms & Conditions · Booking Terms · Booking & Cancellation Policy · Privacy Policy',
  '© '+new Date().getFullYear()+' House of Zingara. All rights reserved.'];
const security='This email and any ticket, QR code or secure booking link contained in it are intended for the recipient and should not be shared or forwarded. Tickets and QR codes may provide access to the event and should be kept secure.';
const lines=(html:string)=>htmlToPlainText(html).split('\n').filter(Boolean);
const deposit='Your deposit of R550 per person secures your booking, the balance of your ticket price plus additional drinks and gratuity on dinner and drinks is payable on the night.';

test('ticket and reminder headers, action labels, notices and protected links in both versions',()=>{
  const ref=submit('2099-02-20'),url=origin+'/book?ref='+ref;
  dispatch();
  for(const item of [body(ref,'booking-confirmation'),renderGuestMessage(ref,'booking-transfer')]){
    const plain=item.message.split('\n'),html=lines(item.html);
    assert.equal(item.subject,'Your Zingara Ticket · '+ref);
    assert.deepEqual(plain.slice(0,2),['ZINGARA · THE ROYAL COUNTESS','YOUR TICKET']);
    assert.deepEqual(html.slice(0,3),[...brand,'YOUR TICKET']);
    assert.deepEqual(plain.filter(s=>s.startsWith('Open live ticket')),['Open live ticket: '+url]);
    assert.deepEqual(html.slice(-9),['This live ticket reflects the latest box office status.',
      'Box Office: bookings@zingara.co.za',...age,'OPEN LIVE TICKET',security,...legal]);
    assert.ok(item.html.includes('href="'+url+'"'));
    assert.doesNotMatch(item.html,/<img|cid:/);
  }
  const reminder=renderGuestMessage(ref,'pre-show');
  assert.equal(reminder.subject,'Your Zingara experience is almost here ✨');
  const intro=['Dear Dawn Guest,','The curtain is almost ready to rise — your Zingara experience is just around the corner.',
    'We look forward to welcoming you to The Royal Countess. Please confirm your attendance below.'];
  assert.deepEqual(lines(reminder.html).slice(0,9),[...brand,reminder.subject,...intro,'YES - ATTENDING','NO - NOT ATTENDING','YOUR BOOKING']);
  const answer=url+'&show='+id+'&attendance=';
  assert.deepEqual(reminder.message.split('\n').filter(Boolean).slice(0,7),[...intro,'CONFIRM YOUR ATTENDANCE',
    'YES - ATTENDING: '+answer+'confirmed','NO - NOT ATTENDING: '+answer+'declined','YOUR BOOKING']);
  assert.deepEqual(lines(reminder.html).slice(-6),[...age,security,...legal]);
});

// 4e676c08 ticketEmail.ts and the reservation-confirmed template have
// different introductions and recipients. The inbox uses the private link
// in place of the provider attachment and bearer ticket reference.
for(const venue of ['cape-town','johannesburg'] as const)test(venue+' ticket and confirmation resend retain the exact current copy before and after settlement',()=>{
  const ref=submit('2099-06-12',{venue,attending:'Sky Example'});
  const url=origin+'/book?ref='+ref,cape=venue==='cape-town';
  const subject='Your Zingara Ticket · '+ref;
  const intro='Dear Dawn Guest, your Zingara reservation for 2 guests on 12/06/2099 is confirmed. Section: Golden Circle. Total: R'+
    (2500).toLocaleString()+'. Live ticket: '+url;
  const footer='This live ticket reflects the latest box office status.';
  const settled='Your tickets are paid in full. Additional drinks and a discretional gratuity on dinner and drinks are payable on the night.';
  dispatch();
  const original=body(ref,'booking-confirmation');
  for(const notice of [deposit,settled]){
    if(notice===settled){
      const {id}=actOnLink(owner,{action:'create',ref,request:randomUUID(),revision:linkPanel(owner.user,ref)!.revision});
      actOnLink(buyer,{ref,id,action:'pay',request:randomUUID()});
      dispatch();
    }
    for(const kind of ['ticket-resend','confirmation-resend']){
      const ticket=kind==='ticket-resend';
      const details=[
        ...(ticket?[]:[intro]),ticket?'Guest: Sky Example':'Guest: Dawn Guest','Booking reference: '+ref,
        cape?'Venue: The Night Court · Cape Town':'Venue: The Spring Court · Johannesburg',
        'Date: Friday, 12 June 2099','YOUR EVENING','Grounds Open — 17:00',
        ...(cape?['Canapés served: 17:30 to 18:30']:[]),'Guest Seating — 18:30','Show Starts — 19:30',
        'Please arrive after grounds open and allow sufficient time to be seated before the show begins.',
        'Seating section: Golden Circle','Table: TBC',ticket?'Guest information: Ticket 1 of 2':'Guest information: 2 guests',
        'YOUR EXPERIENCE INCLUDES',cape?'A welcome drink and canapés on arrival.':'A welcome drink on arrival.',
        cape?'A decadent 3 course dinner.':'A decadent 4 course dinner.','2½-hour performance experience.',
        'Payment and gratuity:',notice,
      ];
      const plain=['ZINGARA · THE ROYAL COUNTESS','YOUR TICKET',...details,'Open live ticket: '+url,footer,'',...age].join('\n');
      const draft={ref,kind,venue};
      const preview=compose(owner,{...draft,action:'preview'});
      assert.ok('version' in preview);
      assert.equal(preview.subject,subject);
      assert.equal(preview.message,plain);
      compose(owner,{...draft,action:'file',request:randomUUID(),version:preview.version});
      const item=body(ref,kind);
      assert.deepEqual(item.from,{name:'Zingara Bookings',address:'bookings@zingara.co.za'});
      assert.equal(item.to,'guest@example.invalid');
      assert.equal(item.subject,subject);
      assert.equal(item.message,plain);
      assert.deepEqual(lines(item.html),[...brand,'YOUR TICKET',...details,footer,'Box Office: bookings@zingara.co.za',
        ...age,'OPEN LIVE TICKET',security,...legal]);
      assert.deepEqual(Array.from(item.html.matchAll(/href="([^"]+)"/g),m=>m[1]),[url,
        ...['terms-and-conditions','booking-terms','booking-and-cancellation-policy','privacy-policy'].map(slug=>origin+'/book?policy='+slug)]);
      assert.doesNotMatch(item.html+item.message,/<img|cid:|Ticket reference:|\/ticket\/|qr_payload|token=/i);
      if(!ticket&&notice===deposit)assert.deepEqual(item,original);
    }
  }
  assert.deepEqual(body(ref,'booking-confirmation'),original);
});

test('approved payment link and ITN amounts describe each evidenced payment, never the cumulative ledger',()=>{
  const ref=submit('2099-02-22');
  const {id}=actOnLink(owner,{action:'create',ref,request:randomUUID(),revision:linkPanel(owner.user,ref)!.revision});
  actOnLink(owner,{action:'send',id,ref,request:randomUUID()});
  dispatch();
  const receipt=body(ref,'payment-received');
  assert.equal(receipt.subject,'Payment received for '+ref);
  const link=body(ref,'balance-link'),url=origin+'/book/balance?link='+id;
  const content=['Dear Dawn Guest,','','Your secure Zingara payment link for booking '+ref+' is ready:',url,'',
    'Amount due: R1400.00.','','Payment is processed through the secure PayFast checkout.','',deposit,'',...age];
  assert.equal(link.message,content.join('\n'));
  assert.deepEqual(lines(link.html),[...brand,'Secure payment link for '+ref,...content.filter(Boolean),'OPEN SECURE ZINGARA LINK',security,...legal]);
  assert.ok(link.html.includes('href="'+url+'"'));
  actOnLink(buyer,{ref,id,action:'pay',request:randomUUID()});
  dispatch();
  const first=Number(store.prepare('SELECT min(r.id) id FROM receipts r JOIN bookings b ON b.id=r.booking_id WHERE b.ref=?').get(ref)!.id);
  const originals=store.prepare(`SELECT d.body FROM message_deliveries d JOIN outbox q ON d.outbox_id=q.id
    WHERE d.ref=? AND d.topic='payment-received' AND json_extract(q.payload,'$.receipt')=?`).all(ref,first);
  assert.deepEqual(originals.map(row=>JSON.parse(String(row.body))),[receipt]);
  const last=body(ref,'payment-received');
  for(const [message,value,balance] of [[receipt,1100,1400],[last,1400,0]] as const){
    const introduction='Thank you Dawn Guest. We have recorded payment of R'+value.toLocaleString()+' for '+ref+
      '. Remaining balance: R'+balance.toLocaleString()+'.';
    assert.equal(message.message.split('\n')[0],introduction);
    assert.deepEqual(lines(message.html).slice(0,4),[...brand,'Payment received for '+ref,introduction]);
  }
  function breakdown(htmlOrText:string){
    return htmlToPlainText(htmlOrText).split('\n').filter(s=>/^(Applied to booking|Transaction fee|Total paid):/.test(s));
  }
  for(const version of [receipt.message,receipt.html])assert.deepEqual(breakdown(version),
    ['Applied to booking: R1100.00','Transaction fee: R10.00','Total paid: R1110.00']);
  for(const version of [last.message,last.html])assert.deepEqual(breakdown(version),
    ['Applied to booking: R1400.00','Transaction fee: R10.00','Total paid: R1410.00']);
  store.prepare('UPDATE receipts SET fee=fee+1 WHERE id=?').run(first);
  try{assert.throws(()=>renderGuestMessage(ref,'payment-received',first))}
  finally{store.prepare('UPDATE receipts SET fee=fee-1 WHERE id=?').run(first)}
  const manual=submit('2099-02-23');
  recordEft(owner,{ref:manual,confirmed:true,note:'Checked test receipt',version:paymentRecord(owner.user,manual).version,
    bank:'Fiction '+randomUUID(),request:randomUUID(),received:'2026-01-01',amount:'100.00'});
  dispatch();
  const eft=body(manual,'payment-received');
  for(const version of [eft.message,eft.html])assert.deepEqual(breakdown(version),[]);
});

test('an inconsistent first receipt cannot fall back to EFT wording or reveal a guest amount; a verified retry is unique',()=>{
  const ref=submit('2099-04-05');
  const id=Number(store.prepare('SELECT r.id FROM receipts r JOIN bookings b ON b.id=r.booking_id WHERE b.ref=?').get(ref)!.id);
  store.prepare('UPDATE receipts SET fee=0 WHERE id=?').run(id);
  dispatch();
  assert.equal(delivery(ref,'booking-confirmation').state,'delivered');
  const failed=delivery(ref,'payment-received');
  assert.deepEqual([failed.state,failed.body],['failed',null]);
  const outbox=Number(store.prepare("SELECT outbox_id FROM message_deliveries WHERE ref=? AND topic='payment-received'").get(ref)!.outbox_id);
  store.prepare('UPDATE receipts SET fee=1000 WHERE id=?').run(id);
  assert.throws(()=>dispatch(Date.now(),buyer,outbox),{status:403});
  assert.deepEqual(dispatch(Date.now(),owner,outbox),{delivered:1,suppressed:0,failed:0});
  assert.throws(()=>dispatch(Date.now(),owner,outbox),{status:409});
  assert.match(body(ref,'payment-received').message,/Applied to booking: R1100\.00\nTransaction fee: R10\.00\nTotal paid: R1110\.00/);
});

test('only a Corporate booking enquiry promises a quote, including previously queued callbacks',()=>{
  const corporate=(date:string,callback:boolean)=>submit(date,{kind:'corporate',guests:22,company:'Fictional Company',callback,
    corporate:blankCorporate('cape-town','2099-10-31')});
  const previous=corporate('2099-02-24',true),request=corporate('2099-02-25',false);
  // Recreate a failed pre-correction claim. A fresh retry must inspect the
  // original enquiry intent, while completed deliveries remain immutable.
  installCommunications();
  const retry=Number(store.prepare(`INSERT INTO message_deliveries
    SELECT q.id,o.ref,q.topic,json_extract(o.summary,'$.showId'),o.actor,'failed',NULL,?,1,'Previous attempt failed.'
    FROM guest_orders o JOIN outbox q ON json_extract(q.payload,'$.ref')=o.ref
    WHERE o.ref=? AND q.topic='corporate-acknowledgement'`).run(Date.now(),previous).lastInsertRowid);
  assert.deepEqual(dispatch(Date.now(),owner,retry),{delivered:0,suppressed:1,failed:0});
  assert.throws(()=>dispatch(Date.now(),owner,retry),{status:409});
  dispatch();
  const acknowledgement=body(request,'corporate-acknowledgement');
  const sentence='Dear Dawn Guest, your corporate booking enquiry for 22 guests on 2099-02-25 has been received. Preferred section: Golden Circle. A quote will be issued after availability has been reviewed.';
  assert.equal(acknowledgement.subject,'Your Zingara corporate booking enquiry');
  assert.equal(acknowledgement.message,[sentence,'',...age].join('\n'));
  assert.deepEqual(lines(acknowledgement.html),[...brand,acknowledgement.subject,sentence,...age,security,...legal]);
  const current=corporate('2099-02-26',true);
  dispatch();
  for(const ref of [previous,current]){
    assert.throws(()=>renderGuestMessage(ref,'corporate-acknowledgement'),/Corporate booking enquiry required/);
    const staff=renderGuestMessage(ref,'corporate-staff');
    assert.equal(staff.subject,'New Cape Town Corporate enquiry · '+ref);
    assert.deepEqual(lines(staff.html).slice(-4),['OPEN CORPORATE ENQUIRY',security,...legal]);
    assert.ok(staff.html.includes('href="'+origin+'/enquiries?kind=corporate&amp;venue=cape-town&amp;q='+ref+'"'));
    const row=delivery(ref,'corporate-acknowledgement');
    assert.deepEqual([row.state,row.body,row.reason],['suppressed',null,'No Corporate booking enquiry acknowledgement requested.']);
  }
  assert.deepEqual(body(request,'corporate-acknowledgement'),acknowledgement);
});

test('waitlist and secret guest HTML preserve distinct greetings and omit ticket-only notices',()=>{
  changeSecret(owner,{topic:'secret-guest-list',enabled:true,revision:0});
  for(const secret of [true,false]){
    const ref=submit(secret?'2099-02-27':'2099-02-28',{kind:'waitlist',secret,zone:''});
    dispatch();
    const item=body(ref,secret?'secret-acknowledgement':'waitlist-acknowledgement');
    const [heading,lead,...rest]=item.message.split('\n');
    assert.equal(heading,secret?"YOU'RE ON THE LIST!":"YOU'RE ON THE WAITLIST!");
    assert.equal(lead,secret?'A little Zingara magic might be coming your way…':'A little Zingara magic might still be on the way…');
    assert.deepEqual(lines(item.html),[...brand,heading,lead.toUpperCase(),...rest.filter(Boolean),...legal]);
    if(!secret){
      updateEnquiry(owner,{ref,revision:0,action:'promote',request:randomUUID()});
      dispatch();
      const invitation=body(ref,'waitlist-promotion');
      const line='Dear Dawn Guest, your waitlist request for The Royal Countess has been promoted. The box office will confirm the table shortly.';
      assert.equal(invitation.subject,'A Zingara table may be available');
      assert.equal(invitation.message,[line,'','Book your evening: '+origin+'/book?venue=cape-town','',...age].join('\n'));
      assert.deepEqual(lines(invitation.html),[...brand,invitation.subject,line,'Book your evening',...age,security,...legal]);
    }
  }
});

test('review raw text, invitation CTA, and escaped staff reply match their own release headings and notices',()=>{
  const ref=submit('2099-03-01'),now=Date.parse('2099-03-02T19:30:00+02:00');
  actOnReview(owner,{action:'invite',ref},now);
  const {id}=guestInvitations(buyer.user,undefined,now).find(i=>i.ref===ref)!;
  const invite=body(ref,'post-show-review'),url=origin+'/communications/reviews/guest?invitation='+id;
  const paragraphs=['Dear Dawn Guest,','Thank you for joining us for The Royal Countess.',
    'We hope your evening with Zingara was filled with a little magic, a little mischief, and plenty to remember.',
    "We'd love to hear about your experience. Your feedback means a great deal to our team and helps us continue creating unforgettable evenings for our guests.",
    'Rate your Zingara experience:',url,'Thank you for being part of the Zingara experience. We hope to welcome you back again soon.',
    'The Zingara Team'];
  assert.equal(invite.subject,'Rate your Zingara experience');
  assert.equal(invite.message,paragraphs.join('\n\n'));
  assert.deepEqual(lines(invite.html),[...brand,invite.subject,...paragraphs.filter(p=>p!==url),'RATE YOUR EXPERIENCE',security,...legal]);
  assert.ok(invite.html.includes('href="'+url+'"'));
  actOnReview(buyer,{action:'submit',id,rating:3,foodRating:5,ambienceRating:4,valueRating:3,serviceRating:2,
    privacyRequested:true,contactRequested:true,reviewText:'The show was wonderful. Service was slow during dinner.'},now);
  actOnReview(owner,{action:'reply',id,revision:1,message:'Thank you <guest>.'},now);
  const reply=body(ref,'review-reply');
  assert.equal(reply.subject,'A reply from Zingara about your review');
  assert.equal(reply.message,'Hi Dawn,\n\nThank you <guest>.\n\nFictional Owner\nbookings@zingara.co.za');
  assert.deepEqual(lines(reply.html),[...brand,'A reply from Zingara','Hi Dawn,','Thank you <guest>.','Fictional Owner','bookings@zingara.co.za',security,...legal]);
  assert.doesNotMatch(reply.html,/<guest>/);
});

test('a saved recipient is always data, even when the name contains tokens used by other fields',()=>{
  const ref=submit('2099-03-04'),now=Date.parse('2099-03-05T19:30:00+02:00');
  const name='Dawn {{showName}} {{reviewUrl}} {{bookingRef}}';
  store.prepare("UPDATE bookings SET details=json_set(details,'$.customer.name',?) WHERE ref=?").run(name,ref);
  actOnReview(owner,{action:'invite',ref},now);
  const invite=body(ref,'post-show-review');
  assert.equal(invite.message.split('\n')[0],'Dear '+name+',');
  assert.equal(lines(invite.html)[3],'Dear '+name+',');
  assert.equal(invite.message.split('/communications/reviews/guest?invitation=').length,2);
  const draft={ref,venue:'cape-town',subject:'Hello {{customerName}}',message:'Dear {{customerName}}, your reference is {{bookingRef}}.'};
  const preview=compose(owner,{action:'preview',...draft});
  assert.ok('version' in preview);
  compose(owner,{action:'file',...draft,version:preview.version,request:randomUUID()});
  const custom=body(ref,'custom-message');
  const note='Dear '+name+', your reference is '+ref+'.';
  assert.equal(custom.subject,'Hello '+name);
  assert.equal(custom.message,preview.message);
  assert.equal(custom.message,[note,'',...age].join('\n'));
  assert.deepEqual(lines(custom.html),[...brand,custom.subject,note,...age,security,...legal]);
});

test('old labelled links and released bare URLs only activate for a complete local link with the matching topic',()=>{
  for(const [kind,label,route] of [['balance-link','Payment link','/book/balance?link='],
    ['post-show-review','RATE YOUR EXPERIENCE','/communications/reviews/guest?invitation=']]){
    const href=route+randomUUID(),url=origin+href;
    for(const line of [url,label+': '+url])assert.deepEqual(privateMessageLink(kind,line),{label,href,url});
    for(const line of ['javascript:'+url,url.replace('4270','4271'),url.replace('localhost','invalid.example'),url+'&x=1',
      url+'#redirect',url.slice(0,-1),url+' ',url+'\n',url+'"',url.replace(route,'/other?link=')])
      assert.equal(privateMessageLink(kind,line),undefined);
    assert.equal(privateMessageLink('review-reply',url),undefined);
    assert.throws(()=>format('guest@example.invalid','Title',[],{cta:{label,url:'https://example.invalid'+href}}),/Invalid message link/);
  }
});

test('internal COMP and staff sales have no public inbox, scheduled reminder or manual/automated review links',()=>{
  const now=Date.parse('2099-09-02T19:30:00+02:00');
  for(const topic of ['pre-show','post-show-review'])changeRule(owner,{topic,enabled:true,revision:0});
  const internal=[];
  for(const actor of ['internal-comp:fiction','internal-staff:fiction']){
    const before=submit('2099-09-03',{},actor),after=submit('2099-09-01',{},actor);
    internal.push(before,after);
    assert.throws(()=>renderGuestMessage(before,'pre-show'),/Order unavailable/);
    assert.throws(()=>compose(owner,{action:'preview',ref:before,venue:'cape-town',subject:'Update',message:'Hello'}),{status:404});
    assert.throws(()=>actOnReview(owner,{action:'invite',ref:after},now),{status:404});
  }
  submit('2099-09-03');
  submit('2099-09-01');
  const preview=schedulePreview(owner.user,now);
  assert.deepEqual([preview.count,preview.reviews],[1,1]);
  dispatch(now);
  for(const ref of internal){
    assert.equal(delivery(ref,'booking-confirmation').state,'suppressed');
    assert.equal(delivery(ref,'pre-show'),undefined);
    assert.equal(delivery(ref,'post-show-review'),undefined);
  }
});
