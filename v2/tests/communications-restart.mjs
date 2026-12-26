import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ledger} from '../lib/guest.ts';
import {dispatchScheduled,installCommunications} from '../lib/communications.ts';

assert.equal(process.env.Z2_MEMORY,'1');
const db=ledger();
assert.equal(db.prepare('PRAGMA database_list').get()?.file,'');
installCommunications();
const {rows,now}=JSON.parse(readFileSync(0,'utf8'));
for(const [index,table] of ['environment','shows','customers','bookings','guest_orders','outbox','message_rules','message_deliveries','events','review_preferences'].entries()){
  const width=db.prepare('PRAGMA table_info('+table+')').all().length;
  const add=db.prepare('INSERT INTO '+table+' VALUES('+Array(width).fill('?').join(',')+')');
  for(const values of rows[index])add.run(...values);
}
assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
process.stdout.write(JSON.stringify([dispatchScheduled(now).delivered,dispatchScheduled(now).delivered]));
