// Read the original anonymous projection only. No references, dates, identities,
// free text or row-level amounts may be printed. Never open the preview ledger.
import assert from 'node:assert/strict';
import {readFileSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {require as ts} from 'tsx/cjs/api';

assert.equal(process.env.Z2_QA,'1');
const file=resolve('.state/fixture.sqlite');
assert.equal(realpathSync(file),file);
const db=new DatabaseSync(file,{readOnly:true});
db.exec('PRAGMA query_only=ON; BEGIN');
const one=sql=>({...db.prepare(sql).get()});
try{
  const size=one(`select count(*) bookings,sum(imported) imported,
    (select count(*) from receipts) receipts,(select count(*) from tickets) tickets,
    (select count(*) from shows) shows,(select count(*) from tables) units from bookings`);
  assert.deepEqual(size,{bookings:11597,imported:11597,receipts:15227,tickets:35956,shows:305,units:40840});
  // Count exceptions independently. A fee is never paid principal. Absence of
  // successful rows is distinct from a successful row with a zero amount.
  const money=one(`with payment as (
      select booking_id,sum(amount) posted from receipts
        where status in ('fully_paid','deposit_paid') group by booking_id
    ), ledger as (
      select b.*,posted,paid+balance<>total difference,paid-coalesce(posted,0) gap,
        status='confirmed' and payment in ('fully_paid','deposit_paid') settled
      from bookings b left join payment on b.id=payment.booking_id
    )
    select sum(difference) balances,sum(difference and status='cancelled') cancelled,
      sum(difference and status='confirmed' and payment='comp_vip') comp,
      sum(difference and settled) active,sum(case when settled then paid+balance-total else 0 end) netCents,
      sum(subtotal+gratuity-discount<>total) components,sum(settled and gap<>0) receipts,
      sum(settled and gap>0) higherRecorded,sum(settled and gap<0) higherPosted,
      sum(settled and gap<>0 and posted is null) absent,
      sum(settled and gap<>0 and posted=0) zero,
      sum(settled and gap<>0 and posted>0) unequal from ledger`);
  assert.deepEqual(money,{balances:25,cancelled:22,comp:1,active:2,netCents:208,components:3,receipts:456,
    higherRecorded:450,higherPosted:6,absent:428,zero:1,unequal:27});
  const {physicalTableDefinitions:catalogue,getPhysicalTableDefinition:lookup}=ts('../../src/lib/physicalTables.ts',import.meta.url);
  const migration=readFileSync('../supabase/migrations/20261028120000_phase_54_1_authoritative_seating_configuration.sql','utf8');
  const rows=migration.split('with master_tables(table_code, zone_id, maximum_guests, sort_order) as (')[1]
    .split('insert into public.physical_seating_layout_tables')[0].replaceAll('::text','');
  const master=[...rows.matchAll(/\('(\d+)', '([a-z-]+)', (\d+), \d+\)/g)];
  assert.equal(master.length,74);
  assert.equal(new Set(master.map(m=>m[1])).size,catalogue.length);
  const zones={};
  for(const [,code,zone,max] of master){
    const def=lookup(zone,code);
    assert.equal(def?.maximumCapacity,Number(max));
    assert.equal(def.defaultCapacity,Number(max));
    const bucket=zones[zone]??={tables:0,seats:0};
    bucket.tables++;bucket.seats+=Number(max);
  }
  assert.deepEqual(zones,{'golden-circle':{tables:23,seats:120},'middle-ring':{tables:24,seats:125},
    'royal-booths':{tables:23,seats:138},'royal-balcony':{tables:4,seats:32}});
  const plans=one(`with layouts as (
      select show_id,sum(zone='golden-circle' and code in ('400','401','402','403','404','405')) lower,
        max(zone='golden-circle' and code='400') g,max(zone='golden-circle' and code='406') last,
        max(zone='middle-ring' and code='400') m from tables where physical group by show_id
    ) select count(*) physicalShows,sum(g and m) collision,sum(g and lower=6 and not last) alternate,
      sum(g and last) mixed,sum(m and last) original,sum(m and not last) incomplete from layouts`);
  assert.deepEqual(plans,{physicalShows:286,collision:0,alternate:103,mixed:12,original:167,incomplete:4});
  const stock=one(`select sum(physical and zone='golden-circle' and code='400' and booking_id is not null) gc400Held,
    sum(physical and zone='middle-ring' and code='400' and booking_id is not null) mr400Held,
    sum(code like 'Unmapped %') masked,sum(code like 'Unmapped %' and booking_id is not null) maskedHeld,
    sum(physical and code like 'Unmapped %') maskedPhysical from tables`);
  assert.deepEqual(stock,{gc400Held:44,mr400Held:45,masked:334,maskedHeld:280,maskedPhysical:0});
  const outside=db.prepare('select zone,code from tables where physical').all().filter(t=>!lookup(t.zone,t.code));
  assert.equal(outside.length,2117);
  assert.ok(outside.every(t=>t.zone==='golden-circle'?['400','610','611'].includes(t.code):
    t.zone==='middle-ring'&&['212','213','311','312','313'].includes(t.code)));
  assert.equal(one('select total_changes() writes').writes,0);
  console.log(JSON.stringify({size,money,zones,plans,stock,nonMaster:outside.length,writes:0}));
}finally{
  db.exec('ROLLBACK');
  db.close();
}
