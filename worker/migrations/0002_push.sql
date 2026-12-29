-- Reminders while the app is closed (src/push.js). One row per device:
-- its push address, a hash of its secret token and the times its
-- reminders are due. Never what a reminder is about.

-- id: a random device ID, token: SHA-256 of the device's secret token,
-- times: JSON array of minutes since 1970 (UTC), soonest first, next: the
-- soonest of them (null when none), seen: the last schedule update
CREATE TABLE push_devices (
  id       TEXT PRIMARY KEY,
  token    TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  times    TEXT NOT NULL DEFAULT '[]',
  next     INTEGER,
  created  INTEGER NOT NULL,
  seen     INTEGER NOT NULL
);
CREATE INDEX push_next ON push_devices (next) WHERE next IS NOT NULL;
