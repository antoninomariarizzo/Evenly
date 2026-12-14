-- ISO 4217 numeric-minor-unit currencies, SIX List One published 2026-09-17.
-- Copy the complete related table tree so foreign keys remain valid throughout.
-- All ledger fields and existing identities are preserved without conversion.
CREATE TABLE currencies (code TEXT PRIMARY KEY, digits INTEGER NOT NULL CHECK(digits BETWEEN 0 AND 4));
INSERT INTO currencies(code,digits) VALUES
('AED',2),
('AFN',2),
('ALL',2),
('AMD',2),
('AOA',2),
('ARS',2),
('AUD',2),
('AWG',2),
('AZN',2),
('BAM',2),
('BBD',2),
('BDT',2),
('BHD',3),
('BIF',0),
('BMD',2),
('BND',2),
('BOB',2),
('BRL',2),
('BSD',2),
('BTN',2),
('BWP',2),
('BYN',2),
('BZD',2),
('CAD',2),
('CDF',2),
('CHF',2),
('CLP',0),
('CNY',2),
('COP',2),
('CRC',2),
('CUP',2),
('CVE',2),
('CZK',2),
('DJF',0),
('DKK',2),
('DOP',2),
('DZD',2),
('EGP',2),
('ERN',2),
('ETB',2),
('EUR',2),
('FJD',2),
('FKP',2),
('GBP',2),
('GEL',2),
('GHS',2),
('GIP',2),
('GMD',2),
('GNF',0),
('GTQ',2),
('GYD',2),
('HKD',2),
('HNL',2),
('HTG',2),
('HUF',2),
('IDR',2),
('ILS',2),
('INR',2),
('IQD',3),
('IRR',2),
('ISK',0),
('JMD',2),
('JOD',3),
('JPY',0),
('KES',2),
('KGS',2),
('KHR',2),
('KMF',0),
('KPW',2),
('KRW',0),
('KWD',3),
('KYD',2),
('KZT',2),
('LAK',2),
('LBP',2),
('LKR',2),
('LRD',2),
('LSL',2),
('LYD',3),
('MAD',2),
('MDL',2),
('MGA',2),
('MKD',2),
('MMK',2),
('MNT',2),
('MOP',2),
('MRU',2),
('MUR',2),
('MVR',2),
('MWK',2),
('MXN',2),
('MYR',2),
('MZN',2),
('NAD',2),
('NGN',2),
('NIO',2),
('NOK',2),
('NPR',2),
('NZD',2),
('OMR',3),
('PAB',2),
('PEN',2),
('PGK',2),
('PHP',2),
('PKR',2),
('PLN',2),
('PYG',0),
('QAR',2),
('RON',2),
('RSD',2),
('RUB',2),
('RWF',0),
('SAR',2),
('SBD',2),
('SCR',2),
('SDG',2),
('SEK',2),
('SGD',2),
('SHP',2),
('SLE',2),
('SOS',2),
('SRD',2),
('SSP',2),
('STN',2),
('SVC',2),
('SYP',2),
('SZL',2),
('THB',2),
('TJS',2),
('TMT',2),
('TND',3),
('TOP',2),
('TRY',2),
('TTD',2),
('TWD',2),
('TZS',2),
('UAH',2),
('UGX',0),
('USD',2),
('UYU',2),
('UZS',2),
('VED',2),
('VES',2),
('VND',0),
('VUV',0),
('WST',2),
('XAF',0),
('XCD',2),
('XCG',2),
('XOF',0),
('XPF',0),
('YER',2),
('ZAR',2),
('ZMW',2),
('ZWG',2);
CREATE TABLE groups_new (
 id TEXT PRIMARY KEY, name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
 currency TEXT NOT NULL REFERENCES currencies(code),
 owner_id TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), created_at TEXT NOT NULL,
 UNIQUE(id,currency)
);
CREATE TABLE participants_new (
 id TEXT NOT NULL, group_id TEXT NOT NULL REFERENCES groups_new(id), profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
 display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 80), PRIMARY KEY(group_id,id), UNIQUE(group_id,profile_id)
);
CREATE TABLE memberships_new (
 group_id TEXT NOT NULL, participant_id TEXT NOT NULL, active INTEGER NOT NULL CHECK(active IN (0,1)),
 role TEXT NOT NULL CHECK(role IN ('owner','member')), PRIMARY KEY(group_id,participant_id),
 FOREIGN KEY(group_id,participant_id) REFERENCES participants_new(group_id,id)
);
CREATE TABLE invitations_new (
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES groups_new(id), token TEXT NOT NULL UNIQUE,
 expires_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))
);
CREATE TABLE expenses_new (
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL, created_by TEXT NOT NULL, payer_id TEXT NOT NULL,
 description TEXT NOT NULL CHECK(length(description) BETWEEN 1 AND 160), category TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 1 AND 1000000000000),
 currency TEXT NOT NULL REFERENCES currencies(code), date TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0), created_at TEXT NOT NULL,
 UNIQUE(group_id,id), FOREIGN KEY(group_id) REFERENCES groups_new(id),
 FOREIGN KEY(group_id,payer_id) REFERENCES participants_new(group_id,id), FOREIGN KEY(group_id,created_by) REFERENCES participants_new(group_id,id)
);
CREATE TABLE expense_shares_new (
 expense_id TEXT NOT NULL, group_id TEXT NOT NULL, user_id TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 0 AND 1000000000000), PRIMARY KEY(expense_id,user_id),
 FOREIGN KEY(group_id,expense_id) REFERENCES expenses_new(group_id,id) ON DELETE CASCADE,
 FOREIGN KEY(group_id,user_id) REFERENCES participants_new(group_id,id)
);
CREATE TABLE repayments_new (
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL, created_by TEXT NOT NULL, sender_id TEXT NOT NULL, recipient_id TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount BETWEEN 1 AND 1000000000000), currency TEXT NOT NULL REFERENCES currencies(code),
 date TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0), created_at TEXT NOT NULL, CHECK(sender_id<>recipient_id),
 FOREIGN KEY(group_id) REFERENCES groups_new(id), FOREIGN KEY(group_id,created_by) REFERENCES participants_new(group_id,id),
 FOREIGN KEY(group_id,sender_id) REFERENCES participants_new(group_id,id), FOREIGN KEY(group_id,recipient_id) REFERENCES participants_new(group_id,id)
);
CREATE TABLE recovery_points_new (
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES groups_new(id), created_at TEXT NOT NULL,
 snapshot TEXT NOT NULL, reason TEXT NOT NULL
);
INSERT INTO groups_new SELECT * FROM groups;
INSERT INTO participants_new SELECT * FROM participants;
INSERT INTO memberships_new SELECT * FROM memberships;
INSERT INTO invitations_new SELECT * FROM invitations;
INSERT INTO expenses_new SELECT * FROM expenses;
INSERT INTO expense_shares_new SELECT * FROM expense_shares;
INSERT INTO repayments_new SELECT * FROM repayments;
INSERT INTO recovery_points_new SELECT * FROM recovery_points;
DROP TABLE expense_shares;
DROP TABLE expenses;
DROP TABLE repayments;
DROP TABLE memberships;
DROP TABLE invitations;
DROP TABLE recovery_points;
DROP TABLE participants;
DROP TABLE groups;
ALTER TABLE groups_new RENAME TO groups;
ALTER TABLE participants_new RENAME TO participants;
ALTER TABLE memberships_new RENAME TO memberships;
ALTER TABLE invitations_new RENAME TO invitations;
ALTER TABLE expenses_new RENAME TO expenses;
ALTER TABLE expense_shares_new RENAME TO expense_shares;
ALTER TABLE repayments_new RENAME TO repayments;
ALTER TABLE recovery_points_new RENAME TO recovery_points;
CREATE INDEX participants_profile ON participants(profile_id,group_id);
CREATE INDEX invitations_group ON invitations(group_id);
CREATE INDEX expenses_group_date ON expenses(group_id,date);
CREATE INDEX shares_group ON expense_shares(group_id);
CREATE INDEX repayments_group_date ON repayments(group_id,date);
CREATE INDEX recovery_group ON recovery_points(group_id,created_at);
