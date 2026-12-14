-- Currency conversions are paired adjustments, never ordinary payments.
CREATE TABLE conversion_adjustments (
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES groups(id), created_by TEXT NOT NULL,
 sender_id TEXT NOT NULL, recipient_id TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 1 AND 1000000000000),
 currency TEXT NOT NULL REFERENCES currencies(code), date TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version BETWEEN 1 AND 9007199254740991), created_at TEXT NOT NULL,
 conversion_id TEXT NOT NULL CHECK(length(conversion_id) BETWEEN 1 AND 128),
 conversion_rate TEXT NOT NULL CHECK(length(conversion_rate) BETWEEN 1 AND 30),
 conversion_from TEXT NOT NULL REFERENCES currencies(code), CHECK(sender_id<>recipient_id),
 FOREIGN KEY(group_id,created_by) REFERENCES participants(group_id,id),
 FOREIGN KEY(group_id,sender_id) REFERENCES participants(group_id,id),
 FOREIGN KEY(group_id,recipient_id) REFERENCES participants(group_id,id)
);
CREATE INDEX conversions_group_date ON conversion_adjustments(group_id,date);
CREATE INDEX conversions_group_sender_amount ON conversion_adjustments(group_id,sender_id,currency,amount);
CREATE INDEX conversions_group_recipient_amount ON conversion_adjustments(group_id,recipient_id,currency,amount);
CREATE INDEX conversions_pair ON conversion_adjustments(group_id,conversion_id);
-- Fail rather than discard malformed metadata or overflow a migrated version.
INSERT INTO mutation_guards(id,valid)
SELECT '0007-conversion-migration',CASE WHEN NOT EXISTS(
 SELECT 1 FROM repayments WHERE conversion_id IS NULL AND
 (conversion_rate IS NOT NULL OR conversion_from IS NOT NULL OR version>=9007199254740991)
) AND NOT EXISTS(
 SELECT 1 FROM groups WHERE revision>=9007199254740991 AND id IN (SELECT group_id FROM repayments)
) THEN 1 ELSE 0 END;
INSERT INTO conversion_adjustments(id,group_id,created_by,sender_id,recipient_id,amount,currency,date,version,created_at,conversion_id,conversion_rate,conversion_from)
SELECT id,group_id,created_by,sender_id,recipient_id,amount,currency,date,version,created_at,conversion_id,conversion_rate,conversion_from
FROM repayments WHERE conversion_id IS NOT NULL;
-- A sender-paid expense assigned entirely to its recipient has the same balance effect.
INSERT INTO expenses(id,group_id,created_by,payer_id,description,category,amount,currency,date,version,created_at,auto_participant_id,split_method)
SELECT id,group_id,created_by,sender_id,'Historical repayment','',amount,currency,date,version+1,created_at,NULL,'custom'
FROM repayments WHERE conversion_id IS NULL;
INSERT INTO expense_shares(expense_id,group_id,user_id,amount)
SELECT id,group_id,recipient_id,amount FROM repayments WHERE conversion_id IS NULL;
UPDATE groups SET revision=revision+1 WHERE id IN (SELECT DISTINCT group_id FROM repayments);
DELETE FROM mutation_guards WHERE id='0007-conversion-migration';
DROP TABLE repayments;
