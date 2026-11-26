// Parse incoming MFS "money received" SMS (bKash, Nagad, Rocket, Upay, Tap, CellFin).
// Only "received" messages count; sent/cash-out/payment-made messages are ignored.

const SENDERS = {
  bkash: [/^bkash$/i],
  nagad: [/^nagad$/i],
  rocket: [/^16216$/, /^rocket$/i],
  upay: [/^upay$/i],
  tap: [/^tap$/i],
  cellfin: [/^cellfin$/i, /^ibbl$/i],
};

export function channelOf(sender) {
  const s = String(sender || '').trim();
  for (const [ch, pats] of Object.entries(SENDERS)) if (pats.some((p) => p.test(s))) return ch;
  return null;
}

const num = (s) => Math.round(parseFloat(String(s).replace(/,/g, '')) * 100);

export function parseSms(sender, body) {
  const channel = channelOf(sender);
  if (!channel) return null;
  const t = String(body).replace(/\s+/g, ' ').trim();
  // Must be an incoming credit.
  if (!/(received|money received|cash in|payment received|জমা|পেয়েছেন)/i.test(t)) return null;
  if (/(cash out|sent|send money to|payment to|you have paid)/i.test(t) && !/received/i.test(t)) return null;

  const amt = t.match(/(?:Tk\.?|BDT|৳)\s*:?\s*([\d,]+(?:\.\d{1,2})?)/i) || t.match(/Amount\s*:?\s*(?:Tk\.?)?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const trx = t.match(/(?:TrxID|TxnID|TxnId|Trx\s*ID|Transaction\s*ID|TrxId)\s*[:.]?\s*([A-Z0-9]{6,20})/i);
  const payer = t.match(/(?:from|Sender)\s*:?\s*(?:A\/C\s*:?\s*)?(\+?8?8?01\d{9})/i);
  if (!amt || !trx) return null;
  return { channel, amount: num(amt[1]), trx: trx[1].toUpperCase(), payer: payer ? payer[1].replace(/^\+?88/, '') : null };
}
