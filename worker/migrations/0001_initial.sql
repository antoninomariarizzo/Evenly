PRAGMA foreign_keys = ON;
CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO app_meta VALUES ('instance_id', lower(hex(randomblob(16))));
CREATE TABLE profiles (
 id TEXT PRIMARY KEY, subject TEXT UNIQUE, display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 80),
 deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1))
);
CREATE TABLE groups (
 id TEXT PRIMARY KEY, name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
 currency TEXT NOT NULL CHECK(currency IN ('DKK','CHF','EUR','USD','GBP','CAD','AUD','JPY','KWD')),
 owner_id TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), created_at TEXT NOT NULL,
 UNIQUE(id,currency)
);
CREATE TABLE participants (
 id TEXT NOT NULL, group_id TEXT NOT NULL REFERENCES groups(id), profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
 display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 80), PRIMARY KEY(group_id,id), UNIQUE(group_id,profile_id)
);
CREATE TABLE memberships (
 group_id TEXT NOT NULL, participant_id TEXT NOT NULL, active INTEGER NOT NULL CHECK(active IN (0,1)),
 role TEXT NOT NULL CHECK(role IN ('owner','member')), PRIMARY KEY(group_id,participant_id),
 FOREIGN KEY(group_id,participant_id) REFERENCES participants(group_id,id)
);
CREATE INDEX participants_profile ON participants(profile_id,group_id);
CREATE TABLE invitations (
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES groups(id), token TEXT NOT NULL UNIQUE,
 expires_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))
);
CREATE INDEX invitations_group ON invitations(group_id);
CREATE TABLE expenses (
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL, created_by TEXT NOT NULL, payer_id TEXT NOT NULL,
 description TEXT NOT NULL CHECK(length(description) BETWEEN 1 AND 160), category TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 1 AND 1000000000000),
 currency TEXT NOT NULL, date TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0), created_at TEXT NOT NULL,
 UNIQUE(group_id,id), FOREIGN KEY(group_id,currency) REFERENCES groups(id,currency),
 FOREIGN KEY(group_id,payer_id) REFERENCES participants(group_id,id), FOREIGN KEY(group_id,created_by) REFERENCES participants(group_id,id)
);
CREATE INDEX expenses_group_date ON expenses(group_id,date);
CREATE TABLE expense_shares (
 expense_id TEXT NOT NULL, group_id TEXT NOT NULL, user_id TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 0 AND 1000000000000), PRIMARY KEY(expense_id,user_id),
 FOREIGN KEY(group_id,expense_id) REFERENCES expenses(group_id,id) ON DELETE CASCADE,
 FOREIGN KEY(group_id,user_id) REFERENCES participants(group_id,id)
);
CREATE INDEX shares_group ON expense_shares(group_id);
CREATE TABLE repayments (
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL, created_by TEXT NOT NULL, sender_id TEXT NOT NULL, recipient_id TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 1 AND 1000000000000), currency TEXT NOT NULL,
 date TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0), created_at TEXT NOT NULL, CHECK(sender_id<>recipient_id),
 FOREIGN KEY(group_id,currency) REFERENCES groups(id,currency), FOREIGN KEY(group_id,created_by) REFERENCES participants(group_id,id),
 FOREIGN KEY(group_id,sender_id) REFERENCES participants(group_id,id), FOREIGN KEY(group_id,recipient_id) REFERENCES participants(group_id,id)
);
CREATE INDEX repayments_group_date ON repayments(group_id,date);
CREATE TABLE write_requests (
 actor TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(actor,request_id)
);
-- A failing CHECK aborts the entire D1 batch, including any later ledger changes.
CREATE TABLE mutation_guards (id TEXT PRIMARY KEY, valid INTEGER NOT NULL CHECK(valid=1));
CREATE TABLE recovery_points (
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES groups(id), created_at TEXT NOT NULL,
 snapshot TEXT NOT NULL, reason TEXT NOT NULL
);
CREATE INDEX recovery_group ON recovery_points(group_id,created_at);
