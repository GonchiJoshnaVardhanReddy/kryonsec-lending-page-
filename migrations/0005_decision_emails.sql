-- No backfill: only new approval/rejection decisions produce email.
CREATE TABLE IF NOT EXISTS portal_decision_emails (
 application_id TEXT NOT NULL REFERENCES portal_applications(id) ON DELETE CASCADE,
 version INTEGER NOT NULL, decision TEXT NOT NULL CHECK(decision IN ('approved','rejected')),
 recipient TEXT NOT NULL, name TEXT NOT NULL, message TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','sent','failed','cancelled','review_required')),
 payload TEXT, attempts INTEGER NOT NULL DEFAULT 0, first_attempt INTEGER,
 updated INTEGER NOT NULL, created INTEGER NOT NULL, provider_id TEXT, error TEXT,
 PRIMARY KEY(application_id,version)
);
CREATE TRIGGER IF NOT EXISTS portal_email_on_decision AFTER UPDATE OF status ON portal_applications
WHEN NEW.status<>OLD.status
BEGIN
 UPDATE portal_decision_emails SET state='cancelled',updated=NEW.updated
 WHERE application_id=NEW.id AND state IN ('pending','failed','review_required');
 INSERT INTO portal_decision_emails(application_id,version,decision,recipient,name,message,updated,created)
 SELECT NEW.id,NEW.version,NEW.status,u.email,json_extract(NEW.answers,'$.full_name'),NEW.decision_message,NEW.updated,NEW.updated
 FROM portal_users u WHERE u.id=NEW.user_id AND NEW.status IN ('approved','rejected');
END;
