-- UI metadata only: all existing amounts, shares and record identities remain unchanged.
ALTER TABLE expenses ADD COLUMN auto_participant_id TEXT;
-- Preserve each user's former visible order, then retire favorite behavior.
WITH ordered AS MATERIALIZED (
 SELECT sp.profile_id, sp.group_id, ROW_NUMBER() OVER (PARTITION BY sp.profile_id ORDER BY sp.favorite DESC, sp.position, g.created_at DESC, sp.group_id) - 1 AS new_position
 FROM space_preferences sp JOIN groups g ON g.id=sp.group_id
)
UPDATE space_preferences SET position = (SELECT new_position FROM ordered WHERE ordered.profile_id=space_preferences.profile_id AND ordered.group_id=space_preferences.group_id), favorite=0;
