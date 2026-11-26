// bKash Tokenized Checkout (v1.2.0-beta). Money settles directly to the merchant's own bKash merchant wallet.
import { jfetch, need, taka, toPoisha } from './util.js';

const BASE = (test) => test ? 'https://tokenized.sandbox.bka.sh/v1.2.0-beta' : 'https://tokenized.pay.bka.sh/v1.2.0-beta';
const tokens = new Map(); // per-isolate cache: key -> {token, exp}

async function token(cfg, test) {
  const key = cfg.username + '|' + cfg.app_key + '|' + test;
  const c = tokens.get(key);
  if (c && c.exp > Date.now()) return c.token;
  const r = await jfetch(`${BASE(test)}/tokenized/checkout/token/grant`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', username: cfg.username, password: cfg.password },
    body: JSON.stringify({ app_key: cfg.app_key, app_secret: cfg.app_secret }),
  });
  const t = r.body?.id_token;
  if (!t) throw new Error('bKash টোকেন পাওয়া যায়নি: ' + (r.body?.statusMessage || r.body?.msg || r.status));
  tokens.set(key, { token: t, exp: Date.now() + 50 * 60 * 1000 });
  return t;
}
async function call(cfg, test, path, body) {
  const t = await token(cfg, test);
  const r = await jfetch(`${BASE(test)}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: t, 'X-App-Key': cfg.app_key },
    body: JSON.stringify(body),
  });
  return r.body || {};
}

export default {
  id: 'bkash',
  name: 'bKash',
  kind: 'auto',
  fields: [
    { k: 'username', label: 'Username' }, { k: 'password', label: 'Password', secret: true },
    { k: 'app_key', label: 'App Key' }, { k: 'app_secret', label: 'App Secret', secret: true },
  ],
  sandbox: { username: 'sandboxTokenizedUser02', password: 'sandboxTokenizedUser02@12345', app_key: '4f6o0cjiki2rfm34kfdadl1eqq', app_secret: '2is7hdktrekvrbljjh44ll3d9l1dtjo4pasmjvs5vl5qr3fug4b' },

  async create({ cfg, test, payment, urls }) {
    need(cfg, ['username', 'password', 'app_key', 'app_secret'], 'bKash');
    const b = await call(cfg, test, '/tokenized/checkout/create', {
      mode: '0011', payerReference: (payment.customer.phone || payment.order_id).slice(0, 30),
      callbackURL: urls.callback, amount: taka(payment.amount), currency: 'BDT', intent: 'sale',
      merchantInvoiceNumber: payment.id.slice(0, 50),
    });
    if (!b.bkashURL || !b.paymentID) throw new Error('bKash: ' + (b.statusMessage || b.errorMessage || 'payment create failed'));
    return { redirect: b.bkashURL, ref: b.paymentID };
  },

  // Customer returns: ?paymentID=..&status=success|failure|cancel
  async callback({ cfg, test, payment }, url) {
    const st = url.searchParams.get('status');
    const pid = url.searchParams.get('paymentID');
    if (pid !== payment.provider_ref) return { status: 'failed', note: 'paymentID mismatch' };
    if (st === 'cancel') return { status: 'cancelled' };
    if (st !== 'success') return { status: 'failed' };
    let b = await call(cfg, test, '/tokenized/checkout/execute', { paymentID: pid });
    if (!b.transactionStatus) b = await call(cfg, test, '/tokenized/checkout/payment/status', { paymentID: pid });
    return this._result(b);
  },

  async query({ cfg, test, payment }) {
    if (!payment.provider_ref) return { status: 'pending' };
    return this._result(await call(cfg, test, '/tokenized/checkout/payment/status', { paymentID: payment.provider_ref }));
  },

  _result(b) {
    if (b.transactionStatus === 'Completed') return { status: 'paid', trx: b.trxID, amount: toPoisha(b.amount), raw: b };
    if (b.transactionStatus === 'Initiated' || b.transactionStatus === 'Pending') return { status: 'pending', raw: b };
    return { status: 'failed', raw: b, note: b.statusMessage };
  },

  async refund({ cfg, test, payment }, amount, reason) {
    const b = await call(cfg, test, '/tokenized/checkout/payment/refund', {
      paymentID: payment.provider_ref, trxID: payment.provider_trx, amount: taka(amount), sku: 'payhub', reason: (reason || 'refund').slice(0, 100),
    });
    if (b.transactionStatus === 'Completed' || b.refundTrxID) return { ok: true, ref: b.refundTrxID };
    throw new Error('bKash refund: ' + (b.statusMessage || b.errorMessage || 'failed'));
  },
};
