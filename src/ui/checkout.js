import { CHANNELS } from '../providers/manual.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tk = (p) => '৳' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });

const LOGOS = {
  bkash: ['#e2136e', 'bKash'], nagad: ['#ec1c24', 'Nagad'], rocket: ['#8c3494', 'Rocket'], upay: ['#004c97', 'Upay'],
  tap: ['#0c7c59', 'Tap'], cellfin: ['#00704a', 'CellFin'], bank: ['#334155', 'Bank'],
  sslcommerz: ['#1f3a93', 'Card / Bank'], aamarpay: ['#f26522', 'aamarPay'], shurjopay: ['#00a651', 'shurjoPay'],
};
const badge = (id) => { const [c, t] = LOGOS[id] || ['#475569', id]; return `<span class="lg" style="background:${c}">${esc(t)}</span>`; };

export function shell(title, body, nonce, color = '#0f766e') {
  return `<!doctype html><html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
:root{--c:${esc(color)};--ink:#0f172a;--mut:#64748b;--line:#e2e8f0;--bg:#f1f5f9}
*{box-sizing:border-box}body{margin:0;font-family:'Hind Siliguri',system-ui,sans-serif;background:var(--bg);color:var(--ink)}
.wrap{max-width:460px;margin:0 auto;padding:18px 14px 40px}
.card{background:#fff;border:1px solid var(--line);border-radius:18px;box-shadow:0 10px 30px -18px rgba(15,23,42,.35);overflow:hidden}
.hd{padding:18px 20px;background:linear-gradient(135deg,var(--c),#0f172a);color:#fff}
.hd .m{display:flex;align-items:center;gap:10px;font-weight:600}.hd img{width:34px;height:34px;border-radius:8px;background:#fff;object-fit:contain}
.amt{font-size:34px;font-weight:700;margin-top:10px;letter-spacing:.5px}.sub{opacity:.85;font-size:14px}
.bd{padding:16px 18px}.h{font-size:13px;color:var(--mut);margin:6px 2px 10px;font-weight:600;text-transform:uppercase;letter-spacing:.06em}
.opt{display:flex;align-items:center;gap:12px;width:100%;padding:13px 14px;margin:0 0 9px;border:1.5px solid var(--line);border-radius:13px;background:#fff;cursor:pointer;font:inherit;text-align:left;transition:.15s}
.opt:hover{border-color:var(--c);transform:translateY(-1px)}.opt b{flex:1;font-weight:600}.opt small{color:var(--mut)}
.lg{display:inline-flex;min-width:72px;justify-content:center;padding:6px 8px;border-radius:8px;color:#fff;font-weight:700;font-size:13px}
.btn{width:100%;padding:13px;border:0;border-radius:12px;background:var(--c);color:#fff;font:inherit;font-weight:700;font-size:16px;cursor:pointer}
.btn[disabled]{opacity:.6}.ghost{background:#fff;color:var(--ink);border:1.5px solid var(--line);margin-top:8px}
input,select{width:100%;padding:12px;border:1.5px solid var(--line);border-radius:11px;font:inherit;margin:4px 0 12px}
label{font-size:14px;font-weight:600}.box{background:#f8fafc;border:1px dashed #cbd5e1;border-radius:12px;padding:12px 14px;margin:8px 0 14px;font-size:15px;line-height:1.7}
.num{font-size:20px;font-weight:700;letter-spacing:1px}.cp{border:0;background:#e2e8f0;border-radius:8px;padding:4px 10px;cursor:pointer;font:inherit;font-size:13px;margin-left:6px}
.msg{padding:12px 14px;border-radius:12px;margin:10px 0;font-size:15px}.ok{background:#dcfce7;color:#166534}.err{background:#fee2e2;color:#991b1b}.wait{background:#fef9c3;color:#854d0e}
.ft{text-align:center;color:var(--mut);font-size:12.5px;margin-top:16px;line-height:1.7}.ft b{color:var(--ink)}
.test{background:#fef3c7;color:#92400e;text-align:center;font-size:13px;padding:6px;font-weight:600}
.hide{display:none}.spin{width:34px;height:34px;border:4px solid #e2e8f0;border-top-color:var(--c);border-radius:50%;animation:s 1s linear infinite;margin:18px auto}@keyframes s{to{transform:rotate(360deg)}}
</style></head><body>${body}</body></html>`;
}

export function checkoutPage({ p, merchant, methods, nonce, expired }) {
  const color = merchant.brand_color || '#0f766e';
  const auto = methods.filter((m) => m.kind === 'auto');
  const manual = methods.find((m) => m.id === 'manual');
  const chans = manual ? (manual.cfg.channels || []).filter((c) => c.number) : [];
  const banks = (manual?.cfg?.banks?.length ? manual.cfg.banks : manual?.cfg?.bank?.account_no ? [manual.cfg.bank] : []).filter((x) => x.account_no);
  const done = ['paid', 'refunded', 'partially_refunded'].includes(p.status);
  const body = `
${p.mode === 'test' ? '<div class="test">টেস্ট মোড — আসল টাকা কাটবে না</div>' : ''}
<div class="wrap"><div class="card">
 <div class="hd"><div class="m">${merchant.logo_url ? `<img src="${esc(merchant.logo_url)}" alt="">` : ''}<span>${esc(merchant.name)}</span></div>
  <div class="amt">${tk(p.amount)}</div><div class="sub">অর্ডার #${esc(p.order_id)}${p.description ? ' · ' + esc(p.description) : ''}</div></div>
 <div class="bd" id="app">
 ${done ? `<div class="msg ok">✅ পেমেন্ট সম্পন্ন হয়েছে।</div>` : expired ? `<div class="msg err">এই পেমেন্ট লিংকের মেয়াদ শেষ। দোকানে ফিরে আবার চেষ্টা করুন।</div>` : `
  <div id="pick">
   ${auto.length ? `<div class="h">অনলাইনে পেমেন্ট (তাৎক্ষণিক)</div>` + auto.map((m) => `<button class="opt" data-auto="${m.id}">${badge(m.id)}<b>${esc(m.id === 'sslcommerz' ? 'কার্ড / ব্যাংক / সব ওয়ালেট' : m.name)}</b><small>›</small></button>`).join('') : ''}
   ${chans.length || banks.length ? `<div class="h">সেন্ড মানি / ব্যাংক ট্রান্সফার</div>` : ''}
   ${chans.map((c, i) => `<button class="opt" data-man="${i}">${badge(c.channel)}<b>${esc(CHANNELS[c.channel] || c.channel)} ${c.type === 'merchant' ? 'Payment' : c.type === 'agent' ? 'Cash In' : 'Send Money'}</b><small>›</small></button>`).join('')}
   ${banks.map((b, i) => `<button class="opt" data-man="bank${i}">${badge('bank')}<b>${esc(b.bank || 'ব্যাংক ট্রান্সফার')}<br><small style="font-weight:400">ব্যাংক ট্রান্সফার / ডিপোজিট</small></b><small>›</small></button>`).join('')}
   ${!auto.length && !chans.length && !banks.length ? '<div class="msg err">এই দোকানে এখনো কোনো পেমেন্ট মাধ্যম চালু নেই।</div>' : ''}
  </div>
  <div id="man" class="hide"></div>
  <div id="busy" class="hide"><div class="spin"></div><p style="text-align:center">একটু অপেক্ষা করুন…</p></div>
  <div id="out"></div>
  ${p.cancel_url ? `<a href="/c/${esc(p.id)}/cancel"><button class="btn ghost" type="button">বাতিল করে দোকানে ফিরুন</button></a>` : ''}
 `}
 </div></div>
 <div class="ft">🔒 নিরাপদ পেমেন্ট · টাকা সরাসরি <b>${esc(merchant.name)}</b>-এর অ্যাকাউন্টে যায়<br>Powered by PayHub</div>
</div>
<script nonce="${nonce}">
const PID=${JSON.stringify(p.id)}, CH=${JSON.stringify(chans)}, BANKS=${JSON.stringify(banks)}, AMT=${JSON.stringify(tk(p.amount))}, NAMES=${JSON.stringify(CHANNELS)};
const $=s=>document.querySelector(s), show=(id,on)=>$(id)&&$(id).classList.toggle('hide',!on);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function post(u,b){const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})});return r.json().catch(()=>({error:'নেটওয়ার্ক সমস্যা'}))}
function msg(t,c){$('#out').innerHTML='<div class="msg '+c+'">'+t+'</div>'}
document.querySelectorAll('[data-auto]').forEach(b=>b.onclick=async()=>{show('#pick',0);show('#busy',1);
 const r=await post('/c/'+PID+'/start',{method:b.dataset.auto}); if(r.redirect){location.href=r.redirect;return}
 show('#busy',0);show('#pick',1);msg(esc(r.error||'সমস্যা হয়েছে, আবার চেষ্টা করুন'),'err')});
document.querySelectorAll('[data-man]').forEach(b=>b.onclick=()=>{const k=b.dataset.man;const isBank=k.startsWith('bank');const BANK=isBank?BANKS[+k.slice(4)]:null;const c=isBank?{channel:'bank'}:CH[+k];
 const cp=v=>'<button class="cp" data-cp="'+esc(v)+'">কপি</button>';
 const how=isBank?'<div class="box">ব্যাংক: <b>'+esc(BANK.bank)+'</b><br>অ্যাকাউন্টের নাম: <b>'+esc(BANK.account_name)+'</b><br>অ্যাকাউন্ট নম্বর: <span class="num">'+esc(BANK.account_no)+'</span>'+cp(BANK.account_no)+(BANK.branch?'<br>শাখা: '+esc(BANK.branch):'')+(BANK.routing?'<br>রাউটিং: '+esc(BANK.routing)+cp(BANK.routing):'')+(BANK.swift?'<br>SWIFT: '+esc(BANK.swift):'')+'<br>পরিমাণ: <b>'+AMT+'</b><br><small>NPSB / BEFTN / RTGS / ক্যাশ ডিপোজিট — যেকোনোভাবে পাঠিয়ে নিচে রেফারেন্স দিন</small></div>'
 :'<div class="box">১. '+esc(NAMES[c.channel]||c.channel)+' অ্যাপ বা *ডায়াল থেকে <b>'+(c.type==='merchant'?'Payment':c.type==='agent'?'Cash In':'Send Money')+'</b> করুন<br>২. নম্বর: <span class="num">'+esc(c.number)+'</span><button class="cp" data-cp="'+esc(c.number)+'">কপি</button><br>৩. পরিমাণ: <b>'+AMT+'</b> (ঠিক এই পরিমাণ)<br>৪. নিচে আপনার নম্বর ও TrxID দিন'+(c.note?'<br><small>'+esc(c.note)+'</small>':'')+'</div>';
 $('#man').innerHTML=how+'<label>যে নম্বর/অ্যাকাউন্ট থেকে পাঠিয়েছেন</label><input id="snd" inputmode="numeric" maxlength="20" placeholder="01XXXXXXXXX"><label>'+(isBank?'ট্রান্সফার রেফারেন্স / ডিপোজিট স্লিপ নম্বর':'Transaction ID (TrxID)')+'</label><input id="trx" maxlength="30" placeholder="'+(isBank?'যেমন: NPSB রেফারেন্স':'যেমন: BKH7X9Q2LM')+'" autocapitalize="characters"><button class="btn" id="sub">যাচাই করুন</button><button class="btn ghost" id="back">অন্য মাধ্যম বেছে নিন</button>';
 show('#pick',0);show('#man',1);$('#out').innerHTML='';
 $('#man').querySelectorAll('[data-cp]').forEach(x=>x.onclick=()=>{navigator.clipboard&&navigator.clipboard.writeText(x.dataset.cp);x.textContent='কপি হয়েছে'});
 $('#back').onclick=()=>{show('#man',0);show('#pick',1);$('#out').innerHTML=''};
 $('#sub').onclick=async()=>{const s=$('#snd').value.trim(),t=$('#trx').value.trim().toUpperCase();if(s.length<6||t.length<6){msg('নম্বর ও TrxID ঠিকমতো দিন','err');return}
  $('#sub').disabled=true;const r=await post('/c/'+PID+'/manual',{channel:c.channel,sender:s,trx:t});$('#sub').disabled=false;
  if(r.error){msg(esc(r.error),'err');return} if(r.status==='paid'){done(r);return}
  show('#man',0);msg('⏳ আপনার পেমেন্ট যাচাই হচ্ছে। সাধারণত ১–২ মিনিট লাগে — এই পেজ খোলা রাখুন।','wait');poll()}});
function done(r){msg('✅ পেমেন্ট সফল! দোকানে ফিরিয়ে নেওয়া হচ্ছে…','ok');setTimeout(()=>{location.href=r.return_url||location.href},1500)}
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
  </div></div><div class="ft">Powered by PayHub</div></div>`, nonce);
}
