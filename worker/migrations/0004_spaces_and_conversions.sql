ALTER TABLE groups ADD COLUMN icon TEXT NOT NULL DEFAULT 'house' CHECK(icon IN ('house','plane','mountain','party','people'));
ALTER TABLE groups ADD COLUMN deleted_at TEXT;
ALTER TABLE repayments ADD COLUMN conversion_id TEXT;
ALTER TABLE repayments ADD COLUMN conversion_rate TEXT;
ALTER TABLE repayments ADD COLUMN conversion_from TEXT REFERENCES currencies(code);
CREATE TABLE space_preferences (
 profile_id TEXT NOT NULL REFERENCES profiles(id),
 group_id TEXT NOT NULL REFERENCES groups(id),
 favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1)),
 position INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(profile_id,group_id)
);
CREATE INDEX repayments_conversion ON repayments(group_id,conversion_id);
