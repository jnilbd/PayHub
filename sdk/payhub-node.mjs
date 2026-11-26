// PayHub Node.js client (Node 18+). Keep the secret key on your server.
//   import { PayHub } from './payhub-node.mjs';
//   const ph = new PayHub(process.env.PAYHUB_KEY);
//   const p = await ph.createPayment({ amount: 1250, order_id: 'A1001', success_url: 'https://shop.com/thanks' }, 'A1001');
//   res.redirect(p.checkout_url);
//   // webhook (use the RAW body string):
//   if (!PayHub.verifyWebhook(rawBody, req.headers['x-payhub-signature'], process.env.PAYHUB_WHSEC)) return res.sendStatus(400);
import crypto from 'node:crypto';

export class PayHub {
  constructor(secretKey, apiBase = 'https://payhub.jnilbd.workers.dev') { this.key = secretKey; this.base = apiBase.replace(/\/$/, ''); }
  async #req(method, path, body, idem) {
    const r = await fetch(this.base + path, {
      method, body: body ? JSON.stringify(body) : undefined,
      headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json', ...(idem ? { 'Idempotency-Key': idem } : {}) },
    });
    const j = await r.json();
    if (!r.ok) throw new Error('PayHub: ' + (j.error || r.status));
    return j;
  }
  createPayment(data, idempotencyKey) { return this.#req('POST', '/v1/payments', data, idempotencyKey); }
  getPayment(id) { return this.#req('GET', `/v1/payments/${encodeURIComponent(id)}`); }
  async findByOrder(orderId) { return (await this.#req('GET', `/v1/payments?order_id=${encodeURIComponent(orderId)}`)).data; }
  refund(id, amount, reason, recordOnly = false) { return this.#req('POST', `/v1/payments/${encodeURIComponent(id)}/refund`, { amount, reason, record_only: recordOnly }); }
  async methods() { return (await this.#req('GET', '/v1/methods')).data; }

  static verifyWebhook(raw, header, secret, tolerance = 300) {
    if (!header) return false;
    const m = Object.fromEntries(header.split(',').map((x) => x.split('=')));
    if (!m.t || !m.v1 || Math.abs(Date.now() / 1000 - Number(m.t)) > tolerance) return false;
    const sig = crypto.createHmac('sha256', secret).update(`${m.t}.${raw}`).digest('hex');
    return sig.length === m.v1.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(m.v1));
  }
}
