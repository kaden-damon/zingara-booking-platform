import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { RGBLuminanceSource } from '@zxing/library';
import QRCode from 'qrcode';
import {decodeTicketImage} from '../lib/qr-reader';
import JSZip from 'jszip';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ageRestrictionPolicy } from '@/lib/ageRestrictionPolicy';
import { htmlToPlainText } from '@/lib/email/html';
import { paymentBrandAssets, royalDecrees } from '@/lib/royalDecrees';
import { defaultVenueSettings } from '@/lib/zingaraDemo';
import { processAdmission } from '../lib/admission';
import { attendanceFor, saveAttendance } from '../lib/attendance';
import {paymentRecord,recordEft} from '../lib/payments';
import { db } from '../lib/db';
import { changeRule, dispatch } from '../lib/communications';
import { guestInfo, ownOrder, placeGuest, renameTicket, reviewGuest, ticketPass } from '../lib/guest';
import { reminderDue, renderGuestMessage, savedNotices } from '../lib/guest-copy';
import { ticketDocument } from '../lib/guest-documents';
import { ticketDocumentRequest, type GuestDraft } from '../lib/guest-types';

import {blankCorporate} from '../lib/corporate-request';
process.env.Z2_MEMORY='1';
const store = db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
const config = structuredClone(defaultVenueSettings);
const venues = ['cape-town','johannesburg'] as const;
for (const venue of venues) Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));
const draft:GuestDraft = {
  kind:'booking',showId:1,venue:'cape-town',zone:'golden-circle',guests:2,first:'Mika',last:'Guest',
  email:'mika@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',
  requests:'',meals:{},consent:true,ageVersion:ageRestrictionPolicy.version,
};
let nextShow=0;
function create(patch:Partial<GuestDraft>={},fullOnly=false) {
  const input = {...draft,...patch,showId:++nextShow};
  store.prepare("INSERT INTO shows VALUES(?,?, '2099-02-05','18:00',?,0,?,'{}','{}')")
    .run(input.showId,input.venue,input.kind==='waitlist'?'sold_out':'active',
      JSON.stringify({enabled:true,paymentPolicy:fullOnly?'full-payment-only':'standard',zonePrices:{'golden-circle':1250}}));
  return placeGuest('self',input,randomUUID(),reviewGuest(input).version,true);
}

// Independent approval literals catch punctuation, spelling and case changes even if
// the shared helper, legal and email outputs are accidentally changed together.
const approved = {
  heading:'Payment and gratuity:',
  online:'A deposit of R550 per guest is required to secure your booking. The remaining ticket balance, plus additional drinks and a discretional gratuity on dinner and drinks, is payable on the night',
  upfront:'Should you wish to settle your booking in full upfront, please contact our Box Office directly.',
  contact:'Box Office: boxoffice@zingara.co.za · 021 891 0448',
  deposit:'Your deposit of R550 per person secures your booking, the balance of your ticket price plus additional drinks and gratuity on dinner and drinks is payable on the night.',
  full:'Your tickets are paid in full. Additional drinks and a discretional gratuity on dinner and drinks are payable on the night.',
  prepaid:'Your booking includes prepaid dinner gratuity, which is not payable again. Additional drinks and a discretional gratuity on drinks are payable on the night.',
  nye:'additional drinks plus a discretional gratuity on dinner and drinks is payable on the night',
};
const methods = ['booking-confirmation','payment-received','pre-show'] as const;
function outputs(email:ReturnType<typeof renderGuestMessage>) {
  assert.deepEqual(email.from,{name:'Zingara Bookings',address:'bookings@zingara.co.za'});
  assert.equal(email.to,draft.email);
  assert.doesNotMatch(email.html+email.message,/https:\/\/|\/api\/|\/admin|secret=|token=|invoice\/|receipt\//);
  for (const anchor of email.html.matchAll(/href="([^"]+)"/g)) assert.equal(new URL(anchor[1]).origin,'http://localhost:4270');
  const footer=Array.from(email.html.matchAll(/<a [^>]*href="http:\/\/localhost:4270\/book\?policy=([^"]+)"[^>]*>([^<]+)<\/a>/g),
    ([,slug,label])=>[slug,label.replaceAll('&amp;','&')]);
  const slugs=['terms-and-conditions','booking-terms','booking-and-cancellation-policy','privacy-policy'];
  assert.deepEqual(footer,slugs.map(slug=>[slug,royalDecrees.find(policy=>policy.slug===slug)?.title]));
  return [htmlToPlainText(email.html),email.message];
}
function exact(body:string,lines:string[]) {
  for (const line of lines) assert.equal(body.split('\n').filter(text=>text===line).length,1,line);
}

function assertTicketLinks(email:ReturnType<typeof renderGuestMessage>,order:{ref:string;showId:number},reminder:boolean) {
  const ticket='http://localhost:4270/book?ref='+order.ref;
  const actions=Array.from(email.html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g),
    ([,url,label])=>[label,url.replaceAll('&amp;','&')]).filter(([,url])=>url.startsWith(ticket));
  if (reminder) {
    const attendance=ticket+'&show='+order.showId+'&attendance=';
    assert.deepEqual(actions,[
      ['YES - ATTENDING',attendance+'confirmed'],['NO - NOT ATTENDING',attendance+'declined'],['OPEN DIGITAL TICKET',ticket],
    ]);
    exact(email.message,['YES - ATTENDING: '+attendance+'confirmed','NO - NOT ATTENDING: '+attendance+'declined','Digital ticket: '+ticket]);
  } else {
    assert.deepEqual(actions,[['OPEN LIVE TICKET',ticket]]);
    exact(email.message,['Open live ticket: '+ticket]);
  }
}

test('checkout, terms, age and both venue inclusions retain independent approved literals',()=>{
  const info=guestInfo();
  assert.deepEqual(info.notices,approved);
  assert.equal(info.policy.acknowledgement,'I acknowledge that no children under 13 will be admitted and guests aged 13–18 require parental guidance.');
  assert.equal(info.policy.policy,'No children under 13 will be admitted. Guests aged 13–18 require parental guidance.');
  assert.equal(royalDecrees.length,9);
  for(const slug of ['booking-terms','payment-terms']) {
    const section = royalDecrees.find(d=>d.slug===slug)!.sections.find(s=>s.heading===approved.heading);
    assert.deepEqual(section?.body,[approved.online,approved.upfront,approved.contact,"Both New Year's Eve shows require full payment.",approved.nye,
      'These payment arrangements apply to Standard bookings. Gratuity already included in your booking is not payable again. Corporate, complimentary and Buyout bookings, and separately agreed payment arrangements, retain their agreed terms.']);
  }
  for(const {src} of paymentBrandAssets) assert.deepEqual(readFileSync('public'+src),readFileSync('../public'+src));
  for(const venue of venues) {
    const cape = venue==='cape-town';
    const welcome = cape?'A welcome drink and canapés on arrival.':'A welcome drink on arrival.';
    const courses = cape?3:4;
    assert.equal(info.venues[venue].seatingInclusion,'Your ticket includes: '+welcome+' A decadent '+courses+'-course dinner and a 2½-hour performance experience.');
    assert.deepEqual(info.venues[venue].inclusions,[welcome,'A decadent '+courses+' course dinner.','2½-hour performance experience.']);
  }
});

test('confirmed orders, payment messages and reminders use saved states in HTML and plain text, with timing only in the detailed schedule',()=>{
  for(const venue of venues) {
    const order = create({venue});
    assert.equal(order.notice,approved.deposit);
    const welcome = venue==='cape-town'?'A welcome drink and canapés on arrival.':'A welcome drink on arrival.';
    for(const method of methods) {
      const rendered=renderGuestMessage(order.ref,method);
      assertTicketLinks(rendered,order,method==='pre-show');
      for(const output of outputs(rendered)) {
        exact(output,[approved.heading,approved.deposit,welcome,'2½-hour performance experience.']);
        assert(!output.includes(approved.full));
        assert(!output.includes(approved.online));
        assert(!output.includes(approved.prepaid));
        assert.match(output,/Show Starts(?: —|:) 19:30/);
        if(method==='booking-confirmation') {
          const introduction=output.split('\n').find(l=>l.startsWith('Dear Mika Guest,'))!;
          assert.match(introduction,/your Zingara reservation for 2 guests on .+ is confirmed\./);
          assert.doesNotMatch(introduction,/\d\d:\d\d/);
        }
        if(venue==='cape-town') {
          exact(output,['Canapés served: 17:30 to 18:30','A decadent 3 course dinner.']);
          assert(output.indexOf('Grounds Open')<output.indexOf('Canapés served'));
          assert(output.indexOf('Canapés served')<output.indexOf('Guest Seating'));
        } else {
          exact(output,['A decadent 4 course dinner.']);
          assert.doesNotMatch(output,/canapés/i);
        }
      }
    }
    const id=store.prepare('SELECT id FROM bookings WHERE ref=?').get(order.ref)!.id;
    const user={id:'owner',role:'owner',name:'Owner'} as const;
    const {receipt}=recordEft({user,check(){},checkFresh(){}},{confirmed:true,note:'Test bank receipt',ref:order.ref,version:paymentRecord(user,order.ref).version,
      amount:(order.balance/100).toFixed(2),received:'2026-01-05',bank:randomUUID(),request:randomUUID()});
    const reloaded = ownOrder('self',order.ref);
    assert.deepEqual([reloaded.notice,reloaded.payment,reloaded.fee,reloaded.balance],[approved.full,order.total,order.fee,0]);
    for(const method of methods) for(const output of outputs(renderGuestMessage(order.ref,method,receipt))) {
      exact(output,[approved.full]);
      assert(!output.includes(approved.deposit));
      if(method==='payment-received') assert(output.includes('We have recorded payment of R'+(order.balance/100).toLocaleString()+' for '+order.ref+'. Remaining balance: R0.'));
    }
    assert.throws(()=>renderGuestMessage(order.ref,'payment-received',-1),/Receipt unavailable/);
    store.prepare('UPDATE bookings SET gratuity=10000 WHERE id=?').run(id);
    assert.equal(ownOrder('self',order.ref).notice,approved.prepaid);
    for(const method of methods) for (const output of outputs(renderGuestMessage(order.ref,method))) {
      exact(output,[approved.prepaid]);
      assert(!output.includes(approved.full));
    }
    store.prepare("UPDATE bookings SET status='checked_in' WHERE id=?").run(id);
    for (const output of outputs(renderGuestMessage(order.ref,'payment-received',receipt))) exact(output,[approved.prepaid]);
    assert.throws(()=>renderGuestMessage(order.ref,'pre-show'),/unavailable/);
    assert.throws(()=>renderGuestMessage(order.ref,'booking-confirmation'),/unavailable/);
  }
});

test('unknown terms, unsettled gratuity, Corporate, COMP and contractual arrangements cannot inherit R550 or full-payment copy',()=>{
  const base={payment:'deposit_paid',source:'online',paid:110000,balance:140000,details:'{}',gratuity:0};
  assert.doesNotMatch(savedNotices(base,'2099-01-01').join(' '),/R550/);
  assert.deepEqual(savedNotices({...base,details:'{"gratuityCollectedAmount":100}',gratuity:50000},'2099-01-01'),
    ['Your outstanding ticket balance remains payable through your secure payment link or agreed payment arrangement.']);
  for (const change of [{payment:'comp_vip'},{source:'corporate-direct'},{details:'{"corporateRequestId":"contract"}'},{details:'{"corporatePaymentBasis":"invoice-paid"}'}]) {
    for (const line of savedNotices({...base,...change,balance:0},'2026-12-31')) assert(!Object.values(approved).includes(line));
  }
});

test('both NYE reminder variants keep the final corrected wording, including the venue-specific full stop, without shifting scheduling or adjacent dates',()=>{
  const schedule=['NYE OPENING TIMES','Grounds open at 6pm','Guests seated at 7pm','Show starts at 8pm','Countdown to midnight','Party ends at 2 am'];
  for (const venue of venues) {
    const cape=venue==='cape-town';
    const order=create({venue},true);
    const changeDate=(date:string)=>store.prepare('UPDATE shows SET date=? WHERE id=?').run(date,order.showId);
    changeDate('2026-12-31');
    assert.equal(reminderDue('2026-12-31',venue),Date.parse('2026-12-30T19:30:00+02:00'));
    assert(Number.isNaN(reminderDue('2026-02-31',venue)));
    const reminder=renderGuestMessage(order.ref,'pre-show');
    assertTicketLinks(reminder,order,true);
    assert.equal(reminder.subject,'Your Zingara experience is almost here ✨');
    for(const output of outputs(reminder)) {
      exact(output,['Dear Mika Guest,','The curtain is almost ready to rise — your Zingara experience is just around the corner.',...schedule,cape?'A welcome drink with fresh oysters and canapés on arrival. (canapés served between 6 and 7pm)':'A welcome drink with fresh oysters on arrival.',
        cape?'Sit-down three-course dinner and 2½-hour show':'Sit-down four-course dinner and 2½-hour show',
        'Countdown to midnight with bubbly served to see the New Year in'+(cape?'.':''),'DJs until 2am','PAYMENT AND GRATUITY',approved.nye]);
      assert.match(output,/Performance: 2026\/12\/31 at 20:00/);
      assert.doesNotMatch(output,/Grounds Open|A decadent|canapès|19:30|Christmas Magic/);
      if(!cape)assert.doesNotMatch(output,/canapés/i);
    }
    for (const output of outputs(renderGuestMessage(order.ref,'booking-confirmation'))) {
      exact(output,[approved.nye,approved.heading]);
      assert.doesNotMatch(output,/NYE OPENING TIMES|fresh oysters/);
    }
    for (const day of ['2026-12-03','2026-12-04','2026-12-23','2026-12-24','2026-12-30','2027-01-01','2027-12-31']) {
      changeDate(day);
      for(const output of outputs(renderGuestMessage(order.ref,'pre-show'))) {
        assert.doesNotMatch(output,/NYE OPENING TIMES|fresh oysters|Party ends/);
        if(day>='2026-12-04'&&day<='2026-12-23') {
          const hospital=cape?"The Red Cross Children's Hospital":"The Nelson Mandela Children's Hospital";
          exact(output,['A Little Christmas Magic',
            'Help us spread a little magic this festive season. We invite you to bring a Christmas gift for a child at '+hospital+' and place it under our Christmas tree. Please label your gift with the intended age group and whether it’s for a boy or girl.',
            "We'll be delivering the gifts on the 24th December. Together, let’s make Christmas a little brighter."]);
        } else assert(!output.includes('A Little Christmas Magic'));
      }
    }
  }
});

test('enquiry acknowledgements stay separate from financial bookings and escape stored contact content',()=>{
  const wait=create({kind:'waitlist',zone:''});
  const corporate=create({kind:'corporate',guests:21,corporate:blankCorporate('cape-town','2099-02-15'),company:'Example'});
  const acknowledgement=renderGuestMessage(wait.ref,'waitlist-acknowledgement');
  const performance=new Intl.DateTimeFormat('en-ZA',{dateStyle:'full',timeStyle:'short',timeZone:'Africa/Johannesburg'})
    .format(new Date('2099-02-05T18:00+02:00'));
  assert.equal(acknowledgement.subject,"You're on Zingara's Waitlist!");
  const lines=[
    "YOU'RE ON THE WAITLIST!",'A little Zingara magic might still be on the way…','',
    'Hello Mika Guest,','',
    "We've received your Waitlist enquiry. Our Box Office team will contact you if suitable seating becomes available.",'',
    'YOUR WAITLIST ENQUIRY','Performance: '+performance,'Venue: Cape Town','Number of guests: 2','',
    'WHAT HAPPENS NEXT?','',
    'Box Office will review your request and contact you using the details you provided if suitable seating becomes available.','',
    'The Zingara Team','','LEGAL NOTICE',
    'This email acknowledges receipt of an enquiry only. It does not constitute a confirmed booking, reservation or guarantee of availability. No seats have been reserved. A booking is confirmed only upon receipt of an official Zingara booking confirmation.','',
    'This is a transactional acknowledgement sent because a Waitlist enquiry was submitted to Zingara.',
  ];
  assert.equal(acknowledgement.message,lines.join('\n'));
  assert.ok(acknowledgement.html.includes("YOU&#39;RE ON THE WAITLIST!</h1>"));
  const htmlLines=['A LITTLE ZINGARA MAGIC MIGHT STILL BE ON THE WAY…',...lines.slice(2)];
  assert.ok(acknowledgement.html.includes(htmlLines.map(line=>line.replaceAll("'","&#39;")).join('<br>')));
  for (const output of outputs(acknowledgement)) {
    exact(output,["YOU'RE ON THE WAITLIST!",'This email acknowledges receipt of an enquiry only. It does not constitute a confirmed booking, reservation or guarantee of availability. No seats have been reserved. A booking is confirmed only upon receipt of an official Zingara booking confirmation.']);
    assert.doesNotMatch(output,/R550|SECRET GUEST LIST|Table:|Your tickets/);
  }
  for(const output of outputs(renderGuestMessage(corporate.ref,'corporate-acknowledgement'))) {
    assert.match(output,/your corporate booking enquiry for 21 guests/);
    assert.doesNotMatch(output,/R550|Your tickets/);
  }
  const staff=renderGuestMessage(corporate.ref,'corporate-staff');
  assert.equal(staff.subject,'New Cape Town Corporate enquiry · '+corporate.ref);
  assert.equal(staff.to,'Box Office · Cape Town');
  assert.ok(staff.message.startsWith('A new Corporate booking enquiry has been submitted.\n\nEnquiry reference: '+corporate.ref+
    '\nVenue: Cape Town\nContact: Mika Guest\nCompany: Example\nEmail: mika@example.invalid'));
  assert.doesNotMatch(staff.message,/R550|Your tickets|booking is confirmed|https?:/);
  assert.throws(()=>renderGuestMessage(wait.ref,'corporate-staff'));
  assert.throws(()=>renderGuestMessage(wait.ref,'booking-confirmation'));
  assert.throws(()=>renderGuestMessage(corporate.ref,'pre-show'));
  const paid=create();
  store.prepare("UPDATE bookings SET details=json_set(details,'$.customer.name',?) WHERE ref=?").run('<img src=x onerror=alert(1)>',paid.ref);
  const body=renderGuestMessage(paid.ref,'booking-confirmation');
  assert.throws(()=>renderGuestMessage(paid.ref,'corporate-staff'));
  assert(!body.html.includes('<img'));
  assert(body.html.includes('&lt;img'));
  store.prepare("UPDATE bookings SET archived=1 WHERE ref=?").run(paid.ref);
  assert.throws(()=>renderGuestMessage(paid.ref,'booking-confirmation'));
});

test('post-only attendance is owner-bound, requires a delivered show reminder, deduplicates retries and protects commercial state',()=>{
  const {ref,showId:show}=create();
  const read=()=>attendanceFor('self',ref,show);
  const input={ref,show,version:0,answer:'confirmed'};
  const ok=()=>{};
  assert.equal(read(),null);
  const access={user:{id:'owner',role:'owner' as const,name:'QA'},check:ok,checkFresh:ok};
  changeRule(access,{topic:'pre-show',enabled:true,revision:0});
  const when=reminderDue('2099-02-05','cape-town');
  dispatch(when-1);
  assert.equal(read(),null);
  dispatch(when);
  dispatch(when+1);
  assert.equal(store.prepare("SELECT count(*) AS n FROM message_deliveries WHERE ref=? AND state='delivered' AND topic='pre-show'").get(ref)?.n,1);
  const commercial=()=>['bookings','tickets','tables','receipts','guest_orders','outbox'].map(table=>store.prepare('SELECT * FROM '+table).all());
  const count=()=>Number(store.prepare("SELECT count(*) AS n FROM events WHERE target=? AND action LIKE 'attendance.%'").get(ref)?.n);
  const before=commercial();
  assert.equal(read()?.version,0);
  assert.equal(attendanceFor('other',ref,show),null);
  assert.equal(attendanceFor('self',ref,show+1),null);
  assert.equal(count(),0);
  assert.throws(()=>saveAttendance('other',input,ok),/unavailable/);
  assert.throws(()=>saveAttendance('self',{...input,answer:'cancelled'},ok),/Check/);
  let checks=0;
  assert.throws(()=>saveAttendance('self',input,()=>{if(++checks===2)throw Error('session revoked')}),/session revoked/);
  assert.equal(count(),0);
  assert.equal(saveAttendance('self',input,ok).version,1);
  assert.equal(saveAttendance('self',input,ok).version,1);
  assert.throws(()=>saveAttendance('self',{...input,answer:'declined'},ok),/response changed/);
  assert.equal(saveAttendance('self',{...input,answer:'declined',version:1},ok).version,2);
  assert.equal(count(),2);
  assert.equal(read()?.answer,'declined');
  assert.deepEqual(commercial(),before);
  store.prepare("UPDATE shows SET date='2020-01-01' WHERE id=?").run(show);
  assert.equal(read(),null);
  assert.throws(()=>saveAttendance('self',{...input,version:2},ok),/unavailable/);
  assert.equal(count(),2);
});

test('ticket contacts are optional, owner-scoped, revision guarded, private and separate from the financial purchaser',()=>{
  const {ref,tickets}=create({attending:'Alternate Guest'});
  const id=tickets[0].id;
  const contact={email:'  ALEX@example.invalid ',mobile:'+27 82 123 4567'};
  const details=()=>JSON.parse(String(store.prepare('SELECT details FROM bookings WHERE ref=?').get(ref)?.details));
  const commercial=()=>store.prepare('SELECT customer_id,total,paid,balance,payment,status FROM bookings WHERE ref=?').get(ref);
  const before=details();
  const financial=commercial();
  const save=(revision:number,name:string,fields?:{email?:unknown;mobile?:unknown},check?:()=>void)=>
    renameTicket('self',ref,id,revision,name,check,fields);
  assert.throws(()=>renameTicket('other',ref,id,1,'Alex Guest',undefined,contact),{status:409});
  assert.throws(()=>save(1,'Alex Guest',{email:'bad'}),/email address/);
  assert.throws(()=>save(1,'Alex Guest',{mobile:'123'}),/mobile/);
  assert.throws(()=>save(1,'Alex Guest',{email:123}),/contact/);
  let checks=0;
  assert.throws(()=>save(1,'Alex Guest',contact,()=>{if(++checks===2)throw Error('revoked')}),/revoked/);
  assert.deepEqual(details(),before);
  const change=save(1,'Alex Guest',contact);
  assert.deepEqual(change.tickets[0],{...tickets[0],name:'Alex Guest',email:'alex@example.invalid',mobile:'+27821234567',revision:2});
  assert.deepEqual(change.tickets[1],tickets[1]);
  assert.deepEqual(save(1,'Alex Guest',contact),change);
  assert.throws(()=>save(1,'Alex Guest',{email:'other@example.invalid'}),{status:409});
  assert.equal(details().attendingGuestName,'Alex Guest');
  assert.equal(save(2,'Alex Guest',{email:''}).tickets[0].mobile,'+27821234567');
  assert.equal(save(3,'Renewed Guest').tickets[0].mobile,'+27821234567');
  const saved=ownOrder('self',ref);
  assert.equal(saved.tickets[0].email,'');
  assert.equal(details().attendingGuestName,'Renewed Guest');
  assert.deepEqual(details().customer,before.customer);
  assert.deepEqual(commercial(),financial);
  const events=store.prepare("SELECT action,data FROM events WHERE target=? AND action LIKE 'ticket.%' ORDER BY id").all(ref);
  assert.deepEqual(events.map(e=>e.action),['ticket.name-edited','ticket.contact-edited','ticket.name-edited']);
  assert.doesNotMatch(JSON.stringify(events),/Alex|Renewed|example.invalid|27821234567/);
  store.prepare("UPDATE tickets SET status='checked_in' WHERE id=?").run(id);
  assert.throws(()=>save(4,'Unavailable',contact),{status:409});
});


test('only the booking actor can request a single current local ticket and reads never issue or admit',()=>{
  const order=create();
  const [first,second]=order.tickets;
  const read=(id:number)=>ticketPass('self',order.ref,id);
  const before=store.prepare('SELECT total_changes() AS n').get()?.n;
  const pass=read(first.id).code;
  assert.ok(pass && /^Z2-[\w-]{32}$/.test(pass));
  assert.ok(read(second.id).code && read(second.id).code!==pass);
  assert.ok(read(first.id).code===pass);
  assert.throws(()=>ticketPass('other',order.ref,first.id),{status:404});
  assert.throws(()=>ticketPass('self','INVALID',first.id),{status:404});
  assert.throws(()=>read(-1),{status:404});
  const publicData=[order,ownOrder('self',order.ref),renderGuestMessage(order.ref,'booking-confirmation'),
    store.prepare('SELECT * FROM events WHERE target=?').all(order.ref),store.prepare('SELECT * FROM outbox').all()];
  assert.ok(!JSON.stringify(publicData).includes(pass));
  assert.equal(store.prepare('SELECT total_changes() AS n').get()?.n,before);
  renameTicket('self',order.ref,first.id,first.revision,'Guest One');
  assert.ok(read(first.id).code===pass);
  const staff={user:{id:'staff',role:'owner' as const,name:'QA'},check(){},checkFresh(){}};
  const inspection=processAdmission(staff,{action:'inspect',entry:pass,show:order.showId});
  processAdmission(staff,{action:'admit',entry:pass,show:order.showId,version:inspection.record.version,selection:first.id,request:randomUUID()});
  assert.ok(!read(first.id).code && read(first.id).status==='checked_in');
  assert.ok(read(second.id).code);
  store.prepare("UPDATE bookings SET status='cancelled' WHERE ref=?").run(order.ref);
  assert.throws(()=>read(second.id),{status:404});
});

// Decode the QR from the final embedded JPEG, exercising the complete print path.
// Neither these images, document bytes nor their decoded values leave memory.
async function assertPrintedTicket(bytes:Buffer,expected:string|null) {
  assert.equal(bytes.subarray(0,8).toString(),'%PDF-1.4');
  const image=bytes.indexOf('4 0 obj');
  const start=bytes.indexOf('stream\n',image)+7;
  const end=bytes.indexOf('\nendstream',start);
  assert.ok(image>0 && start>image && end>start && expected);
  const jpeg=await loadImage(bytes.subarray(start,end));
  assert.equal(jpeg.width,1080);
  assert.equal(jpeg.height,2291);
  const size=340;
  const ctx=createCanvas(size,size).getContext('2d');
  ctx.drawImage(jpeg,370,1668,size,size,0,0,size,size);
  const rgba=ctx.getImageData(0,0,size,size).data;
  const grey=new Uint8ClampedArray(size*size);
  for(let i=0;i<grey.length;i++) grey[i]=rgba[i*4+1];
  const decoded=decodeTicketImage(new RGBLuminanceSource(grey,size,size));
  assert.ok(decoded.getText()===expected,'The printed QR must match the isolated ticket exactly.');
}

test('the staff reader handles cropped print patterns and rejects an empty image',async()=>{
  for(const n of [8,33]){
    // Deliberately unissued text exercising repeatable alignment detection failures.
    const sample='Z2-'+'FORTESTINGONLY'.padEnd(27,'A')+String(n).padStart(5,'0');
    const img=await loadImage(await QRCode.toBuffer(sample,{width:350,margin:2,errorCorrectionLevel:'M'}));
    const ctx=createCanvas(340,340).getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,340,340);ctx.drawImage(img,5,5,330,330);
    const grey=new Uint8ClampedArray(340*340);
    const rgba=ctx.getImageData(0,0,340,340).data;
    for(let i=0;i<grey.length;i++)grey[i]=rgba[i*4+1];
    assert.ok(decodeTicketImage(new RGBLuminanceSource(grey,340,340)).getText()===sample);
  }
  assert.throws(()=>decodeTicketImage(new RGBLuminanceSource(new Uint8ClampedArray(340*340),340,340)));
});

test('PDF and ZIP contain only current individual passes with stable numbering and private filenames',async()=>{
  const order=create();
  const ok=()=>{};
  const pdf=ticketDocumentRequest(order,order.tickets[1].id);
  const bulk=ticketDocumentRequest(order,null);
  const before=store.prepare('SELECT total_changes() AS n').get()?.n;
  const file=await ticketDocument('self',pdf,ok);
  assert.equal(file.headers.get('content-type'),'application/pdf');
  assert.equal(file.headers.get('content-disposition'),'attachment; filename="'+order.ref+'-02.pdf"');
  assert.equal(file.headers.get('cache-control'),'private, no-store');
  const pass=(index:number)=>ticketPass('self',order.ref,order.tickets[index].id).code;
  await assertPrintedTicket(Buffer.from(await file.arrayBuffer()),pass(1));
  const archive=await ticketDocument('self',bulk,ok);
  assert.equal(archive.headers.get('content-type'),'application/zip');
  assert.equal(archive.headers.get('content-disposition'),'attachment; filename="'+order.ref+'-All-Tickets.zip"');
  assert.equal(archive.headers.get('cache-control'),'private, no-store');
  const zip=await JSZip.loadAsync(await archive.arrayBuffer(),{checkCRC32:true});
  assert.deepEqual(Object.keys(zip.files),[order.ref+'-01.pdf',order.ref+'-02.pdf']);
  for (const [i,entry] of Object.values(zip.files).entries()) await assertPrintedTicket(await entry.async('nodebuffer'),pass(i));
  assert.equal(store.prepare('SELECT total_changes() AS n').get()?.n,before);
  const joburg=create({venue:'johannesburg'});
  const id=joburg.tickets[0].id;
  const second=await ticketDocument('self',ticketDocumentRequest(joburg,id),ok);
  await assertPrintedTicket(Buffer.from(await second.arrayBuffer()),ticketPass('self',joburg.ref,id).code);
});

test('document checks deny stale, forged, changed during render, revoked, used and financially unsupported tickets',async()=>{
  const order=create();
  const ok=()=>{};
  const first=order.tickets[0];
  const pdf=ticketDocumentRequest(order,first.id);
  const bulk=ticketDocumentRequest(order,null);
  await assert.rejects(ticketDocument('another',pdf,ok),{status:404});
  await assert.rejects(ticketDocument('self',{...pdf,show:order.showId+1},ok),{status:409});
  await assert.rejects(ticketDocument('self',{...pdf,id:-1,versions:[]},ok),{status:404});
  await assert.rejects(ticketDocument('self',{...bulk,versions:pdf.versions},ok),{status:409});
  let checks=0;
  await assert.rejects(ticketDocument('self',pdf,()=>{if(++checks===2)throw Error('revoked');}),/revoked/);
  const preparing=ticketDocument('self',bulk,ok);
  await assert.rejects(ticketDocument('self',pdf,ok),{status:429});
  const revised=renameTicket('self',order.ref,first.id,first.revision,'Updated Guest');
  await assert.rejects(preparing,{status:409});
  await assert.rejects(ticketDocument('self',pdf,ok),{status:409});
  const current=ticketDocumentRequest(revised,null);
  store.prepare("UPDATE receipts SET status='refunded' WHERE booking_id=(SELECT id FROM bookings WHERE ref=?)").run(order.ref);
  await assert.rejects(ticketDocument('self',current,ok),{status:409});
  assert.throws(()=>ticketPass('self',order.ref,first.id),{status:409});
  store.prepare("UPDATE receipts SET status='deposit_paid' WHERE booking_id=(SELECT id FROM bookings WHERE ref=?)").run(order.ref);
  store.prepare("UPDATE tickets SET status='checked_in' WHERE id=?").run(first.id);
  await assert.rejects(ticketDocument('self',current,ok),{status:409});
  await assert.rejects(ticketDocument('self',ticketDocumentRequest(revised,first.id),ok),{status:409});
});
