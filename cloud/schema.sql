-- gift: free Pro until then, for people who still pay for another plant app, once per account
-- trial: when the 30 free days began. share_of: this person uses the plants of that account. token: the purchase at Google Play
CREATE TABLE IF NOT EXISTS users (uid TEXT PRIMARY KEY, sub TEXT NOT NULL UNIQUE, email TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 0, trial INTEGER NOT NULL,
  plan TEXT NOT NULL DEFAULT '', plan_until INTEGER NOT NULL DEFAULT 0, renews INTEGER NOT NULL DEFAULT 0, token TEXT UNIQUE, checked INTEGER NOT NULL DEFAULT 0, share_of TEXT,
  gift INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS users_share ON users (share_of);
-- a scrambled number of the Google account, so deleting an account does not start a second trial
CREATE TABLE IF NOT EXISTS trials (h TEXT PRIMARY KEY, t INTEGER NOT NULL, gift INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, uid TEXT NOT NULL, exp INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, uid TEXT NOT NULL, t INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_uid ON sessions (uid);
CREATE TABLE IF NOT EXISTS plants (uid TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (uid, id)) WITHOUT ROWID;
-- newest value of each measurement, as {moisture:[value,seconds],...}
CREATE TABLE IF NOT EXISTS latest (uid TEXT NOT NULL, sensor TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (uid, sensor)) WITHOUT ROWID;
-- one row per sensor and UTC day, as {hour:[moisture,temperature,light,fertility]}
CREATE TABLE IF NOT EXISTS days (uid TEXT NOT NULL, sensor TEXT NOT NULL, day INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (uid, sensor, day)) WITHOUT ROWID;
-- day 0 counts a person's whole trial
CREATE TABLE IF NOT EXISTS uses (day INTEGER NOT NULL, who TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, who, kind)) WITHOUT ROWID;
