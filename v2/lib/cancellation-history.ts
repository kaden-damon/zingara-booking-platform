import {db} from './db';

// Original cancellations and their notes are immutable and have a booking
// primary key. Additional lifecycle entries never overwrite the first one.
export function installCycles(){
  db().exec(`CREATE TABLE IF NOT EXISTS reinstatements(
      id INTEGER PRIMARY KEY,booking_id INTEGER NOT NULL REFERENCES cancellations,
      event INTEGER NOT NULL UNIQUE REFERENCES events,actor TEXT NOT NULL,request TEXT NOT NULL UNIQUE,
      fingerprint TEXT NOT NULL,cancellation TEXT NOT NULL UNIQUE,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS restored_booking ON reinstatements(booking_id,id);
    CREATE TABLE IF NOT EXISTS subsequent_cancellations(
      id INTEGER PRIMARY KEY,booking_id INTEGER NOT NULL REFERENCES cancellations,
      reinstatement INTEGER NOT NULL UNIQUE REFERENCES reinstatements,actor TEXT NOT NULL,origin TEXT NOT NULL,
      reason TEXT NOT NULL,request TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL,
      policy TEXT NOT NULL CHECK(json_valid(policy)),created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS cancelled_again ON subsequent_cancellations(booking_id,id);
    CREATE TRIGGER IF NOT EXISTS restore_fixed BEFORE UPDATE ON reinstatements BEGIN SELECT RAISE(ABORT,'Immutable reinstatement'); END;
    CREATE TRIGGER IF NOT EXISTS restore_keep BEFORE DELETE ON reinstatements BEGIN SELECT RAISE(ABORT,'Reinstatement retained'); END;
    CREATE TRIGGER IF NOT EXISTS next_cancel_fixed BEFORE UPDATE ON subsequent_cancellations BEGIN SELECT RAISE(ABORT,'Immutable cancellation'); END;
    CREATE TRIGGER IF NOT EXISTS next_cancel_keep BEFORE DELETE ON subsequent_cancellations BEGIN SELECT RAISE(ABORT,'Cancellation retained'); END;`);
}
export function lastCancellation(){
  if(!db().prepare("SELECT 1 FROM sqlite_schema WHERE name='subsequent_cancellations'").get())return 'cancellations';
  const fields='booking_id,actor,origin,reason,request,fingerprint,policy,created';
  return `(SELECT ${fields} FROM cancellations p WHERE NOT EXISTS
    (SELECT 1 FROM subsequent_cancellations n WHERE n.booking_id=p.booking_id)
    UNION ALL SELECT ${fields} FROM subsequent_cancellations n WHERE n.id=
      (SELECT max(id) FROM subsequent_cancellations newest WHERE newest.booking_id=n.booking_id))`;
}
