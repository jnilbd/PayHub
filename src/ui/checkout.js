import { CHANNELS } from '../providers/manual.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tk = (p) => '৳' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });

// Official brand marks (served from /brand). Gateways without a file fall back to a colour badge.
const BRAND = {
  bkash: '/brand/bkash.svg', nagad: '/brand/nagad.svg', rocket: '/brand/rocket.svg', upay: '/brand/upay.svg',
  tap: '/brand/tap.svg', cellfin: '/brand/cellfin.svg',
};
const COLOR = {
  bkash: ['#e2136e', 'bKash'], nagad: ['#ec1c24', 'Nagad'], rocket: ['#8c3494', 'Rocket'], upay: ['#004c97', 'Upay'],
  tap: ['#0c7c59', 'Tap'], cellfin: ['#00704a', 'CellFin'], bank: ['#334155', 'Bank'],
  sslcommerz: ['#1f3a93', 'Card / Bank'], aamarpay: ['#f26522', 'aamarPay'], shurjopay: ['#00a651', 'shurjoPay'],
};
export function bankLogo(name) {
  const n = String(name || '').toLowerCase();
  if (/ucb|united commercial/.test(n)) return '/brand/ucb.webp';
  if (/dbbl|dutch/.test(n)) return '/brand/dbbl.png';
  return null;
}
export function logo(id, cls = 'lg') {
  if (BRAND[id]) return `<span class="${cls}"><img src="${BRAND[id]}" alt="${esc(COLOR[id]?.[1] || id)}"></span>`;
  const [c, t] = COLOR[id] || ['#475569', id];
  return `<span class="${cls} txt" style="background:${c}">${esc(t)}</span>`;
}
const bankMark = (b, cls = 'lg') => {
  const src = bankLogo(b?.bank);
  return src ? `<span class="${cls}"><img src="${src}" alt="${esc(b.bank)}"></span>` : `<span class="${cls} txt" style="background:#334155">ব্যাংক</span>`;
};
const SHIELD = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>';
const LOCK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

export function shell(title, body, nonce, color = '#0f766e') {
  return `<!doctype html><html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="${esc(color)}"><title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
:root{--c:${esc(color)};--ink:#0f172a;--mut:#64748b;--line:#e5e9f0;--bg:#eef2f6;--ok:#15803d}
*{box-sizing:border-box}body{margin:0;font-family:'Hind Siliguri',system-ui,sans-serif;background:var(--bg);color:var(--ink);-webkit-font-smoothing:antialiased}
.wrap{max-width:480px;margin:0 auto;padding:16px 14px 40px}
.secure{display:flex;align-items:center;justify-content:center;gap:6px;color:var(--ok);font-size:13px;font-weight:600;margin:2px 0 12px}
.card{background:#fff;border:1px solid var(--line);border-radius:22px;box-shadow:0 18px 40px -24px rgba(15,23,42,.45);overflow:hidden}
.hd{position:relative;padding:22px 20px 20px;background:linear-gradient(140deg,var(--c),#0b1220);color:#fff;text-align:center}
.shop{display:flex;flex-direction:column;align-items:center;gap:8px}
.shop .av{width:68px;height:68px;border-radius:18px;background:#fff;display:grid;place-items:center;overflow:hidden;box-shadow:0 8px 20px -8px rgba(0,0,0,.5);border:3px solid rgba(255,255,255,.85)}
.shop .av img{width:100%;height:100%;object-fit:contain}.shop .av b{font-size:30px;color:var(--c)}
.shop .nm{font-size:19px;font-weight:700}.vf{display:inline-flex;align-items:center;gap:5px;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.25);padding:3px 10px;border-radius:99px;font-size:12.5px;font-weight:600}
.amt{font-size:38px;font-weight:700;margin-top:12px;letter-spacing:.3px;line-height:1.1}.sub{opacity:.85;font-size:14px;margin-top:4px}
.bd{padding:18px}.h{font-size:13.5px;color:var(--mut);margin:4px 2px 10px;font-weight:700}
.opt{display:flex;align-items:center;gap:12px;width:100%;padding:12px 14px;margin:0 0 10px;border:1.5px solid var(--line);border-radius:15px;background:#fff;cursor:pointer;font:inherit;text-align:left;transition:.15s;color:var(--ink)}
.opt:hover{border-color:var(--c);box-shadow:0 6px 16px -10px rgba(15,23,42,.35);transform:translateY(-1px)}.opt b{flex:1;font-weight:600;font-size:15.5px;line-height:1.3}.opt b small{display:block;font-weight:400;color:var(--mut);font-size:12.5px}.opt .go{color:var(--mut);font-size:20px}
.lg{display:inline-grid;place-items:center;width:84px;height:44px;border-radius:10px;background:#fff;border:1px solid var(--line);flex:none;overflow:hidden}.lg img{max-width:76px;max-height:36px;object-fit:contain}
.lg.txt{color:#fff;font-weight:700;font-size:13px;border:0}
.btn{width:100%;padding:14px;border:0;border-radius:13px;background:var(--c);color:#fff;font:inherit;font-weight:700;font-size:16.5px;cursor:pointer}
.btn[disabled]{opacity:.6}.ghost{background:#fff;color:var(--ink);border:1.5px solid var(--line);margin-top:9px;font-weight:600}
input,select{width:100%;padding:13px;border:1.5px solid var(--line);border-radius:12px;font:inherit;font-size:16px;margin:5px 0 13px;outline:none}input:focus{border-color:var(--c);box-shadow:0 0 0 3px rgba(15,118,110,.12)}
label{font-size:14px;font-weight:600}
.pay{border:1px solid var(--line);border-radius:16px;overflow:hidden;margin:2px 0 14px}.pay .top{display:flex;align-items:center;gap:12px;padding:12px 14px;background:#f8fafc;border-bottom:1px solid var(--line)}
.pay .top b{font-size:15.5px}.pay .top small{display:block;color:var(--mut);font-size:12.5px;font-weight:400}
.steps{margin:0;padding:12px 14px 6px 34px;font-size:15px;line-height:1.8}.steps li{margin-bottom:4px}
.num{display:inline-flex;align-items:center;gap:8px;font-size:21px;font-weight:700;letter-spacing:1px;background:#f1f5f9;padding:2px 10px;border-radius:9px}
.cp{border:0;background:var(--c);color:#fff;border-radius:8px;padding:5px 11px;cursor:pointer;font:inherit;font-size:13px;font-weight:600;margin-left:6px;vertical-align:middle}
.kv{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;padding:12px 14px;font-size:14.5px}.kv span{color:var(--mut)}.kv b{word-break:break-word}
.msg{padding:12px 14px;border-radius:12px;margin:10px 0;font-size:15px}.ok{background:#dcfce7;color:#166534}.err{background:#fee2e2;color:#991b1b}.wait{background:#fef9c3;color:#854d0e}
.trust{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:16px 0 4px}.trust div{background:#fff;border:1px solid var(--line);border-radius:13px;padding:10px 6px;text-align:center;font-size:12px;color:var(--mut);line-height:1.4}.trust div b{display:block;font-size:18px;margin-bottom:2px}
.accept{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;margin:14px 0 6px}.accept .lg{width:64px;height:34px}.accept .lg img{max-width:56px;max-height:26px}
.ft{text-align:center;color:var(--mut);font-size:12.5px;margin-top:10px;line-height:1.7}.ft b{color:var(--ink)}
.test{background:#fef3c7;color:#92400e;text-align:center;font-size:13px;padding:7px;font-weight:600}
.hide{display:none}.spin{width:34px;height:34px;border:4px solid #e2e8f0;border-top-color:var(--c);border-radius:50%;animation:s 1s linear infinite;margin:18px auto}@keyframes s{to{transform:rotate(360deg)}}
</style></head><body>${body}</body></html>`;
}

/** Shop identity block used at the top of every customer page. */
export function shopHeader(merchant) {
  const initial = esc((merchant.name || '?').trim()[0] || '?');
  return `<div class="shop"><div class="av">${merchant.logo_url ? `<img src="${esc(merchant.logo_url)}" alt="${esc(merchant.name)}">` : `<b>${initial}</b>`}</div>
  <div class="nm">${esc(merchant.name)}</div><span class="vf">${SHIELD} যাচাইকৃত দোকান${merchant.site_url ? ' · ' + esc(String(merchant.site_url).replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, '')) : ''}</span></div>`;
}
export const trustRow = (merchant) => `<div class="trust"><div><b>🔒</b>এনক্রিপ্টেড নিরাপদ সংযোগ</div><div><b>🏪</b>টাকা সরাসরি ${esc(merchant.name)}-এর অ্যাকাউন্টে</div><div><b>🙅</b>PIN/OTP কখনো চাওয়া হয় না</div></div>`;
export const acceptRow = () => `<div class="accept">${['bkash', 'nagad', 'rocket', 'upay'].map((x) => logo(x)).join('')}${bankMark({ bank: 'UCB' })}${bankMark({ bank: 'DBBL' })}</div>`;

export function checkoutPage({ p, merchant, methods, nonce, expired }) {
  const color = merchant.brand_color || '#0f766e';
  const auto = methods.filter((m) => m.kind === 'auto');
  const manual = methods.find((m) => m.id === 'manual');
  const chans = manual ? (manual.cfg.channels || []).filter((c) => c.number) : [];
  const banks = (manual?.cfg?.banks?.length ? manual.cfg.banks : manual?.cfg?.bank?.account_no ? [manual.cfg.bank] : []).filter((x) => x.account_no);
  const done = ['paid', 'refunded', 'partially_refunded'].includes(p.status);
  const kind = (t) => (t === 'merchant' ? 'Payment' : t === 'agent' ? 'Cash In' : 'Send Money');
  const body = `
${p.mode === 'test' ? '<div class="test">টেস্ট মোড — আসল টাকা কাটবে না</div>' : ''}
<div class="wrap">
 <div class="secure">${LOCK} নিরাপদ পেমেন্ট পেজ</div>
 <div class="card">
  <div class="hd">${shopHeader(merchant)}
   <div class="amt">${tk(p.amount)}</div><div class="sub">অর্ডার #${esc(p.order_id)}${p.description && !String(p.description).includes(p.order_id) ? ' · ' + esc(p.description) : ''}</div></div>
  <div class="bd" id="app">
  ${done ? `<div class="msg ok">✅ পেমেন্ট সম্পন্ন হয়েছে। ধন্যবাদ!</div>` : expired ? `<div class="msg err">এই পেমেন্ট লিংকের মেয়াদ শেষ। দোকানে ফিরে আবার চেষ্টা করুন।</div>` : `
   <div id="pick">
    ${auto.length ? `<div class="h">অনলাইনে তাৎক্ষণিক পেমেন্ট</div>` + auto.map((m) => `<button class="opt" data-auto="${m.id}">${logo(m.id)}<b>${esc(m.id === 'sslcommerz' ? 'কার্ড / ব্যাংক / সব ওয়ালেট' : m.name)}<small>অফিসিয়াল পেমেন্ট পেজে যাবেন</small></b><span class="go">›</span></button>`).join('') : ''}
    ${chans.length || banks.length ? `<div class="h">কীভাবে পেমেন্ট করবেন বেছে নিন</div>` : ''}
    ${chans.map((c, i) => `<button class="opt" data-man="${i}">${logo(c.channel)}<b>${esc(CHANNELS[c.channel] || c.channel)}<small>${kind(c.type)} · ${esc(c.number)}</small></b><span class="go">›</span></button>`).join('')}
    ${banks.map((b, i) => `<button class="opt" data-man="bank${i}">${bankMark(b)}<b>${esc(b.bank || 'ব্যাংক ট্রান্সফার')}<small>ব্যাংক ট্রান্সফার / ডিপোজিট</small></b><span class="go">›</span></button>`).join('')}
    ${!auto.length && !chans.length && !banks.length ? '<div class="msg err">এই দোকানে এখনো কোনো পেমেন্ট মাধ্যম চালু নেই।</div>' : ''}
   </div>
   <div id="man" class="hide"></div>
   <div id="busy" class="hide"><div class="spin"></div><p style="text-align:center">একটু অপেক্ষা করুন…</p></div>
   <div id="out"></div>
   ${p.cancel_url ? `<a href="/c/${esc(p.id)}/cancel"><button class="btn ghost" type="button">বাতিল করে দোকানে ফিরুন</button></a>` : ''}
  `}
  </div>
 </div>
 ${trustRow(merchant)}
 ${acceptRow()}
 <div class="ft">টাকা সরাসরি <b>${esc(merchant.name)}</b>-এর নিজের অ্যাকাউন্টে জমা হয় · রেফারেন্স ${esc(p.id)}<br>Secured by PayHub</div>
</div>
<script nonce="${nonce}">
const PID=${JSON.stringify(p.id)}, CH=${JSON.stringify(chans)}, BANKS=${JSON.stringify(banks.map((b) => ({ ...b, logo: bankLogo(b.bank) })))}, AMT=${JSON.stringify(tk(p.amount))}, NAMES=${JSON.stringify(CHANNELS)}, BRAND=${JSON.stringify(BRAND)};
const $=s=>document.querySelector(s), show=(id,on)=>$(id)&&$(id).classList.toggle('hide',!on);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function post(u,b){const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})});return r.json().catch(()=>({error:'নেটওয়ার্ক সমস্যা'}))}
function msg(t,c){$('#out').innerHTML='<div class="msg '+c+'">'+t+'</div>'}
const cp=v=>'<button class="cp" data-cp="'+esc(v)+'">কপি</button>';
const mark=(src,alt)=>src?'<span class="lg"><img src="'+src+'" alt="'+esc(alt)+'"></span>':'<span class="lg txt" style="background:#334155">'+esc(alt)+'</span>';
document.querySelectorAll('[data-auto]').forEach(b=>b.onclick=async()=>{show('#pick',0);show('#busy',1);
 const r=await post('/c/'+PID+'/start',{method:b.dataset.auto}); if(r.redirect){location.href=r.redirect;return}
 show('#busy',0);show('#pick',1);msg(esc(r.error||'সমস্যা হয়েছে, আবার চেষ্টা করুন'),'err')});
document.querySelectorAll('[data-man]').forEach(b=>b.onclick=()=>{const k=b.dataset.man;const isBank=k.startsWith('bank');const BANK=isBank?BANKS[+k.slice(4)]:null;const c=isBank?{channel:'bank'}:CH[+k];
 const kind=c.type==='merchant'?'Payment':c.type==='agent'?'Cash In':'Send Money';
 const how=isBank
  ?'<div class="pay"><div class="top">'+mark(BANK.logo,BANK.bank)+'<b>'+esc(BANK.bank)+'<small>NPSB / BEFTN / RTGS / ক্যাশ ডিপোজিট</small></b></div><div class="kv"><span>অ্যাকাউন্টের নাম</span><b>'+esc(BANK.account_name)+'</b><span>অ্যাকাউন্ট নম্বর</span><b>'+esc(BANK.account_no)+cp(BANK.account_no)+'</b>'+(BANK.branch?'<span>শাখা</span><b>'+esc(BANK.branch)+'</b>':'')+(BANK.routing?'<span>রাউটিং</span><b>'+esc(BANK.routing)+cp(BANK.routing)+'</b>':'')+(BANK.swift?'<span>SWIFT</span><b>'+esc(BANK.swift)+'</b>':'')+'<span>পরিমাণ</span><b>'+AMT+'</b></div></div>'
  :'<div class="pay"><div class="top">'+mark(BRAND[c.channel],NAMES[c.channel]||c.channel)+'<b>'+esc(NAMES[c.channel]||c.channel)+' '+kind+'<small>'+(c.type==='personal'?'পার্সোনাল নম্বর':c.type==='agent'?'এজেন্ট নম্বর':'মার্চেন্ট নম্বর')+'</small></b></div><ol class="steps"><li>'+esc(NAMES[c.channel]||c.channel)+' অ্যাপ বা *ডায়াল থেকে <b>'+kind+'</b> অপশন বেছে নিন</li><li>এই নম্বরে পাঠান: <span class="num">'+esc(c.number)+'</span>'+cp(c.number)+'</li><li>ঠিক <b>'+AMT+'</b> পাঠান</li><li>SMS-এ পাওয়া TrxID নিচে দিন</li></ol>'+(c.note?'<p style="margin:0 14px 12px;color:#64748b;font-size:13.5px">'+esc(c.note)+'</p>':'')+'</div>';
 $('#man').innerHTML=how+'<label>যে নম্বর/অ্যাকাউন্ট থেকে পাঠিয়েছেন</label><input id="snd" inputmode="numeric" maxlength="20" placeholder="01XXXXXXXXX"><label>'+(isBank?'ট্রান্সফার রেফারেন্স / ডিপোজিট স্লিপ নম্বর':'Transaction ID (TrxID)')+'</label><input id="trx" maxlength="30" placeholder="'+(isBank?'যেমন: NPSB রেফারেন্স':'যেমন: BKH7X9Q2LM')+'" autocapitalize="characters"><button class="btn" id="sub">পেমেন্ট নিশ্চিত করুন</button><button class="btn ghost" id="back">অন্য মাধ্যম বেছে নিন</button>';
 show('#pick',0);show('#man',1);$('#out').innerHTML='';window.scrollTo({top:0,behavior:'smooth'});
 $('#man').querySelectorAll('[data-cp]').forEach(x=>x.onclick=()=>{navigator.clipboard&&navigator.clipboard.writeText(x.dataset.cp);x.textContent='✓ কপি'});
 $('#back').onclick=()=>{show('#man',0);show('#pick',1);$('#out').innerHTML=''};
 $('#sub').onclick=async()=>{const s=$('#snd').value.trim(),t=$('#trx').value.trim().toUpperCase();if(s.length<6||t.length<6){msg('নম্বর ও TrxID ঠিকমতো দিন','err');return}
  $('#sub').disabled=true;const r=await post('/c/'+PID+'/manual',{channel:c.channel,sender:s,trx:t});$('#sub').disabled=false;
  if(r.error){msg(esc(r.error),'err');return} if(r.status==='paid'){done(r);return}
  show('#man',0);msg('⏳ আপনার পেমেন্ট যাচাই হচ্ছে। সাধারণত ১–২ মিনিট লাগে — এই পেজ খোলা রাখুন।','wait');poll()}});
function done(r){msg('✅ পেমেন্ট সফল! রসিদে নিয়ে যাওয়া হচ্ছে…','ok');setTimeout(()=>{location.href=r.return_url||location.href},1500)}
let n=0;async function poll(){const r=await fetch('/c/'+PID+'/status').then(x=>x.json()).catch(()=>({}));
 if(r.status==='paid')return done(r); if(r.status==='failed'||r.status==='cancelled'){msg('পেমেন্ট যাচাই হয়নি। TrxID ঠিক আছে কিনা দেখুন বা দোকানে যোগাযোগ করুন।','err');return}
 if(++n<240)setTimeout(poll,n<30?4000:15000)}
${p.status === 'verifying' ? 'msg("⏳ আপনার পেমেন্ট যাচাই হচ্ছে…","wait");show("#pick",0);poll();' : ''}
</script>`;
  return shell(`পেমেন্ট · ${merchant.name}`, body, nonce, color);
}

export function resultPage({ title, text, ok, back, nonce }) {
  return shell(title, `<div class="wrap"><div class="card"><div class="bd" style="text-align:center;padding:34px 20px">
  <div style="font-size:54px">${ok ? '✅' : '⚠️'}</div><h2>${esc(title)}</h2><p style="color:#64748b">${esc(text)}</p>
  ${back ? `<a href="${esc(back)}"><button class="btn">দোকানে ফিরে যান</button></a><script nonce="${nonce}">setTimeout(()=>location.href=${JSON.stringify(back)},2500)</script>` : ''}
  </div></div><div class="ft">Secured by PayHub</div></div>`, nonce);
}
