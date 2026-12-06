-- Sync between devices (src/sync.js). The server keeps only encrypted
-- data: a space per sync code, and in it one row per task or deletion.

-- A space: the ID derived from a sync code, a counter that goes up on every
-- push, and its size, kept by the triggers below
CREATE TABLE spaces (
  id      TEXT PRIMARY KEY,
  rev     INTEGER NOT NULL DEFAULT 0,
  bytes   INTEGER NOT NULL DEFAULT 0,
  items   INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  seen    INTEGER NOT NULL,
  cleaned INTEGER NOT NULL DEFAULT 0
);

-- k: a key derived from the task ID, d: the encrypted task, gone: a
-- deletion (removed after 30 days), changed: when the server got it
CREATE TABLE items (
  space   TEXT NOT NULL,
  k       TEXT NOT NULL,
  rev     INTEGER NOT NULL,
  gone    INTEGER NOT NULL DEFAULT 0,
  changed INTEGER NOT NULL,
  d       TEXT NOT NULL,
  PRIMARY KEY (space, k)
);
CREATE INDEX items_rev ON items (space, rev);
CREATE INDEX items_gone ON items (space, changed) WHERE gone = 1;

-- Size and count of each space, always exact
CREATE TRIGGER items_added AFTER INSERT ON items BEGIN
  UPDATE spaces SET bytes = bytes + length(NEW.d), items = items + 1 WHERE id = NEW.space;
END;
CREATE TRIGGER items_changed AFTER UPDATE OF d ON items BEGIN
  UPDATE spaces SET bytes = bytes - length(OLD.d) + length(NEW.d) WHERE id = NEW.space;
END;
CREATE TRIGGER items_removed AFTER DELETE ON items BEGIN
  UPDATE spaces SET bytes = bytes - length(OLD.d), items = items - 1 WHERE id = OLD.space;
END;
