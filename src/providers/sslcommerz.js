// SSLCOMMERZ v4 — cards (Visa/Master/Amex), all banks' internet banking, bKash/Nagad/Rocket etc.
// Money settles to the merchant's own SSLCOMMERZ store.
import { jfetch, need, taka, toPoisha, form } from './util.js';

const HOST = (test) => test ? 'https://sandbox.sslcommerz.com' : 'https://securepay.sslcommerz.com';

export default {
  id: 'sslcommerz',
  name: 'SSLCOMMERZ (কার্ড / ব্যাংক / সব ওয়ালেট)',
  kind: 'auto',
  fields: [{ k: 'store_id', label: 'Store ID' }, { k: 'store_passwd', label: 'Store Password', secret: true }],
  sandbox: { store_id: 'testbox', store_passwd: 'qwerty' },

  async create({ cfg, test, payment, urls }) {
    need(cfg, ['store_id', 'store_passwd'], 'SSLCOMMERZ');
    const c = payment.customer;
    const r = await jfetch(`${HOST(test)}/gwprocess/v4/api.php`, {
      method: 'POST',
      body: form({
        store_id: cfg.store_id, store_passwd: cfg.store_passwd,
        total_amount: taka(payment.amount), currency: 'BDT', tran_id: payment.id,
        success_url: urls.callback + '?r=success', fail_url: urls.callback + '?r=fail', cancel_url: urls.callback + '?r=cancel',
        ipn_url: urls.ipn,
        cus_name: c.name || 'Customer', cus_email: c.email || 'customer@example.com', cus_phone: c.phone || '01700000000',
        cus_add1: c.address || 'Bangladesh', cus_city: c.city || 'Dhaka', cus_country: 'Bangladesh',
        shipping_method: 'NO', num_of_item: 1,
        product_name: (payment.description || payment.order_id).slice(0, 250), product_category: 'general', product_profile: 'general',
        value_a: payment.id,
      }),
    });
    const b = r.body || {};
    if (b.status !== 'SUCCESS' || !b.GatewayPageURL) throw new Error('SSLCOMMERZ: ' + (b.failedreason || 'session create failed'));
    return { redirect: b.GatewayPageURL, ref: b.sessionkey };
  },

  async _validate(cfg, test, payment, valId) {
    const q = new URLSearchParams({ val_id: valId, store_id: cfg.store_id, store_passwd: cfg.store_passwd, format: 'json', v: '1' });
    const b = (await jfetch(`${HOST(test)}/validator/api/validationserverAPI.php?${q}`)).body || {};
    if ((b.status === 'VALID' || b.status === 'VALIDATED') && b.tran_id === payment.id && b.currency_type === 'BDT')
      return { status: 'paid', trx: b.bank_tran_id, amount: toPoisha(b.currency_amount ?? b.amount), raw: b };
    return { status: 'failed', raw: b, note: b.status };
  },

  // Customer browser POSTs back (success/fail/cancel). Never trust the posted status: validate by val_id.
  async callback({ cfg, test, payment }, url, post) {
    const r = url.searchParams.get('r');
    if (r === 'cancel') return { status: 'cancelled' };
    const valId = post?.val_id;
    if (!valId) return r === 'fail' ? { status: 'failed' } : this.query({ cfg, test, payment });
    return this._validate(cfg, test, payment, valId);
  },

  // Server-to-server IPN.
  async ipn({ cfg, test, payment }, post) {
    if (!post?.val_id) return { status: 'pending' };
    return this._validate(cfg, test, payment, post.val_id);
  },

  async query({ cfg, test, payment }) {
    const q = new URLSearchParams({ tran_id: payment.id, store_id: cfg.store_id, store_passwd: cfg.store_passwd, format: 'json' });
    const b = (await jfetch(`${HOST(test)}/validator/api/merchantTransIDvalidationAPI.php?${q}`)).body || {};
    const el = (b.element || []).find((e) => e.status === 'VALID' || e.status === 'VALIDATED');
    if (el) return { status: 'paid', trx: el.bank_tran_id, amount: toPoisha(el.currency_amount ?? el.amount), raw: el };
    return { status: 'pending', raw: b };
  },

  async refund({ cfg, test, payment }, amount, reason) {
    const q = new URLSearchParams({
      bank_tran_id: payment.provider_trx, refund_amount: taka(amount), refund_remarks: (reason || 'refund').slice(0, 250),
      refe_id: payment.id, store_id: cfg.store_id, store_passwd: cfg.store_passwd, format: 'json',
    });
    const b = (await jfetch(`${HOST(test)}/validator/api/merchantTransIDvalidationAPI.php?${q}`)).body || {};
    if (b.APIConnect === 'DONE' && (b.status === 'success' || b.status === 'processing')) return { ok: true, ref: b.refund_ref_id };
    throw new Error('SSLCOMMERZ refund: ' + (b.errorReason || b.status || 'failed'));
  },
};
