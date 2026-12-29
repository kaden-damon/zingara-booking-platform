// Local offline drill in a new, private directory. No credentials are written into a backup.
import { DatabaseSync, backup } from 'node:sqlite';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, renameSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

process.umask(0o077);
assert.equal(realpathSync('.state'),resolve('.state'));
assert.equal(process.env.Z2_QA,'1','Run the drill against the isolated QA copy only.');
const folder=mkdtempSync('.state/recovery-');
const file=folder+'/offline.sqlite';
const restored=folder+'/restored/database.sqlite';
mkdirSync(folder+'/restored');
const source=new DatabaseSync('.state/qa.sqlite',{readOnly:true});
const operational=['environment','shows','customers','bookings','tables','receipts','tickets',
  'outbox','events','feedback','preferences','floor_changes','floor_table_claims','floor_positions','guest_orders','guest_ticket_names',
  'booking_edits','floor_layouts','eft_evidence','eft_corrections','balance_links','balance_actions','balance_instalments','balance_guest_deposits','balance_transactions','invoice_drafts','reduction_reviews','reinstatements','subsequent_cancellations','checkout_reinstatements','corporate_packages','corporate_contracts','corporate_actions','booking_amendments','floor_seats','floor_shapes','floor_configurations','floor_contract_claims','floor_seat_notes','staff_operational_notices','message_deliveries','booking_feedback_templates','booking_feedback_invitations','booking_feedback_submissions','booking_feedback_actions','message_rules','admission_tickets','admissions','checkout_holds','checkout_decisions',
  'imported_admission_evidence','scam_reports','scam_evidence','scam_activity','scam_alert_simulations','customer_companies','customer_profiles','customer_links','customer_actions','booking_customer_changes','staff_acceptances','cancellations','cancellation_reviews','floor_operational_units',
  'booking_failures','booking_recoveries','review_notice_runs','quote_versions','quote_actions','quote_acceptance_evidence','quote_notifications','maintenance_revisions','maintenance_enquiries','promo_codes','promo_redemptions','training_records','training_acknowledgements','training_progress','issue_changes','issue_media','issue_evidence','issue_notices','staff_notice_routes','staff_notice_copies','message_templates','manual_message_templates','staff_subscriptions','booking_digest_settings','booking_digests','booking_digest_copies','reconciliation_files','reconciliation_rows','reconciliation_reviews','performance_phrases','customer_pauses','enquiry_cases','enquiry_actions','enquiry_reminders','review_preferences','review_invitations','guest_reviews','review_replies'];
const authentication=['auth_accounts','auth_sessions','auth_challenges','auth_limits','auth_recovery',
  'auth_passkeys','auth_passkey_requests','verification_grants','staff_grants','management_limits','scam_limits',
  'verification_challenges','verification_sessions','verification_limits','booking_edit_locks'];
function health(store,clean){
  assert.equal(store.prepare('SELECT id FROM environment').get().id,'zingara-2-local');
  assert.equal(store.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.equal(store.prepare('PRAGMA foreign_key_check').all().length,0);
  const known=store.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r=>r.name);
  // Preserve only empty schemas for optional identity bindings and QA traffic.
  const excluded=['show_edit_locks','staff_profile_bindings','staff_reply_bindings','website_events','website_sources','website_starts'].filter(name=>known.includes(name));
  assert.deepEqual(known.sort(),[...operational,...authentication,...excluded].sort(),'Review new tables before backing up');
  if(clean)for(const name of excluded)assert.equal(store.prepare('SELECT count(*) n FROM '+name).get().n,0);
  if(clean)for(const name of authentication)assert.equal(store.prepare('SELECT count(*) n FROM '+name).get().n,0);
  const data={};
  for(const table of operational){
    const hash=createHash('sha256');
    for(const row of store.prepare('SELECT * FROM '+table+' ORDER BY rowid').iterate()){
      // Avoid expanding each byte into an object key for private attachments.
      for(const [key,value] of Object.entries(row))if(value instanceof Uint8Array)
        row[key]={length:value.byteLength,sha256:createHash('sha256').update(value).digest('hex')};
      hash.update(JSON.stringify(row)+'\n');
    }
    data[table]=hash.digest('hex');
  }
  data.totals=store.prepare('SELECT sum(total),sum(paid),sum(balance),(SELECT sum(amount) FROM receipts),(SELECT sum(fee) FROM receipts) FROM bookings').get();
  return JSON.stringify(data);
}
source.exec('BEGIN');
const before=health(source,false);
const start=performance.now();
// Only copy allowlisted business records into an empty schema. Omit all identity data
// before writing any row. Stage in the same private directory so memory need
// does not grow with total issue evidence. Publish only a checked, closed copy.
const partial=folder+'/offline.partial';
const scratch=new DatabaseSync(partial);
scratch.exec('PRAGMA foreign_keys=ON; PRAGMA cache_size=-16384; PRAGMA temp_store=MEMORY; BEGIN; PRAGMA defer_foreign_keys=ON;');
const schema=source.prepare("SELECT type,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
for(const item of schema)if(item.type==='table'||item.type==='index')scratch.exec(item.sql);
for(const table of operational){
  const placeholders=source.prepare('SELECT * FROM '+table).columns().map(()=>'?').join(',');
  const insert=scratch.prepare('INSERT INTO '+table+' VALUES ('+placeholders+')');
  for(const row of source.prepare('SELECT * FROM '+table+' ORDER BY rowid').iterate())insert.run(...Object.values(row));
}
source.exec('ROLLBACK');
source.close();
for(const item of schema)if(item.type!=='table'&&item.type!=='index')scratch.exec(item.sql);
scratch.exec('COMMIT');
assert.equal(health(scratch,true)===before,true);
scratch.close();
chmodSync(partial,0o600);
renameSync(partial,file);
const copied=performance.now();
const saved=new DatabaseSync(file,{readOnly:true});
assert.equal(health(saved,true)===before,true);
await backup(saved,restored);
saved.close();
chmodSync(restored,0o600);
const result=new DatabaseSync(restored,{readOnly:true});
assert.equal(health(result,true)===before,true);
result.close();
console.log({database:'QA',backupMs:Math.round(copied-start),restoreAndCheckMs:Math.round(performance.now()-copied),
  peakProcessMiB:Math.round(process.resourceUsage().maxRSS/1024),
  integrity:true,foreignKeys:true,operationalTables:operational.length,layoutAndTotals:true,emptyAuthTables:authentication.length});
