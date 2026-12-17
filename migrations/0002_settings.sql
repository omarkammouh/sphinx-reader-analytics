-- Settings chosen by the book author on the first-visit setup screen:
-- the book address, the dashboard password (as a salted hash) and the key
-- that signs sign-in cookies.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;
