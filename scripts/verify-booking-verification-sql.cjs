/* eslint-disable @typescript-eslint/no-require-imports -- Isolated PostgreSQL fixture verification. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { PGlite } = require(process.env.PGLITE_MODULE || "@electric-sql/pglite");
async function run() {
  const db = new PGlite(); let checks = 0;
  const kaden = "e8598359-54a0-4e1f-a635-1ec8ae02cb78", fatima = "3ac09b59-fc3f-4c6d-9bb3-8dd47a077188", other = randomUUID();
  const ownerUser = randomUUID(), staffUser = randomUUID(), otherUser = randomUUID();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table bookings(id uuid primary key); create table staff_profiles(id uuid primary key,user_id uuid,active boolean);
      create table platform_owner_bindings(staff_profile_id uuid,auth_user_id uuid,authority text);
      create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
    await db.exec(`create table management_email_notification_routes(notification_key text primary key,enabled boolean,to_staff_profile_ids uuid[],cc_staff_profile_ids uuid[],constraint management_email_notification_routes_key_check check(notification_key in ('attendance-confirmations','corporate-enquiry','new-review-alert','invoice-request-reminders','secret-guest-list','new-waitlist-enquiry','daily-waitlist-reminder')));`);
    await db.query("insert into staff_profiles values($1,$2,true),($3,$4,true),($5,$6,true)", [kaden,ownerUser,fatima,staffUser,other,otherUser]);
    await db.query("insert into platform_owner_bindings values($1,$2,'platform-owner')", [kaden,ownerUser]);
    await db.exec(fs.readFileSync("supabase/migrations/20261225080000_booking_verification_and_scam_reports.sql", "utf8"));
    const query = async (sql, values=[]) => (await db.query(sql, values)).rows;
    const equals = (actual, expected) => { assert.deepEqual(actual, expected); checks++; };
    const rejects = async (sql, values, pattern) => { await assert.rejects(db.query(sql, values), pattern); checks++; };
    equals((await query("select count(*)::int n from scam_case_access"))[0].n, 2);
    equals((await query("select public_enabled,retention_approved,notification_templates_approved from verification_module_settings"))[0], { public_enabled: false,retention_approved:false,notification_templates_approved:false });
    equals((await query("select count(*)::int n from booking_verification_preview_records"))[0].n, 24);
    equals((await query("select count(*)::int n from bookings"))[0].n, 0);
    for (const table of ["booking_verification_challenges","booking_verification_sessions","scam_reports","scam_case_access","scam_report_activity","scam_report_evidence","verification_module_settings","booking_verification_preview_records","verification_module_activity"]) {
      equals((await query("select relrowsecurity from pg_class where oid=$1::regclass", [table]))[0].relrowsecurity, true);
      for (const role of ["anon","authenticated"]) for (const privilege of ["SELECT","INSERT","UPDATE","DELETE"])
        equals((await query("select has_table_privilege($1,$2,$3) allowed", [role,table,privilege]))[0].allowed, false);
    }
    for (const table of ["scam_report_activity","verification_module_activity"]) for (const privilege of ["UPDATE","DELETE"])
      equals((await query("select has_table_privilege('service_role',$1,$2) allowed", [table,privilege]))[0].allowed,false);
    const funcs = await query("select oid::regprocedure::text name from pg_proc where pronamespace='public'::regnamespace and proname in ('consume_booking_verification_code','cleanup_booking_verification_security','submit_scam_report','reserve_scam_evidence','configure_verification_module','search_scam_reports','update_scam_report_atomic')");
    for (const fn of funcs) for (const role of ["anon","authenticated"])
      equals((await query("select has_function_privilege($1,$2,'EXECUTE') allowed", [role,fn.name]))[0].allowed,false);
    const previewId = (await query("select id from booking_verification_preview_records limit 1"))[0].id;
    const challenge = randomUUID();
    await query("insert into booking_verification_challenges(id,preview_booking_id,reviewer_id,contact_hash,code_hash) values($1,$2,$3,'contact','correct')", [challenge,previewId,kaden]);
    for (let i=0;i<7;i++) equals((await query("select consume_booking_verification_code($1,'wrong','contact',$2) ok", [challenge,randomUUID()]))[0].ok,false);
    equals((await query("select consume_booking_verification_code($1,'correct','changed-contact',$2) ok", [challenge,randomUUID()]))[0].ok,false);
    equals((await query("select consume_booking_verification_code($1,'correct','contact',$2) ok", [challenge,randomUUID()]))[0].ok,false);
    const fresh = randomUUID();
    await query("insert into booking_verification_challenges(id,preview_booking_id,reviewer_id,contact_hash,code_hash) values($1,$2,$3,'contact','correct')", [fresh,previewId,kaden]);
    const race = await Promise.all([1,2].map(() => query("select consume_booking_verification_code($1,'correct','contact',$2) ok", [fresh,randomUUID()])));
    equals(race.flat().filter(r=>r.ok).length,1);
    equals((await query("select count(*)::int n from booking_verification_sessions"))[0].n,1);
    const expired = randomUUID();
    await query("insert into booking_verification_challenges(id,preview_booking_id,reviewer_id,contact_hash,code_hash,expires_at) values($1,$2,$3,'contact','correct',now()-interval '1 second')", [expired,previewId,kaden]);
    equals((await query("select consume_booking_verification_code($1,'correct','contact',$2) ok", [expired,randomUUID()]))[0].ok,false);
    const input = { contactEmail:"fictional@example.invalid",contactName:"Avery Example",description:"A simulated report only",website:"https://example.invalid",websiteHost:"example.invalid",reportedPhone:"",phoneKey:"",reportedEmail:"",amountPaid:"100.12",paymentMethod:"Fictional EFT" };
    const key=randomUUID(); const submitValues=[key,"fingerprint","token","preview",kaden,JSON.stringify(input)];
    const submit = "select submit_scam_report($1,$2,$3,$4,$5,$6::jsonb) r";
    const first = (await query(submit,submitValues))[0].r;
    assert.match(first.reference, /^SCAM-\d{6}$/); checks++;
    equals((await query(submit,submitValues))[0].r,first);
    equals((await query("select count(*)::int n from scam_report_activity where action='report-submitted'"))[0].n,1);
    await rejects(submit,[key,"changed","token","preview",kaden,JSON.stringify(input)],/SUBMISSION_CHANGED/);
    await rejects(submit,[randomUUID(),"fingerprint","token","preview",other,JSON.stringify(input)],/FRAUD_CASE_ACCESS_REQUIRED/);
    const live = (await query(submit,[randomUUID(),"fingerprint","token","live",null,JSON.stringify(input)]))[0].r;
    const search = "select search_scam_reports($1,$2,$3,$4,$5,$6) r";
    equals((await query(search,[kaden,ownerUser,"preview","","",1]))[0].r.total,1);
    equals((await query(search,[fatima,staffUser,"live","","",1]))[0].r.total,1);
    equals((await query(search,[kaden,ownerUser,"preview","%' OR TRUE --","",1]))[0].r.total,0);
    await rejects(search,[other,otherUser,"preview","","",1],/FRAUD_CASE_ACCESS_REQUIRED/);
    await rejects(search,[kaden,otherUser,"preview","","",1],/FRAUD_CASE_ACCESS_REQUIRED/);
    const update = "select update_scam_report_atomic($1,$2,$3,$4,$5,$6,$7) r";
    await rejects(update,[first.id,other,otherUser,1,"closed","",true],/FRAUD_CASE_ACCESS_REQUIRED/);
    const updated = (await query(update,[first.id,kaden,ownerUser,1,"closed","Fictional review complete",true]))[0].r;
    equals(updated.status,"closed"); equals(updated.legal_hold,true); assert.ok(updated.closed_at); checks++;
    await rejects(update,[first.id,fatima,staffUser,1,"new","stale",false],/STALE_CASE_REVISION/);
    await rejects(update,[first.id,kaden,ownerUser,2,"invalid","",false],/check constraint/);
    const reopened = (await query(update,[first.id,kaden,ownerUser,2,"reviewing","Reopened",true]))[0].r;
    equals(reopened.closed_at,null); equals(reopened.legal_hold,true);
    const reserve = "select reserve_scam_evidence($1,$2,$3,$4,$5,$6,$7) r";
    await rejects(reserve,[first.id,"wrong",randomUUID(),"a.png","image/png",100,"a".repeat(64)],/UPLOAD_EXPIRED/);
    const evidence = (await query(reserve,[first.id,"token",randomUUID(),"a.png","image/png",100,"a".repeat(64)]))[0].r;
    equals((await query(reserve,[first.id,"token",randomUUID(),"a.png","image/png",100,"a".repeat(64)]))[0].r.id,evidence.id);
    for (const hash of ["b","c","d","e"]) await query(reserve,[first.id,"token",randomUUID(),"a.png","image/png",100,hash.repeat(64)]);
    await rejects(reserve,[first.id,"token",randomUUID(),"a.png","image/png",100,"f".repeat(64)],/EVIDENCE_LIMIT/);
    const configure="select configure_verification_module($1,$2,$3,$4,$5)";
    await rejects(configure,[fatima,staffUser,false,other,true],/OWNER_REQUIRED/);
    await rejects(configure,[kaden,ownerUser,false,kaden,false],/OWNER_ACCESS_PROTECTED/);
    await query(configure,[kaden,ownerUser,false,fatima,false]);await rejects(search,[fatima,staffUser,"preview","","",1],/FRAUD_CASE_ACCESS_REQUIRED/);
    await query(configure,[kaden,ownerUser,false,fatima,true]);
    await query(configure,[kaden,ownerUser,false,other,true]); equals((await query(search,[other,otherUser,"preview","","",1]))[0].r.total,1);
    await query(configure,[kaden,ownerUser,false,other,false]); await rejects(search,[other,otherUser,"preview","","",1],/FRAUD_CASE_ACCESS_REQUIRED/);
    equals((await query("select count(*)::int n from bookings"))[0].n,0);
    assert.notEqual(first.id, live.id); checks++;
    await db.exec("alter sequence scam_reports_report_number_seq restart with 1000000");
    const million = (await query(submit,[randomUUID(),"million","token","preview",kaden,JSON.stringify(input)]))[0].r;
    equals(million.reference, "SCAM-1000000");
    await db.exec(fs.readFileSync("supabase/migrations/20261225100000_scam_register_review_and_preview_access.sql", "utf8"));
    equals((await query("select status,reviewed_at,reviewed_by from scam_reports where id=$1",[first.id]))[0],{status:"reviewing",reviewed_at:null,reviewed_by:null});
    equals((await query("select relrowsecurity from pg_class where oid='verification_preview_access'::regclass"))[0].relrowsecurity,true);
    for(const role of ["anon","authenticated"]) for(const privilege of ["SELECT","INSERT","UPDATE","DELETE"])
      equals((await query("select has_table_privilege($1,'verification_preview_access',$2) allowed",[role,privilege]))[0].allowed,false);
    for(const signature of ["scam_dataset_access(uuid,uuid,text)","verification_staff_access(uuid,uuid)","configure_verification_preview_access(uuid,uuid,uuid,boolean)","review_scam_report_atomic(uuid,uuid,uuid,integer,text,boolean,boolean)"])
      for(const role of ["anon","authenticated"]) equals((await query("select has_function_privilege($1,$2,'EXECUTE') allowed",[role,signature]))[0].allowed,false);
    const previewAccess="select configure_verification_preview_access($1,$2,$3,$4)";
    const rights="select verification_staff_access($1,$2) r";
    await rejects(previewAccess,[fatima,staffUser,other,true],/OWNER_REQUIRED/);
    await rejects(previewAccess,[kaden,ownerUser,kaden,false],/OWNER_ACCESS_PROTECTED/);
    await query(previewAccess,[kaden,ownerUser,other,true]);
    equals((await query(rights,[other,otherUser]))[0].r,{canPreview:true,canManageLive:false});
    equals((await query(rights,[other,ownerUser]))[0].r,{canPreview:false,canManageLive:false});
    equals((await query(search,[other,otherUser,"preview","","",1]))[0].r.total,2);
    await rejects(search,[other,otherUser,"live","","",1],/FRAUD_CASE_ACCESS_REQUIRED/);
    const review="select review_scam_report_atomic($1,$2,$3,$4,$5,$6,$7) r";
    await rejects(review,[live.id,other,otherUser,1,"not authorised",true,true],/FRAUD_CASE_ACCESS_REQUIRED/);
    await rejects(update,[live.id,other,otherUser,1,"closed","not authorised",true],/FRAUD_CASE_ACCESS_REQUIRED/);
    await query(review,[million.id,other,otherUser,1,"Reviewed fictional report",true,true]);
    const reviewed=(await query("select status,reviewed_at,reviewed_by,closed_at,revision,legal_hold from scam_reports where id=$1",[million.id]))[0];
    equals(reviewed.status,"new"); equals(reviewed.reviewed_by,other); assert.ok(reviewed.reviewed_at && reviewed.closed_at);checks++;
    equals((await query(search,[other,otherUser,"preview","SCAM-1000000","new",1]))[0].r.total,0);
    equals((await query(search,[other,otherUser,"preview","SCAM-1000000","reviewed",1]))[0].r.total,1);
    await query(review,[million.id,other,otherUser,2,"Later note",false,false]);
    equals((await query("select reviewed_at,closed_at from scam_reports where id=$1",[million.id]))[0],{reviewed_at:reviewed.reviewed_at,closed_at:reviewed.closed_at});
    equals((await query("select count(*)::int n from scam_report_activity where report_id=$1 and action='report-reviewed'",[million.id]))[0].n,1);
    await rejects(review,[million.id,other,otherUser,2,"stale",true,true],/STALE_CASE_REVISION/);
    const closed=(await query(update,[first.id,kaden,ownerUser,3,"closed","Historic close",true]))[0].r;
    await query(review,[first.id,other,otherUser,4,"Legacy note",true,true]);
    equals((await query("select status,closed_at,reviewed_at from scam_reports where id=$1",[first.id]))[0],{status:"closed",closed_at:new Date(closed.closed_at),reviewed_at:null});
    await query(previewAccess,[kaden,ownerUser,other,false]);
    await rejects(search,[other,otherUser,"preview","","",1],/FRAUD_CASE_ACCESS_REQUIRED/);
    await query(configure,[kaden,ownerUser,false,other,true]);
    equals((await query(rights,[other,otherUser]))[0].r,{canPreview:false,canManageLive:true});
    await rejects(submit,[randomUUID(),"preview-denied","token","preview",other,JSON.stringify(input)],/FRAUD_CASE_ACCESS_REQUIRED/);
    await query(configure,[kaden,ownerUser,false,other,false]);
    // Pagination and combined filters cover the entire cohort, not a loaded page.
    for(let n=0;n<23;n++) await query(submit,[randomUUID(),"page-"+n,"token","preview",kaden,JSON.stringify({...input,contactName:"Page "+n,description:"Paging cohort"})]);
    for(const [page,length]of [[1,10],[2,10],[3,3]]) {
      const list=(await query(search,[kaden,ownerUser,"preview","Paging cohort","new",page]))[0].r;
      equals(list.total,23);equals(list.rows.length,length);equals(list.pageSize,10);
    }
    equals((await query(search,[kaden,ownerUser,"preview","Paging cohort","reviewed",1]))[0].r.total,0);
    equals((await query("select count(*)::int n from bookings"))[0].n,0);
    console.log(`PASS: ${checks} PostgreSQL constraints, grants, access, replay, concurrency, idempotency and dataset checks.`);
  } finally { await db.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
