// Payment links (reusable, shareable on Facebook/WhatsApp) and invoices (one customer, paid once),
// plus the customer receipt page and server-rendered QR codes. Payments created here go through the
// same hosted checkout as API payments, so every gateway and the SMS auto-match work unchanged.
import qrcode from './vendor/qrcode.mjs';
import { id as newId, rand, hmacHex } from './crypto.js';
import { now, one, all, run, FINAL, rowToPayment, event } from './core.js';
import { shell } from './ui/checkout.js';

const PAY_TTL = 30 * 60 * 1000;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tk = (p) => '৳' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });
const toPoisha = (v) => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
const cleanPhone = (v) => String(v || '').replace(/[^\d+]/g, '').slice(0, 15);
const dhaka = (t) => new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const MN = { bkash: 'bKash', nagad: 'Nagad', rocket: 'Rocket', upay: 'Upay', tap: 'Tap', cellfin: 'CellFin', bank: 'ব্যাংক ট্রান্সফার', sslcommerz: 'কার্ড / ব্যাংক (SSLCOMMERZ)', aamarpay: 'aamarPay', shurjopay: 'shurjoPay', manual: 'ম্যানুয়াল' };
const dhakaDay = (t) => new Date(t).toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric' });

export const linkUrl = (env, l) => `${env.PUBLIC_URL}/l/${l.id}`;
export async function receiptToken(env, pid) { return (await hmacHex(env.MASTER_KEY, 'receipt:' + pid)).slice(0, 32); }
export async function receiptUrl(env, pid) { return `${env.PUBLIC_URL}/receipt/${pid}?t=${await receiptToken(env, pid)}`; }

export function linkOut(env, l) {
  return {
    id: l.id, object: l.kind, mode: l.mode, ref: l.ref, title: l.title, description: l.description,
    amount: l.amount == null ? null : l.amount / 100, min_amount: l.min_amount == null ? null : l.min_amount / 100,
    items: l.items ? JSON.parse(l.items).map((i) => ({ ...i, price: i.price / 100 })) : null,
    customer: JSON.parse(l.customer || '{}'), due_at: l.due_at ? new Date(l.due_at).toISOString() : null,
    max_uses: l.max_uses, uses: l.uses, collected: l.collected / 100, redirect_url: l.redirect_url,
    status: l.status, url: linkUrl(env, l), qr_url: `${env.PUBLIC_URL}/qr/${l.id}.svg`,
    created_at: new Date(l.created).toISOString(),
  };
}

// Validate & insert a link or invoice. `hostAllowed(url)` checks redirect_url against the merchant's domains.
export async function createLink(env, merchant, mode, b, hostAllowed) {
  const kind = b.kind === 'invoice' ? 'invoice' : 'link';
  const title = String(b.title || '').trim().slice(0, 120);
  if (!title) return { error: 'শিরোনাম দিন' };
  let amount = null, items = null, min = null;
  if (kind === 'invoice') {
    const raw = Array.isArray(b.items) ? b.items : [];
    items = raw.map((i) => ({ name: String(i.name || '').trim().slice(0, 120), qty: Math.max(1, Math.min(9999, Math.floor(Number(i.qty) || 1))), price: toPoisha(i.price) }))
      .filter((i) => i.name && Number.isInteger(i.price) && i.price > 0);
    amount = items.length ? items.reduce((s, i) => s + i.qty * i.price, 0) : toPoisha(b.amount);
    if (!items.length) items = null;
  } else if (b.amount !== undefined && b.amount !== null && String(b.amount).trim() !== '') {
    amount = toPoisha(b.amount);
  } else if (b.min_amount) min = toPoisha(b.min_amount);
  if (amount !== null && (!Number.isInteger(amount) || amount < 100 || amount > 50000000)) return { error: 'পরিমাণ ১ থেকে ৫,০০,০০০ টাকার মধ্যে হতে হবে' };
  if (kind === 'invoice' && amount === null) return { error: 'ইনভয়েসে পরিমাণ বা আইটেম দিন' };
  if (min !== null && (!Number.isInteger(min) || min < 100)) min = null;
  const c = b.customer || {};
  const customer = { name: String(c.name || '').slice(0, 80), phone: cleanPhone(c.phone), email: String(c.email || '').slice(0, 120), address: String(c.address || '').slice(0, 200) };
  if (kind === 'invoice' && !customer.name && !customer.phone) return { error: 'ইনভয়েসে কাস্টমারের নাম বা ফোন দিন' };
  const redirect = String(b.redirect_url || '').trim() || null;
  if (redirect && !hostAllowed(redirect)) return { error: 'redirect URL-এর ডোমেইন Allowed domains-এ নেই' };
  const due = b.due_at ? Date.parse(b.due_at) : NaN;
  const maxUses = kind === 'link' && Number(b.max_uses) > 0 ? Math.floor(Number(b.max_uses)) : null;
  let ref = null;
  if (kind === 'invoice') {
    const n = await one(env, "SELECT COUNT(*) n FROM links WHERE merchant_id=? AND kind='invoice'", merchant.id);
    ref = 'INV-' + String(n.n + 1).padStart(4, '0');
  }
  const lid = newId('lnk'), t = now();
  await run(env, `INSERT INTO links(id,merchant_id,mode,kind,ref,title,description,amount,min_amount,items,customer,due_at,max_uses,redirect_url,status,created,updated)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active',?,?)`, lid, merchant.id, mode === 'live' ? 'live' : 'test', kind, ref, title,
    String(b.description || '').slice(0, 1000) || null, amount, min, items ? JSON.stringify(items) : null, JSON.stringify(customer),
    Number.isFinite(due) ? due : null, maxUses, redirect, t, t);
  return { link: await one(env, 'SELECT * FROM links WHERE id=?', lid) };
}

export function qrSvg(text) {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 8, margin: 3, scalable: true });
}

// ---------------- public pages ----------------
function closedReason(l) {
  if (l.status === 'paid') return l.kind === 'invoice' ? 'এই ইনভয়েস পরিশোধ হয়ে গেছে। ধন্যবাদ!' : 'এই লিংকে পেমেন্ট নেওয়া শেষ।';
  if (l.status !== 'active') return 'এই পেমেন্ট লিংক এখন বন্ধ আছে।';
  return null;
}

export function linkPage({ l, merchant, nonce, err }) {
  const items = l.items ? JSON.parse(l.items) : null;
  const cu = JSON.parse(l.customer || '{}');
  const closed = closedReason(l);
  const inv = l.kind === 'invoice';
  const body = `${l.mode === 'test' ? '<div class="test">টেস্ট মোড — আসল টাকা কাটবে না</div>' : ''}
<div class="wrap"><div class="card">
 <div class="hd"><div class="m">${merchant.logo_url ? `<img src="${esc(merchant.logo_url)}" alt="">` : ''}<span>${esc(merchant.name)}</span></div>
  ${inv ? `<div class="sub" style="margin-top:10px">ইনভয়েস ${esc(l.ref || '')}${l.due_at ? ' · পরিশোধের শেষ তারিখ ' + esc(dhakaDay(l.due_at)) : ''}</div>` : ''}
  <div style="font-size:19px;font-weight:600;margin-top:${inv ? 4 : 10}px">${esc(l.title)}</div>
  ${l.amount != null ? `<div class="amt">${tk(l.amount)}</div>` : ''}</div>
 <div class="bd">
  ${l.description ? `<p style="margin:0 0 14px;color:#334155;white-space:pre-line">${esc(l.description)}</p>` : ''}
  ${items ? `<table class="it"><tr><th>আইটেম</th><th>পরিমাণ</th><th style="text-align:right">মূল্য</th></tr>${items.map((i) => `<tr><td>${esc(i.name)}</td><td>${i.qty} × ${tk(i.price)}</td><td style="text-align:right">${tk(i.qty * i.price)}</td></tr>`).join('')}<tr class="tt"><td colspan="2">মোট</td><td style="text-align:right">${tk(l.amount)}</td></tr></table>` : ''}
  ${closed ? `<div class="msg ${l.status === 'paid' ? 'ok' : 'err'}">${closed}</div>` : `
  ${err ? `<div class="msg err">${esc(err)}</div>` : ''}
  <form id="f">
   ${l.amount == null ? `<label>পরিমাণ (টাকা)</label><input name="amount" inputmode="decimal" required placeholder="${l.min_amount ? 'কমপক্ষে ' + tk(l.min_amount) : 'যেমন: 500'}">` : ''}
   <label>আপনার নাম</label><input name="name" maxlength="80" value="${esc(cu.name || '')}" ${inv && cu.name ? 'readonly' : ''} required>
   <label>মোবাইল নম্বর</label><input name="phone" inputmode="tel" maxlength="15" value="${esc(cu.phone || '')}" placeholder="01XXXXXXXXX" required>
   <label>ইমেইল (ঐচ্ছিক)</label><input name="email" type="email" maxlength="120" value="${esc(cu.email || '')}">
   <button class="btn" id="go" type="submit">পেমেন্ট করুন ›</button>
  </form>`}
 </div></div>
 <div class="ft">🔒 নিরাপদ পেমেন্ট · টাকা সরাসরি <b>${esc(merchant.name)}</b>-এর অ্যাকাউন্টে যায়<br>Powered by PayHub</div>
</div>
<style>.it{width:100%;border-collapse:collapse;font-size:14.5px;margin:0 0 16px}.it th{font-size:12.5px;color:#64748b;text-align:left;font-weight:600;border-bottom:1px solid #e2e8f0;padding:6px 4px}.it td{padding:8px 4px;border-bottom:1px solid #f1f5f9}.it .tt td{font-weight:700;font-size:16px;border:0}</style>
<script nonce="${nonce}">
const f=document.getElementById('f');if(f)f.onsubmit=async e=>{e.preventDefault();const b=document.getElementById('go');b.disabled=true;b.textContent='একটু অপেক্ষা করুন…';
 const d=Object.fromEntries(new FormData(f));const r=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}).then(x=>x.json()).catch(()=>({error:'নেটওয়ার্ক সমস্যা'}));
 if(r.redirect){location.href=r.redirect;return}b.disabled=false;b.textContent='পেমেন্ট করুন ›';
 let m=document.querySelector('.msg.err');if(!m){m=document.createElement('div');m.className='msg err';f.prepend(m)}m.textContent=r.error||'সমস্যা হয়েছে'};
</script>`;
  return shell(`${l.title} · ${merchant.name}`, body, nonce, merchant.brand_color || '#0f766e');
}

// Customer submitted the link form: create a payment and send them to the hosted checkout.
export async function linkPay(env, l, merchant, b) {
  const closed = closedReason(l);
  if (closed) return { error: closed, status: 410 };
  if (merchant.status !== 'active') return { error: 'দোকানটি সাময়িকভাবে বন্ধ', status: 403 };
  let amount = l.amount;
  if (amount == null) {
    amount = toPoisha(b.amount);
    if (!Number.isInteger(amount) || amount < 100 || amount > 50000000) return { error: 'সঠিক পরিমাণ লিখুন (১ – ৫,০০,০০০ টাকা)' };
    if (l.min_amount && amount < l.min_amount) return { error: `কমপক্ষে ${tk(l.min_amount)} দিতে হবে` };
  }
  const name = String(b.name || '').trim().slice(0, 80), phone = cleanPhone(b.phone);
  if (!name) return { error: 'আপনার নাম লিখুন' };
  if (!/^(\+?88)?01[3-9]\d{8}$/.test(phone)) return { error: 'সঠিক মোবাইল নম্বর দিন (01XXXXXXXXX)' };
  if (l.kind === 'invoice') { // one invoice → one live attempt; reuse a payment that is still open
    const open = await one(env, "SELECT id FROM payments WHERE link_id=? AND status IN ('created','pending','verifying') AND expires>? ORDER BY created DESC", l.id, now());
    if (open) return { redirect: `/c/${open.id}` };
  }
  const cu = JSON.parse(l.customer || '{}');
  const customer = { name, phone, email: String(b.email || cu.email || '').slice(0, 120), address: cu.address || '', city: '' };
  const pid = newId('pay'), t = now();
  const orderId = l.kind === 'invoice' ? l.ref : `LINK-${l.id.slice(4, 10).toUpperCase()}-${rand(5).toUpperCase()}`;
  const success = await receiptUrl(env, pid);
  await run(env, `INSERT INTO payments(id,merchant_id,mode,order_id,amount,currency,status,customer,description,metadata,success_url,cancel_url,link_id,expires,created,updated)
    VALUES(?,?,?,?,?,'BDT','created',?,?,?,?,?,?,?,?,?)`, pid, l.merchant_id, l.mode, orderId, amount, JSON.stringify(customer),
    l.title.slice(0, 200), JSON.stringify({ link_id: l.id, link_kind: l.kind, link_ref: l.ref || undefined }), success, `${env.PUBLIC_URL}/l/${l.id}`, l.id, t + PAY_TTL, t, t);
  await event(env, { id: pid, merchant_id: l.merchant_id }, 'payment.created', { by: l.kind, link: l.id });
  return { redirect: `/c/${pid}` };
}

export async function receiptPage(env, pid, token, nonce) {
  const r = await one(env, 'SELECT * FROM payments WHERE id=?', pid);
  if (!r || !token || token !== (await receiptToken(env, pid))) return null;
  const p = rowToPayment(r);
  const m = await one(env, 'SELECT * FROM merchants WHERE id=?', p.merchant_id);
  const l = p.link_id ? await one(env, 'SELECT * FROM links WHERE id=?', p.link_id) : null;
  const items = l?.items ? JSON.parse(l.items) : null;
  const paid = FINAL.includes(p.status);
  const wait = ['verifying', 'pending', 'created'].includes(p.status);
  const trx = p.provider_trx ? p.provider_trx.replace(/^[a-z]+:/, '') : p.manual?.trx || '';
  const row = (k, v) => (v ? `<tr><td>${k}</td><td>${v}</td></tr>` : '');
  const back = l?.redirect_url || m.site_url;
  const body = `${p.mode === 'test' ? '<div class="test np">টেস্ট মোড — আসল টাকা কাটেনি</div>' : ''}
<div class="wrap"><div class="card">
 <div class="hd"><div class="m">${m.logo_url ? `<img src="${esc(m.logo_url)}" alt="">` : ''}<span>${esc(m.name)}</span></div>
  <div class="sub" style="margin-top:12px">${paid ? 'পেমেন্ট রসিদ' : 'পেমেন্টের অবস্থা'}</div><div class="amt">${tk(p.amount)}</div></div>
 <div class="bd">
  <div class="msg ${paid ? 'ok' : wait ? 'wait' : 'err'}">${paid ? (p.status === 'paid' ? '✅ পেমেন্ট সফল হয়েছে' : '↩️ ' + (p.status === 'refunded' ? 'পুরো টাকা ফেরত দেওয়া হয়েছে' : `${tk(p.refunded)} ফেরত দেওয়া হয়েছে`))
    : wait ? '⏳ পেমেন্ট যাচাই হচ্ছে — এই পেজ নিজে থেকে আপডেট হবে' : '❌ পেমেন্ট সম্পন্ন হয়নি'}</div>
  <table class="rc">
   ${row('রসিদ নং', `<span class="mono">${esc(p.id)}</span>`)}${row(l?.kind === 'invoice' ? 'ইনভয়েস' : 'অর্ডার', esc(p.order_id))}
   ${row('বিবরণ', esc(p.description))}${row('তারিখ', esc(dhaka(p.paid_at || p.created)))}
   ${row('মাধ্যম', esc(MN[p.manual ? p.manual.channel : p.method] || p.method))}${row('TrxID', trx ? `<span class="mono">${esc(trx)}</span>` : '')}
   ${row('কাস্টমার', esc([p.customer.name, p.customer.phone].filter(Boolean).join(' · ')))}
  </table>
  ${items ? `<table class="rc it">${items.map((i) => `<tr><td>${esc(i.name)} × ${i.qty}</td><td>${tk(i.qty * i.price)}</td></tr>`).join('')}<tr><td><b>মোট</b></td><td><b>${tk(p.amount)}</b></td></tr></table>` : ''}
  <div class="np" style="display:flex;gap:8px;margin-top:6px">${paid ? '<button class="btn" id="pr">🖨️ প্রিন্ট / PDF</button>' : ''}${back ? `<a href="${esc(back)}" style="flex:1"><button class="btn ghost" style="margin:0">দোকানে ফিরুন</button></a>` : ''}</div>
 </div></div>
 <div class="ft">টাকা সরাসরি <b>${esc(m.name)}</b>-এর অ্যাকাউন্টে জমা হয়েছে · Powered by PayHub</div>
</div>
<style>.rc{width:100%;border-collapse:collapse;font-size:14.5px;margin:6px 0 12px}.rc td{padding:9px 2px;border-bottom:1px dashed #e2e8f0}.rc td:first-child{color:#64748b;width:38%}.rc td:last-child{text-align:right;font-weight:500}.it td:first-child{color:inherit}.mono{font-family:ui-monospace,monospace;font-size:13px}#pr{flex:1}
@media print{body{background:#fff}.np{display:none!important}.card{box-shadow:none;border:1px solid #cbd5e1}.hd{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style>
<script nonce="${nonce}">const b=document.getElementById('pr');if(b)b.onclick=()=>print();
${wait ? `let n=0;(async function poll(){const r=await fetch('/c/${p.id}/status').then(x=>x.json()).catch(()=>({}));if(r.status&&!['verifying','pending','created'].includes(r.status))return location.reload();if(++n<200)setTimeout(poll,n<30?4000:15000)})();` : ''}</script>`;
  return shell(`রসিদ · ${m.name}`, body, nonce, m.brand_color || '#0f766e');
}

export async function linkPayments(env, lid) {
  return (await all(env, 'SELECT id,order_id,amount,status,method,customer,paid_at,created FROM payments WHERE link_id=? ORDER BY created DESC LIMIT 100', lid))
    .map((r) => ({ ...r, amount: r.amount / 100, customer: JSON.parse(r.customer || '{}') }));
}
