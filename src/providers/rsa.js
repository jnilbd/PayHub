// Minimal RSA PKCS#1 v1.5 encrypt/decrypt (Nagad requires it; WebCrypto only offers OAEP) + RSA-SHA256 signing.
import { unb64, b64, enc } from '../crypto.js';

const clean = (k) => String(k).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');

// --- tiny DER reader ---
function readTLV(buf, pos) {
  const tag = buf[pos++];
  let len = buf[pos++];
  if (len & 0x80) { const n = len & 0x7f; len = 0; for (let i = 0; i < n; i++) len = (len << 8) | buf[pos++]; }
  return { tag, start: pos, end: pos + len };
}
function children(buf, tlv) {
  const out = []; let p = tlv.start;
  while (p < tlv.end) { const c = readTLV(buf, p); out.push(c); p = c.end; }
  return out;
}
const big = (buf, t) => { let h = ''; for (let i = t.start; i < t.end; i++) h += buf[i].toString(16).padStart(2, '0'); return BigInt('0x' + (h || '0')); };

function parsePublic(pem) {
  const der = unb64(clean(pem));
  let top = readTLV(der, 0), kids = children(der, top);
  if (kids[0].tag === 0x30) { // SubjectPublicKeyInfo -> BIT STRING -> RSAPublicKey
    const bit = kids[1];
    top = readTLV(der, bit.start + 1); kids = children(der, top);
  }
  return { n: big(der, kids[0]), e: big(der, kids[1]) };
}
function parsePrivate(pem) {
  const der = unb64(clean(pem));
  let top = readTLV(der, 0), kids = children(der, top);
  if (kids.length === 3 && kids[1].tag === 0x30) { // PKCS#8 -> OCTET STRING -> RSAPrivateKey
    top = readTLV(der, kids[2].start); kids = children(der, top);
  }
  return { n: big(der, kids[1]), d: big(der, kids[3]) };
}
function modpow(b, e, m) { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = (r * b) % m; e >>= 1n; b = (b * b) % m; } return r; }
const byteLen = (n) => Math.ceil(n.toString(16).length / 2);
function toBytes(x, len) { let h = x.toString(16).padStart(len * 2, '0'); const o = new Uint8Array(len); for (let i = 0; i < len; i++) o[i] = parseInt(h.substr(i * 2, 2), 16); return o; }
const fromBytes = (a) => BigInt('0x' + ([...a].map((x) => x.toString(16).padStart(2, '0')).join('') || '0'));

export function encryptPKCS1(pubPem, text) {
  const { n, e } = parsePublic(pubPem);
  const k = byteLen(n), m = enc.encode(text);
  if (m.length > k - 11) throw new Error('RSA: message too long');
  const em = new Uint8Array(k);
  em[1] = 2;
  const ps = em.subarray(2, k - m.length - 1);
  crypto.getRandomValues(ps);
  for (let i = 0; i < ps.length; i++) while (ps[i] === 0) ps[i] = crypto.getRandomValues(new Uint8Array(1))[0];
  em.set(m, k - m.length);
  return b64(toBytes(modpow(fromBytes(em), e, n), k));
}
export function decryptPKCS1(privPem, b64ct) {
  const { n, d } = parsePrivate(privPem);
  const k = byteLen(n);
  const em = toBytes(modpow(fromBytes(unb64(b64ct)), d, n), k);
  if (em[0] !== 0 || em[1] !== 2) throw new Error('RSA: bad padding');
  const sep = em.indexOf(0, 2);
  return new TextDecoder().decode(em.subarray(sep + 1));
}
export async function signSHA256(privPem, text) {
  const key = await crypto.subtle.importKey('pkcs8', unb64(clean(privPem)), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  return b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(text)));
}
