// The Worker makes its own tables, so a deploy needs no extra step. Every statement is safe to run again.
export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS incidents (
    id TEXT PRIMARY KEY, org TEXT NOT NULL, org_key TEXT NOT NULL, country TEXT NOT NULL,
    date TEXT NOT NULL,               -- the day it was reported: the day it sits on in the calendar
    started TEXT NOT NULL DEFAULT '', started_kind TEXT NOT NULL DEFAULT '',  -- the attack or its discovery, when known
    status TEXT NOT NULL,             -- confirmed, verified, reported, claimed or denied
    ai TEXT NOT NULL,                 -- none, claimed or confirmed
    grp TEXT NOT NULL DEFAULT '', grp_status TEXT NOT NULL DEFAULT 'none',
    summary TEXT NOT NULL, sources TEXT NOT NULL, logo TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL,             -- person (checked by a reviewer), feed, hibp, news or notice (a US register)
    record TEXT UNIQUE,               -- the source's own id for this attack: INC-…, HIBP-…, or HHS-…, WA-… and HI-… for a US register
    gone TEXT NOT NULL DEFAULT '',    -- '' shows; 'feed' = withdrawn at its source; 'person' = taken down here, never comes back
    rev INTEGER NOT NULL DEFAULT 0, changed TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS incidents_date ON incidents (date)`,
  `CREATE INDEX IF NOT EXISTS incidents_org ON incidents (org_key, country)`,
  `CREATE TABLE IF NOT EXISTS orgs (org_key TEXT NOT NULL, country TEXT NOT NULL, org TEXT NOT NULL, logo TEXT NOT NULL DEFAULT '', tried TEXT NOT NULL DEFAULT '', PRIMARY KEY (org_key, country))`,
  `CREATE TABLE IF NOT EXISTS sectors (record TEXT PRIMARY KEY, sector TEXT NOT NULL)`, // the feed's word for the kind of organisation: picks the icon of an entry without a logo
  `CREATE TABLE IF NOT EXISTS suggestions (id TEXT PRIMARY KEY, body TEXT NOT NULL UNIQUE, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS senders (who TEXT PRIMARY KEY, day TEXT NOT NULL, n INTEGER NOT NULL)`,
  // The trusted news outlets. One with no feed address is read from GDELT's public index of headlines.
  `CREATE TABLE IF NOT EXISTS outlets (id TEXT PRIMARY KEY, name TEXT NOT NULL, hosts TEXT NOT NULL, feed TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, cursor TEXT NOT NULL DEFAULT '', etag TEXT NOT NULL DEFAULT '', ok_at TEXT NOT NULL DEFAULT '', seen TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS dirty (month TEXT PRIMARY KEY)`, // months whose published copy is out of date
  `CREATE TABLE IF NOT EXISTS feeds (name TEXT PRIMARY KEY, cursor TEXT NOT NULL DEFAULT '', ok_at TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', fails INTEGER NOT NULL DEFAULT 0)`,
];
export const setUp = (env) => env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
