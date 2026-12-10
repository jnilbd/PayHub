// PayHub — legal payment orchestration hub. Money always settles directly into each merchant's own
// bKash / Nagad / SSLCOMMERZ / aamarPay / shurjoPay / bank account. PayHub never holds funds.
import { PROVIDERS, UPCOMING } from './providers/index.js';
import { CHANNELS } from './providers/manual.js';
import { sha256, rand, id as newId, seal, open, hashPassword, checkPassword, newTotpSecret, checkTotp, hmacHex, safeEq } from './crypto.js';
import { now, one, all, run, FINAL, rowToPayment, publicPayment, event, audit, providerCfg, enabledMethods, finalize, queueWebhook, deliverOne, tryMatchManual, newWebhookSecret, tgConfig, tgSend } from './core.js';
import { createLink, linkOut, linkPage, linkPay, receiptPage, receiptUrl, qrSvg, linkPayments } from './links.js';
import { parseSms } from './sms.js';
import { checkoutPage, resultPage } from './ui/checkout.js';
import DASHBOARD from './ui/dashboard.html';
import SDK from './ui/sdk.js.txt';
import DOCS from './ui/docs.html';
import LANDING from './ui/landing.html';
import LEGAL from './ui/legal.html';
import { TERMS, PRIVACY } from './ui/legal.js';

const PAY_TTL = 30 * 60 * 1000; // checkout link lifetime
const SESSION_TTL = 12 * 3600 * 1000;

// ---------------- responses & helpers ----------------
const SEC = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
const J = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEC, ...extra } });
const E = (msg, status = 400, code) => J({ error: msg, code: code || 'error' }, status);
function html(body, nonce, extraCsp = '') {
  return new Response(body, { headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...SEC,
    'Content-Security-Policy': `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' https: data:; connect-src 'self'; form-action 'self' https:; frame-ancestors 'none'; base-uri 'none'${extraCsp}`,
  } });
}
const redirect = (url, status = 302) => new Response(null, { status, headers: { Location: url, ...SEC } });
const ipOf = (req) => req.headers.get('CF-Connecting-IP') || '0.0.0.0';
const cookie = (req, name) => (req.headers.get('Cookie') || '').split(/;\s*/).map((c) => c.split('=')).find(([k]) => k === name)?.[1];
async function body(req) {
  const ct = req.headers.get('Content-Type') || '';
  if (ct.includes('application/json')) return req.json().catch(() => ({}));
  if (ct.includes('form')) { const f = await req.formData(); return Object.fromEntries([...f.entries()].map(([k, v]) => [k, String(v)])); }
  return {};
}
const toPoisha = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
function hostOf(u) { try { const x = new URL(u); return x.protocol === 'https:' || x.hostname === 'localhost' ? x.hostname : null; } catch { return null; } }
function hostAllowed(merchant, u) {
  const h = hostOf(u); if (!h) return false;
  const list = JSON.parse(merchant.allowed_hosts || '[]');
  return list.some((a) => h === a || h.endsWith('.' + a));
}
function addQuery(u, q) { const x = new URL(u); for (const [k, v] of Object.entries(q)) x.searchParams.set(k, v); return x.toString(); }

// Fixed-window rate limiter in D1.
async function limited(env, key, max, windowSec) {
  const t = now();
  const r = await env.DB.prepare(`INSERT INTO hits(k,n,reset) VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET
    n = CASE WHEN reset < ? THEN 1 ELSE n+1 END, reset = CASE WHEN reset < ? THEN ? ELSE reset END RETURNING n`)
    .bind(key, t + windowSec * 1000, t, t, t + windowSec * 1000).first();
  return r.n > max;
}

// ---------------- auth ----------------
async function apiAuth(env, req) {
  const h = req.headers.get('Authorization') || '';
  const key = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!/^sk_(test|live)_[A-Za-z0-9]{32}$/.test(key)) return null;
  const k = await one(env, 'SELECT * FROM api_keys WHERE key_hash=? AND revoked=0', await sha256(key));
  if (!k) return null;
  const m = await one(env, "SELECT * FROM merchants WHERE id=? AND status='active'", k.merchant_id);
  if (!m) return null;
  await run(env, 'UPDATE api_keys SET last_used=? WHERE id=?', now(), k.id);
  return { key: k, merchant: m, mode: k.mode };
}
async function sessionUser(env, req) {
  const tok = cookie(req, 'ph_s');
  if (!tok) return null;
  const s = await one(env, 'SELECT * FROM sessions WHERE token_hash=? AND expires>?', await sha256(tok), now());
  if (!s) return null;
  const u = await one(env, 'SELECT id,email,name,role,merchant_id,org_id,totp_secret IS NOT NULL AS totp FROM users WHERE id=?', s.user_id);
  if (!u) return null;
  const org = u.org_id ? await one(env, 'SELECT id,name,status,plan FROM orgs WHERE id=?', u.org_id) : null;
  u.org = org;
  if (u.role === 'owner') u.mids = null;
  else if (u.role === 'admin') u.mids = (await all(env, 'SELECT id FROM merchants WHERE org_id=?', u.org_id)).map((r) => r.id);
  else u.mids = u.merchant_id ? [u.merchant_id] : [];
  return u;
}
const canSee = (u, merchantId) => u && (u.role === 'owner' || (u.mids || []).includes(merchantId));
const isAdmin = (u) => u.role === 'owner' || u.role === 'admin';
/** SQL filter limiting rows to the shops this user may see (optionally one shop). */
function scope(u, mid, col = 'merchant_id') {
  if (u.role === 'owner') return mid ? [`${col}=?`, [mid]] : ['1=1', []];
  if (mid) { if (!u.mids.includes(mid)) throw Object.assign(new Error('forbidden'), { status: 403 }); return [`${col}=?`, [mid]]; }
  if (!u.mids.length) return ['1=0', []];
  return [`${col} IN (${u.mids.map(() => '?').join(',')})`, [...u.mids]];
}
const orgKey = (orgId) => 'org:' + (orgId || 'none');
const MAX_SHOPS = 25;

// ---------------- payments ----------------
async function loadPayment(env, pid) { return rowToPayment(await one(env, 'SELECT * FROM payments WHERE id=?', pid)); }
const urlsFor = (env, provider, pid) => ({ callback: `${env.PUBLIC_URL}/cb/${provider}/${pid}`, ipn: `${env.API_URL}/ipn/${provider}/${pid}` });
function returnUrl(p) {
  const ok = FINAL.includes(p.status);
  const base = ok ? p.success_url : p.cancel_url || p.success_url;
  return base ? addQuery(base, { payment_id: p.id, order_id: p.order_id, status: p.status }) : null;
}

async function createPayment(env, auth, b, idem) {
  const m = auth.merchant;
  const amount = toPoisha(b.amount);
  if (!Number.isInteger(amount) || amount < 100 || amount > 50000000) return E('amount 1 থেকে 5,00,000 টাকার মধ্যে হতে হবে', 422, 'invalid_amount');
  if ((b.currency || 'BDT').toUpperCase() !== 'BDT') return E('এখন শুধু BDT সাপোর্টেড', 422, 'invalid_currency');
  const orderId = String(b.order_id || '').trim();
  if (!orderId || orderId.length > 64) return E('order_id দরকার (সর্বোচ্চ ৬৪ অক্ষর)', 422, 'invalid_order_id');
  for (const k of ['success_url', 'cancel_url']) if (b[k] && !hostAllowed(m, b[k])) return E(`${k} এর ডোমেইন অনুমোদিত নয় — ড্যাশবোর্ডে Allowed domains-এ যোগ করুন`, 422, 'url_not_allowed');
  if (!b.success_url) return E('success_url দরকার', 422, 'missing_success_url');
  if (idem) {
    const ex = await one(env, 'SELECT * FROM payments WHERE merchant_id=? AND idem_key=?', m.id, idem);
    if (ex) return J({ ...publicPayment(rowToPayment(ex)), checkout_url: `${env.PUBLIC_URL}/c/${ex.id}` });
  }
  const c = b.customer || {};
  const customer = { name: String(c.name || '').slice(0, 80), phone: String(c.phone || '').replace(/[^\d+]/g, '').slice(0, 15), email: String(c.email || '').slice(0, 120), address: String(c.address || '').slice(0, 200), city: String(c.city || '').slice(0, 60) };
  const meta = b.metadata && typeof b.metadata === 'object' ? JSON.stringify(b.metadata).slice(0, 2000) : '{}';
  const pid = newId('pay'), t = now();
  await run(env, `INSERT INTO payments(id,merchant_id,mode,order_id,amount,currency,status,customer,description,metadata,success_url,cancel_url,idem_key,expires,created,updated)
    VALUES(?,?,?,?,?,'BDT','created',?,?,?,?,?,?,?,?,?)`, pid, m.id, auth.mode, orderId, amount, JSON.stringify(customer),
    String(b.description || '').slice(0, 200) || null, meta, b.success_url, b.cancel_url || null, idem || null, t + PAY_TTL, t, t);
  const p = await loadPayment(env, pid);
  await event(env, p, 'payment.created', { by: auth.key.prefix });
  return J({ ...publicPayment(p), checkout_url: `${env.PUBLIC_URL}/c/${pid}` }, 201);
}

async function startProvider(env, req, p, method) {
  if (method === 'manual') return E('ভুল মাধ্যম');
  const P = PROVIDERS[method];
  if (!P) return E('এই মাধ্যম পাওয়া যায়নি');
  const c = await providerCfg(env, p.merchant_id, method, p.mode);
  if (!c.enabled) return E('এই মাধ্যম এখন বন্ধ আছে');
  try {
    const r = await P.create({ cfg: c.cfg, test: p.mode === 'test', payment: p, urls: urlsFor(env, method, p.id), ip: ipOf(req) });
    await run(env, "UPDATE payments SET status='pending', method=?, provider_ref=?, updated=? WHERE id=?", method, r.ref, now(), p.id);
    await event(env, p, 'checkout.started', { method });
    return J({ redirect: r.redirect });
  } catch (e) {
    await event(env, p, 'checkout.error', { method, error: String(e.message).slice(0, 300) });
    return E('এই মুহূর্তে ' + P.name + ' চালু করা যাচ্ছে না। অন্য মাধ্যম চেষ্টা করুন।', 502);
  }
}

async function submitManual(env, ctx, p, b) {
  const channel = String(b.channel || '');
  if (!CHANNELS[channel]) return E('মাধ্যম ঠিক নেই');
  const trx = String(b.trx || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const sender = String(b.sender || '').replace(/[^\d]/g, '').slice(-11);
  if (trx.length < 6 || trx.length > 20) return E('TrxID ঠিক নেই');
  const c = await providerCfg(env, p.merchant_id, 'manual', p.mode);
  if (!c.enabled) return E('ম্যানুয়াল পেমেন্ট বন্ধ আছে');
  const used = await one(env, "SELECT id FROM payments WHERE merchant_id=? AND id<>? AND status NOT IN ('failed','cancelled','expired') AND (provider_trx=? OR json_extract(manual,'$.trx')=?)", p.merchant_id, p.id, `${channel}:${trx}`, trx);
  if (used) return E('এই TrxID আগে ব্যবহার হয়েছে');
  const manual = { channel, trx, sender, at: now() };
  await run(env, "UPDATE payments SET status='verifying', method='manual', manual=?, updated=? WHERE id=?", JSON.stringify(manual), now(), p.id);
  p = await loadPayment(env, p.id);
  await event(env, p, 'manual.submitted', manual);
  await tryMatchManual(env, ctx, p);
  p = await loadPayment(env, p.id);
  if (p.status === 'verifying') await queueWebhook(env, ctx, p, 'payment.verifying');
  return J({ status: p.status, return_url: returnUrl(p) });
}

async function handleReturn(env, ctx, req, provider, pid, isIpn) {
  const url = new URL(req.url);
  const p = await loadPayment(env, pid);
  if (!p || p.method !== provider) return isIpn ? E('not found', 404) : html(resultPage({ title: 'পেমেন্ট পাওয়া যায়নি', text: '', nonce: rand(16) }), rand(16));
  const P = PROVIDERS[provider];
  const post = req.method === 'POST' ? await body(req) : {};
  let st = p.status;
  if (!FINAL.includes(p.status)) {
    const c = await providerCfg(env, p.merchant_id, provider, p.mode);
    const ctxp = { cfg: c.cfg, test: p.mode === 'test', payment: p };
    try {
      const res = isIpn ? (P.ipn ? await P.ipn(ctxp, post) : await P.query(ctxp)) : await P.callback(ctxp, url, post);
      st = await finalize(env, ctx, p, res, isIpn ? 'ipn' : 'return');
    } catch (e) { await event(env, p, 'verify.error', { error: String(e.message).slice(0, 300) }); }
  }
  if (isIpn) return J({ ok: true });
  const np = await loadPayment(env, pid);
  const back = returnUrl(np);
  const nonce = rand(16);
  if (np.status === 'paid') return back ? redirect(back, 303) : html(resultPage({ title: 'পেমেন্ট সফল', text: 'ধন্যবাদ!', ok: true, nonce }), nonce);
  if (np.status === 'pending' || np.status === 'created') return html(resultPage({ title: 'পেমেন্ট যাচাই হচ্ছে', text: 'কয়েক মিনিটের মধ্যে নিশ্চিত হবে।', back, nonce }), nonce);
  // failed/cancelled: back to checkout so the customer can try another method
  if (!FINAL.includes(np.status) && np.expires > now()) {
    await run(env, "UPDATE payments SET status='created', method=NULL, provider_ref=NULL, updated=? WHERE id=? AND status IN ('failed','cancelled')", now(), pid);
    return redirect(`${env.PUBLIC_URL}/c/${pid}?r=${st}`, 303);
  }
  return back ? redirect(back, 303) : html(resultPage({ title: 'পেমেন্ট হয়নি', text: '', nonce }), nonce);
}

// ---------------- device (SMS app) ----------------
async function deviceAuth(env, req, raw) {
  const dev = req.headers.get('X-Device') || '', ts = +(req.headers.get('X-Time') || 0), sig = req.headers.get('X-Sig') || '';
  if (!dev || Math.abs(now() - ts) > 5 * 60 * 1000) return null;
  const d = await one(env, 'SELECT * FROM devices WHERE id=? AND revoked=0 AND paired=1', dev);
  if (!d) return null;
  const secret = await open(env, d.secret);
  if (!safeEq(await hmacHex(secret, `${ts}.${raw}`), sig)) return null;
  await run(env, 'UPDATE devices SET last_seen=? WHERE id=?', now(), d.id);
  if (d.last_seen && now() - d.last_seen > 2 * 3600 * 1000) await run(env, 'DELETE FROM settings WHERE k=?', 'devoff:' + d.id);
  return d;
}

// ---------------- dashboard API ----------------
async function dashApi(env, ctx, req, url, p) {
  const ip = ipOf(req);
  const method = req.method;
  if (method !== 'GET') { // CSRF: same-origin JSON only
    const o = req.headers.get('Origin');
    if (o && new URL(o).host !== url.host) return E('forbidden', 403);
    if (!(req.headers.get('Content-Type') || '').includes('application/json') && method !== 'DELETE') return E('json only', 415);
  }
  const b = method === 'GET' || method === 'DELETE' ? {} : await body(req);

  if (p === '/api/setup' && method === 'POST') {
    if (await one(env, "SELECT id FROM users WHERE role='owner'")) return E('সেটআপ আগেই হয়ে গেছে', 409);
    if (!env.SETUP_TOKEN || !safeEq(b.token, env.SETUP_TOKEN)) return E('ভুল সেটআপ টোকেন', 403);
    if (String(b.password || '').length < 10) return E('পাসওয়ার্ড কমপক্ষে ১০ অক্ষর');
    const uid = newId('usr');
    await run(env, "INSERT OR IGNORE INTO orgs(id,name,status,plan,created) VALUES('org_main','PayHub (মালিক)','active','owner',?)", now());
    await run(env, "INSERT INTO users(id,email,name,pass_hash,role,org_id,created) VALUES(?,?,?,?,'owner','org_main',?)", uid, String(b.email).toLowerCase().trim(), b.name || 'Owner', await hashPassword(b.password), now());
    await audit(env, { id: uid }, null, 'setup', null, ip);
    return J({ ok: true });
  }
  if (p === '/api/status' && method === 'GET') return J({ setup: !!(await one(env, "SELECT id FROM users WHERE role='owner'")), signup_open: env.SIGNUP_OPEN !== 'false' });

  if (p === '/api/signup' && method === 'POST') {
    if (env.SIGNUP_OPEN === 'false') return E('এই মুহূর্তে নতুন অ্যাকাউন্ট খোলা বন্ধ আছে', 403);
    if (await limited(env, 'signup:' + ip, 4, 3600)) return E('অনেকবার চেষ্টা হয়েছে, এক ঘণ্টা পর আবার চেষ্টা করুন', 429);
    if (b.website) return E('invalid', 400); // honeypot field — bots fill it
    const email = String(b.email || '').toLowerCase().trim();
    const name = String(b.name || '').trim().slice(0, 80);
    const shop = String(b.shop || '').trim().slice(0, 80);
    const phone = String(b.phone || '').replace(/[^\d+]/g, '').slice(0, 15);
    if (!/^[^\s@]{1,64}@[^\s@]{1,255}\.[a-z]{2,}$/i.test(email)) return E('সঠিক ইমেইল দিন');
    if (!name) return E('আপনার নাম দিন');
    if (!shop) return E('দোকান / ব্যবসার নাম দিন');
    if (!/^(\+?88)?01[3-9]\d{8}$/.test(phone)) return E('সঠিক মোবাইল নম্বর দিন (01XXXXXXXXX)');
    if (String(b.password || '').length < 10) return E('পাসওয়ার্ড কমপক্ষে ১০ অক্ষর');
    if (!b.agree) return E('শর্তাবলীতে সম্মতি দিন');
    if (await one(env, 'SELECT id FROM users WHERE email=?', email)) return E('এই ইমেইলে আগেই অ্যাকাউন্ট আছে — লগইন করুন', 409);
    const oid = newId('org'), uid = newId('usr'), mid = newId('mer'), ws = await newWebhookSecret(env), t = now();
    const site = String(b.site_url || '').trim().slice(0, 200);
    const host = site.replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
    await run(env, 'INSERT INTO orgs(id,name,phone,status,plan,created) VALUES(?,?,?,?,?,?)', oid, shop, phone, 'active', 'free', t);
    await run(env, "INSERT INTO users(id,email,name,pass_hash,role,org_id,created) VALUES(?,?,?,?,'admin',?,?)", uid, email, name, await hashPassword(b.password), oid, t);
    await run(env, 'INSERT INTO merchants(id,org_id,name,site_url,allowed_hosts,webhook_secret,brand_color,created) VALUES(?,?,?,?,?,?,?,?)',
      mid, oid, shop, site ? (/^https?:\/\//.test(site) ? site : 'https://' + site) : null, JSON.stringify(host ? [host] : []), ws.sealed, '#0f766e', t);
    await audit(env, { id: uid }, mid, 'signup', email, ip);
    const tok = rand(40);
    await run(env, 'INSERT INTO sessions(token_hash,user_id,expires,ip,ua) VALUES(?,?,?,?,?)', await sha256(tok), uid, t + SESSION_TTL, ip, (req.headers.get('User-Agent') || '').slice(0, 200));
    return J({ ok: true, merchant_id: mid }, 201, { 'Set-Cookie': `ph_s=${tok}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_TTL / 1000}` });
  }

  if (p === '/api/login' && method === 'POST') {
    if (await limited(env, 'login:' + ip, 15, 900)) return E('অনেকবার চেষ্টা হয়েছে, ১৫ মিনিট পর আবার চেষ্টা করুন', 429);
    const u = await one(env, 'SELECT * FROM users WHERE email=?', String(b.email || '').toLowerCase().trim());
    if (!u) { await checkPassword('x', 'pbkdf2$1000$AAAA$AAAA').catch(() => {}); return E('ইমেইল বা পাসওয়ার্ড ভুল', 401); }
    if (u.locked_until > now()) return E('অ্যাকাউন্ট সাময়িক লক — পরে চেষ্টা করুন', 423);
    if (!(await checkPassword(String(b.password || ''), u.pass_hash))) {
      const f = u.failed + 1;
      await run(env, 'UPDATE users SET failed=?, locked_until=? WHERE id=?', f >= 6 ? 0 : f, f >= 6 ? now() + 15 * 60 * 1000 : 0, u.id);
      await audit(env, u, u.merchant_id, 'login.fail', null, ip);
      return E('ইমেইল বা পাসওয়ার্ড ভুল', 401);
    }
    if (u.totp_secret) {
      if (!b.totp) return J({ need_totp: true });
      if (!(await checkTotp(await open(env, u.totp_secret), b.totp))) return E('২-ধাপের কোড ভুল', 401);
    }
    await run(env, 'UPDATE users SET failed=0, locked_until=0 WHERE id=?', u.id);
    const tok = rand(40);
    await run(env, 'INSERT INTO sessions(token_hash,user_id,expires,ip,ua) VALUES(?,?,?,?,?)', await sha256(tok), u.id, now() + SESSION_TTL, ip, (req.headers.get('User-Agent') || '').slice(0, 200));
    await audit(env, u, u.merchant_id, 'login', null, ip);
    return J({ ok: true }, 200, { 'Set-Cookie': `ph_s=${tok}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_TTL / 1000}` });
  }

  const u = await sessionUser(env, req);
  if (!u) return E('লগইন করুন', 401, 'unauthenticated');
  const owner = u.role === 'owner';
  if (!owner && u.org?.status === 'suspended' && p !== '/api/me' && p !== '/api/logout') return E('আপনার অ্যাকাউন্ট সাময়িক স্থগিত আছে — সাপোর্টে যোগাযোগ করুন', 403, 'suspended');
  const mustSee = (mid) => { if (!canSee(u, mid)) throw Object.assign(new Error('forbidden'), { status: 403 }); };
  const seg = p.split('/').filter(Boolean); // ['api', ...]

  if (p === '/api/logout') { await run(env, 'DELETE FROM sessions WHERE token_hash=?', await sha256(cookie(req, 'ph_s'))); return J({ ok: true }, 200, { 'Set-Cookie': 'ph_s=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict' }); }
  if (p === '/api/me') return J({ user: { ...u, mids: undefined }, signup_open: env.SIGNUP_OPEN !== 'false', providers: Object.values(PROVIDERS).map((x) => ({ id: x.id, name: x.name, kind: x.kind, fields: x.fields, sandbox: !!x.sandbox })), upcoming: UPCOMING, channels: CHANNELS, api_url: env.API_URL, public_url: env.PUBLIC_URL });
  if (p === '/api/me/password' && method === 'POST') {
    const full = await one(env, 'SELECT * FROM users WHERE id=?', u.id);
    if (!(await checkPassword(String(b.old || ''), full.pass_hash))) return E('পুরনো পাসওয়ার্ড ভুল', 403);
    if (String(b.new || '').length < 10) return E('নতুন পাসওয়ার্ড কমপক্ষে ১০ অক্ষর');
    await run(env, 'UPDATE users SET pass_hash=? WHERE id=?', await hashPassword(b.new), u.id);
    await run(env, 'DELETE FROM sessions WHERE user_id=? AND token_hash<>?', u.id, await sha256(cookie(req, 'ph_s')));
    await audit(env, u, u.merchant_id, 'password.change', null, ip);
    return J({ ok: true });
  }
  if (p === '/api/me/totp/start' && method === 'POST') {
    const s = newTotpSecret();
    await run(env, "INSERT OR REPLACE INTO settings(k,v) VALUES(?,?)", 'totp_pending:' + u.id, await seal(env, s));
    return J({ secret: s, uri: `otpauth://totp/PayHub:${encodeURIComponent(u.email)}?secret=${s}&issuer=PayHub` });
  }
  if (p === '/api/me/totp/enable' && method === 'POST') {
    const r = await one(env, 'SELECT v FROM settings WHERE k=?', 'totp_pending:' + u.id);
    if (!r) return E('আগে কোড তৈরি করুন');
    const s = await open(env, r.v);
    if (!(await checkTotp(s, b.code))) return E('কোড মেলেনি');
    await run(env, 'UPDATE users SET totp_secret=? WHERE id=?', await seal(env, s), u.id);
    await run(env, 'DELETE FROM settings WHERE k=?', 'totp_pending:' + u.id);
    await audit(env, u, u.merchant_id, 'totp.enable', null, ip);
    return J({ ok: true });
  }

  // Merchants
  if (p === '/api/merchants' && method === 'GET') {
    const [w, a] = scope(u, null, 'id');
    const rows = await all(env, `SELECT * FROM merchants WHERE ${w} ORDER BY created DESC`, ...a);
    return J(rows.map(({ webhook_secret, ...m }) => ({ ...m, allowed_hosts: JSON.parse(m.allowed_hosts || '[]') })));
  }
  if (p === '/api/merchants' && method === 'POST') {
    if (!isAdmin(u)) return E('শুধু অ্যাকাউন্টের মালিক নতুন দোকান তৈরি করতে পারে', 403);
    if (!String(b.name || '').trim()) return E('নাম দিন');
    if (!owner && (u.mids || []).length >= MAX_SHOPS) return E(`একটা অ্যাকাউন্টে সর্বোচ্চ ${MAX_SHOPS}টা দোকান`, 403);
    const mid = newId('mer'), ws = await newWebhookSecret(env);
    const hosts = [...new Set(String(b.allowed_hosts || '').split(/[\s,]+/).map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean))];
    await run(env, 'INSERT INTO merchants(id,org_id,name,site_url,allowed_hosts,webhook_url,webhook_secret,logo_url,brand_color,created) VALUES(?,?,?,?,?,?,?,?,?,?)',
      mid, u.org_id, String(b.name).trim(), b.site_url || null, JSON.stringify(hosts), b.webhook_url || null, ws.sealed, b.logo_url || null, b.brand_color || '#0f766e', now());
    await audit(env, u, mid, 'merchant.create', b.name, ip);
    return J({ id: mid, webhook_secret: ws.raw }, 201);
  }
  if (seg[1] === 'merchants' && seg[2]) {
    const mid = seg[2]; mustSee(mid);
    const m = await one(env, 'SELECT * FROM merchants WHERE id=?', mid);
    if (!m) return E('পাওয়া যায়নি', 404);
    if (seg.length === 3 && method === 'PATCH') {
      const f = {};
      for (const k of ['name', 'site_url', 'webhook_url', 'logo_url', 'brand_color']) if (k in b) f[k] = b[k] ? String(b[k]).slice(0, 300) : null;
      if ('allowed_hosts' in b) f.allowed_hosts = JSON.stringify([...new Set((Array.isArray(b.allowed_hosts) ? b.allowed_hosts : String(b.allowed_hosts).split(/[\s,]+/)).map((h) => String(h).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean))]);
      if (owner && 'status' in b) f.status = b.status === 'suspended' ? 'suspended' : 'active';
      if (f.webhook_url && !/^https:\/\//.test(f.webhook_url)) return E('webhook URL https হতে হবে');
      const keys = Object.keys(f);
      if (keys.length) await run(env, `UPDATE merchants SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`, ...keys.map((k) => f[k]), mid);
      await audit(env, u, mid, 'merchant.update', keys.join(','), ip);
      return J({ ok: true });
    }
    if (seg[3] === 'webhook-secret' && method === 'POST') {
      const ws = await newWebhookSecret(env);
      await run(env, 'UPDATE merchants SET webhook_secret=? WHERE id=?', ws.sealed, mid);
      await audit(env, u, mid, 'webhook.rotate', null, ip);
      return J({ webhook_secret: ws.raw });
    }
    if (seg[3] === 'webhook-test' && method === 'POST') {
      if (!m.webhook_url) return E('আগে Webhook URL দিন');
      await queueWebhook(env, ctx, { id: 'pay_test_webhook', merchant_id: mid, mode: 'test', order_id: 'TEST', amount: 100, currency: 'BDT', status: 'paid', method: 'test', provider_trx: 'TEST', refunded: 0, customer: {}, description: 'Webhook test', metadata: {}, created: now(), expires: now(), paid_at: now() }, 'webhook.test');
      return J({ ok: true });
    }
    if (seg[3] === 'keys') {
      if (method === 'GET') return J(await all(env, 'SELECT id,mode,prefix,label,last_used,revoked,created FROM api_keys WHERE merchant_id=? ORDER BY created DESC', mid));
      if (method === 'POST') {
        const mode = b.mode === 'live' ? 'live' : 'test';
        const raw = `sk_${mode}_${rand(32)}`;
        await run(env, 'INSERT INTO api_keys(id,merchant_id,mode,prefix,key_hash,label,created) VALUES(?,?,?,?,?,?,?)', newId('key'), mid, mode, raw.slice(0, 12), await sha256(raw), String(b.label || '').slice(0, 60), now());
        await audit(env, u, mid, 'key.create', mode, ip);
        return J({ key: raw }, 201);
      }
      if (method === 'DELETE' && seg[4]) { await run(env, 'UPDATE api_keys SET revoked=1 WHERE id=? AND merchant_id=?', seg[4], mid); await audit(env, u, mid, 'key.revoke', seg[4], ip); return J({ ok: true }); }
    }
    if (seg[3] === 'providers') {
      if (method === 'GET') {
        const out = [];
        for (const P of Object.values(PROVIDERS)) for (const mode of ['test', 'live']) {
          const r = await one(env, 'SELECT * FROM provider_configs WHERE merchant_id=? AND provider=? AND mode=?', mid, P.id, mode);
          const cfg = r ? (await open(env, r.config)) || {} : {};
          const masked = {};
          for (const [k, v] of Object.entries(cfg)) {
            const f = P.fields.find((x) => x.k === k);
            masked[k] = f?.secret ? (v ? '••••' + String(v).slice(-4) : '') : v;
          }
          out.push({ provider: P.id, mode, enabled: r ? !!r.enabled : false, configured: !!r, config: masked, demo: !r && mode === 'test' && !!P.sandbox });
        }
        return J(out);
      }
      if (method === 'PUT' && seg[4] && seg[5]) {
        const P = PROVIDERS[seg[4]]; const mode = seg[5] === 'live' ? 'live' : 'test';
        if (!P) return E('provider নেই', 404);
        const prev = await one(env, 'SELECT * FROM provider_configs WHERE merchant_id=? AND provider=? AND mode=?', mid, P.id, mode);
        const old = prev ? (await open(env, prev.config)) || {} : {};
        let cfg;
        if (P.id === 'manual') {
          const ch = (Array.isArray(b.config?.channels) ? b.config.channels : []).filter((c) => CHANNELS[c.channel] && c.channel !== 'bank')
            .map((c) => ({ channel: c.channel, number: String(c.number || '').replace(/[^\d]/g, '').slice(0, 14), type: ['personal', 'merchant', 'agent'].includes(c.type) ? c.type : 'personal', note: String(c.note || '').slice(0, 120) }));
          const cleanBank = (bk) => ({ bank: String(bk.bank || '').slice(0, 80), account_name: String(bk.account_name || '').slice(0, 80), account_no: String(bk.account_no || '').replace(/[^\d\-]/g, '').slice(0, 30), branch: String(bk.branch || '').slice(0, 80), routing: String(bk.routing || '').replace(/\D/g, '').slice(0, 20), swift: String(bk.swift || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11) });
          const rawBanks = Array.isArray(b.config?.banks) ? b.config.banks : b.config?.bank ? [b.config.bank] : [];
          const banks = rawBanks.slice(0, 3).map(cleanBank).filter((x) => x.account_no);
          cfg = { channels: ch, banks, bank: banks[0] || {}, auto_approve_max: Math.max(0, Number(b.config?.auto_approve_max) || 0) };
        } else {
          cfg = {};
          for (const f of P.fields) {
            const v = String(b.config?.[f.k] ?? '').trim();
            cfg[f.k] = f.secret && (v === '' || v.startsWith('••••')) ? old[f.k] || '' : v;
          }
        }
        await run(env, 'INSERT INTO provider_configs(merchant_id,provider,mode,enabled,config,updated) VALUES(?,?,?,?,?,?) ON CONFLICT(merchant_id,provider,mode) DO UPDATE SET enabled=excluded.enabled, config=excluded.config, updated=excluded.updated',
          mid, P.id, mode, b.enabled ? 1 : 0, await seal(env, cfg), now());
        await audit(env, u, mid, 'provider.save', `${P.id}/${mode}/${b.enabled ? 'on' : 'off'}`, ip);
        return J({ ok: true });
      }
    }
    if (seg[3] === 'devices') {
      if (method === 'GET') return J(await all(env, "SELECT id,merchant_id,name,paired,last_seen,revoked,created,pair_expires FROM devices WHERE merchant_id IN (?, ?) ORDER BY created DESC", mid, orgKey(m.org_id)));
      if (method === 'POST') {
        const code = String(Math.floor(100000 + Math.random() * 900000)) + '-' + rand(4).toUpperCase();
        const did = newId('dev');
        await run(env, 'INSERT INTO devices(id,merchant_id,name,secret,pair_code_hash,pair_expires,created) VALUES(?,?,?,?,?,?,?)', did, isAdmin(u) && b.shared ? orgKey(m.org_id) : mid, String(b.name || 'Phone').slice(0, 60), await seal(env, rand(48)), await sha256(code), now() + 15 * 60 * 1000, now());
        await audit(env, u, mid, 'device.create', did, ip);
        return J({ id: did, code, api_url: env.API_URL }, 201);
      }
      if (method === 'DELETE' && seg[4]) { await run(env, `UPDATE devices SET revoked=1 WHERE id=? AND (merchant_id=? ${isAdmin(u) ? 'OR merchant_id=?' : ''})`, seg[4], mid, ...(isAdmin(u) ? [orgKey(m.org_id)] : [])); await audit(env, u, mid, 'device.revoke', seg[4], ip); return J({ ok: true }); }
    }
    if (seg[3] === 'links') {
      if (method === 'GET' && !seg[4]) {
        const kind = url.searchParams.get('kind') === 'invoice' ? 'invoice' : 'link';
        return J((await all(env, 'SELECT * FROM links WHERE merchant_id=? AND kind=? ORDER BY created DESC LIMIT 200', mid, kind)).map((l) => linkOut(env, l)));
      }
      if (method === 'POST' && !seg[4]) {
        const r = await createLink(env, m, b.mode, b, (x) => hostAllowed(m, x));
        if (r.error) return E(r.error, 422);
        await audit(env, u, mid, r.link.kind + '.create', r.link.id, ip);
        return J(linkOut(env, r.link), 201);
      }
      if (seg[4]) {
        const l = await one(env, 'SELECT * FROM links WHERE id=? AND merchant_id=?', seg[4], mid);
        if (!l) return E('পাওয়া যায়নি', 404);
        if (method === 'GET') return J({ ...linkOut(env, l), payments: await linkPayments(env, l.id) });
        if (method === 'PATCH') {
          if (l.status === 'paid' && l.kind === 'invoice') return E('পরিশোধিত ইনভয়েস বদলানো যায় না');
          const st = b.status === 'inactive' ? 'inactive' : 'active';
          await run(env, 'UPDATE links SET status=?, updated=? WHERE id=?', st, now(), l.id);
          await audit(env, u, mid, 'link.' + st, l.id, ip);
          return J({ ok: true });
        }
      }
    }
    if (seg[3] === 'telegram') {
      const key = 'tg:' + mid;
      if (method === 'GET') {
        const c = (await tgConfig(env, mid)) || {};
        return J({ configured: !!c.token, token: c.token ? '••••' + c.token.slice(-4) : '', chat_id: c.chat_id || '', events: c.events || { paid: true, verifying: true, refunded: true, failed: false, device: true, daily: true } });
      }
      if (method === 'PUT') {
        const old = (await tgConfig(env, mid)) || {};
        const tokIn = String(b.token || '').trim();
        const token = !tokIn || tokIn.startsWith('••••') ? old.token : tokIn;
        if (token && !/^\d{5,15}:[A-Za-z0-9_-]{30,50}$/.test(token)) return E('Bot token ঠিক নেই — @BotFather থেকে কপি করুন');
        const chat = String(b.chat_id || '').trim().slice(0, 40);
        if (chat && !/^(-?\d{4,20}|@[A-Za-z0-9_]{4,40})$/.test(chat)) return E('Chat ID ঠিক নেই');
        const ev = {}; for (const k of ['paid', 'verifying', 'refunded', 'failed', 'device', 'daily']) ev[k] = !!b.events?.[k];
        if (!token && !chat) await run(env, 'DELETE FROM settings WHERE k=?', key);
        else await run(env, 'INSERT OR REPLACE INTO settings(k,v) VALUES(?,?)', key, await seal(env, { token, chat_id: chat, events: ev }));
        await audit(env, u, mid, 'telegram.save', null, ip);
        return J({ ok: true });
      }
      if (seg[4] === 'test' && method === 'POST') {
        const c = await tgConfig(env, mid);
        if (!c?.token || !c.chat_id) return E('আগে Bot token ও Chat ID সংরক্ষণ করুন');
        try { await tgSend(c.token, c.chat_id, `✅ <b>PayHub</b> যুক্ত হয়েছে\n🏪 ${m.name.replace(/[<>&]/g, '')}\nএখন থেকে পেমেন্টের খবর এখানে আসবে।`); }
        catch (e) { return E('Telegram: ' + e.message, 502); }
        return J({ ok: true });
      }
      if (seg[4] === 'chats' && method === 'POST') { // help find the chat id: read the bot's latest updates
        const tokIn = String(b.token || '').trim();
        const token = tokIn && !tokIn.startsWith('••••') ? tokIn : (await tgConfig(env, mid))?.token;
        if (!token) return E('আগে Bot token দিন');
        const r = await fetch(`https://api.telegram.org/bot${token}/getUpdates`).then((x) => x.json()).catch(() => ({}));
        if (!r.ok) return E('Telegram: ' + (r.description || 'token ঠিক নেই'), 502);
        const seen = new Map();
        for (const x of r.result || []) { const c = (x.message || x.channel_post || x.my_chat_member)?.chat; if (c) seen.set(c.id, { id: c.id, title: c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username, type: c.type }); }
        return J([...seen.values()]);
      }
    }
    if (seg[3] === 'users' && isAdmin(u)) {
      if (method === 'GET') return J(await all(env, 'SELECT id,email,name,role,created FROM users WHERE merchant_id=?', mid));
      if (method === 'DELETE' && seg[4]) {
        await run(env, "DELETE FROM users WHERE id=? AND merchant_id=? AND role='merchant'", seg[4], mid);
        await run(env, 'DELETE FROM sessions WHERE user_id=?', seg[4]);
        await audit(env, u, mid, 'user.delete', seg[4], ip);
        return J({ ok: true });
      }
      if (method === 'POST') {
        if (String(b.password || '').length < 10) return E('পাসওয়ার্ড কমপক্ষে ১০ অক্ষর');
        try { await run(env, "INSERT INTO users(id,email,name,pass_hash,role,merchant_id,org_id,created) VALUES(?,?,?,?,'merchant',?,?,?)", newId('usr'), String(b.email).toLowerCase().trim(), b.name || '', await hashPassword(b.password), mid, m.org_id, now()); }
        catch { return E('এই ইমেইল আগেই আছে', 409); }
        await audit(env, u, mid, 'user.create', b.email, ip);
        return J({ ok: true }, 201);
      }
    }
  }

  // Payments
  if ((p === '/api/payments' || p === '/api/payments.csv') && method === 'GET') {
    const q = url.searchParams, w = [], a = [];
    const csv = p.endsWith('.csv');
    const mid = q.get('merchant');
    { const [sw, sa] = scope(u, mid || null); w.push(sw); a.push(...sa); }
    if (q.get('status')) { w.push('status=?'); a.push(q.get('status')); }
    if (q.get('mode')) { w.push('mode=?'); a.push(q.get('mode')); }
    if (q.get('q')) { w.push("(id=? OR order_id=? OR provider_trx LIKE ? OR json_extract(manual,'$.trx')=? OR json_extract(customer,'$.phone')=?)"); const s = q.get('q').trim(); a.push(s, s, '%' + s, s.toUpperCase(), s); }
    if (q.get('before')) { w.push('created<?'); a.push(+q.get('before')); }
    const day = (d, end) => { const t = Date.parse(d + 'T00:00:00+06:00'); return Number.isFinite(t) ? t + (end ? 864e5 : 0) : null; };
    if (q.get('from') && day(q.get('from'))) { w.push('created>=?'); a.push(day(q.get('from'))); }
    if (q.get('to') && day(q.get('to'), 1)) { w.push('created<?'); a.push(day(q.get('to'), 1)); }
    const rows = await all(env, `SELECT * FROM payments ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY created DESC LIMIT ${csv ? 5000 : 50}`, ...a);
    if (csv) {
      const [nw, na] = scope(u, null, 'id');
      const names = Object.fromEntries((await all(env, `SELECT id,name FROM merchants WHERE ${nw}`, ...na)).map((x) => [x.id, x.name]));
      const cell = (v) => { const t = String(v ?? ''); return /[",\n]/.test(t) || /^[=+\-@]/.test(t) ? '"' + (/^[=+\-@]/.test(t) ? "'" : '') + t.replace(/"/g, '""') + '"' : t; };
      const head = ['payment_id', 'date', 'shop', 'order_id', 'amount', 'refunded', 'status', 'mode', 'method', 'trx_id', 'customer', 'phone', 'description'];
      const lines = rows.map((r) => { const c = JSON.parse(r.customer || '{}'); const mn = r.manual ? JSON.parse(r.manual) : null;
        return [r.id, new Date(r.created + 6 * 3600e3).toISOString().slice(0, 16).replace('T', ' '), names[r.merchant_id], r.order_id, r.amount / 100, r.refunded / 100, r.status, r.mode, mn ? mn.channel : r.method, r.provider_trx || mn?.trx, c.name, c.phone, r.description].map(cell).join(','); });
      return new Response('\ufeff' + [head.join(','), ...lines].join('\r\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="payhub-payments-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store', ...SEC } });
    }
    return J(rows.map((r) => ({ ...publicPayment(rowToPayment(r)), merchant_id: r.merchant_id, manual: r.manual ? JSON.parse(r.manual) : null })));
  }
  if (p === '/api/stats' && method === 'GET') {
    const q = url.searchParams;
    const mid = q.get('merchant') || (u.role === 'merchant' ? u.merchant_id : null);
    const mode = q.get('mode') === 'test' ? 'test' : 'live';
    const days = [7, 30, 90].includes(+q.get('days')) ? +q.get('days') : 30;
    const [sw, args] = scope(u, mid);
    const where = 'AND ' + sw;
    const t = now(), since = t - days * 864e5, prevSince = since - days * 864e5;
    const PAID = "status IN ('paid','refunded','partially_refunded')";
    const sum = (a, b) => one(env, `SELECT COUNT(*) n, COALESCE(SUM(amount),0) s, COALESCE(SUM(refunded),0) r FROM payments WHERE ${PAID} AND mode=? AND paid_at>=? AND paid_at<? ${where}`, mode, a, b, ...args);
    const dayStart = Date.parse(new Date(t + 6 * 3600e3).toISOString().slice(0, 10) + 'T00:00:00+06:00');
    const [cur, prev, today, tried, verifying, byMethod, daily, recent] = await Promise.all([
      sum(since, t + 1), sum(prevSince, since), sum(dayStart, t + 1),
      one(env, `SELECT COUNT(*) n FROM payments WHERE mode=? AND created>=? AND (method IS NOT NULL OR ${PAID}) ${where}`, mode, since, ...args),
      one(env, `SELECT COUNT(*) n FROM payments WHERE status='verifying' ${where}`, ...args),
      all(env, `SELECT CASE WHEN method='manual' THEN 'manual:' || COALESCE(json_extract(manual,'$.channel'),'') ELSE method END method, COUNT(*) n, SUM(amount) s FROM payments WHERE ${PAID} AND mode=? AND paid_at>=? ${where} GROUP BY 1 ORDER BY s DESC`, mode, since, ...args),
      all(env, `SELECT strftime('%Y-%m-%d', paid_at/1000 + 21600, 'unixepoch') d, COUNT(*) n, SUM(amount) s FROM payments WHERE ${PAID} AND mode=? AND paid_at>=? ${where} GROUP BY d ORDER BY d`, mode, since, ...args),
      all(env, `SELECT * FROM payments WHERE mode=? ${where} ORDER BY created DESC LIMIT 8`, mode, ...args),
    ]);
    const mrow = mid ? await one(env, 'SELECT org_id FROM merchants WHERE id=?', mid) : null;
    const offline = mid ? await one(env, 'SELECT COUNT(*) n FROM devices WHERE merchant_id IN (?, ?) AND paired=1 AND revoked=0 AND (last_seen IS NULL OR last_seen<?)', mid, orgKey(mrow?.org_id), t - 3600e3) : { n: 0 };
    const links = mid ? await one(env, "SELECT COUNT(*) n FROM links WHERE merchant_id=? AND status='active'", mid) : { n: 0 };
    let setup = null;
    if (mid) { // onboarding checklist for this shop
      const mm = await one(env, 'SELECT name,logo_url,site_url FROM merchants WHERE id=?', mid);
      const methods = await one(env, "SELECT COUNT(*) n FROM provider_configs WHERE merchant_id=? AND mode='live' AND enabled=1", mid);
      const dev = await one(env, 'SELECT COUNT(*) n FROM devices WHERE merchant_id IN (?, ?) AND paired=1 AND revoked=0', mid, orgKey(mrow?.org_id));
      const keys = await one(env, 'SELECT COUNT(*) n FROM api_keys WHERE merchant_id=? AND revoked=0', mid);
      const lk = await one(env, 'SELECT COUNT(*) n FROM links WHERE merchant_id=?', mid);
      const anyPay = await one(env, "SELECT COUNT(*) n FROM payments WHERE merchant_id=? AND status IN ('paid','refunded','partially_refunded')", mid);
      setup = { profile: !!(mm?.logo_url || mm?.site_url), methods: methods.n > 0, phone: dev.n > 0, connect: keys.n + lk.n > 0, first: anyPay.n > 0 };
    }
    return J({ days, mode, cur, prev, today, month: cur, tried: tried.n, verifying: verifying.n, by_method: byMethod, daily,
      recent: recent.map((r) => ({ ...publicPayment(rowToPayment(r)), merchant_id: r.merchant_id, manual: r.manual ? JSON.parse(r.manual) : null })),
      devices_offline: offline.n, links_active: links.n, setup });
  }
  if (seg[1] === 'payments' && seg[2]) {
    const pay = await loadPayment(env, seg[2]);
    if (!pay) return E('পাওয়া যায়নি', 404);
    mustSee(pay.merchant_id);
    if (seg.length === 3 && method === 'GET') {
      const evs = await all(env, 'SELECT type,data,created FROM events WHERE payment_id=? ORDER BY id', pay.id);
      const hooks = await all(env, 'SELECT id,event,attempts,last_status,last_error,done,created FROM webhook_queue WHERE payment_id=? ORDER BY id', pay.id);
      return J({ ...publicPayment(pay), merchant_id: pay.merchant_id, manual: pay.manual, provider_ref: pay.provider_ref, link_id: pay.link_id, receipt_url: await receiptUrl(env, pay.id), events: evs, webhooks: hooks });
    }
    if (seg[3] === 'approve' && method === 'POST') {
      if (pay.status !== 'verifying' && pay.status !== 'pending' && pay.status !== 'created') return E('এই অবস্থায় অনুমোদন করা যায় না');
      const trx = pay.manual ? `${pay.manual.channel}:${pay.manual.trx}` : String(b.trx || 'manual-' + rand(8));
      await run(env, "UPDATE payments SET method=COALESCE(method,'manual') WHERE id=?", pay.id);
      const st = await finalize(env, ctx, { ...pay, method: pay.method || 'manual' }, { status: 'paid', trx, amount: pay.amount }, 'admin:' + u.email);
      await audit(env, u, pay.merchant_id, 'payment.approve', pay.id, ip);
      return J({ status: st });
    }
    if (seg[3] === 'reject' && method === 'POST') {
      await finalize(env, ctx, pay, { status: 'failed', note: 'rejected by ' + u.email }, 'admin');
      await audit(env, u, pay.merchant_id, 'payment.reject', pay.id, ip);
      return J({ ok: true });
    }
    if (seg[3] === 'recheck' && method === 'POST') {
      if (pay.method === 'manual') { await tryMatchManual(env, ctx, pay); return J({ status: (await loadPayment(env, pay.id)).status }); }
      const P = PROVIDERS[pay.method]; if (!P) return E('মাধ্যম নেই');
      const c = await providerCfg(env, pay.merchant_id, pay.method, pay.mode);
      const st = await finalize(env, ctx, pay, await P.query({ cfg: c.cfg, test: pay.mode === 'test', payment: pay }), 'admin-recheck');
      return J({ status: st });
    }
    if (seg[3] === 'refund' && method === 'POST') return refund(env, ctx, pay, b, u, ip);
  }
  if (p === '/api/sms' && method === 'GET') {
    const mid = url.searchParams.get('merchant') || null;
    const [sw, sa] = scope(u, mid);
    const orgs = owner && !mid ? [] : [...new Set((await all(env, `SELECT DISTINCT org_id FROM merchants WHERE ${scope(u, mid, 'id')[0]}`, ...scope(u, mid, 'id')[1])).map((r) => orgKey(r.org_id)))];
    const rows = await all(env, `SELECT id,merchant_id,channel,sender,amount,trx,payer,received_at,matched_payment,created FROM sms_inbox WHERE (${sw})${orgs.length ? ` OR merchant_id IN (${orgs.map(() => '?').join(',')})` : ''} ORDER BY id DESC LIMIT 100`, ...sa, ...orgs);
    return J(rows);
  }
  if (p === '/api/webhooks' && method === 'GET') {
    const [sw, sa] = scope(u, url.searchParams.get('merchant') || null);
    return J(await all(env, `SELECT id,merchant_id,payment_id,event,attempts,last_status,last_error,done,created FROM webhook_queue WHERE ${sw} ORDER BY id DESC LIMIT 100`, ...sa));
  }
  if (seg[1] === 'webhooks' && seg[3] === 'retry' && method === 'POST') {
    const w = await one(env, 'SELECT * FROM webhook_queue WHERE id=?', +seg[2]);
    if (!w) return E('নেই', 404); mustSee(w.merchant_id);
    await run(env, 'UPDATE webhook_queue SET done=0, next_at=? WHERE id=?', now(), w.id);
    await deliverOne(env, w.id);
    return J(await one(env, 'SELECT attempts,last_status,last_error,done FROM webhook_queue WHERE id=?', w.id));
  }
  if (p === '/api/audit' && method === 'GET') {
    if (owner) return J(await all(env, 'SELECT * FROM audit ORDER BY id DESC LIMIT 200'));
    const [sw, sa] = scope(u, null);
    return J(await all(env, `SELECT * FROM audit WHERE ${sw} OR user_id=? ORDER BY id DESC LIMIT 200`, ...sa, u.id));
  }
  // Platform owner: every account
  if (p === '/api/orgs' && method === 'GET' && owner) {
    return J(await all(env, `SELECT o.*, (SELECT email FROM users WHERE org_id=o.id AND role IN ('admin','owner') ORDER BY created LIMIT 1) email,
      (SELECT COUNT(*) FROM merchants WHERE org_id=o.id) shops,
      (SELECT COUNT(*) FROM payments p JOIN merchants m ON m.id=p.merchant_id WHERE m.org_id=o.id AND p.mode='live' AND p.status IN ('paid','refunded','partially_refunded')) paid_n,
      (SELECT COALESCE(SUM(p.amount),0) FROM payments p JOIN merchants m ON m.id=p.merchant_id WHERE m.org_id=o.id AND p.mode='live' AND p.status IN ('paid','refunded','partially_refunded')) paid_s
      FROM orgs o ORDER BY o.created DESC LIMIT 500`));
  }
  if (seg[1] === 'orgs' && seg[2] && method === 'PATCH' && owner) {
    if (seg[2] === 'org_main') return E('নিজের অ্যাকাউন্ট বন্ধ করা যায় না');
    const st = b.status === 'suspended' ? 'suspended' : 'active';
    await run(env, 'UPDATE orgs SET status=? WHERE id=?', st, seg[2]);
    await run(env, 'UPDATE merchants SET status=? WHERE org_id=?', st, seg[2]);
    if (st === 'suspended') await run(env, 'DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE org_id=?)', seg[2]);
    await audit(env, u, null, 'org.' + st, seg[2], ip);
    return J({ ok: true });
  }
  return E('not found', 404);
}

async function refund(env, ctx, pay, b, u, ip) {
  if (!['paid', 'partially_refunded'].includes(pay.status)) return E('শুধু সফল পেমেন্ট রিফান্ড করা যায়');
  const amount = b.amount ? toPoisha(b.amount) : pay.amount - pay.refunded;
  if (!(amount > 0) || amount > pay.amount - pay.refunded) return E('রিফান্ডের পরিমাণ ঠিক নেই');
  let ref = null, viaGateway = false;
  if (!b.record_only) {
    const P = PROVIDERS[pay.method];
    const c = await providerCfg(env, pay.merchant_id, pay.method, pay.mode);
    try { const r = await P.refund({ cfg: c.cfg, test: pay.mode === 'test', payment: pay }, amount, b.reason); ref = r.ref; viaGateway = true; }
    catch (e) { return E(String(e.message), 422, 'refund_unsupported'); }
  }
  const refunded = pay.refunded + amount;
  const status = refunded >= pay.amount ? 'refunded' : 'partially_refunded';
  const r = await env.DB.prepare('UPDATE payments SET refunded=?, status=?, updated=? WHERE id=? AND refunded=? RETURNING *').bind(refunded, status, now(), pay.id, pay.refunded).first();
  if (!r) return E('একই সময়ে অন্য রিফান্ড চলছে, আবার চেষ্টা করুন', 409);
  await event(env, pay, 'refund', { amount, ref, viaGateway, reason: b.reason, by: u?.email || 'api' });
  await audit(env, u, pay.merchant_id, 'payment.refund', `${pay.id} ${amount / 100}`, ip);
  await queueWebhook(env, ctx, rowToPayment(r), 'payment.refunded');
  return J({ ...publicPayment(rowToPayment(r)), refund_ref: ref });
}

// ---------------- Telegram: phone-offline alerts & daily summary ----------------
async function telegramCron(env, t) {
  const cfgs = await all(env, "SELECT k, v FROM settings WHERE k LIKE 'tg:%'");
  if (!cfgs.length) return;
  const dk = new Date(t + 6 * 3600e3); // Dhaka clock
  const dailyNow = dk.getUTCHours() === 22 && dk.getUTCMinutes() < 5;
  const dayKey = dk.toISOString().slice(0, 10);
  for (const row of cfgs) {
    const mid = row.k.slice(3);
    const c = await open(env, row.v);
    if (!c?.token || !c.chat_id) continue;
    const m = await one(env, 'SELECT name FROM merchants WHERE id=?', mid);
    if (!m) continue;
    const nm = m.name.replace(/[<>&]/g, '');
    if (c.events?.device) {
      const mo = await one(env, 'SELECT org_id FROM merchants WHERE id=?', mid);
      const off = await all(env, "SELECT id,name,last_seen FROM devices WHERE merchant_id IN (?, ?) AND paired=1 AND revoked=0 AND last_seen<? AND id NOT IN (SELECT substr(k,8) FROM settings WHERE k LIKE 'devoff:%')", mid, orgKey(mo?.org_id), t - 2 * 3600e3);
      for (const d of off) {
        await run(env, 'INSERT OR REPLACE INTO settings(k,v) VALUES(?,?)', 'devoff:' + d.id, String(t));
        await tgSend(c.token, c.chat_id, `📵 <b>SMS ফোন সংযোগহীন</b>\n🏪 ${nm}\n📱 ${String(d.name).replace(/[<>&]/g, '')} — ২ ঘণ্টার বেশি সাড়া নেই।\nফোনে ইন্টারনেট ও PayHub SMS অ্যাপ চালু আছে কিনা দেখুন, নইলে ম্যানুয়াল পেমেন্ট অটো-যাচাই হবে না।`).catch(() => {});
      }
    }
    if (c.events?.daily && dailyNow && !(await one(env, 'SELECT k FROM settings WHERE k=?', `tgday:${mid}:${dayKey}`))) {
      await run(env, 'INSERT OR REPLACE INTO settings(k,v) VALUES(?,?)', `tgday:${mid}:${dayKey}`, '1');
      const start = Date.parse(dayKey + 'T00:00:00+06:00');
      const s = await one(env, "SELECT COUNT(*) n, COALESCE(SUM(amount),0) s FROM payments WHERE merchant_id=? AND mode='live' AND status IN ('paid','refunded','partially_refunded') AND paid_at>=?", mid, start);
      const v = await one(env, "SELECT COUNT(*) n FROM payments WHERE merchant_id=? AND status='verifying'", mid);
      const by = await all(env, "SELECT CASE WHEN method='manual' THEN COALESCE(json_extract(manual,'$.channel'),'manual') ELSE method END k, COUNT(*) n, SUM(amount) s FROM payments WHERE merchant_id=? AND mode='live' AND status IN ('paid','refunded','partially_refunded') AND paid_at>=? GROUP BY 1 ORDER BY 3 DESC", mid, start);
      const tk = (x) => '৳' + (x / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
      await tgSend(c.token, c.chat_id, [`📊 <b>আজকের হিসাব</b> — ${nm}`, `💰 মোট: <b>${tk(s.s)}</b> (${s.n}টি পেমেন্ট)`, ...by.map((x) => `   • ${x.k}: ${tk(x.s)} (${x.n})`), v.n ? `⏳ যাচাই বাকি: ${v.n}টি` : ''].filter(Boolean).join('\n')).catch(() => {});
    }
  }
  if (dailyNow) await run(env, "DELETE FROM settings WHERE k LIKE 'tgday:%' AND k NOT LIKE ?", '%:' + dayKey);
}

// ---------------- router ----------------
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname.replace(/\/+$/, '') || '/';
    const ip = ipOf(req);
    try {
      // CORS preflight for the public JS SDK (it only reads payment status).
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' } });

      // ---- Merchant REST API ----
      if (p.startsWith('/v1/')) {
        const auth = await apiAuth(env, req);
        if (!auth) return E('API key ঠিক নেই', 401, 'invalid_api_key');
        if (await limited(env, 'api:' + auth.key.id, 300, 60)) return E('rate limit', 429, 'rate_limited');
        if (p === '/v1/payments' && req.method === 'POST') return createPayment(env, auth, await body(req), req.headers.get('Idempotency-Key')?.slice(0, 80));
        if (p === '/v1/payments' && req.method === 'GET') {
          const oid = url.searchParams.get('order_id');
          const rows = await all(env, `SELECT * FROM payments WHERE merchant_id=? AND mode=? ${oid ? 'AND order_id=?' : ''} ORDER BY created DESC LIMIT 50`, auth.merchant.id, auth.mode, ...(oid ? [oid] : []));
          return J({ data: rows.map((r) => publicPayment(rowToPayment(r))) });
        }
        if (p === '/v1/links' && req.method === 'POST') {
          const r = await createLink(env, auth.merchant, auth.mode, await body(req), (x) => hostAllowed(auth.merchant, x));
          if (r.error) return E(r.error, 422, 'invalid_link');
          return J(linkOut(env, r.link), 201);
        }
        if (p === '/v1/links' && req.method === 'GET') return J({ data: (await all(env, 'SELECT * FROM links WHERE merchant_id=? AND mode=? ORDER BY created DESC LIMIT 100', auth.merchant.id, auth.mode)).map((l) => linkOut(env, l)) });
        if (p === '/v1/methods') return J({ data: (await enabledMethods(env, auth.merchant.id, auth.mode)).map((m) => ({ id: m.id, name: m.name, kind: m.kind })) });
        const m = p.match(/^\/v1\/payments\/(pay_[A-Za-z0-9]+)(\/refund)?$/);
        if (m) {
          const pay = await loadPayment(env, m[1]);
          if (!pay || pay.merchant_id !== auth.merchant.id || pay.mode !== auth.mode) return E('payment পাওয়া যায়নি', 404, 'not_found');
          if (!m[2] && req.method === 'GET') return J({ ...publicPayment(pay), checkout_url: FINAL.includes(pay.status) ? null : `${env.PUBLIC_URL}/c/${pay.id}`, receipt_url: await receiptUrl(env, pay.id) });
          if (m[2] && req.method === 'POST') return refund(env, ctx, pay, await body(req), null, ip);
        }
        return E('not found', 404, 'not_found');
      }

      // ---- Hosted checkout ----
      let m = p.match(/^\/c\/(pay_[A-Za-z0-9]+)(\/(start|manual|status|cancel))?$/);
      if (m) {
        if (await limited(env, 'co:' + ip, 120, 60)) return E('অনেক বেশি অনুরোধ, একটু পরে চেষ্টা করুন', 429);
        const pay = await loadPayment(env, m[1]);
        if (!pay) return html(resultPage({ title: 'পেমেন্ট পাওয়া যায়নি', text: 'লিংকটি ঠিক আছে কিনা দেখুন।', nonce: 'x' }), 'x');
        const expired = pay.expires < now() && !FINAL.includes(pay.status) && pay.status !== 'verifying';
        if (m[3] === 'status') return J({ status: pay.status, return_url: FINAL.includes(pay.status) ? returnUrl(pay) : null });
        if (m[3] === 'cancel') {
          if (!FINAL.includes(pay.status) && pay.status !== 'verifying') { await finalize(env, ctx, pay, { status: 'cancelled' }, 'customer'); }
          const np = await loadPayment(env, pay.id);
          return redirect(np.cancel_url ? addQuery(np.cancel_url, { payment_id: np.id, order_id: np.order_id, status: np.status }) : `${env.PUBLIC_URL}/c/${np.id}`);
        }
        if (req.method === 'POST') {
          if (expired) return E('মেয়াদ শেষ', 410);
          if (FINAL.includes(pay.status)) return J({ status: pay.status, return_url: returnUrl(pay) });
          if (pay.status === 'verifying' && m[3] !== 'manual') return E('আপনার আগের পেমেন্ট যাচাই হচ্ছে');
          const o = req.headers.get('Origin'); if (o && new URL(o).host !== url.host) return E('forbidden', 403);
          const b = await body(req);
          if (m[3] === 'start') return startProvider(env, req, pay, String(b.method || ''));
          if (m[3] === 'manual') { if (await limited(env, 'man:' + pay.id, 6, 3600)) return E('অনেকবার চেষ্টা হয়েছে'); return submitManual(env, ctx, pay, b); }
        }
        const merchant = await one(env, 'SELECT * FROM merchants WHERE id=?', pay.merchant_id);
        if (merchant.status !== 'active') return html(resultPage({ title: 'সাময়িকভাবে বন্ধ', text: '', nonce: 'x' }), 'x');
        if (expired && pay.status !== 'expired') await run(env, "UPDATE payments SET status='expired', updated=? WHERE id=?", now(), pay.id);
        const nonce = rand(16);
        return html(checkoutPage({ p: pay, merchant, methods: await enabledMethods(env, pay.merchant_id, pay.mode), nonce, expired }), nonce);
      }
      // ---- Payment links, invoices, receipts, QR ----
      m = p.match(/^\/l\/(lnk_[A-Za-z0-9]+)$/);
      if (m) {
        if (await limited(env, 'lnk:' + ip, 60, 60)) return E('অনেক বেশি অনুরোধ, একটু পরে চেষ্টা করুন', 429);
        const l = await one(env, 'SELECT * FROM links WHERE id=?', m[1]);
        const nonce = rand(16);
        if (!l) return html(resultPage({ title: 'লিংক পাওয়া যায়নি', text: 'লিংকটি ঠিক আছে কিনা দেখুন।', nonce }), nonce);
        const merchant = await one(env, 'SELECT * FROM merchants WHERE id=?', l.merchant_id);
        if (req.method === 'POST') {
          const o = req.headers.get('Origin'); if (o && new URL(o).host !== url.host) return E('forbidden', 403);
          if (await limited(env, 'lnkpay:' + ip, 15, 600)) return E('অনেকবার চেষ্টা হয়েছে, ১০ মিনিট পর চেষ্টা করুন', 429);
          const r = await linkPay(env, l, merchant, await body(req));
          return r.error ? E(r.error, r.status || 422) : J(r);
        }
        if (merchant.status !== 'active') return html(resultPage({ title: 'সাময়িকভাবে বন্ধ', text: '', nonce }), nonce);
        return html(linkPage({ l, merchant, nonce }), nonce);
      }
      m = p.match(/^\/receipt\/(pay_[A-Za-z0-9]+)$/);
      if (m) {
        if (await limited(env, 'rc:' + ip, 60, 60)) return E('rate limit', 429);
        const nonce = rand(16);
        const page = await receiptPage(env, m[1], url.searchParams.get('t'), nonce);
        return page ? html(page, nonce) : html(resultPage({ title: 'রসিদ পাওয়া যায়নি', text: 'লিংকটি ঠিক আছে কিনা দেখুন।', nonce }), nonce);
      }
      m = p.match(/^\/qr\/(lnk_[A-Za-z0-9]+)\.svg$/);
      if (m) {
        const l = await one(env, 'SELECT id FROM links WHERE id=?', m[1]);
        if (!l) return E('not found', 404);
        return new Response(qrSvg(`${env.PUBLIC_URL}/l/${l.id}`), { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400', ...SEC } });
      }

      m = p.match(/^\/(cb|ipn)\/([a-z]+)\/(pay_[A-Za-z0-9]+)$/);
      if (m) return handleReturn(env, ctx, req, m[2], m[3], m[1] === 'ipn');

      // ---- SMS device ----
      if (p === '/device/pair' && req.method === 'POST') {
        if (await limited(env, 'pair:' + ip, 10, 900)) return E('rate limit', 429);
        const b = await body(req);
        const d = await one(env, 'SELECT * FROM devices WHERE pair_code_hash=? AND paired=0 AND revoked=0 AND pair_expires>?', await sha256(String(b.code || '').trim().toUpperCase()), now());
        if (!d) return E('কোড ভুল বা মেয়াদ শেষ', 403);
        await run(env, 'UPDATE devices SET paired=1, pair_code_hash=NULL, name=COALESCE(?,name), last_seen=? WHERE id=?', b.name ? String(b.name).slice(0, 60) : null, now(), d.id);
        const mer = d.merchant_id.startsWith('org:') ? { name: 'সব দোকান' } : await one(env, 'SELECT name FROM merchants WHERE id=?', d.merchant_id);
        await audit(env, null, d.merchant_id, 'device.pair', d.id, ip);
        return J({ device_id: d.id, secret: await open(env, d.secret), merchant: mer.name });
      }
      if ((p === '/device/sms' || p === '/device/ping') && req.method === 'POST') {
        const raw = await req.text();
        const d = await deviceAuth(env, req, raw);
        if (!d) return E('device auth failed', 401);
        if (p === '/device/ping') return J({ ok: true });
        if (await limited(env, 'sms:' + d.id, 120, 60)) return E('rate limit', 429);
        let b; try { b = JSON.parse(raw); } catch { return E('bad json'); }
        const parsed = parseSms(b.sender, b.body);
        if (!parsed) return J({ ok: true, ignored: true });
        const bh = await sha256(d.merchant_id + '|' + parsed.channel + '|' + parsed.trx);
        const ins = await env.DB.prepare('INSERT OR IGNORE INTO sms_inbox(merchant_id,device_id,channel,sender,body_hash,body,amount,trx,payer,received_at,created) VALUES(?,?,?,?,?,?,?,?,?,?,?) RETURNING id')
          .bind(d.merchant_id, d.id, parsed.channel, String(b.sender).slice(0, 30), bh, String(b.body).slice(0, 600), parsed.amount, parsed.trx, parsed.payer, +b.received_at || now(), now()).first();
        if (!ins) return J({ ok: true, duplicate: true });
        // Match to a waiting payment with the same TrxID.
        const waiting = d.merchant_id.startsWith('org:')
          ? await all(env, "SELECT p.* FROM payments p JOIN merchants m ON m.id=p.merchant_id WHERE m.org_id=? AND p.status='verifying' AND json_extract(p.manual,'$.trx')=?", d.merchant_id.slice(4), parsed.trx)
          : await all(env, "SELECT * FROM payments WHERE merchant_id=? AND status='verifying' AND json_extract(manual,'$.trx')=?", d.merchant_id, parsed.trx);
        let matched = null;
        for (const w of waiting) if (await tryMatchManual(env, ctx, rowToPayment(w))) { matched = w.id; break; }
        return J({ ok: true, parsed, matched });
      }

      // ---- static / UI ----
      if (p === '/sdk.js') return new Response(SDK.replaceAll('__PUBLIC_URL__', env.PUBLIC_URL), { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*', ...SEC } });
      if (p === '/docs') { const n = rand(16); return html(DOCS.replaceAll('__API_URL__', env.API_URL).replaceAll('__PUBLIC_URL__', env.PUBLIC_URL).replaceAll('__NONCE__', n), n); }
      if (p === '/') { const n = rand(16); return html(LANDING.replaceAll('__NONCE__', n), n); }
      if (p === '/app' || p === '/dashboard') { const n = rand(16); return html(DASHBOARD.replaceAll('__NONCE__', n), n); }
      if (p === '/terms' || p === '/privacy') { const t = p === '/terms' ? ['শর্তাবলী', TERMS] : ['গোপনীয়তা নীতি', PRIVACY]; return html(LEGAL.replaceAll('__TITLE__', t[0]).replace('__BODY__', t[1]), rand(16)); }
      if (p.startsWith('/api/')) {
        if (await limited(env, 'dash:' + ip, 300, 60)) return E('rate limit', 429);
        return await dashApi(env, ctx, req, url, p);
      }
      if (p === '/robots.txt') return new Response('User-agent: *\nDisallow: /api/\nDisallow: /v1/\nDisallow: /c/\nDisallow: /l/\nDisallow: /receipt/\nDisallow: /qr/\nDisallow: /cb/\nDisallow: /ipn/\nDisallow: /device/\nDisallow: /app\nDisallow: /dashboard\nAllow: /\n', { headers: { 'Content-Type': 'text/plain' } });
      if (p === '/health') return J({ ok: true });
      return E('not found', 404);
    } catch (e) {
      if (e.status) return E(e.message, e.status);
      console.error('payhub error', e.stack || e);
      return E('সার্ভারে সমস্যা হয়েছে', 500, 'server_error');
    }
  },

  // Every minute: deliver webhooks, reconcile pending gateway payments, expire stale ones, clean up.
  async scheduled(evt, env, ctx) {
    const t = now();
    for (const w of await all(env, 'SELECT id FROM webhook_queue WHERE done=0 AND next_at<=? ORDER BY next_at LIMIT 25', t)) await deliverOne(env, w.id);
    const pend = await all(env, "SELECT * FROM payments WHERE status='pending' AND method IS NOT NULL AND method<>'manual' AND updated<? ORDER BY updated LIMIT 20", t - 90 * 1000);
    for (const r of pend) {
      const pay = rowToPayment(r), P = PROVIDERS[pay.method];
      try {
        const c = await providerCfg(env, pay.merchant_id, pay.method, pay.mode);
        const res = await P.query({ cfg: c.cfg, test: pay.mode === 'test', payment: pay });
        if (res.status === 'pending' && pay.expires < t - 30 * 60 * 1000) await finalize(env, ctx, pay, { status: 'failed', note: 'expired' }, 'cron');
        else await finalize(env, ctx, pay, res, 'cron');
      } catch (e) { await event(env, pay, 'reconcile.error', { error: String(e.message).slice(0, 200) }); }
    }
    await run(env, "UPDATE payments SET status='expired', updated=? WHERE status='created' AND expires<?", t, t);
    try { await telegramCron(env, t); } catch (e) { console.error('telegram cron', e.stack || e); }
    await run(env, 'DELETE FROM sessions WHERE expires<?', t);
    await run(env, 'DELETE FROM hits WHERE reset<?', t - 3600 * 1000);
  },
};
