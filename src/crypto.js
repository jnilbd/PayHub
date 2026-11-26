// Security primitives: encryption at rest, hashing, signatures, passwords, TOTP.
export const enc = new TextEncoder();
const dec = new TextDecoder();

export const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export function rand(n = 24) {
  const a = crypto.getRandomValues(new Uint8Array(n));
  const abc = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...a].map((x) => abc[x % abc.length]).join('');
}
export const id = (p) => `${p}_${rand(20)}`;

export async function sha256(s) {
  return hex(await crypto.subtle.digest('SHA-256', typeof s === 'string' ? enc.encode(s) : s));
}

export async function hmacHex(secret, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}

// Constant-time string compare.
export function safeEq(a, b) {
  a = String(a ?? ''); b = String(b ?? '');
  let r = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) r |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return r === 0;
}

// ---- AES-GCM encryption at rest (MASTER_KEY = base64 of 32 random bytes, a Worker secret) ----
let _mk;
async function masterKey(env) {
  if (_mk) return _mk;
  if (!env.MASTER_KEY) throw new Error('MASTER_KEY secret is not set');
  _mk = await crypto.subtle.importKey('raw', unb64(env.MASTER_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return _mk;
}
export async function seal(env, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await masterKey(env), enc.encode(JSON.stringify(value)));
  return 'v1.' + b64(iv) + '.' + b64(ct);
}
export async function open(env, sealed) {
  if (!sealed) return null;
  const [, iv, ct] = sealed.split('.');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await masterKey(env), unb64(ct));
  return JSON.parse(dec.decode(pt));
}

// ---- Passwords: PBKDF2-SHA256 ----
const ITER = 100000;
export async function hashPassword(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, k, 256);
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(bits)}`;
}
export async function checkPassword(pw, stored) {
  const [, iter, salt, want] = String(stored).split('$');
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: unb64(salt), iterations: +iter, hash: 'SHA-256' }, k, 256);
  return safeEq(b64(bits), want);
}

// ---- TOTP (RFC 6238, 30s, 6 digits, SHA1) ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret() {
  const a = crypto.getRandomValues(new Uint8Array(20));
  let bits = '', out = '';
  for (const x of a) bits += x.toString(2).padStart(8, '0');
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function b32bytes(s) {
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return new Uint8Array(out);
}
async function totpAt(secret, step) {
  const k = await crypto.subtle.importKey('raw', b32bytes(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new ArrayBuffer(8);
  new DataView(msg).setUint32(4, step);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', k, msg));
  const o = h[19] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}
export async function checkTotp(secret, code) {
  const step = Math.floor(Date.now() / 30000);
  for (const d of [-1, 0, 1]) if (safeEq(await totpAt(secret, step + d), String(code).trim())) return true;
  return false;
}
