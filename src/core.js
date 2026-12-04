import { PROVIDERS } from './providers/index.js';
import { seal, open, hmacHex } from './crypto.js';

export const now = () => Date.now();
export const one = (env, sql, ...a) => env.DB.prepare(sql).bind(...a).first();
export const all = async (env, sql, ...a) => (await env.DB.prepare(sql).bind(...a).all()).results || [];
export const run = (env, sql, ...a) => env.DB.prepare(sql).bind(...a).run();

export const FINAL = ['paid', 'refunded', 'partially_refunded'];

export function rowToPayment(r) {
  if (!r) return null;
  return { ...r, customer: JSON.parse(r.customer || '{}'), metadata: JSON.parse(r.metadata || '{}'), manual: r.manual ? JSON.parse(r.manual) : null };
}
export function publicPayment(p) {
  return {
    id: p.id, object: 'payment', mode: p.mode, order_id: p.order_id,
    amount: p.amount / 100, currency: p.currency, status: p.status, method: p.method,
    transaction_id: p.provider_trx, refunded_amount: p.refunded / 100,
    customer: p.customer, description: p.description, metadata: p.metadata,
    paid_at: p.paid_at ? new Date(p.paid_at).toISOString() : null,
    created_at: new Date(p.created).toISOString(), expires_at: new Date(p.expires).toISOString(),
    checkout_url: null,
  };
}

export async function event(env, p, type, data) {
  await run(env, 'INSERT INTO events(payment_id,merchant_id,type,data,created) VALUES(?,?,?,?,?)',
    p?.id || null, p?.merchant_id || null, type, data ? JSON.stringify(data).slice(0, 4000) : null, now());
}
export async function audit(env, user, merchantId, action, detail, ip) {
  await run(env, 'INSERT INTO audit(user_id,merchant_id,action,detail,ip,created) VALUES(?,?,?,?,?,?)',
    user?.id || null, merchantId || null, action, detail ? String(detail).slice(0, 1000) : null, ip || null, now());
}

// Provider config for merchant/mode. Test mode falls back to the provider's public sandbox credentials.
export async function providerCfg(env, merchantId, provider, mode) {
  const r = await one(env, 'SELECT * FROM provider_configs WHERE merchant_id=? AND provider=? AND mode=?', merchantId, provider, mode);
  if (r) return { enabled: !!r.enabled, cfg: (await open(env, r.config)) || {} };
  const P = PROVIDERS[provider];
  if (mode === 'test' && P?.sandbox) return { enabled: true, cfg: P.sandbox, demo: true };
  if (mode === 'test' && provider === 'manual') return { enabled: true, cfg: { channels: [{ channel: 'bkash', number: '01XXXXXXXXX', type: 'personal' }] }, demo: true };
  return { enabled: false, cfg: {} };
}
export async function enabledMethods(env, merchantId, mode) {
  const out = [];
  for (const id of Object.keys(PROVIDERS)) {
    const c = await providerCfg(env, merchantId, id, mode);
    if (c.enabled) out.push({ id, name: PROVIDERS[id].name, kind: PROVIDERS[id].kind, cfg: c.cfg });
  }
  return out;
}

// Apply a provider verification result. Idempotent: only moves non-final payments.
export async function finalize(env, ctx, p, res, source) {
  await event(env, p, 'provider.' + (res.status || 'unknown'), { source, note: res.note, trx: res.trx, amount: res.amount });
  if (res.status === 'paid') {
    if (!(res.amount >= p.amount)) {
      await run(env, "UPDATE payments SET status='failed', updated=? WHERE id=? AND status NOT IN ('paid','refunded','partially_refunded')", now(), p.id);
      await event(env, p, 'amount_mismatch', { expected: p.amount, got: res.amount });
      return 'failed';
    }
    let r;
    try {
      r = await env.DB.prepare("UPDATE payments SET status='paid', provider_trx=?, paid_at=?, updated=? WHERE id=? AND status NOT IN ('paid','refunded','partially_refunded') RETURNING *")
        .bind(res.trx || null, now(), now(), p.id).first();
    } catch (e) {
      await event(env, p, 'duplicate_trx', { trx: res.trx });
      await run(env, "UPDATE payments SET status='failed', updated=? WHERE id=?", now(), p.id);
      return 'failed';
    }
    if (r) {
      if (r.link_id) await linkPaid(env, r);
      await queueWebhook(env, ctx, rowToPayment(r), 'payment.paid');
    }
    return 'paid';
  }
  if (res.status === 'failed' || res.status === 'cancelled') {
    const r = await env.DB.prepare("UPDATE payments SET status=?, updated=? WHERE id=? AND status IN ('created','pending','verifying') RETURNING *")
      .bind(res.status, now(), p.id).first();
    // A customer returning from a failed/cancelled gateway attempt can still pick another method,
    // so only final (cron/admin/customer-cancel) failures notify the merchant.
    if (r && source !== 'return') await queueWebhook(env, ctx, rowToPayment(r), 'payment.' + res.status);
    return res.status;
  }
  await run(env, 'UPDATE payments SET updated=? WHERE id=?', now(), p.id);
  return p.status;
}

// ---------- Webhooks: signed with HMAC-SHA256, retried with backoff ----------
const BACKOFF = [60, 300, 900, 3600, 6 * 3600, 24 * 3600];
export async function queueWebhook(env, ctx, p, type) {
  if (!type.startsWith('webhook.')) await notify(env, ctx, p, type).catch(() => {});
  const m = await one(env, 'SELECT webhook_url FROM merchants WHERE id=?', p.merchant_id);
  if (!m?.webhook_url) return;
  const body = JSON.stringify({ id: 'evt_' + crypto.randomUUID().replace(/-/g, ''), type, created: Math.floor(now() / 1000), data: publicPayment(p) });
  const r = await env.DB.prepare('INSERT INTO webhook_queue(merchant_id,payment_id,event,body,next_at,created) VALUES(?,?,?,?,?,?) RETURNING id')
    .bind(p.merchant_id, p.id, type, body, now(), now()).first();
  const job = deliverOne(env, r.id);
  if (ctx?.waitUntil) ctx.waitUntil(job); else await job;
}
export async function deliverOne(env, id) {
  const w = await one(env, 'SELECT * FROM webhook_queue WHERE id=? AND done=0', id);
  if (!w) return;
  const m = await one(env, 'SELECT webhook_url, webhook_secret FROM merchants WHERE id=?', w.merchant_id);
  if (!m?.webhook_url) return run(env, 'UPDATE webhook_queue SET done=1, last_error=? WHERE id=?', 'no url', id);
  const secret = await open(env, m.webhook_secret);
  const t = Math.floor(now() / 1000);
  const sig = await hmacHex(secret, `${t}.${w.body}`);
  let status = 0, err = null;
  try {
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 15000);
    const res = await fetch(m.webhook_url, {
      method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'PayHub-Webhook/1.0', 'X-PayHub-Signature': `t=${t},v1=${sig}`, 'X-PayHub-Event': w.event },
      body: w.body,
    });
    clearTimeout(timer);
    status = res.status;
  } catch (e) { err = String(e.message || e).slice(0, 300); }
  const ok = status >= 200 && status < 300;
  const attempts = w.attempts + 1;
  const done = ok || attempts > BACKOFF.length ? 1 : 0;
  await run(env, 'UPDATE webhook_queue SET attempts=?, last_status=?, last_error=?, done=?, next_at=? WHERE id=?',
    attempts, status, err, done, now() + (BACKOFF[attempts - 1] || 0) * 1000, id);
}

// ---------- Manual payments: match against SMS inbox ----------
export async function tryMatchManual(env, ctx, p) {
  if (!p.manual || FINAL.includes(p.status)) return false;
  const { channel, trx } = p.manual;
  const mo = await one(env, 'SELECT org_id FROM merchants WHERE id=?', p.merchant_id);
  const s = await one(env, 'SELECT * FROM sms_inbox WHERE merchant_id IN (?, ?) AND trx=? AND matched_payment IS NULL ORDER BY id', p.merchant_id, 'org:' + (mo?.org_id || 'none'), trx);
  if (!s) return false;
  if (s.channel !== channel) { await event(env, p, 'manual.channel_mismatch', { sms: s.channel, given: channel }); return false; }
  // Short payment: keep it in "verifying" for a human to decide (customer may top up or need a refund).
  if (s.amount < p.amount) { await event(env, p, 'manual.underpaid', { expected: p.amount, got: s.amount }); return false; }
  const conf = (await providerCfg(env, p.merchant_id, 'manual', p.mode)).cfg || {};
  const cap = Number(conf.auto_approve_max || 0) * 100;
  if (cap && p.amount > cap) { await event(env, p, 'manual.needs_review', { reason: 'amount above auto-approve limit' }); return false; }
  const claim = await env.DB.prepare('UPDATE sms_inbox SET matched_payment=? WHERE id=? AND matched_payment IS NULL RETURNING id').bind(p.id, s.id).first();
  if (!claim) return false;
  const st = await finalize(env, ctx, p, { status: 'paid', trx: `${channel}:${trx}`, amount: s.amount }, 'sms');
  if (st !== 'paid') await run(env, 'UPDATE sms_inbox SET matched_payment=NULL WHERE id=?', s.id);
  return st === 'paid';
}

export async function newWebhookSecret(env) {
  const raw = 'whsec_' + [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { raw, sealed: await seal(env, raw) };
}

// ---------- Payment links / invoices: count a paid payment against its link ----------
async function linkPaid(env, pay) {
  await run(env, `UPDATE links SET uses=uses+1, collected=collected+?, updated=?,
    status = CASE WHEN kind='invoice' OR (max_uses IS NOT NULL AND uses+1>=max_uses) THEN 'paid' ELSE status END WHERE id=?`, pay.amount, now(), pay.link_id);
}

// ---------- Telegram notifications (merchant's own bot; token stored encrypted) ----------
const tgEsc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const tk = (p) => '৳' + (p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export async function tgConfig(env, merchantId) {
  const r = await one(env, 'SELECT v FROM settings WHERE k=?', 'tg:' + merchantId);
  return r ? (await open(env, r.v)) || null : null;
}
export async function tgSend(token, chatId, text) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 10000);
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
    });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw new Error(j.description || 'Telegram error ' + r.status);
    return j;
  } finally { clearTimeout(t); }
}
const NOTE = {
  'payment.paid': ['✅', 'পেমেন্ট সফল', 'paid'],
  'payment.verifying': ['⏳', 'যাচাই দরকার (TrxID মেলেনি)', 'verifying'],
  'payment.refunded': ['↩️', 'রিফান্ড হয়েছে', 'refunded'],
  'payment.failed': ['❌', 'পেমেন্ট ব্যর্থ', 'failed'],
  'payment.cancelled': ['🚫', 'পেমেন্ট বাতিল', 'failed'],
};
export async function notify(env, ctx, p, type) {
  const n = NOTE[type]; if (!n) return;
  const c = await tgConfig(env, p.merchant_id);
  if (!c?.token || !c.chat_id || !c.events?.[n[2]]) return;
  const m = await one(env, 'SELECT name FROM merchants WHERE id=?', p.merchant_id);
  const cu = p.customer || {};
  const trx = p.provider_trx || (p.manual ? `${p.manual.channel}:${p.manual.trx}` : '');
  const text = [`${n[0]} <b>${n[1]}</b>${p.mode === 'test' ? ' (টেস্ট)' : ''}`, `🏪 ${tgEsc(m?.name)}`, `💰 <b>${tk(p.amount)}</b>${type === 'payment.refunded' ? ` (রিফান্ড মোট ${tk(p.refunded)})` : ''}`,
    `🧾 অর্ডার: ${tgEsc(p.order_id)}`, p.method ? `💳 ${tgEsc(p.method)}${trx ? ' · <code>' + tgEsc(trx) + '</code>' : ''}` : '',
    cu.name || cu.phone ? `👤 ${tgEsc(cu.name || '')} ${tgEsc(cu.phone || '')}` : '', `🔗 ${env.PUBLIC_URL}/app#pay=${p.id}`].filter(Boolean).join('\n');
  const job = tgSend(c.token, c.chat_id, text).catch((e) => event(env, p, 'telegram.error', { error: String(e.message).slice(0, 200) }));
  if (ctx?.waitUntil) ctx.waitUntil(job); else await job;
}
