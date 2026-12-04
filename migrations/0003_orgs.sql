-- PayHub v3: public multi-tenant accounts. Every user and shop belongs to an org (account).
-- Run once on an existing database:  npx wrangler d1 execute payhub --remote --file migrations/0003_orgs.sql
CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  status TEXT NOT NULL DEFAULT 'active',   -- active | suspended
  plan TEXT NOT NULL DEFAULT 'free',
  created INTEGER NOT NULL
);
ALTER TABLE users ADD COLUMN org_id TEXT;
ALTER TABLE merchants ADD COLUMN org_id TEXT;
CREATE INDEX IF NOT EXISTS merchants_org ON merchants(org_id);
CREATE INDEX IF NOT EXISTS users_org ON users(org_id);
-- The platform owner's existing shops become the owner's own account.
INSERT OR IGNORE INTO orgs(id,name,status,plan,created) VALUES('org_main','PayHub (মালিক)','active','owner',CAST(strftime('%s','now') AS INTEGER)*1000);
UPDATE merchants SET org_id='org_main' WHERE org_id IS NULL;
UPDATE users SET org_id='org_main' WHERE org_id IS NULL;
-- "All shops" phones are now limited to one account.
UPDATE devices SET merchant_id='org:org_main' WHERE merchant_id='*';
UPDATE sms_inbox SET merchant_id='org:org_main' WHERE merchant_id='*';
