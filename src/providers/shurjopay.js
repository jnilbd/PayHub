// shurjoPay v2 — cards, banks, MFS. Settles to merchant's own shurjoPay account.
import { jfetch, need, taka, toPoisha } from './util.js';

const HOST = (test) => test ? 'https://sandbox.shurjopayment.com' : 'https://engine.shurjopayment.com';

async function auth(cfg, test) {
  const b = (await jfetch(`${HOST(test)}/api/get_token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: cfg.username, password: cfg.password }),
  })).body || {};
  if (!b.token) throw new Error('shurjoPay token: ' + (b.message || 'failed'));
  return b;
}

export default {
  id: 'shurjopay',
  name: 'shurjoPay',
  kind: 'auto',
  fields: [{ k: 'username', label: 'Username' }, { k: 'password', label: 'Password', secret: true }, { k: 'prefix', label: 'Order Prefix' }],
  sandbox: { username: 'sp_sandbox', password: 'pyyk97hu&6u6', prefix: 'NOK' },

  async create({ cfg, test, payment, urls, ip }) {
    need(cfg, ['username', 'password', 'prefix'], 'shurjoPay');
    const a = await auth(cfg, test);
    const c = payment.customer;
    const r = await jfetch(`${HOST(test)}/api/secret-pay`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `${a.token_type || 'Bearer'} ${a.token}` },
      body: JSON.stringify({
        prefix: cfg.prefix, token: a.token, store_id: a.store_id,
        return_url: urls.callback, cancel_url: urls.callback + '?r=cancel',
        amount: taka(payment.amount), order_id: payment.id, currency: 'BDT',
        customer_name: c.name || 'Customer', customer_address: c.address || 'Dhaka', customer_phone: c.phone || '01700000000',
        customer_city: c.city || 'Dhaka', customer_post_code: '1200', customer_email: c.email || '', client_ip: ip || '127.0.0.1',
        value1: payment.id,
      }),
    });
    const b = r.body || {};
    if (!b.checkout_url) throw new Error('shurjoPay: ' + (b.message || JSON.stringify(b).slice(0, 200)));
    return { redirect: b.checkout_url, ref: b.sp_order_id };
  },

  async callback(ctx, url) {
    if (url.searchParams.get('r') === 'cancel') return { status: 'cancelled' };
    const oid = url.searchParams.get('order_id');
    if (oid && oid !== ctx.payment.provider_ref) return { status: 'failed', note: 'order mismatch' };
    return this.query(ctx);
  },

  async query({ cfg, test, payment }) {
    if (!payment.provider_ref) return { status: 'pending' };
    const a = await auth(cfg, test);
    const r = await jfetch(`${HOST(test)}/api/verification`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `${a.token_type || 'Bearer'} ${a.token}` },
      body: JSON.stringify({ order_id: payment.provider_ref }),
    });
    const b = Array.isArray(r.body) ? r.body[0] : r.body || {};
    if (String(b?.sp_code) === '1000' && b.customer_order_id === payment.id)
      return { status: 'paid', trx: b.bank_trx_id || b.order_id, amount: toPoisha(b.payable_amount ?? b.amount), raw: b };
    if (['1001', '1002'].includes(String(b?.sp_code))) return { status: 'failed', raw: b, note: b.sp_message };
    return { status: 'pending', raw: b };
  },

  async refund() { throw new Error('shurjoPay রিফান্ড তাদের মার্চেন্ট প্যানেল থেকে করতে হয়; এখানে রিফান্ড হিসেবে রেকর্ড করুন।'); },
};
