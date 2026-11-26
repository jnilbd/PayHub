// Nagad Payment Gateway (v-0.2.0). Settles to merchant's own Nagad merchant account.
import { jfetch, need, taka, toPoisha } from './util.js';
import { encryptPKCS1, decryptPKCS1, signSHA256 } from './rsa.js';
import { rand } from '../crypto.js';

const HOST = (cfg, test) => cfg.base_url || (test ? 'https://sandbox-ssl.mynagad.com/remote-payment-gateway-1.0' : 'https://api.mynagad.com');
function bdTime() {
  const d = new Date(Date.now() + 6 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}
const headers = (ip) => ({ 'Content-Type': 'application/json', 'X-KM-Api-Version': 'v-0.2.0', 'X-KM-IP-V4': ip || '127.0.0.1', 'X-KM-Client-Type': 'PC_WEB' });
// Nagad order ids must be alphanumeric, max 20 chars.
const orderId = (p) => p.id.replace(/[^a-zA-Z0-9]/g, '').slice(-20);

export default {
  id: 'nagad',
  name: 'Nagad',
  kind: 'auto',
  fields: [
    { k: 'merchant_id', label: 'Merchant ID' }, { k: 'merchant_number', label: 'Merchant Number' },
    { k: 'nagad_public_key', label: 'Nagad Public Key', secret: true, multiline: true },
    { k: 'merchant_private_key', label: 'Merchant Private Key', secret: true, multiline: true },
    { k: 'base_url', label: 'Base URL (ঐচ্ছিক)' },
  ],

  async create({ cfg, test, payment, urls, ip }) {
    need(cfg, ['merchant_id', 'merchant_number', 'nagad_public_key', 'merchant_private_key'], 'Nagad');
    const oid = orderId(payment), dt = bdTime();
    const s1 = JSON.stringify({ merchantId: cfg.merchant_id, datetime: dt, orderId: oid, challenge: rand(40) });
    const init = await jfetch(`${HOST(cfg, test)}/api/dfs/check-out/initialize/${cfg.merchant_id}/${oid}?purpose=ECOM_TXN`, {
      method: 'POST', headers: headers(ip),
      body: JSON.stringify({ accountNumber: cfg.merchant_number, dateTime: dt, sensitiveData: encryptPKCS1(cfg.nagad_public_key, s1), signature: await signSHA256(cfg.merchant_private_key, s1) }),
    });
    if (!init.body?.sensitiveData) throw new Error('Nagad initialize: ' + (init.body?.message || init.status));
    const d = JSON.parse(decryptPKCS1(cfg.merchant_private_key, init.body.sensitiveData));
    const s2 = JSON.stringify({ merchantId: cfg.merchant_id, orderId: oid, currencyCode: '050', amount: taka(payment.amount), challenge: d.challenge });
    const comp = await jfetch(`${HOST(cfg, test)}/api/dfs/check-out/complete/${d.paymentReferenceId}`, {
      method: 'POST', headers: headers(ip),
      body: JSON.stringify({
        sensitiveData: encryptPKCS1(cfg.nagad_public_key, s2), signature: await signSHA256(cfg.merchant_private_key, s2),
        merchantCallbackURL: urls.callback, additionalMerchantInfo: { payhub: payment.id },
      }),
    });
    if (comp.body?.status !== 'Success' || !comp.body?.callBackUrl) throw new Error('Nagad complete: ' + (comp.body?.message || comp.status));
    return { redirect: comp.body.callBackUrl, ref: d.paymentReferenceId };
  },

  async callback(ctx, url) {
    const ref = url.searchParams.get('payment_ref_id');
    if (ref && ref !== ctx.payment.provider_ref) return { status: 'failed', note: 'ref mismatch' };
    if (url.searchParams.get('status') === 'Aborted') return { status: 'cancelled' };
    return this.query(ctx);
  },

  async query({ cfg, test, payment }) {
    if (!payment.provider_ref) return { status: 'pending' };
    const b = (await jfetch(`${HOST(cfg, test)}/api/dfs/verify/payment/${payment.provider_ref}`, { headers: headers() })).body || {};
    if (b.status === 'Success' && b.orderId === orderId(payment)) return { status: 'paid', trx: b.issuerPaymentRefNo || b.paymentRefId, amount: toPoisha(b.amount), raw: b };
    if (['Cancelled', 'Aborted', 'Failed'].includes(b.status)) return { status: 'failed', raw: b };
    return { status: 'pending', raw: b };
  },

  async refund() { throw new Error('Nagad রিফান্ড Nagad মার্চেন্ট প্যানেল থেকে করতে হয়; এখানে রিফান্ড হিসেবে রেকর্ড করুন।'); },
};
