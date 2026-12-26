import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {ageRestrictionPolicy} from '@/lib/ageRestrictionPolicy';
import {db} from '../lib/db';
import {placeGuest,reviewGuest} from '../lib/guest';
import type {GuestDraft} from '../lib/guest-types';

assert.equal(process.env.Z2_QA,'1');
assert.ok(existsSync('.state/isolated-qa'));
assert.ok(!existsSync('.state/preview.sqlite'));
const store=db();
assert.equal(store.prepare('PRAGMA database_list').get()?.file,resolve('.state/qa.sqlite'));
// Only this new fictional show is advanced to a completed performance.
const showId=Number(store.prepare("INSERT INTO shows(venue,date,time,status,buyout,pricing,controls,allocation) VALUES('cape-town','2099-05-12','18:00','active',0,?,'{}','{}')")
  .run(JSON.stringify({enabled:true,paymentPolicy:'standard',zonePrices:{'golden-circle':1250}})).lastInsertRowid);
const draft:GuestDraft={kind:'booking',showId,venue:'cape-town',guests:2,zone:'golden-circle',first:'Lake',last:'Guest',
  email:'review@example.invalid',phone:'+27 82 123 4567',company:'',requests:'',attending:'',callback:false,meals:{},consent:true,
  ageVersion:ageRestrictionPolicy.version};
const {ref}=placeGuest('owner',draft,randomUUID(),reviewGuest(draft).version,true);
assert.equal(store.prepare("UPDATE shows SET date='2025-03-12' WHERE id=?").run(showId).changes,1);
process.stdout.write(ref);
