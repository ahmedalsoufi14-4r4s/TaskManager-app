-- Reminders for tasks added on another device. A sync space keeps the
-- times its reminders are due (sent by its devices, never what they are
-- about), and a push device may belong to a space: at those times every
-- device of the space gets an empty push, pulls the encrypted changes and
-- shows what is due.

-- times: JSON array of minutes since 1970 (UTC), soonest first, next: the
-- soonest of them (null when none)
ALTER TABLE spaces ADD COLUMN times TEXT NOT NULL DEFAULT '[]';
ALTER TABLE spaces ADD COLUMN next INTEGER;
CREATE INDEX spaces_next ON spaces (next) WHERE next IS NOT NULL;

-- space: the sync space ID of the device, while sync is on there
ALTER TABLE push_devices ADD COLUMN space TEXT;
CREATE INDEX push_space ON push_devices (space) WHERE space IS NOT NULL;
