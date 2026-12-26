import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtempDisposableSync,readFileSync,mkdirSync,chmodSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {defaultVenueSettings} from '@/lib/zingaraDemo';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {db} from '../lib/db';
import {changePromotion,promotionsDesk} from '../lib/promotions-settings';
import {verifyTicketBooking} from '../lib/admission';
import type {GuestDraft} from '../lib/guest-types';

// Same private, per-test SQLite isolation as admission-disk.test.ts. Both
// processes must have a valid quote before either enters the write lock.
test('two independent customer processes compete for the final paid or zero-value redemption',async()=>{
  const original=process.cwd();
  const tmp=mkdtempDisposableSync(join(tmpdir(),'z2-promotions-'));
  const schema=readFileSync('lib/schema.sql','utf8');
  const children:ReturnType<typeof spawn>[]=[];
  try{
    process.chdir(tmp.path);
    process.env.Z2_MEMORY='0';
    process.env.Z2_QA='1';
    mkdirSync('.state',{mode:0o700});
    const file='.state/qa.sqlite';
    const seed=new DatabaseSync(file);
    const config=structuredClone(defaultVenueSettings);
    Object.assign(config.operationalSettings.publicBookings['cape-town'],{enabled:true,opensAt:null});
    seed.exec(schema);
    seed.prepare("INSERT INTO environment VALUES('zingara-2-local','test',?)").run(JSON.stringify(config));
    seed.exec(`INSERT INTO shows VALUES(1,'cape-town','2099-05-14','19:30','active',0,'{}','{}','{}'),
      (2,'cape-town','2099-05-15','19:30','active',0,'{}','{}','{}')`);
    seed.close();chmodSync(file,0o600);
    const owner={user:{id:'owner',name:'Owner',role:'owner' as const},check(){},checkFresh(){}};
    for(const [showId,discountValue] of [[1,10],[2,100]]){
      const code='QA-CONTENTION-'+showId;
      const promo=changePromotion(owner,{action:'create',name:'Fictional concurrency test',code,showId,location:'cape-town',
        usageLimit:1,discountType:'percentage',discountValue,validFrom:'',validUntil:''});
      changePromotion(owner,{action:'activate',...promo});
      const attempts=[1,2].map(n=>{
        const draft:GuestDraft={kind:'booking',venue:'cape-town',showId,zone:'golden-circle',guests:2,promoCode:code,
          first:'Guest',last:'Test',email:'buyer'+n+'@example.invalid',phone:'+2782000123'+n,ageVersion:ageRestrictionPolicy.version,
          company:'',callback:false,attending:'',requests:'',meals:{},consent:true};
        const child=spawn(process.execPath,['--import','tsx','--input-type=module','-e',`
          import {placeGuest,reviewGuest} from './lib/guest.ts';
          import {randomUUID} from 'node:crypto';
          process.chdir(process.argv[1]);
          const draft=JSON.parse(process.argv[2]),quote=reviewGuest(draft);
          process.stdout.write('ready');
          process.stdin.once('data',()=>{
            try{
              const order=placeGuest('guest-'+process.argv[3],draft,randomUUID(),quote.version,true);
              process.exitCode=order.tickets.length===2?0:4;
            }catch(error){process.exitCode=error.status===409&&error.message.includes('Promo code')?2:3}
          });
        `,tmp.path,JSON.stringify(draft),String(n)],{cwd:original,stdio:['pipe','pipe','ignore'],
          env:{PATH:process.env.PATH,NODE_ENV:'test',Z2_QA:'1',Z2_MEMORY:'0'}});
        children.push(child);
        const done=once(child,'exit').then(([status])=>status);
        const ready=Promise.race([once(child.stdout,'data').then(([data])=>String(data)),done.then(()=>'closed')]);
        return {child,ready,done};
      });
      assert.deepEqual(await Promise.all(attempts.map(a=>a.ready)),['ready','ready']);
      for(const {child} of attempts)child.stdin.end('go');
      assert.deepEqual((await Promise.all(attempts.map(a=>a.done))).sort(),[0,2]);
      const saved=promotionsDesk(owner.user).promotions.find(p=>p.id===promo.id)!;
      assert.deepEqual([saved.status,saved.reserved,saved.redemptionCount],['Usage Exhausted',0,1]);
      const records=db().prepare(`SELECT b.id,b.ref,b.total,b.discount,b.paid FROM bookings b WHERE b.show_id=?`).all(showId);
      assert.equal(records.length,1);
      const row=records[0];
      assert.equal(row.discount,saved.totalDiscountGiven);
      assert.equal(row.total===0,discountValue===100);
      verifyTicketBooking(String(row.ref),showId);
      const receipts=db().prepare('SELECT amount FROM receipts WHERE booking_id=?').all(row.id);
      assert.deepEqual(receipts.map(r=>r.amount),[row.paid]);
      assert.equal(db().prepare('SELECT count(*) n FROM checkout_decisions WHERE booking_id=?').get(row.id)?.n,discountValue===100?0:1);
      assert.equal(db().prepare('SELECT count(*) n FROM customers').get()?.n,showId);
      assert.equal(db().prepare('SELECT count(*) n FROM guest_orders').get()?.n,showId);
    }
    db().close();
    const reopened=new DatabaseSync(file,{readOnly:true});
    assert.equal(reopened.prepare("SELECT count(*) n FROM promo_redemptions WHERE state='confirmed'").get()?.n,2);
    assert.deepEqual(reopened.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(reopened.prepare('PRAGMA integrity_check').get()?.integrity_check,'ok');
    reopened.close();
  }finally{
    for(const child of children)if(child.exitCode===null)child.kill();
    process.chdir(original);tmp.remove();
  }
});
