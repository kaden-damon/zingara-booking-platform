import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {htmlToPlainText} from '@/lib/email/html';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {CancellationTerms,CheckoutPayment,Evening,PaymentTerms} from '../app/book/disclosures';
import {db} from '../lib/db';
import {installAuth} from '../lib/auth-store';
import type {Access} from '../lib/access';
import type {GuestDraft} from '../lib/guest-types';
import {guestInfo,ownOrder,placeGuest,reviewGuest} from '../lib/guest';
import {renderGuestMessage} from '../lib/guest-copy';
import {changeBookingLock} from '../lib/booking-locks';
import {amendGuests,type AmendmentPreview} from '../lib/amend';
import {actOnLink,linkPanel} from '../lib/balance-links';

process.env.Z2_MEMORY='1';
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,'');
installAuth(store);
const owner:Access={user:{name:'Fictional Owner',role:'owner',id:'owner'},check(){},checkFresh(){}};
const buyer:Access={...owner,user:{name:'Fictional Guest',role:'reviewer',id:'guest'}};
for(const {user} of [owner,buyer])
  store.prepare("INSERT INTO auth_accounts(id,name,role,salt,verifier,factor) VALUES(?,?,?,'test','unused','paired')").run(user.id,user.name,user.role);
const venues=['cape-town','johannesburg'] as const;
const config=structuredClone(defaultVenueSettings);
for(const venue of venues)Object.assign(config.operationalSettings.publicBookings[venue],{enabled:true,opensAt:null});
store.prepare("INSERT INTO environment VALUES('zingara-2-local','local',?)").run(JSON.stringify(config));

// Independent final literals from 16 December and release 4e676c08. Verify the
// rendered surfaces, including one party whose payments change in four steps.
const heading='Payment and gratuity:';
const request=[
  'A deposit of R550 per guest is required to secure your booking. The remaining ticket balance, plus additional drinks and a discretional gratuity on dinner and drinks, is payable on the night',
  'Should you wish to settle your booking in full upfront, please contact our Box Office directly.',
  'Box Office: boxoffice@zingara.co.za · 021 891 0448',
];
const deposited='Your deposit of R550 per person secures your booking, the balance of your ticket price plus additional drinks and gratuity on dinner and drinks is payable on the night.';
const settled='Your tickets are paid in full. Additional drinks and a discretional gratuity on dinner and drinks are payable on the night.';
const nye='additional drinks plus a discretional gratuity on dinner and drinks is payable on the night';
const className='terms';
function section(markup:string){
  return Array.from(markup.matchAll(/<(strong|summary|p|a)\b[^>]*>(.*?)<\/\1>/g),m=>htmlToPlainText(m[2]));
}

test('rendered checkout uses exact public and full-payment disclosures and unabridged cancellation terms',()=>{
  const signed=guestInfo().notices;
  const checkout=(fullOnly:boolean)=>section(renderToStaticMarkup(createElement(CheckoutPayment,{signed,fullOnly,className})));
  assert.deepEqual(checkout(false),[heading,...request]);
  assert.deepEqual(checkout(true),[heading,'Full payment is required for this performance.',nye]);
  const cancellation=renderToStaticMarkup(createElement(CancellationTerms,{className,link:'policy'}));
  assert.deepEqual(section(cancellation),[
    'Cancellation & guest reductions',
    'Standard: 5 days before the show. Late reductions forfeit R550 per cancelled guest. Corporate: 7 days; late cancellations or reductions forfeit cancelled tickets and their prepaid gratuity. Remaining guests’ gratuity stays allocated.',
    'Forfeited amounts cannot become refunds or bar credit. Eligible refunds follow the authorised process. Buyouts and signed agreements retain their separate terms.',
    'Read the cancellation policy',
  ]);
  assert.match(cancellation,/href="\/book\?policy=booking-and-cancellation-policy"/);
});

for(const [index,venue] of venues.entries())test(venue+' booking, transfer, payment, reminder and link copy follows saved amendment deposits exactly',()=>{
  const showId=index+1;
  store.prepare("INSERT INTO shows VALUES(?,?,'2099-02-20','19:30','active',0,?,'{}','{}')")
    .run(showId,venue,JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{'golden-circle':1250}}));
  const draft:GuestDraft={kind:'booking',venue,showId,zone:'golden-circle',guests:2,first:'Fictional',last:'Guest',
    email:'guest@example.invalid',phone:'+27 82 123 4567',company:'',callback:false,attending:'',requests:'',
    meals:{},consent:true,ageVersion:ageRestrictionPolicy.version};
  const {ref}=placeGuest(buyer.user.id,draft,randomUUID(),reviewGuest(draft).version,true);
  const cape=venue==='cape-town';
  const welcome=cape?'A welcome drink and canapés on arrival.':'A welcome drink on arrival.';
  const serving='Canapés served: 17:30 to 18:30';
  const guest=()=>ownOrder(buyer.user.id,ref);
  const {schedule,inclusions}=guest();
  assert.deepEqual(section(renderToStaticMarkup(createElement(Evening,{schedule,inclusions}))),[
    welcome,cape?'A decadent 3 course dinner.':'A decadent 4 course dinner.','2½-hour performance experience.',
    'Grounds Open · 17:00',...(cape?[serving]:[]),'Guest Seating · 18:30','Show Starts · 19:30',
  ]);
  function notices(expected:string[]){
    const order=guest();
    assert.equal(order.notice,expected.join('\n'));
    const markup=renderToStaticMarkup(createElement(PaymentTerms,{heading:order.paymentHeading,lines:order.notice.split('\n'),className}));
    assert.deepEqual(section(markup),[heading,...expected]);
    const last=store.prepare('SELECT max(r.id) id FROM receipts r JOIN bookings b ON r.booking_id=b.id WHERE b.ref=?').get(ref)!;
    for(const kind of ['booking-confirmation','booking-transfer','payment-received','pre-show'] as const){
      const body=renderGuestMessage(ref,kind,kind==='payment-received'?Number(last.id):undefined);
      for(const version of [body.message,htmlToPlainText(body.html)]){
        exact(version,expected);
        const lines=version.split('\n');
        assert.equal(lines.filter(l=>l===heading).length,1);
        assert.equal(lines.filter(l=>l===welcome).length,1);
        assert.equal(lines.filter(l=>l===serving).length,cape?1:0);
        if(!cape)assert.doesNotMatch(version,/canapés/i);
      }
    }
  }
  function exact(version:string,expected:string[]){
    const phrases=[...request,deposited,settled,nye];
    assert.deepEqual(version.split('\n').filter(l=>phrases.some(p=>l.includes(p))),expected);
  }
  function pay(action:'create-deposit'|'create',amount:string,expected:string[]){
    const {revision}=linkPanel(owner.user,ref)!;
    const {id}=actOnLink(owner,{action,ref,request:randomUUID(),revision});
    const message=renderGuestMessage(ref,'balance-link',undefined,id);
    assert.equal(message.subject,'Secure payment link for '+ref);
    for(const version of [message.message,htmlToPlainText(message.html)]){
      exact(version,expected);
      const lines=version.split('\n');
      for(const line of ['Dear Fictional Guest,','Your secure Zingara payment link for booking '+ref+' is ready:',
        'Amount due: R'+amount+'.','Payment is processed through the secure PayFast checkout.'])
        assert.equal(lines.filter(l=>l===line).length,1,line);
    }
    actOnLink(buyer,{ref,id,action:'pay',request:randomUUID()});
    assert.throws(()=>renderGuestMessage(ref,'balance-link',undefined,id),/Payment link unavailable/);
  }
  notices([deposited]);
  const editor=randomUUID();
  const lockId=changeBookingLock(owner,{ref,action:'acquire',editor}).lock!.id;
  const change={ref,editor,lockId,previous:2,guests:3};
  const {revision}=amendGuests(owner,{...change,action:'preview'}) as AmendmentPreview;
  amendGuests(owner,{...change,action:'save',reason:'Fictional guest list change',revision,request:randomUUID()});
  assert.equal(guest().amendment?.depositDue,55000);
  notices(request);
  pay('create-deposit','550.00',request);
  notices([deposited]);
  pay('create','2100.00',[deposited]);
  notices([settled]);
});
