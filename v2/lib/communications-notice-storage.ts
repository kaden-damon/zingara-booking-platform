import {createHash} from 'node:crypto';
import type {Actor} from './common';
import {db} from './db';

// A replaced account or a restored assignment must not inherit a previous
// recipient's preferences, activity or management copies.
export function noticeIdentity(user:Actor){
  const actor=db().prepare("SELECT 1 FROM sqlite_schema WHERE name='auth_accounts' AND type='table'").get()&&
    db().prepare(`SELECT version,salt FROM auth_accounts
      WHERE id=? AND role=? AND enabled=1 AND factor IS NOT NULL`).get(user.id,user.role);
  if(!actor)return;
  const boundary=Number(db().prepare(`SELECT coalesce(max(id),0) id FROM events WHERE target=?
    AND action IN ('staff.assigned','staff.revoked','auth.reset','auth.provision')`).get(user.id)?.id);
  const identity=createHash('sha256').update(JSON.stringify([user.id,actor.version,actor.salt,boundary])).digest('hex');
  return {identity,boundary,version:Number(actor.version)};
}

// Provisioning is independent of the staff editor. Never use a display name,
// a client parameter or the SMTP login as a verified staff address.
export function verifiedReplyTo(user:Actor){
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='staff_reply_bindings'").get())return;
  const current=noticeIdentity(user);
  if(!current)return;
  const row=db().prepare('SELECT address FROM staff_reply_bindings WHERE actor=? AND identity=? AND active=1')
    .get(user.id,current.identity);
  if(!row)return;
  const address=String(row.address);
  if(address.length<=254&&/^[a-zA-Z0-9.+_-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(address))return address;
}

export function installOperationalNotices(){
  db().exec(`CREATE TABLE IF NOT EXISTS staff_operational_notices(
    topic TEXT NOT NULL,venue TEXT NOT NULL,event TEXT NOT NULL,audience TEXT NOT NULL CHECK(json_valid(audience)),
    subject TEXT NOT NULL,detail TEXT NOT NULL,link TEXT NOT NULL,processed INTEGER NOT NULL,PRIMARY KEY(topic,venue,event)
  );
  CREATE INDEX IF NOT EXISTS operational_notice_history ON staff_operational_notices(venue,topic,processed DESC);
  CREATE INDEX IF NOT EXISTS attendance_notifications ON events(target,id)
    WHERE action IN ('attendance.confirmed','attendance.declined');
  CREATE INDEX IF NOT EXISTS assignment_alerts ON events(target,id) WHERE action='floor.assignment-control';
  CREATE INDEX IF NOT EXISTS operational_configuration ON events(action,target,id)
    WHERE action IN ('notification.corporate-schedule','notification.invoice-schedule');
  CREATE TRIGGER IF NOT EXISTS operational_keep BEFORE DELETE ON staff_operational_notices
    BEGIN SELECT RAISE(ABORT,'Retain operational notice'); END;
  CREATE TRIGGER IF NOT EXISTS operational_fixed BEFORE UPDATE ON staff_operational_notices
    BEGIN SELECT RAISE(ABORT,'Immutable notice'); END;`);
}
