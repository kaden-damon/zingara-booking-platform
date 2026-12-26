import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';

// Simulates pre-existing history like scripts/pg-reinstatement.mjs. Never
// modify the seed, remove safeguards, run an expiry job or create an API
// capable of manufacturing a release. Only isolated fictional test records.
export function historicalAgreement(store,seed,options={}){
  const file=store.prepare('PRAGMA database_list').get().file;
  assert.equal(process.env.Z2_MEMORY,'1');
  assert.equal(file,'');
  const original=store.prepare(`SELECT b.*,k.origin,a.state FROM corporate_contracts k JOIN bookings b ON b.id=k.booking
    JOIN corporate_actions a ON a.booking=b.id AND a.revision=1 AND a.action='create'
    WHERE b.source='corporate-direct' AND b.imported=0 AND b.ref=? AND k.enquiry IS NULL`).get(seed);
  assert.ok(original);
  const details=JSON.parse(original.details);
  assert.equal(details.bookingOrigin,'corporate');
  assert.match(details.customer.email,/@example\.invalid$/i);
  const state=JSON.parse(original.state);
  assert.ok(!state.buyout&&!state.distribution&&!state.released);
  const ref='ZNG-'+randomUUID().slice(0,6).toUpperCase();
  const contract=randomUUID();
  const expiredAt='2026-09-29T10:00:00.000Z';
  const origin={...JSON.parse(original.origin),ref,contract,corporatePaymentExpiredAt:expiredAt,followup:null};
  const proof=createHash('sha256').update(JSON.stringify([origin,1,state])).digest('hex');
  const event=store.prepare('INSERT INTO events(actor,action,target,data) VALUES(?,?,?,?)');
  store.exec('BEGIN IMMEDIATE');
  try{
    const id=Number(store.prepare(`INSERT INTO bookings
      (ref,show_id,customer_id,source,guests,status,payment,zone,entitlements,total,paid,balance,subtotal,gratuity,discount,addons,details,created)
      SELECT ?,show_id,customer_id,source,guests,'cancelled','pending_payment',zone,entitlements,total,0,total,subtotal,gratuity,
      discount,addons,?,'2026-09-22 10:00:00' FROM bookings WHERE id=?`)
      .run(ref,JSON.stringify({...details,corporateContract:contract,termsAcceptedAt:'2026-09-22T10:00:00.000Z'}),original.id).lastInsertRowid);
    store.prepare('INSERT INTO corporate_contracts VALUES(?,?,NULL,?)').run(id,contract,JSON.stringify(origin));
    store.prepare(`INSERT INTO corporate_actions(request,fingerprint,actor,action,venue,booking,revision,state,proof)
      VALUES(?,?,'history','history',?,?,1,?,?)`).run(randomUUID(),proof,origin.venue,id,original.state,proof);
    event.run('history','booking.corporate-history',ref,JSON.stringify({proof}));
    if(options.audit!==false)event.run('SYSTEM','corporate.payment_deadline.expired',ref,JSON.stringify({
      booking:id,proof,expiredAt,outcome:options.outcome??'success',
    }));
    store.exec('COMMIT');
    return {id,ref,proof,expiredAt};
  }catch(error){
    if(store.isTransaction)store.exec('ROLLBACK');
    throw error;
  }
}
