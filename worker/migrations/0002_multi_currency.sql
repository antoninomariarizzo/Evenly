-- Keep group.currency as the default. Each record carries its own supported currency.
CREATE TABLE expenses_new (
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL, created_by TEXT NOT NULL, payer_id TEXT NOT NULL,
 description TEXT NOT NULL CHECK(length(description) BETWEEN 1 AND 160), category TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 1 AND 1000000000000),
 currency TEXT NOT NULL CHECK(currency IN ('DKK','CHF','EUR','USD','GBP','CAD','AUD','JPY','KWD')), date TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0), created_at TEXT NOT NULL,
 UNIQUE(group_id,id), FOREIGN KEY(group_id) REFERENCES groups(id),
 FOREIGN KEY(group_id,payer_id) REFERENCES participants(group_id,id), FOREIGN KEY(group_id,created_by) REFERENCES participants(group_id,id)
);
CREATE TABLE expense_shares_new (
 expense_id TEXT NOT NULL, group_id TEXT NOT NULL, user_id TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 0 AND 1000000000000), PRIMARY KEY(expense_id,user_id),
 FOREIGN KEY(group_id,expense_id) REFERENCES expenses_new(group_id,id) ON DELETE CASCADE,
 FOREIGN KEY(group_id,user_id) REFERENCES participants(group_id,id)
);
CREATE TABLE repayments_new (
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL, created_by TEXT NOT NULL, sender_id TEXT NOT NULL, recipient_id TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 1 AND 1000000000000), currency TEXT NOT NULL CHECK(currency IN ('DKK','CHF','EUR','USD','GBP','CAD','AUD','JPY','KWD')),
 date TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0), created_at TEXT NOT NULL, CHECK(sender_id<>recipient_id),
 FOREIGN KEY(group_id) REFERENCES groups(id), FOREIGN KEY(group_id,created_by) REFERENCES participants(group_id,id),
 FOREIGN KEY(group_id,sender_id) REFERENCES participants(group_id,id), FOREIGN KEY(group_id,recipient_id) REFERENCES participants(group_id,id)
);
INSERT INTO expenses_new SELECT * FROM expenses;
INSERT INTO expense_shares_new SELECT * FROM expense_shares;
INSERT INTO repayments_new SELECT * FROM repayments;
DROP TABLE expense_shares;
DROP TABLE expenses;
DROP TABLE repayments;
ALTER TABLE expenses_new RENAME TO expenses;
ALTER TABLE expense_shares_new RENAME TO expense_shares;
ALTER TABLE repayments_new RENAME TO repayments;
CREATE INDEX expenses_group_date ON expenses(group_id,date);
CREATE INDEX shares_group ON expense_shares(group_id);
CREATE INDEX repayments_group_date ON repayments(group_id,date);
