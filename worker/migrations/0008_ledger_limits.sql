-- Refuse incompatible existing history without rewriting any financial records.
INSERT INTO mutation_guards(id,valid)
SELECT '0008-ledger-preflight',0 WHERE
 EXISTS(SELECT 1 FROM expenses e JOIN conversion_adjustments c ON c.id=e.id AND c.group_id=e.group_id)
 OR EXISTS(SELECT 1 FROM conversion_adjustments WHERE length(id)>128)
 OR EXISTS(SELECT 1 FROM conversion_adjustments GROUP BY group_id HAVING COUNT(*)>20000);

-- Maintain the expense limit without scanning history on every write.
CREATE TABLE expense_counts (
 group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
 total INTEGER NOT NULL CHECK(total BETWEEN 0 AND 20000)
);
INSERT INTO expense_counts SELECT group_id,COUNT(*) FROM expenses GROUP BY group_id;
CREATE TRIGGER expense_count_insert AFTER INSERT ON expenses BEGIN
 INSERT INTO expense_counts VALUES(NEW.group_id,1)
 ON CONFLICT(group_id) DO UPDATE SET total=total+1;
END;
CREATE TRIGGER expense_count_delete AFTER DELETE ON expenses BEGIN
 UPDATE expense_counts SET total=total-1 WHERE group_id=OLD.group_id;
END;
CREATE TRIGGER expense_count_move AFTER UPDATE OF group_id ON expenses WHEN NEW.group_id<>OLD.group_id BEGIN
 UPDATE expense_counts SET total=total-1 WHERE group_id=OLD.group_id;
 INSERT INTO expense_counts VALUES(NEW.group_id,1)
 ON CONFLICT(group_id) DO UPDATE SET total=total+1;
END;

-- In older databases invitation issuance and removal times were not recorded.
UPDATE invitations SET revoked=1 WHERE revoked=0 AND group_id IN
 (SELECT group_id FROM memberships WHERE active=0);
