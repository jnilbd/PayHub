// aamarPay — cards, internet banking, MFS. Settles to merchant's own aamarPay store.
import { jfetch, need, taka, toPoisha } from './util.js';

const HOST = (test) => test ? 'https://sandbox.aamarpay.com' : 'https://secure.aamarpay.com';

export default {
  id: 'aamarpay',
  name: 'aamarPay',
  kind: 'auto',
  fields: [{ k: 'store_id', label: 'Store ID' }, { k: 'signature_key', label: 'Signature Key', secret: true }],
  sandbox: { store_id: 'aamarpaytest', signature_key: 'dbb74894e82415a2f7ff0ec3a97e4183' },

  async create({ cfg, test, payment, urls }) {
    need(cfg, ['store_id', 'signature_key'], 'aamarPay');
    const c = payment.customer;
    const r = await jfetch(`${HOST(test)}/jsonpost.php`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        store_id: cfg.store_id, signature_key: cfg.signature_key, tran_id: payment.id,
        amount: taka(payment.amount), currency: 'BDT', desc: (payment.description || payment.order_id).slice(0, 200),
        cus_name: c.name || 'Customer', cus_email: c.email || 'customer@example.com', cus_phone: c.phone || '01700000000',
        cus_add1: c.address || 'Dhaka', cus_city: c.city || 'Dhaka', cus_country: 'Bangladesh',
        success_url: urls.callback + '?r=success', fail_url: urls.callback + '?r=fail', cancel_url: urls.callback + '?r=cancel',
        opt_a: payment.id, type: 'json',
      }),
    });
    const b = r.body || {};
    if (!b.payment_url) throw new Error('aamarPay: ' + (typeof b === 'string' ? b.slice(0, 200) : JSON.stringify(b).slice(0, 200)));
    return { redirect: b.payment_url, ref: payment.id };
  },

  async callback(ctx, url) {
    if (url.searchParams.get('r') === 'cancel') return { status: 'cancelled' };
    return this.query(ctx); // always verify server-side
  },

  async query({ cfg, test, payment }) {
    const q = new URLSearchParams({ request_id: payment.id, store_id: cfg.store_id, signature_key: cfg.signature_key, type: 'json' });
    const b = (await jfetch(`${HOST(test)}/api/v1/trxcheck/request.php?${q}`)).body || {};
    if (b.pay_status === 'Successful' && b.mer_txnid === payment.id)
      return { status: 'paid', trx: b.pg_txnid || b.bank_trxid, amount: toPoisha(b.amount_original ?? b.amount), raw: b };
    if (b.pay_status === 'Failed' || b.pay_status === 'Cancelled') return { status: 'failed', raw: b };
    return { status: 'pending', raw: b };
  },

  async refund() { throw new Error('aamarPay রিফান্ড তাদের মার্চেন্ট প্যানেল থেকে করতে হয়; এখানে রিফান্ড হিসেবে রেকর্ড করুন।'); },
};
