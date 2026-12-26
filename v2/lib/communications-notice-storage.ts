import {db} from './db';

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
