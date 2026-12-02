const $=s=>document.querySelector(s);
let S=null,TOK={},SOLUSD=0;
let cEq=null,cPnl=null,pnlKey='',eqStarted=false;
const sol=n=>(n??0).toFixed(4)+' SOL';
const cls=n=>n>=0?'g':'r';
const sh=a=>a.slice(0,4)+'…'+a.slice(-4);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const api=(u,b)=>fetch(u,b?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}:{}).then(r=>r.json());

// ---- alamat wallet: dipotong + salin + Solscan ----
function addr(a){
  const e=esc(a);
  return `<span class="addr"><a href="#" class="mono" title="${e} (klik untuk cek wallet)" onclick="goLook('${e}');return false">${e.slice(0,4)}…${e.slice(-4)}</a><button class="ib" title="Salin alamat" aria-label="Salin alamat" onclick="copyAddr('${e}',this)">⧉</button><a class="ib" target="_blank" rel="noopener" href="https://solscan.io/account/${e}" title="Buka di Solscan" aria-label="Buka di Solscan">↗</a></span>`;
}
async function copyAddr(a,btn){
  try{await navigator.clipboard.writeText(a)}catch{const x=document.createElement('textarea');x.value=a;document.body.appendChild(x);x.select();document.execCommand('copy');x.remove()}
  const o=btn.textContent;btn.textContent='✓';btn.classList.add('ok');setTimeout(()=>{btn.textContent=o;btn.classList.remove('ok')},1200);
}

// ---- badge status trade ----
function statusBadge(st){
  if(st==='ok')return '<span class="badge ok">Berhasil</span>';
  if(st.startsWith('skip'))return `<span class="badge skip">Dilewati</span><div class="sub">${esc(st.replace(/^skip:\s*/,''))}</div>`;
  return `<span class="badge">${esc(st)}</span>`;
}

// ---- format angka ----
const usd=n=>SOLUSD?(n<0?'-':'')+'$'+Math.abs(n*SOLUSD).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'';
// SOL di atas, USD kecil di bawah; signed=true menambah tanda +
const money=(n,signed)=>`<div>${signed&&n>=0?'+':''}${sol(n)}</div><div class="sub">${usd(n)}</div>`;
// Format angka tunggal: pemisah ribuan, desimal biasa, tanpa notasi eksponen.
// num: jumlah/umum (>=1000 tanpa desimal, >=1 maks 2 desimal, <1 maks 4 desimal)
const num=n=>{
  if(n==null||isNaN(n))return '-';
  const a=Math.abs(n);
  return n.toLocaleString('en-US',{maximumFractionDigits:a>=1000?0:a>=1?2:4});
};
// px: harga. >=1 maks 4 desimal; <1 ditampilkan 4 angka signifikan pertama sebagai desimal biasa (0.00000002)
function px(n){
  if(!n)return '0';
  const a=Math.abs(n);
  if(a>=1)return n.toLocaleString('en-US',{maximumFractionDigits:a>=1000?2:4});
  const z=Math.floor(-Math.log10(a));
  return n.toFixed(Math.min(z+4,20)).replace(/0+$/,'').replace(/\.$/,'');
}
const pxBoth=n=>`<div class="mono">${px(n)} SOL</div>${SOLUSD?`<div class="sub mono">$${px(n*SOLUSD)}</div>`:''}`;
const when=ms=>{const d=new Date(ms);return d.toLocaleDateString('id-ID',{day:'2-digit',month:'short'})+' '+d.toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit',second:'2-digit'})};
// Ikon + simbol + nama token (huruf awal tampil bila gambar gagal dimuat)
function tok(mint){
  const m=TOK[mint]||{};const sym=m.symbol||sh(mint);
  const img=m.image?m.image.replace(/width=\d+/,'width=64').replace(/height=\d+/,'height=64'):'';
  return `<a class="tok" target="_blank" href="https://dexscreener.com/solana/${esc(mint)}"><span class="ti"><span class="tl">${esc(sym[0]||'?')}</span>${img?`<img src="${esc(img)}" loading="lazy" alt="" onerror="this.remove()">`:''}</span><span class="tn"><b>${esc(sym)}</b><span class="sub">${esc(m.name||sh(mint))}</span></span></a>`;
}

// ---- info token saat entry ----
const kfmt=n=>n==null?'-':'$'+(n>=1e6?(n/1e6).toFixed(2)+'M':n>=1e3?(n/1e3).toFixed(1)+'K':n.toFixed(0));
const ageFmt=ms=>{if(ms==null)return '-';const m=ms/6e4;return m<60?Math.round(m)+' mnt':m<2880?(m/60).toFixed(1)+' jam':(m/1440).toFixed(1)+' hari'};
function entryInfo(i,mint,ts){
  if(!i)return ts&&Date.now()-ts<120000?'<span class="sub">memuat…</span>':'<span class="sub">-</span>'; // data entry hanya ada untuk trade baru
  const pump=(SEC[mint]||{}).pump;
  const st=i.migrated===true?'sudah migrasi':i.migrated===false?('bonding curve'+(pump&&!pump.complete?' '+pump.progress.toFixed(0)+'%':'')):(i.dex||'');
  return `<div>MC ${kfmt(i.mcap)} · Liq ${kfmt(i.liqUsd)}</div><div class="sub">umur ${ageFmt(i.ageMs)} · ${esc(st)}</div>`;
}

// ---- skor keamanan token ----
let SEC={};
const secLabel={aman:'Aman',waspada:'Waspada',bahaya:'Bahaya'};
function sec(mint){
  const r=SEC[mint];
  if(!r)return `<button class="b sm gray" onclick="checkSec('${esc(mint)}')" title="Cek keamanan token (memakai kredit Helius)">Cek</button>`;
  if(r.error)return `<button class="b sm gray" onclick="checkSec('${esc(mint)}')" title="${esc(r.error)}">Ulangi</button>`;
  return `<button class="pill ${r.level}" onclick="showSec('${esc(mint)}')" title="${esc(secLabel[r.level])}: klik untuk detail">${r.score}</button>`;
}
async function checkSec(mint){
  const r=await api('/api/security?mint='+encodeURIComponent(mint));
  if(r.error)await notify(r.error,'Cek keamanan gagal');
  SEC[mint]=r;refresh();
}
function showSec(mint){
  const r=SEC[mint];if(!r||r.error)return;
  const m=TOK[mint]||{};
  const mark={high:'⛔',med:'⚠️',info:'ℹ️'};
  const lines=[`Skor ${r.score}/100 (${secLabel[r.level]})`,'',
    `Mint authority: ${r.mintAuth?'AKTIF ⛔':'dicabut ✅'}`,
    `Freeze authority: ${r.freezeAuth?'AKTIF ⛔':'dicabut ✅'}`,
    `Top 10 holder: ${r.top10Pct==null?'tidak diketahui':r.top10Pct.toFixed(1)+'% supply (di luar pool)'}`,
    `Dev holding: ${r.dev?r.dev.pct.toFixed(2)+'% ('+sh(r.dev.address)+')':'tidak diketahui'}`,
    r.pump?`Pump.fun: ${r.pump.complete?'sudah migrasi':'bonding curve '+r.pump.progress.toFixed(0)+'%'}`:null,'',
    ...r.flags.map(f=>`${mark[f.sev]||''} ${f.text}`),'',
    `Dicek ${when(r.t)}`].filter(x=>x!==null);
  dialog({title:(m.symbol||sh(mint))+' · keamanan token',msg:lines.join('\n'),ok:'Tutup',cancel:null});
}

const NUMCOLS=new Set(['Jumlah','Jumlah token','Harga','Harga target','Modal','Nilai','PnL','SOL','Buy','Sell','Beli awal','Posisi tertutup','Win rate','Profit factor','Hold rata²','Rata² win','Rata² loss','24 jam','6 jam','MC','Likuiditas','#']);
function alignTables(){
  document.querySelectorAll('main table').forEach(tb=>{
    const hr=[...tb.rows].find(r=>r.querySelector('th'));if(!hr)return;
    const idx=[...hr.cells].map((c,i)=>NUMCOLS.has(c.textContent.trim())?i:-1).filter(i=>i>=0);
    for(const r of tb.rows){if(r.cells.length!==hr.cells.length)continue;for(const i of idx)r.cells[i].classList.add('n')}
  });
}
let alignT=null;
new MutationObserver(()=>{clearTimeout(alignT);alignT=setTimeout(alignTables,30)}).observe(document.querySelector('main'),{childList:true,subtree:true});

document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{
  {const tb=b.parentElement;tb.scrollTo({left:b.offsetLeft-(tb.clientWidth-b.offsetWidth)/2,behavior:'smooth'})} // tab aktif selalu terlihat di layar sempit (tanpa menggeser halaman)
  document.querySelectorAll('.tabs button').forEach(x=>x.classList.toggle('on',x===b));
  ['dash','wallets','hist','look','ana','disc'].forEach(t=>$('#'+t).hidden=t!==b.dataset.t);
});
let settingsLoaded=false;
async function refresh(){render(await api('/api/state'))}
function render(s){
  S=s;TOK=s.tokens||{};SOLUSD=s.solUsd||0;SEC={...SEC,...(s.security||{})};
  const wl=Object.fromEntries(s.wallets.map(w=>[w.address,w.label]));
  $('#warn').innerHTML=(!s.hasKey?'<div class="warn">HELIUS_API_KEY belum diisi. Buat file <b>.env</b> berisi <code>HELIUS_API_KEY=kunci_anda</code> lalu restart server.</div>':'')+(s.lastError?`<div class="warn">Error Helius: ${esc(s.lastError)}</div>`:'');
  const k=s.kill||{};
  if(k.active)$('#warn').innerHTML+=`<div class="warn danger">⛔ Kill switch aktif: copytrade tidak membuka posisi baru. ${esc(k.reason)} <button class="b sm" style="margin-left:8px" onclick="setKill(false)">Aktifkan lagi</button></div>`;
  $('#killrow').innerHTML=`<span class="lbl">PnL realized hari ini: <b class="${cls(s.dailyPnl||0)}">${(s.dailyPnl||0).toFixed(4)} SOL</b> · Portofolio (modal): <b>${(s.portfolioValue||0).toFixed(4)} SOL</b></span>`+
    (k.active?`<span class="r">Kill switch AKTIF</span><button class="b sm" onclick="setKill(false)">Aktifkan lagi</button>`:`<button class="b sm red" onclick="setKill(true)">Hentikan copy sekarang</button>`);
  const pnl=s.equity-s.startBalance;
  const ok=s.trades.filter(t=>t.status==='ok');
  $('#stats').innerHTML=`
   <div class="card"><div class="lbl">Saldo SOL</div><div class="big">${sol(s.balance)}</div><div class="sub">${usd(s.balance)}</div></div>
   <div class="card"><div class="lbl">Total ekuitas</div><div class="big">${sol(s.equity)}</div><div class="sub">${usd(s.equity)}</div></div>
   <div class="card"><div class="lbl">PnL total</div><div class="big ${cls(pnl)}">${pnl>=0?'+':''}${sol(pnl)}</div><div class="sub ${cls(pnl)}">${usd(pnl)} · ${(pnl/s.startBalance*100).toFixed(1)}%</div></div>
   <div class="card"><div class="lbl">Jumlah trade (buy + sell)</div><div class="big">${ok.length}</div><div class="sub">${ok.filter(t=>t.side==='buy').length} buy · ${ok.filter(t=>t.side==='sell').length} sell · ${s.positions.length} posisi terbuka</div></div>`;
  $('#pos').innerHTML='<tr><th>Token</th><th>Jumlah</th><th>Harga</th><th>Modal</th><th>Nilai</th><th>PnL</th><th>Info entry</th><th>Risiko</th><th>Sumber</th></tr>'+
    (s.positions.map(p=>`<tr><td data-l="Token">${tok(p.mint)}</td><td data-l="Jumlah">${num(p.amount)}</td><td data-l="Harga">${pxBoth(p.lastPrice||0)}</td><td data-l="Modal">${money(p.costSol)}</td><td data-l="Nilai">${money(p.value)}</td><td data-l="PnL" class="${cls(p.pnl)}">${money(p.pnl,true)}<div class="sub ${cls(p.pnl)}">${p.costSol?(p.pnl/p.costSol*100).toFixed(1)+'%':''}${p.bought&&p.lastPrice?` · ${(p.lastPrice/(p.spent/p.bought)).toFixed(2)}x`:''}</div>${p.tp1||p.tp2?`<div class="sub">TP ${p.tp1?'✓':'·'}${p.tp2?'✓':'·'}</div>`:''}</td><td data-l="Info entry">${entryInfo(p.entryInfo,p.mint,p.openedAt)}</td><td data-l="Risiko">${sec(p.mint)}${p.signal?'<div class="r" title="Dev/holder besar menjual">⚠ sinyal jual</div>':''}</td><td data-l="Sumber">${esc(wl[p.source]||sh(p.source))}</td></tr>`).join('')||'<tr><td colspan=9 class="lbl">Belum ada posisi</td></tr>');
  syncWalletFilter();syncTokenFilter();
  const sg=(s.signals||[]).slice(0,8);
  $('#sigs').innerHTML=sg.length?sg.map(x=>`<div class="sig ${x.kind}"><span class="sub">${when(x.t)}</span> <b>${esc((TOK[x.mint]||{}).symbol||sh(x.mint))}</b> ${esc(x.text)}${s.positions.some(p=>p.mint===x.mint)?' <span class="chip">posisi masih terbuka</span>':''}</div>`).join(''):'<span class="sub">Belum ada sinyal.</span>';
  if(!settingsLoaded){$('#sb').value=s.settings.buySol;$('#sf').value=s.settings.feePct;const rk=s.settings.risk;$('#re').checked=rk.enabled;$('#rp').value=rk.maxPosPct;$('#ro').value=rk.maxOpen;$('#rd').value=rk.dailyLossPct;const e=s.settings.exit;$('#xe').checked=e.enabled;$('#x1').value=e.tp1x;$('#p1').value=e.tp1pct;$('#x2').value=e.tp2x;$('#p2').value=e.tp2pct;$('#xs').value=e.slPct;$('#xf').checked=e.followSell;settingsLoaded=true}
  $('#wt').innerHTML='<tr><th>Label</th><th>Alamat</th><th>Copytrade</th><th>Aksi</th></tr>'+
    (s.wallets.map(w=>`<tr><td data-l="Label">${esc(w.label)}</td><td data-l="Alamat">${addr(w.address)}</td>
     <td data-l="Copytrade"><button class="b sm ${w.copy?'on':'gray'}" onclick="toggle('${esc(w.address)}')">${w.copy?'AKTIF':'MATI'}</button></td>
     <td><button class="b sm red" onclick="del('${esc(w.address)}')">Hapus</button></td></tr>`).join('')||'<tr><td colspan=4 class="lbl">Belum ada wallet</td></tr>');
  $('#ht').innerHTML='<tr><th>Waktu</th><th>Sisi</th><th>Wallet</th><th>Token</th><th>Risiko</th><th>Info entry</th><th>Venue</th><th>SOL</th><th>Harga target</th><th>PnL</th><th>Status</th></tr>'+
    (filteredTrades().map(t=>`<tr><td data-l="Waktu">${when(t.time)}</td><td data-l="Sisi" class="${t.side==='buy'?'g':'r'}"><b>${t.side.toUpperCase()}</b></td><td data-l="Wallet">${esc(t.label)}</td><td data-l="Token">${tok(t.mint)}</td><td data-l="Risiko">${sec(t.mint)}</td><td data-l="Info entry">${t.side==='buy'&&t.status==='ok'?entryInfo(t.info,t.mint,t.time):'-'}</td><td data-l="Venue">${esc(t.venue||'-')}</td><td data-l="SOL">${money(t.sol||0)}</td><td data-l="Harga target">${pxBoth(t.price)}</td><td data-l="PnL" class="${cls(t.pnl||0)}">${t.pnl!=null?money(t.pnl,true):'-'}</td><td data-l="Status">${statusBadge(t.status)}${t.reason?`<div class="sub">${esc(t.reason)}</div>`:''}</td></tr>`).join('')||'<tr><td colspan=11 class="lbl">Tidak ada trade yang cocok</td></tr>');
  drawPnl();
  renderSummary(s);
  if(!eqStarted){eqStarted=true;drawEquity()}
}
// ---- dialog (pengganti alert/confirm bawaan browser) ----
// dialog({title,msg,ok,cancel,danger}) -> Promise<boolean>; cancel=null menyembunyikan tombol batal
function dialog({title,msg,ok='OK',cancel='Batal',danger=false}){
  return new Promise(res=>{
    const prev=document.activeElement;
    const el=document.createElement('div');el.className='mback';
    el.innerHTML=`<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h3>${esc(title)}</h3><p>${esc(msg)}</p><div class="acts">${cancel?`<button class="b gray" data-r="0">${esc(cancel)}</button>`:''}<button class="b ${danger?'danger':''}" data-r="1">${esc(ok)}</button></div></div>`;
    const done=v=>{document.removeEventListener('keydown',key);el.remove();prev&&prev.focus&&prev.focus();res(v)};
    const key=e=>{if(e.key==='Escape')done(false);if(e.key==='Enter')done(true)};
    el.onclick=e=>{if(e.target===el)done(false);const r=e.target.dataset?.r;if(r!==undefined)done(r==='1')};
    document.addEventListener('keydown',key);
    document.body.appendChild(el);el.querySelector('[data-r="1"]').focus();
  });
}
const notify=(msg,title='Perhatian')=>dialog({title,msg,cancel:null});

async function addWallet(){const r=await api('/api/wallets',{address:$('#wa').value.trim(),label:$('#wl').value.trim()});if(r.error)notify(r.error,'Gagal menambah wallet');else{$('#wa').value=$('#wl').value='';refresh()}}
const toggle=async a=>{await api('/api/wallets/toggle',{address:a});refresh()};
const del=async a=>{if(await dialog({title:'Hapus wallet?',msg:`Wallet ${sh(a)} tidak lagi dipantau. Posisi simulasi yang sudah terbuka tidak ikut dihapus.`,ok:'Hapus',danger:true})){await api('/api/wallets/delete',{address:a});refresh()}};
async function saveRisk(){
  const r=await api('/api/settings',{risk:{enabled:$('#re').checked,maxPosPct:$('#rp').value,maxOpen:$('#ro').value,dailyLossPct:$('#rd').value}});
  if(r.error)notify(r.error,'Batas risiko tidak disimpan');else{await notify('Batas risiko disimpan.','Tersimpan');refresh()}
}
async function setKill(on){
  if(on&&!await dialog({title:'Hentikan copytrade?',msg:'Tidak ada posisi baru yang dibuka sampai Anda mengaktifkannya lagi. Penjualan dan aturan exit tetap berjalan.',ok:'Hentikan',danger:true}))return;
  await api('/api/kill',{active:on});refresh();
}
async function saveExit(){
  const r=await api('/api/settings',{exit:{enabled:$('#xe').checked,tp1x:$('#x1').value,tp1pct:$('#p1').value,tp2x:$('#x2').value,tp2pct:$('#p2').value,slPct:$('#xs').value,followSell:$('#xf').checked}});
  if(r.error)notify(r.error,'Aturan exit tidak disimpan');else{await notify('Aturan exit disimpan. Berlaku untuk posisi yang dibuka setelah ini dan posisi yang punya data entry.','Tersimpan');refresh()}
}
async function saveSettings(){await api('/api/settings',{buySol:$('#sb').value,feePct:$('#sf').value});refresh()}
async function resetSim(){if(await dialog({title:'Reset simulasi?',msg:'Saldo kembali ke 1 SOL. Semua posisi dan riwayat trade dihapus. Daftar wallet tetap ada dan copytrade dimatikan.',ok:'Reset',danger:true})){await api('/api/reset',{});settingsLoaded=false;refresh()}}
function goLook(a){document.querySelector('[data-t=look]').click();$('#la').value=a;lookup()}
async function lookup(){
  const a=$('#la').value.trim();$('#lres').innerHTML='<div class="card">Memuat…</div>';
  const r=await api('/api/wallet?address='+encodeURIComponent(a));
  if(r.error){$('#lres').innerHTML=`<div class="card r">${esc(r.error)}</div>`;return}
  TOK={...TOK,...(r.tokens||{})};if(r.solUsd)SOLUSD=r.solUsd;
  const swaps=r.txs.filter(t=>t.swap);
  const vc={};swaps.forEach(t=>vc[t.swap.venue]=(vc[t.swap.venue]||0)+1);
  const chips=Object.entries(vc).sort((a,b)=>b[1]-a[1]).map(([v,n])=>`<span class="chip">${esc(v)} <b>${n}</b></span>`).join(' ');
  $('#lres').innerHTML=`<div class="card"><div class="lbl">Saldo</div><div class="big">${sol(r.sol)}</div><div class="sub">${usd(r.sol)}</div></div>
  <div class="card"><b>Buy / Sell memecoin</b> <span class="lbl">(${swaps.length} dari ${r.txs.length} transaksi terakhir)</span><div style="margin:8px 0">${chips}</div>
  <div class="tw"><table><tr><th>Waktu</th><th>Sisi</th><th>Token</th><th>Risiko</th><th>Jumlah token</th><th>SOL</th><th>Harga</th><th>Venue</th></tr>`+
  (swaps.map(t=>{const s=t.swap;return `<tr><td data-l="Waktu">${when(t.time)}</td>
   <td data-l="Sisi" class="${s.side==='buy'?'g':'r'}"><b>${s.side.toUpperCase()}</b></td>
   <td data-l="Token">${tok(s.mint)}</td><td data-l="Risiko">${sec(s.mint)}</td>
   <td data-l="Jumlah token">${num(s.tokenAmount)}</td><td data-l="SOL">${money(s.sol)}</td>
   <td data-l="Harga">${pxBoth(s.sol/s.tokenAmount)}</td>
   <td data-l="Venue"><a target="_blank" href="https://solscan.io/tx/${esc(t.signature)}">${esc(s.venue||t.source||'lihat')}</a></td></tr>`}).join('')||'<tr><td colspan=8 class="lbl">Tidak ada buy/sell terdeteksi</td></tr>')+'</table></div></div>';
}
let anaRows=[],anaSort='pnl';
const dur=ms=>{if(ms==null)return '-';const m=ms/6e4;if(m<1)return Math.round(ms/1000)+' dtk';if(m<60)return Math.round(m)+' mnt';const h=m/60;return h<48?h.toFixed(1)+' jam':(h/24).toFixed(1)+' hari'};
const VER={lolos:['Lolos','aman'],gagal:['Gagal','bahaya'],'data-kurang':['Data kurang','waspada']};
function showVerdict(i){
  const r=anaRows[i];if(!r||!r.checks)return;
  dialog({title:r.label+' · validasi smart money',msg:r.checks.map(c=>(c.ok?'✅ ':'❌ ')+c.text).join('\n')+'\n\nHanya PnL realized dari posisi tertutup. Rata-rata hold '+dur(r.avgHoldMs)+', median '+dur(r.medianHoldMs)+'.\nPeriode data terbatas pada transaksi yang diambil; pilih kedalaman lebih besar untuk menguji 20-30 trade.',ok:'Tutup',cancel:null});
}
function renderAna(){
  const rows=[...anaRows].sort((a,b)=>anaSort==='wr'?(b.winRate??-1)-(a.winRate??-1):anaSort==='n'?b.closed-a.closed:b.pnl-a.pnl);
  const H=(k,l)=>`<th style="cursor:pointer" onclick="anaSort='${k}';renderAna()">${l}${anaSort===k?' ▼':''}</th>`;
  $('#anat').innerHTML=`<tr><th>Wallet</th><th>Validasi</th><th>Buy</th><th>Sell</th>${H('n','Posisi tertutup')}<th>Win/Loss</th>${H('wr','Win rate')}<th>Profit factor</th>${H('pnl','PnL')}<th>Hold rata²</th><th>Rata² win</th><th>Rata² loss</th><th>Loss beruntun (maks / kini)</th><th>Posisi terbuka</th><th>Periode</th></tr>`+
  (rows.map(r=>{
    if(r.error)return `<tr><td>${esc(r.label)}</td><td colspan=14 class="r">${esc(r.error)}</td></tr>`;
    const bad=r.closed>=3&&(r.pnl<0||r.winRate<0.4||r.maxLossStreak>=3);
    const per=r.from?Math.max(1,Math.round((r.to-r.from)/864e5))+' hari':'-';
    return `<tr class="${bad?'bad':''}"><td data-l="Wallet"><b>${esc(r.label)}</b><div class="sub">${addr(r.address)}</div></td><td data-l="Validasi">${r.verdict?`<button class="pill ${VER[r.verdict][1]}" onclick="showVerdict(${anaRows.indexOf(r)})">${VER[r.verdict][0]}</button>`:'-'}</td>
     <td data-l="Buy">${r.buys}</td><td data-l="Sell">${r.sells}${r.unmatchedSells?` <span class="sub" title="jual tanpa data beli">(${r.unmatchedSells} diabaikan)</span>`:''}</td><td data-l="Posisi tertutup">${r.closed}</td>
     <td data-l="Win/Loss"><span class="g">${r.wins}</span> / <span class="r">${r.losses}</span></td>
     <td data-l="Win rate" class="${r.winRate==null?'':r.winRate>=0.5?'g':'r'}">${r.winRate==null?'-':(r.winRate*100).toFixed(0)+'%'}</td>
     <td data-l="Profit factor">${r.profitFactor==null?'-':r.profitFactor>=99?'∞':r.profitFactor.toFixed(2)}${r.bestShare!=null?`<div class="sub">terbaik ${(r.bestShare*100).toFixed(0)}% profit</div>`:''}</td><td data-l="PnL" class="${cls(r.pnl)}"><b>${money(r.pnl,true)}</b></td><td data-l="Hold rata²">${dur(r.avgHoldMs)}<div class="sub">median ${dur(r.medianHoldMs)}</div></td>
     <td data-l="Rata² win" class="g">${r.avgWin.toFixed(3)}</td><td data-l="Rata² loss" class="r">${r.avgLoss.toFixed(3)}</td>
     <td data-l="Loss beruntun" class="${r.maxLossStreak>=3?'r':''}">${r.maxLossStreak} / ${r.currentLossStreak}</td><td data-l="Posisi terbuka">${r.openPositions}</td><td data-l="Periode">${per}<div class="sub">${r.swaps} swap</div></td></tr>`}).join('')||'<tr><td class="lbl">Belum ada data. Klik "Analisis semua wallet".</td></tr>');
}
async function runAnalytics(){
  const s=await api('/api/state'); anaRows=[]; $('#anab').disabled=true;
  for(let i=0;i<s.wallets.length;i++){
    const w=s.wallets[i]; $('#anas').textContent=`Menganalisis ${i+1}/${s.wallets.length}: ${w.label}…`;
    const r=await api('/api/analytics?address='+w.address+'&pages='+$('#anap').value);
    anaRows.push({...r,address:w.address,label:w.label}); renderAna();
  }
  $('#anas').textContent='Selesai'; $('#anab').disabled=false;
}
// ---- ringkasan simulasi (dari riwayat trade) ----
function renderSummary(s){
  const sells=s.trades.filter(t=>t.side==='sell'&&t.status==='ok'&&t.pnl!=null);
  const wins=sells.filter(t=>t.pnl>0),loss=sells.filter(t=>t.pnl<=0);
  const sum=a=>a.reduce((x,t)=>x+t.pnl,0);
  const best=sells.reduce((b,t)=>!b||t.pnl>b.pnl?t:b,null),worst=sells.reduce((b,t)=>!b||t.pnl<b.pnl?t:b,null);
  const unreal=s.positions.reduce((x,p)=>x+p.pnl,0);
  const nm=t=>(TOK[t.mint]||{}).symbol||sh(t.mint);
  const row=(l,v)=>`<div class="srow"><span class="lbl">${l}</span><span>${v}</span></div>`;
  $('#sum').innerHTML=
    row('Jual tercatat',sells.length+' ('+wins.length+' untung · '+loss.length+' rugi)')+
    row('Win rate jual',sells.length?(wins.length/sells.length*100).toFixed(0)+'%':'-')+
    row('PnL realized',`<b class="${cls(sum(sells))}">${sum(sells)>=0?'+':''}${sum(sells).toFixed(4)} SOL</b> <span class="sub">${usd(sum(sells))}</span>`)+
    row('PnL belum realized',`<b class="${cls(unreal)}">${unreal>=0?'+':''}${unreal.toFixed(4)} SOL</b> <span class="sub">${usd(unreal)}</span>`)+
    row('Rata-rata untung / rugi',wins.length||loss.length?`<span class="g">${(wins.length?sum(wins)/wins.length:0).toFixed(4)}</span> / <span class="r">${(loss.length?sum(loss)/loss.length:0).toFixed(4)}</span> SOL`:'-')+
    row('Trade terbaik',best?`${esc(nm(best))} <span class="g">+${best.pnl.toFixed(4)}</span>`:'-')+
    row('Trade terburuk',worst&&worst.pnl<0?`${esc(nm(worst))} <span class="r">${worst.pnl.toFixed(4)}</span>`:'-')+
    row('Posisi terbuka',s.positions.length+' dari maks '+s.settings.risk.maxOpen)+
    row('PnL realized hari ini',`<span class="${cls(s.dailyPnl||0)}">${(s.dailyPnl||0).toFixed(4)} SOL</span>`);
  const by={};
  for(const t of s.trades){if(t.status!=='ok')continue;const w=by[t.wallet]||(by[t.wallet]={label:t.label,buys:0,sells:0,pnl:0,wins:0});if(t.side==='buy')w.buys++;else{w.sells++;w.pnl+=t.pnl||0;if((t.pnl||0)>0)w.wins++}}
  const ws=Object.values(by).sort((a,b)=>b.pnl-a.pnl);
  $('#wsum').innerHTML='<tr><th>Wallet</th><th>Buy</th><th>Sell</th><th>Win rate</th><th>PnL</th></tr>'+
    (ws.map(w=>`<tr><td data-l="Wallet">${esc(w.label)}</td><td data-l="Buy">${w.buys}</td><td data-l="Sell">${w.sells}</td><td data-l="Win rate">${w.sells?(w.wins/w.sells*100).toFixed(0)+'%':'-'}</td><td data-l="PnL" class="${cls(w.pnl)}">${w.pnl>=0?'+':''}${w.pnl.toFixed(4)} SOL</td></tr>`).join('')||'<tr><td colspan=5 class="lbl">Belum ada trade</td></tr>');
}

// ---- grafik (Chart.js) ----

const axis={grid:{color:'rgba(255,255,255,.05)'},ticks:{color:'#8591a8',maxTicksLimit:6}};
const baseOpt={responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:'index',intersect:false},plugins:{legend:{display:false}},scales:{x:axis,y:axis}};
async function drawEquity(){
  if(typeof Chart==='undefined'){$('#eEq').textContent='Chart.js gagal dimuat (cek koneksi internet)';return}
  let h;try{h=await api('/api/history')}catch{$('#eEq').textContent='Gagal memuat riwayat ekuitas';return}
  let pts=[...h.equity];
  let derived=false;
  if(pts.length<3&&S){ // belum cukup titik per menit: rekonstruksi dari riwayat trade (ekuitas = modal awal + PnL realized kumulatif)
    const sells=S.trades.filter(t=>t.side==='sell'&&t.status==='ok'&&t.pnl!=null).slice().reverse();
    const t0=(S.trades.length?S.trades[S.trades.length-1].time:Date.now())-60000;
    let e=h.start;pts=[{t:t0,equity:e}];
    for(const t of sells){e+=t.pnl;pts.push({t:t.time,equity:e})}
    derived=true;
  }
  if(S)pts.push({t:S.now||Date.now(),equity:S.equity});
  $('#eEq').textContent=pts.length<2?'Menunggu data…':'';
  $('#eqNote').textContent=derived?'(dari riwayat trade, realized)':'(tercatat tiap menit)';
  const up=pts.length&&pts.at(-1).equity>=h.start;
  const col=up?'#22d39a':'#ff5d73';
  const data={labels:pts.map(p=>new Date(p.t).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})),datasets:[{data:pts.map(p=>p.equity),borderColor:col,backgroundColor:up?'rgba(34,211,154,.12)':'rgba(255,93,115,.12)',fill:true,pointRadius:0,borderWidth:2,tension:.25}]};
  const opt={...baseOpt,plugins:{...baseOpt.plugins,tooltip:{callbacks:{label:c=>`${c.parsed.y.toFixed(4)} SOL${SOLUSD?` (${usd(c.parsed.y)})`:''}`}}}};
  if(cEq){cEq.data=data;cEq.options=opt;cEq.update()}else cEq=new Chart($('#cEq'),{type:'line',data,options:opt});
}
function drawPnl(){
  if(typeof Chart==='undefined'||!S)return;
  const sells=S.trades.filter(t=>t.side==='sell'&&t.pnl!=null).slice().reverse();
  const key=sells.length+':'+(sells.at(-1)?.signature||'');
  if(key===pnlKey)return;pnlKey=key;
  $('#ePnl').textContent=sells.length?'':'Belum ada trade yang ditutup';
  let c=0;const cum=sells.map(t=>(c+=t.pnl));
  const data={labels:sells.map(t=>new Date(t.time).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})),datasets:[
    {type:'bar',data:sells.map(t=>t.pnl),backgroundColor:sells.map(t=>t.pnl>=0?'rgba(34,211,154,.75)':'rgba(255,93,115,.75)'),borderRadius:3,order:2},
    {type:'line',data:cum,borderColor:'#8b7bff',pointRadius:0,borderWidth:2,tension:.2,order:1}]};
  const opt={...baseOpt,plugins:{...baseOpt.plugins,tooltip:{callbacks:{label:x=>`${x.dataset.type==='line'?'Kumulatif':'PnL'}: ${x.parsed.y.toFixed(4)} SOL`}}}};
  if(cPnl){cPnl.data=data;cPnl.options=opt;cPnl.update()}else cPnl=new Chart($('#cPnl'),{type:'bar',data,options:opt});
}
setInterval(drawEquity,30000);

// ---- indikator live: status stream + waktu update terakhir ----
let lastMsg=0,streamOk=false;
function paintLive(){
  const age=lastMsg?Math.round((Date.now()-lastMsg)/1000):null;
  const ok=streamOk&&age!==null&&age<=10; // server mengirim data tiap 3 detik
  $('#live').classList.toggle('off',!ok);
  const hh=lastMsg?new Date(lastMsg).toLocaleTimeString('id-ID'):'-';
  $('#live .ls').textContent=ok?'Live':(lastMsg?'Terputus':'…');
  $('#live .lt').textContent=ok?`Live · update ${hh} (${age} dtk lalu)`:(lastMsg?`Terputus · data terakhir ${hh} (${age} dtk lalu)`:'Menghubungkan…');
}
setInterval(paintLive,1000);
// ---- filter, cari, dan export riwayat ----
function filteredTrades(){
  const q=($('#hq').value||'').trim().toLowerCase(),w=$('#hw').value,sd=$('#hs').value,st=$('#hx').value,tk=$('#hk').value;
  const all=S?S.trades:[];
  const out=all.filter(t=>{
    if(w&&t.wallet!==w)return false;
    if(tk&&t.mint!==tk)return false;
    if(sd&&t.side!==sd)return false;
    if(st==='ok'&&t.status!=='ok')return false;
    if(st==='skip'&&!t.status.startsWith('skip'))return false;
    if(q){const m=TOK[t.mint]||{};if(![m.symbol,m.name,t.mint,t.label,t.wallet].some(x=>(x||'').toLowerCase().includes(q)))return false}
    return true;
  });
  $('#hc').textContent=out.length===all.length?`${all.length} trade`:`${out.length} dari ${all.length} trade`;
  return out;
}
function applyFilter(){if(S)render(S)}
function syncTokenFilter(){
  const sel=$('#hk'),cur=sel.value,ms=[...new Set(S.trades.map(t=>t.mint))];
  const key=ms.join(',')+'|'+ms.map(m=>(TOK[m]||{}).symbol||'').join(',');
  if(sel.dataset.k===key)return;sel.dataset.k=key;
  sel.innerHTML='<option value="">Semua token</option>'+ms.map(m=>`<option value="${esc(m)}">${esc((TOK[m]||{}).symbol||sh(m))}</option>`).join('');
  sel.value=cur;
}
function syncWalletFilter(){
  const sel=$('#hw'),cur=sel.value,ws=S.wallets.map(w=>w.address+'|'+w.label).join(',');
  if(sel.dataset.ws===ws)return;sel.dataset.ws=ws;
  sel.innerHTML='<option value="">Semua wallet</option>'+S.wallets.map(w=>`<option value="${esc(w.address)}">${esc(w.label)}</option>`).join('');
  sel.value=cur;
}
// Sel teks yang diawali = + - @ diberi tanda kutip agar tidak dieksekusi sebagai rumus di Excel/Sheets
const csvText=v=>{let s=String(v??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};
function exportCsv(){
  const rows=filteredTrades();
  const head=['waktu','wallet','alamat_wallet','sisi','token','mint','venue','sol','usd','harga_sol','harga_usd','pnl_sol','pnl_usd','status','alasan','signature'];
  const num=n=>n==null?'':String(n);
  const lines=[head.join(',')].concat(rows.map(t=>{const m=TOK[t.mint]||{};return [
    csvText(new Date(t.time).toISOString()),csvText(t.label),csvText(t.wallet),csvText(t.side),csvText(m.symbol||''),csvText(t.mint),csvText(t.venue||''),
    num(t.sol),SOLUSD?num((t.sol||0)*SOLUSD):'',num(t.price),SOLUSD?num(t.price*SOLUSD):'',num(t.pnl),t.pnl!=null&&SOLUSD?num(t.pnl*SOLUSD):'',csvText(t.status),csvText(t.reason||''),csvText(t.signature)].join(',')}));
  const blob=new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='riwayat-trade-'+new Date().toISOString().slice(0,10)+'.csv';
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

// ---- cari wallet baru ----
let discRows=[];
async function loadCands(){
  $('#dct').innerHTML='<tr><td class="lbl">Memuat…</td></tr>';
  const c=await api('/api/candidates');
  $('#dct').innerHTML='<tr><th>Token</th><th>24 jam</th><th>6 jam</th><th>MC</th><th>Likuiditas</th><th></th></tr>'+
    (c.map(x=>`<tr><td data-l="Token"><b>${esc(x.symbol)}</b><div class="sub">${esc(x.name)}</div></td><td data-l="24 jam" class="${cls(x.h24)}">${x.h24>=0?'+':''}${x.h24.toFixed(0)}%</td><td data-l="6 jam" class="${cls(x.h6||0)}">${x.h6==null?'-':(x.h6>=0?'+':'')+x.h6.toFixed(0)+'%'}</td><td data-l="MC">${kfmt(x.mcap)}</td><td data-l="Likuiditas">${kfmt(x.liqUsd)}</td><td><button class="b sm" onclick="pickMint('${esc(x.mint)}')">Pilih</button></td></tr>`).join('')||'<tr><td colspan=6 class="lbl">Tidak ada kandidat</td></tr>');
}
const pickMint=m=>{$('#dm').value=m;window.scrollTo({top:0,behavior:'smooth'})};
async function runDiscover(){
  const mint=$('#dm').value.trim(),n=Number($('#dn').value);
  if(!mint)return notify('Isi mint token dulu.');
  if(!await dialog({title:'Cari early buyer?',msg:`Perkiraan biaya: sekitar ${n+2} request Helius (1 daftar transaksi tertua, 1 parse, ${n} analisis wallet). Hasil disimpan 10 menit.`,ok:'Jalankan'}))return;
  $('#dgo').disabled=true;$('#dst').textContent='Mengambil pembeli awal dan menganalisis…';
  const r=await api('/api/discover',{mint,validate:n});
  $('#dgo').disabled=false;$('#dst').textContent='';
  if(r.error){$('#dres').innerHTML='<span class="r">'+esc(r.error)+'</span>';return}
  discRows=r.rows;
  $('#dres').innerHTML=`<div style="margin-bottom:8px"><b>${r.totalBuyers}</b> pembeli awal ditemukan dari ${r.scannedTx} transaksi tertua; ${r.rows.length} divalidasi${r.unvalidated.length?', '+r.unvalidated.length+' belum divalidasi':''}.</div>
  <div class="tw"><table><tr><th>#</th><th>Wallet</th><th>Beli awal</th><th>Posisi tertutup</th><th>Win rate</th><th>Profit factor</th><th>PnL</th><th>Validasi</th><th></th></tr>`+
  r.rows.map((x,i)=>x.error?`<tr><td>${x.rank}</td><td class="mono">${sh(x.address)}</td><td colspan=7 class="r">${esc(x.error)}</td></tr>`:
   `<tr><td data-l="#">${x.rank}</td><td data-l="Wallet">${addr(x.address)}</td><td data-l="Beli awal">${x.sol.toFixed(3)} SOL</td><td data-l="Posisi tertutup">${x.closed}</td><td data-l="Win rate" class="${x.winRate==null?'':x.winRate>=0.5?'g':'r'}">${x.winRate==null?'-':(x.winRate*100).toFixed(0)+'%'}</td><td data-l="Profit factor">${x.profitFactor==null?'-':x.profitFactor>=99?'∞':x.profitFactor.toFixed(2)}</td><td data-l="PnL" class="${cls(x.pnl)}">${money(x.pnl,true)}</td><td data-l="Validasi"><span class="pill ${VER[x.verdict][1]}">${VER[x.verdict][0]}</span></td><td><button class="b sm" onclick="addDisc(${i})">Pantau</button></td></tr>`).join('')+'</table></div><div class="lbl" style="margin-top:8px">Early buyer sering adalah bot atau wallet sekali pakai; "Data kurang" berarti wallet belum punya 20 posisi tertutup di 100 transaksi terakhir. Uji lebih dalam di tab Analytics setelah dipantau.</div>';
}
async function addDisc(i){
  const x=discRows[i];
  const r=await api('/api/wallets',{address:x.address,label:'disc-'+x.address.slice(0,4)});
  if(r.error)notify(r.error,'Gagal menambah wallet');else{await notify('Wallet ditambahkan ke daftar pantauan (copytrade MATI). Aktifkan di tab Wallet & Copytrade bila yakin.','Ditambahkan');refresh()}
}

const es=new EventSource('/api/stream');
es.onopen=()=>{streamOk=true;paintLive()};
es.onerror=()=>{streamOk=false;paintLive()}; // EventSource otomatis mencoba menyambung ulang
es.onmessage=e=>{streamOk=true;lastMsg=Date.now();render(JSON.parse(e.data));paintLive()};
// buka tab dari hash URL, mis. /#hist
{const b=document.querySelector(`.tabs button[data-t="${location.hash.slice(1)}"]`);if(b)b.click()}
refresh();
