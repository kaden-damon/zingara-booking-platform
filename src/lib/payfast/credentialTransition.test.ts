import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { getPayFastCredentialTransition, isPreRotationAttempt, createItnRecoveryRequest, getRecoverableItnPayload } from "./credentialTransition";
import { getPayFastConfig } from "./config";

const cutoff=Date.parse("2026-12-21T20:00:00Z");
const env={PAYFAST_PASSPHRASE:"fixture-old",PAYFAST_CURRENT_PASSPHRASE:"fixture-new",PAYFAST_ROTATION_CUTOFF_AT:new Date(cutoff).toISOString(),PAYFAST_PREVIOUS_PASSPHRASE_EXPIRES_AT:new Date(cutoff+60000).toISOString()};
test("all outbound PayFast operations use the new current binding without copying the sealed old secret",()=>{
  assert.equal(getPayFastConfig({PAYFAST_PASSPHRASE:"fixture-old"}).passphrase,"fixture-old");
  assert.equal(getPayFastConfig(env).passphrase,"fixture-new");
  assert.equal(getPayFastConfig({...env,PAYFAST_CURRENT_PASSPHRASE:""}).passphrase,"");
  assert.equal(getPayFastCredentialTransition({...env,PAYFAST_CURRENT_PASSPHRASE:""},cutoff+1),null);
  assert.equal(getPayFastConfig({PAYFAST_CURRENT_PASSPHRASE:"fixture-new"}).passphrase,"fixture-new");
  const base={PAYFAST_PASSPHRASE:"fixture-old",PAYFAST_MERCHANT_ID:"fixture-merchant",PAYFAST_MERCHANT_KEY:"fixture-key",PAYFAST_RETURN_URL:"https://fixture.invalid/return",PAYFAST_CANCEL_URL:"https://fixture.invalid/cancel",PAYFAST_NOTIFY_URL:"https://fixture.invalid/itn"};
  assert.equal(getPayFastConfig(base).configured,true);
  assert.equal(getPayFastConfig({...base,PAYFAST_CURRENT_PASSPHRASE:""}).configured,false);
});
test("previous passphrase is opt-in and expires without defaulting to an unrestricted key",()=>{
  assert.equal(getPayFastCredentialTransition({},cutoff),null);
  assert.equal(getPayFastCredentialTransition(env,cutoff-1),null);
  assert.equal(getPayFastCredentialTransition(env,cutoff+60000),null);
  assert.ok(getPayFastCredentialTransition(env,cutoff+1));
  assert.equal(getPayFastCredentialTransition({...env,PAYFAST_PREVIOUS_PASSPHRASE_EXPIRES_AT:"invalid"},cutoff),null);
});
test("previous key requires exact pre-cutover identity and evidenced components",()=>{
  const attempt={id:"p",booking_id:"b",created_at:new Date(cutoff-1000).toISOString(),amount:550,provider_gross_amount:560,transaction_fee_amount:10,payment_status:"pending_payment",provider_transaction_id:null};
  assert.equal(isPreRotationAttempt(attempt,"b","p","provider",cutoff),true);
  assert.equal(isPreRotationAttempt(attempt,"other","p","provider",cutoff),false);
  assert.equal(isPreRotationAttempt({...attempt,created_at:new Date(cutoff+1).toISOString()},"b","p","provider",cutoff),false);
  assert.equal(isPreRotationAttempt({...attempt,provider_transaction_id:"different"},"b","p","provider",cutoff),false);
  assert.equal(isPreRotationAttempt({...attempt,transaction_fee_amount:11},"b","p","provider",cutoff),false);
  assert.equal(isPreRotationAttempt(attempt,"b","p",undefined,cutoff),false);
});
test("private recovery data cannot contain supplied credentials or ambiguous duplicate fields",()=>{
  assert.equal(getRecoverableItnPayload("merchant_key=not-retained"),null);
  assert.equal(getRecoverableItnPayload("token=not-retained"),null);
  assert.equal(getRecoverableItnPayload("m_payment_id=a&m_payment_id=b"),null);
  assert.equal(getRecoverableItnPayload("x="+ "x".repeat(65536)),null);
  assert.equal(getRecoverableItnPayload("m_payment_id=ZNG-FIXTURE&signature=test"),"m_payment_id=ZNG-FIXTURE&signature=test");
});
test("recovery binds to the original body hash and does not accept replacement financial input",async()=>{
  const raw="m_payment_id=ZNG-FIXTURE&signature=test";
  const receipt={receipt_hash:createHash("sha256").update(raw).digest("hex"),request_ip:"127.0.0.1",evidence:{recoveryPayload:raw}};
  assert.equal(await createItnRecoveryRequest(receipt).text(),raw);
  assert.throws(()=>createItnRecoveryRequest({...receipt,evidence:{recoveryPayload:raw+"&amount_gross=999"}}),/unavailable or changed/);
});
