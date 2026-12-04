-- PayHub schema (Cloudflare D1). Amounts are stored in poisha (1 BDT = 100).
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT,
  pass_hash TEXT NOT NULL,          -- pbkdf2$iter$salt$hash
  role TEXT NOT NULL DEFAULT 'merchant',   -- owner (platform) | admin (account owner) | merchant (shop staff)
  merchant_id TEXT,                 -- for shop staff
  org_id TEXT,                      -- account the user belongs to
  totp_secret TEXT,                 -- encrypted, null = 2FA off
  failed INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires INTEGER NOT NULL,
  ip TEXT, ua TEXT
);
CREATE TABLE IF NOT EXISTS merchants (
  id TEXT PRIMARY KEY,
  org_id TEXT,
  name TEXT NOT NULL,
  site_url TEXT,
  allowed_hosts TEXT NOT NULL DEFAULT '[]',  -- JSON list of hosts allowed for success/cancel urls
  webhook_url TEXT,
  webhook_secret TEXT NOT NULL,              -- encrypted
  logo_url TEXT,
  brand_color TEXT DEFAULT '#0f766e',
  status TEXT NOT NULL DEFAULT 'active',     -- active | suspended
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  mode TEXT NOT NULL,              -- test | live
  prefix TEXT NOT NULL,            -- visible part, e.g. sk_live_ab12
  key_hash TEXT UNIQUE NOT NULL,
  label TEXT,
  last_used INTEGER,
  revoked INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS provider_configs (
  merchant_id TEXT NOT NULL,
  provider TEXT NOT NULL,          -- bkash | nagad | sslcommerz | aamarpay | shurjopay | manual
  mode TEXT NOT NULL,              -- test | live
  enabled INTEGER NOT NULL DEFAULT 0,
  config TEXT NOT NULL,            -- encrypted JSON
  updated INTEGER NOT NULL,
  PRIMARY KEY (merchant_id, provider, mode)
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,             -- pay_xxx
  merchant_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  order_id TEXT NOT NULL,
  amount INTEGER NOT NULL,         -- poisha
  currency TEXT NOT NULL DEFAULT 'BDT',
  status TEXT NOT NULL DEFAULT 'created', -- created | pending | verifying | paid | failed | cancelled | expired | refunded | partially_refunded
  method TEXT,                     -- provider used
  provider_ref TEXT,               -- provider's payment id / session
  provider_trx TEXT,               -- provider transaction id
  refunded INTEGER NOT NULL DEFAULT 0,
  customer TEXT NOT NULL DEFAULT '{}',
  description TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  success_url TEXT, cancel_url TEXT,
  idem_key TEXT,
  manual TEXT,                     -- JSON {channel, sender, trx}
  link_id TEXT,                    -- payment link / invoice that created it
  expires INTEGER NOT NULL,
  paid_at INTEGER,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS pay_idem ON payments(merchant_id, idem_key) WHERE idem_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS pay_merchant ON payments(merchant_id, created DESC);
CREATE INDEX IF NOT EXISTS pay_status ON payments(status, updated);
CREATE UNIQUE INDEX IF NOT EXISTS pay_trx ON payments(method, provider_trx) WHERE provider_trx IS NOT NULL;
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id TEXT, merchant_id TEXT,
  type TEXT NOT NULL,
  data TEXT,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ev_pay ON events(payment_id);
CREATE TABLE IF NOT EXISTS webhook_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_id TEXT NOT NULL,
  payment_id TEXT,
  event TEXT NOT NULL,
  body TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  last_status INTEGER, last_error TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS wq_next ON webhook_queue(done, next_at);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  name TEXT,
  secret TEXT NOT NULL,            -- encrypted
  pair_code_hash TEXT,             -- one-time pairing code
  pair_expires INTEGER,
  paired INTEGER NOT NULL DEFAULT 0,
  last_seen INTEGER,
  revoked INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sms_inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  channel TEXT,                    -- bkash | nagad | rocket | upay
  sender TEXT, body_hash TEXT UNIQUE,
  body TEXT,
  amount INTEGER, trx TEXT, payer TEXT,
  received_at INTEGER,
  matched_payment TEXT,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sms_trx ON sms_inbox(merchant_id, trx);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT, merchant_id TEXT,
  action TEXT NOT NULL, detail TEXT, ip TEXT,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS hits (
  k TEXT PRIMARY KEY, n INTEGER NOT NULL, reset INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);

-- Payment links & invoices (v2)
CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,               -- lnk_xxx
  merchant_id TEXT NOT NULL,
  mode TEXT NOT NULL,                -- test | live
  kind TEXT NOT NULL DEFAULT 'link', -- link (reusable) | invoice (one customer, paid once)
  ref TEXT,                          -- invoice number, e.g. INV-0007
  title TEXT NOT NULL,
  description TEXT,
  amount INTEGER,                    -- poisha; NULL = customer types the amount
  min_amount INTEGER,
  items TEXT,                        -- invoice lines JSON [{name, qty, price(poisha)}]
  customer TEXT NOT NULL DEFAULT '{}',
  due_at INTEGER,
  max_uses INTEGER,                  -- NULL = unlimited (links only)
  uses INTEGER NOT NULL DEFAULT 0,
  collected INTEGER NOT NULL DEFAULT 0,
  redirect_url TEXT,
  status TEXT NOT NULL DEFAULT 'active', -- active | inactive | paid
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS links_merchant ON links(merchant_id, kind, created DESC);
CREATE INDEX IF NOT EXISTS pay_link ON payments(link_id) WHERE link_id IS NOT NULL;

-- Accounts (v3)
CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  status TEXT NOT NULL DEFAULT 'active',   -- active | suspended
  plan TEXT NOT NULL DEFAULT 'free',
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS merchants_org ON merchants(org_id);
CREATE INDEX IF NOT EXISTS users_org ON users(org_id);
