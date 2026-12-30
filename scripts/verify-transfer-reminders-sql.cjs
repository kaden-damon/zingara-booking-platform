/* eslint-disable @typescript-eslint/no-require-imports -- Isolated PostgreSQL and service fixtures, no SMTP or hosted client. */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const { PGlite } = require(process.env.PGLITE_MODULE || "@electric-sql/pglite");
require("./register-zingara-tests.cjs");
const { getOrCreateAttendanceLinks, resolveAttendanceContext } = require("../src/lib/attendance/attendanceServer.ts");
const { hashAttendanceToken } = require("../src/lib/attendance/attendanceTokens.ts");
const { findDuplicateSentCommunication } = require("../src/lib/email/communicationIdempotency.ts");

async function verify() {
  const db = new PGlite();
  const query = async (sql, args = []) => (await db.query(sql, args)).rows;
  const migration = name => readFileSync(`supabase/migrations/${name}.sql`, "utf8");
  const [booking, customer, old, current] = Array.from({ length: 4 }, () => randomUUID());
  const previous = "P".repeat(43);
  process.env.SUPABASE_SERVICE_ROLE_KEY = randomUUID();
  const tokenHash = hashAttendanceToken(previous);
  try {
    await db.exec(`
      create role service_role; create role anon; create role authenticated;
      create table shows(id uuid primary key, date text, time text, venue text, name text);
      create table customers(id uuid primary key, first_name text);
      create table bookings(id uuid primary key, booking_reference text, customer_id uuid, guest_count int,
        show_id uuid references shows, amount_paid numeric);
      create table communications(booking_id uuid, customer_id uuid, show_id uuid, type text, channel text, status text);
      create table audit_events(action text, actor_name text, actor_role text, after_values jsonb,
        before_values jsonb, changed_fields text[], entity_id text, entity_reference text, entity_type text,
        outcome text, source_area text);
      ${migration("20261026120000_phase_52_1_pre_show_reminders").split("update public.workflow_configurations")[0]}
      commit;
      ${migration("20261105193000_pre_show_attendance_confirmations")}`);
    await query("insert into shows values ($1,'2099-12-06','17:00','johannesburg','A'), ($2,'2099-12-31','17:00','johannesburg','B')", [old, current]);
    await query("insert into customers values ($1,'Fictional')", [customer]);
    await query("insert into bookings values ($1,'ZNG-FIXTURE',$2,8,$3,100,'confirmed',now(),1)", [booking, customer, current]);
    const claim = (id, state) => query("insert into communications values ($1,$2,$3,'show_reminder','email',$4)", [booking, customer, id, state]);
    await claim(old, "sent");
    await assert.rejects(claim(current, "sending"), { code: "23505" });
    await query("insert into booking_attendance_links(booking_id,token_hash,token_envelope,expires_at) values ($1,$2,'{}',now()+interval '1 day')", [booking, tokenHash]);
    await db.exec(migration("20261230103000_performance_scoped_pre_show_reminders"));
    const [original] = await query("select show_id,response_version from booking_attendance_links");
    assert.deepEqual(original, { show_id: old, response_version: 1 });
    const [privileges] = await query(`select has_function_privilege('anon','record_booking_attendance_response(text,text)','execute') guest,
      has_function_privilege('authenticated','record_booking_attendance_response(text,text)','execute') staff,
      has_function_privilege('service_role','record_booking_attendance_response(text,text)','execute') service`);
    assert.deepEqual(privileges, { guest: false, staff: false, service: true });

    // Restrict this adapter to the service reads and link write under test.
    const client = { from(table) {
      assert.ok(["bookings","customers","shows","communications","booking_attendance_links"].includes(table));
      const args = [], clauses = [];
      const read = () => query(`select * from ${table} where ${clauses.join(" and ")}`, args);
      const chain = {
        select: () => chain, order: () => chain, limit: () => chain,
        eq(key, value) { clauses.push(`${key}=$${args.push(value)}`); return chain; },
        in(key, value) { clauses.push(`${key}=any($${args.push(value)}::text[])`); return chain; },
        async single() { return { data: (await read())[0] }; },
        maybeSingle: () => chain.single(),
        then(resolve, reject) { return read().then(data => resolve({ data }), reject); },
        async upsert(v, options) {
          assert.equal(table, "booking_attendance_links");
          assert.equal(options.onConflict, "booking_id,show_id");
          await query(`insert into booking_attendance_links(booking_id,show_id,expires_at,token_envelope,token_hash)
            values ($1,$2,$3,$4,$5) on conflict (booking_id,show_id) do update set token_hash=excluded.token_hash`,
            [v.booking_id, v.show_id, v.expires_at, v.token_envelope, v.token_hash]);
          return {};
        },
      };
      return chain;
    }};
    const payload = { booking_id: booking, customer_id: customer, type: "show_reminder", channel: "email" };
    const duplicate = show_id => findDuplicateSentCommunication(client, { ...payload, show_id });
    assert.equal(await duplicate(current), null);
    assert.ok(await duplicate(old));
    await claim(current, "failed");
    const race = await Promise.allSettled([claim(current,"sending"), claim(current,"sending")]);
    assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(race.find(r => r.status === "rejected").reason.code, "23505");
    await query("update communications set status='sent' where status='sending'");
    for (const status of ["sending", "sent", "suppressed"]) await assert.rejects(claim(current, status), { code: "23505" });
    assert.ok(await duplicate(current));
    const answer = (hash, response) => query("select changed,response_version from record_booking_attendance_response($1,$2)", [hash, response]);
    assert.equal(await resolveAttendanceContext(client, previous), null);
    await assert.rejects(answer(tokenHash,"confirmed"), /ATTENDANCE_LINK_UNAVAILABLE/);
    const show = { id: current, date: "2099-12-31", time: "17:00" };
    await assert.rejects(getOrCreateAttendanceLinks(client, booking, { ...show, id: old }), /moved/);
    const links = await getOrCreateAttendanceLinks(client, booking, show);
    assert.deepEqual(await getOrCreateAttendanceLinks(client, booking, show), links);
    const token = new URL(links.confirmedUrl).pathname.split("/").pop();
    const hash = hashAttendanceToken(token);
    assert.notEqual(hash, tokenHash);
    assert.equal((await resolveAttendanceContext(client, token)).attendanceResponse, null);
    const answers = await Promise.all([answer(hash,"confirmed"), answer(hash,"confirmed")]);
    assert.equal(answers.filter(([r]) => r.changed).length, 1);
    assert.equal((await resolveAttendanceContext(client, token)).attendanceResponse, "confirmed");
    assert.deepEqual(await answer(hash, "declined"), [{ changed: true, response_version: 3 }]);
    await query("update bookings set show_id=$1", [old]);
    await assert.rejects(answer(hash,"confirmed"), /ATTENDANCE_LINK_UNAVAILABLE/);
    await assert.rejects(claim(old, "sending"), { code: "23505" });
    assert.deepEqual(await query("select count(*)::int n from audit_events where after_values->>'show_id'=$1", [current]), [{ n: 2 }]);
    assert.deepEqual(await query("select amount_paid::int paid,guest_count from bookings"), [{ paid: 100, guest_count: 8 }]);
    console.log("PASS: legacy block, scoped claims/retry, transfer back, link isolation, repeated Yes, decline, audit, grants and financial invariance.");
  } finally { await db.close(); }
}
verify().catch(error => { console.error(error.message); process.exitCode = 1; });
