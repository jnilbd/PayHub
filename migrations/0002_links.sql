-- PayHub v2: payment links & invoices. Run once on an existing database:
--   npx wrangler d1 execute payhub --remote --file migrations/0002_links.sql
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
ALTER TABLE payments ADD COLUMN link_id TEXT;
CREATE INDEX IF NOT EXISTS pay_link ON payments(link_id) WHERE link_id IS NOT NULL;
