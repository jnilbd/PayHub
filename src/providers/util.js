export async function jfetch(url, init = {}, timeoutMs = 25000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ac.signal });
    const text = await res.text();
    let body;
    try { body = JSON.parse(text); } catch { body = text; }
    return { ok: res.ok, status: res.status, body };
  } finally { clearTimeout(t); }
}
export function need(cfg, keys, name) {
  const miss = keys.filter((k) => !String(cfg?.[k] ?? '').trim());
  if (miss.length) throw new Error(`${name}: সেটিংসে নেই — ${miss.join(', ')}`);
}
export const taka = (poisha) => (poisha / 100).toFixed(2);
export const toPoisha = (v) => Math.round(parseFloat(v) * 100);
export function form(obj) {
  const f = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== null) f.set(k, String(v));
  return f;
}
