import {db} from './db';

// This database can hold fictional cases only. No network transport, external
// delivery queue, bucket credentials or genuine-report reader exists here.
export function installCases(){
  db().exec(`CREATE TABLE IF NOT EXISTS scam_reports (
    id TEXT PRIMARY KEY, reference TEXT UNIQUE NOT NULL, dataset TEXT NOT NULL DEFAULT 'preview' CHECK(dataset='preview'),
    submitted_by TEXT NOT NULL, key_digest TEXT UNIQUE NOT NULL, fingerprint TEXT NOT NULL,
    upload_until INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')),
    contact_name TEXT NOT NULL, contact_email TEXT NOT NULL, description TEXT NOT NULL,
    website TEXT NOT NULL, website_host TEXT NOT NULL, reported_phone TEXT NOT NULL, phone_key TEXT NOT NULL,
    reported_email TEXT NOT NULL, payment_method TEXT NOT NULL, amount_paid TEXT,
    status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','reviewing','awaiting-information','closed')),
    revision INTEGER NOT NULL DEFAULT 1, legal_hold INTEGER NOT NULL DEFAULT 0 CHECK(legal_hold IN (0,1)),
    closed_at TEXT, reviewed_at TEXT, reviewed_by TEXT, CHECK((reviewed_at IS NULL)=(reviewed_by IS NULL)),
    CHECK((reviewed_at IS NULL AND status<>'closed') OR closed_at IS NOT NULL)
  );
  CREATE INDEX IF NOT EXISTS scam_date ON scam_reports(created_at,id);
  CREATE INDEX IF NOT EXISTS scam_host ON scam_reports(website_host);
  CREATE INDEX IF NOT EXISTS scam_phone ON scam_reports(phone_key);
  CREATE INDEX IF NOT EXISTS scam_email ON scam_reports(reported_email);
  CREATE TABLE IF NOT EXISTS scam_evidence (
    id TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES scam_reports, content_type TEXT NOT NULL,
    sha256 TEXT NOT NULL, preview_digest TEXT NOT NULL, original BLOB NOT NULL CHECK(length(original) BETWEEN 1 AND 4194304),
    preview BLOB NOT NULL, original_filename TEXT NOT NULL, UNIQUE(report_id,sha256)
  );
  CREATE TRIGGER IF NOT EXISTS scam_image_limit BEFORE INSERT ON scam_evidence
    WHEN (SELECT count(*) FROM scam_evidence WHERE report_id=NEW.report_id)>=5
    BEGIN SELECT RAISE(ABORT,'Image limit reached'); END;
  CREATE TABLE IF NOT EXISTS scam_activity (
    id INTEGER PRIMARY KEY, report_id TEXT NOT NULL REFERENCES scam_reports,
    actor_id TEXT NOT NULL, actor_name TEXT NOT NULL, action TEXT NOT NULL, note TEXT NOT NULL,
    before_values TEXT NOT NULL, after_values TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
  );
  CREATE INDEX IF NOT EXISTS scam_history ON scam_activity(report_id,id);
  CREATE TABLE IF NOT EXISTS scam_alert_simulations (
    report_id TEXT NOT NULL REFERENCES scam_reports, recipient TEXT NOT NULL, copy TEXT NOT NULL CHECK(copy IN ('to','cc')),
    subject TEXT NOT NULL, message TEXT NOT NULL, PRIMARY KEY(report_id,recipient)
  );
  CREATE TABLE IF NOT EXISTS scam_limits (actor TEXT NOT NULL, attempted INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS scam_rate ON scam_limits(attempted);
  CREATE TRIGGER IF NOT EXISTS scam_preserve BEFORE DELETE ON scam_reports BEGIN SELECT RAISE(ABORT,'Retention hold'); END;
  CREATE TRIGGER IF NOT EXISTS scam_review_final BEFORE UPDATE ON scam_reports WHEN
    (OLD.reviewed_at IS NOT NULL AND (NEW.reviewed_at IS NOT OLD.reviewed_at OR NEW.reviewed_by IS NOT OLD.reviewed_by))
    OR (OLD.closed_at IS NOT NULL AND NEW.closed_at IS NOT OLD.closed_at)
    BEGIN SELECT RAISE(ABORT,'Preserve recorded decisions'); END;
  `);
  for(const table of ['scam_activity','scam_evidence','scam_alert_simulations'])for(const action of ['UPDATE','DELETE']){
    db().exec(`CREATE TRIGGER IF NOT EXISTS ${table}_${action} BEFORE ${action} ON ${table}
      BEGIN SELECT RAISE(ABORT,'Private records are immutable'); END;`);
  }
}
