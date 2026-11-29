CREATE TABLE IF NOT EXISTS portal_notifications (
 id TEXT PRIMARY KEY,
 user_id TEXT REFERENCES portal_users(id) ON DELETE CASCADE,
 application_id TEXT REFERENCES portal_applications(id) ON DELETE CASCADE,
 feedback_id TEXT REFERENCES portal_feedback(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('application','feedback','test')),
 recipient TEXT NOT NULL, name TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','sent','failed','cancelled','review_required')),
 payload TEXT, attempts INTEGER NOT NULL DEFAULT 0, first_attempt INTEGER,
 updated INTEGER NOT NULL, created INTEGER NOT NULL, provider_id TEXT, error TEXT
);
CREATE INDEX IF NOT EXISTS portal_notifications_pending ON portal_notifications(state,updated);
CREATE TABLE IF NOT EXISTS portal_email_budget (id TEXT PRIMARY KEY,created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS portal_email_budget_created ON portal_email_budget(created);
-- Atomic admission control, including concurrent requests and retries.
-- Rolling 24-hour/31-day windows are stricter than calendar day/month limits.
CREATE TRIGGER IF NOT EXISTS portal_email_budget_guard BEFORE INSERT ON portal_email_budget BEGIN
 SELECT CASE WHEN (SELECT count(*) FROM portal_email_budget WHERE created>NEW.created-86400)>=100
 OR (SELECT count(*) FROM portal_email_budget WHERE created>NEW.created-2678400)>=3000
 THEN RAISE(ABORT,'EMAIL_QUOTA_REACHED') END;
END;
CREATE TRIGGER IF NOT EXISTS portal_application_receipt AFTER INSERT ON portal_applications BEGIN
 INSERT INTO portal_notifications(id,user_id,application_id,kind,recipient,name,updated,created)
 SELECT 'application/'||NEW.id||'/'||NEW.version,NEW.user_id,NEW.id,'application',email,json_extract(NEW.answers,'$.full_name'),NEW.updated,NEW.updated FROM portal_users WHERE id=NEW.user_id;
END;
CREATE TRIGGER IF NOT EXISTS portal_application_resubmission_receipt AFTER UPDATE OF status ON portal_applications
WHEN NEW.status='pending' AND OLD.status<>'pending' BEGIN
 INSERT INTO portal_notifications(id,user_id,application_id,kind,recipient,name,updated,created)
 SELECT 'application/'||NEW.id||'/'||NEW.version,NEW.user_id,NEW.id,'application',email,json_extract(NEW.answers,'$.full_name'),NEW.updated,NEW.updated FROM portal_users WHERE id=NEW.user_id;
END;
CREATE TRIGGER IF NOT EXISTS portal_feedback_receipt AFTER INSERT ON portal_feedback BEGIN
 INSERT INTO portal_notifications(id,user_id,feedback_id,kind,recipient,name,updated,created)
 SELECT 'feedback/'||NEW.id,NEW.user_id,NEW.id,'feedback',u.email,COALESCE(json_extract(a.answers,'$.full_name'),u.name),NEW.created,NEW.created
 FROM portal_users u LEFT JOIN portal_applications a ON a.user_id=u.id WHERE u.id=NEW.user_id;
END;
-- Do not send a delayed application receipt after a decision has superseded it.
CREATE TRIGGER IF NOT EXISTS portal_cancel_old_receipt AFTER UPDATE OF status ON portal_applications
WHEN NEW.status<>'pending' BEGIN
 UPDATE portal_notifications SET state='cancelled',updated=NEW.updated WHERE application_id=NEW.id AND kind='application' AND state IN ('pending','failed');
END;
