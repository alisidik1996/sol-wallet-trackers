const $=s=>document.querySelector(s);
const sol=n=>(n??0).toFixed(4)+' SOL';
const cls=n=>n>=0?'g':'r';
const sh=a=>a.slice(0,4)+'…'+a.slice(-4);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const api=(u,b)=>fetch(u,b?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}:{}).then(r=>r.json());
document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{
  document.querySelectorAll('.tabs button').forEach(x=>x.classList.toggle('on',x===b));
  ['dash','wallets','hist','look','ana'].forEach(t=>$('#'+t).hidden=t!==b.dataset.t);
});
let settingsLoaded=false;
async function refresh(){render(await api('/api/state'))}
function render(s){
  $('#warn').innerHTML=(!s.hasKey?'<div class="warn">HELIUS_API_KEY belum diisi. Buat file <b>.env</b> berisi <code>HELIUS_API_KEY=kunci_anda</code> lalu restart server.</div>':'')+(s.lastError?`<div class="warn">Error Helius: ${esc(s.lastError)}</div>`:'');
  const pnl=s.equity-s.startBalance;
  $('#stats').innerHTML=`
   <div class="card"><div class="lbl">Saldo SOL</div><div class="big">${sol(s.balance)}</div></div>
   <div class="card"><div class="lbl">Total ekuitas</div><div class="big">${sol(s.equity)}</div></div>
   <div class="card"><div class="lbl">PnL total</div><div class="big ${cls(pnl)}">${pnl>=0?'+':''}${sol(pnl)} (${(pnl/s.startBalance*100).toFixed(1)}%)</div></div>
   <div class="card"><div class="lbl">Jumlah trade (buy + sell)</div><div class="big">${s.trades.filter(t=>t.status==='ok').length}</div><div class="lbl">${s.trades.filter(t=>t.status==='ok'&&t.side==='buy').length} buy · ${s.trades.filter(t=>t.status==='ok'&&t.side==='sell').length} sell · ${s.positions.length} posisi terbuka</div></div>`;
  $('#pos').innerHTML='<tr><th>Token</th><th>Jumlah</th><th>Modal</th><th>Nilai</th><th>PnL</th><th>Sumber</th></tr>'+
    (s.positions.map(p=>`<tr><td><a target="_blank" href="https://dexscreener.com/solana/${esc(p.mint)}">${esc(p.symbol)}</a></td><td>${p.amount.toPrecision(6)}</td><td>${sol(p.costSol)}</td><td>${sol(p.value)}</td><td class="${cls(p.pnl)}">${sol(p.pnl)}</td><td class="mono">${sh(p.source)}</td></tr>`).join('')||'<tr><td colspan=6 class="lbl">Belum ada posisi</td></tr>');
  if(!settingsLoaded){$('#sb').value=s.settings.buySol;$('#sf').value=s.settings.feePct;settingsLoaded=true}
  $('#wt').innerHTML='<tr><th>Label</th><th>Alamat</th><th>Copytrade</th><th></th></tr>'+
    (s.wallets.map(w=>`<tr><td>${esc(w.label)}</td><td class="mono"><a href="#" onclick="goLook('${esc(w.address)}');return false">${esc(w.address)}</a></td>
     <td><button class="b sm ${w.copy?'on':'gray'}" onclick="toggle('${esc(w.address)}')">${w.copy?'AKTIF':'MATI'}</button></td>
     <td><button class="b sm red" onclick="del('${esc(w.address)}')">Hapus</button></td></tr>`).join('')||'<tr><td colspan=4 class="lbl">Belum ada wallet</td></tr>');
  $('#ht').innerHTML='<tr><th>Waktu</th><th>Sisi</th><th>Wallet</th><th>Token</th><th>Venue</th><th>SOL</th><th>Harga target</th><th>PnL</th><th>Status</th></tr>'+
    (s.trades.map(t=>`<tr><td>${new Date(t.time).toLocaleString()}</td><td class="${t.side==='buy'?'g':'r'}">${t.side.toUpperCase()}</td><td>${esc(t.label)}</td><td class="mono">${sh(t.mint)}</td><td>${esc(t.venue||"-")}</td><td>${(t.sol||0).toFixed(4)}</td><td>${t.price.toExponential(3)}</td><td class="${cls(t.pnl||0)}">${t.pnl!=null?t.pnl.toFixed(4):'-'}</td><td>${esc(t.status)}</td></tr>`).join('')||'<tr><td colspan=9 class="lbl">Belum ada trade</td></tr>');
}
async function addWallet(){const r=await api('/api/wallets',{address:$('#wa').value.trim(),label:$('#wl').value.trim()});if(r.error)alert(r.error);else{$('#wa').value=$('#wl').value='';refresh()}}
const toggle=async a=>{await api('/api/wallets/toggle',{address:a});refresh()};
const del=async a=>{if(confirm('Hapus wallet?')){await api('/api/wallets/delete',{address:a});refresh()}};
async function saveSettings(){await api('/api/settings',{buySol:$('#sb').value,feePct:$('#sf').value});refresh()}
async function resetSim(){if(confirm('Reset saldo, posisi, dan riwayat?')){await api('/api/reset',{});settingsLoaded=false;refresh()}}
function goLook(a){document.querySelector('[data-t=look]').click();$('#la').value=a;lookup()}
async function lookup(){
  const a=$('#la').value.trim();$('#lres').innerHTML='<div class="card">Memuat…</div>';
  const r=await api('/api/wallet?address='+encodeURIComponent(a));
  if(r.error){$('#lres').innerHTML=`<div class="card r">${esc(r.error)}</div>`;return}
  const swaps=r.txs.filter(t=>t.swap);
  const vc={};swaps.forEach(t=>vc[t.swap.venue]=(vc[t.swap.venue]||0)+1);
  const chips=Object.entries(vc).sort((a,b)=>b[1]-a[1]).map(([v,n])=>`<span class="chip">${esc(v)} <b>${n}</b></span>`).join(' ');
  $('#lres').innerHTML=`<div class="card"><div class="lbl">Saldo</div><div class="big">${sol(r.sol)}</div></div>
  <div class="card"><b>Buy / Sell memecoin</b> <span class="lbl">(${swaps.length} dari ${r.txs.length} transaksi terakhir)</span><div style="margin:8px 0">${chips}</div>
  <table><tr><th>Waktu</th><th>Sisi</th><th>Token</th><th>Jumlah token</th><th>SOL</th><th>Harga (SOL)</th><th>Venue</th></tr>`+
  (swaps.map(t=>{const s=t.swap;return `<tr><td>${new Date(t.time).toLocaleString()}</td>
   <td class="${s.side==='buy'?'g':'r'}"><b>${s.side.toUpperCase()}</b></td>
   <td><a target="_blank" href="https://dexscreener.com/solana/${esc(s.mint)}" class="mono">${sh(s.mint)}</a></td>
   <td>${s.tokenAmount.toLocaleString(undefined,{maximumFractionDigits:2})}</td><td>${s.sol.toFixed(4)}</td>
   <td class="mono">${(s.sol/s.tokenAmount).toExponential(3)}</td>
   <td><a target="_blank" href="https://solscan.io/tx/${esc(t.signature)}">${esc(s.venue||t.source||'lihat')}</a></td></tr>`}).join('')||'<tr><td colspan=7 class="lbl">Tidak ada buy/sell terdeteksi</td></tr>')+'</table></div>';
}let anaRows=[],anaSort='pnl';
function renderAna(){
  const rows=[...anaRows].sort((a,b)=>anaSort==='wr'?(b.winRate??-1)-(a.winRate??-1):anaSort==='n'?b.closed-a.closed:b.pnl-a.pnl);
  const H=(k,l)=>`<th style="cursor:pointer" onclick="anaSort='${k}';renderAna()">${l}${anaSort===k?' ▼':''}</th>`;
  $('#anat').innerHTML=`<tr><th>Wallet</th><th>Buy</th><th>Sell</th>${H('n','Posisi tertutup')}<th>Win/Loss</th>${H('wr','Win rate')}${H('pnl','PnL (SOL)')}<th>Rata² win</th><th>Rata² loss</th><th>Loss beruntun (maks / kini)</th><th>Posisi terbuka</th><th>Periode</th></tr>`+
  (rows.map(r=>{
    if(r.error)return `<tr><td>${esc(r.label)}</td><td colspan=10 class="r">${esc(r.error)}</td></tr>`;
    const bad=r.closed>=3&&(r.pnl<0||r.winRate<0.4||r.maxLossStreak>=3);
    const per=r.from?Math.max(1,Math.round((r.to-r.from)/864e5))+' hari':'-';
    return `<tr style="${bad?'background:#fdf1f1':''}"><td><b>${esc(r.label)}</b><div class="mono lbl">${sh(r.address)}</div></td>
     <td>${r.buys}</td><td>${r.sells}${r.unmatchedSells?` <span class="lbl" title="jual tanpa data beli">(${r.unmatchedSells} diabaikan)</span>`:''}</td><td>${r.closed}</td>
     <td><span class="g">${r.wins}</span> / <span class="r">${r.losses}</span></td>
     <td class="${r.winRate==null?'':r.winRate>=0.5?'g':'r'}">${r.winRate==null?'-':(r.winRate*100).toFixed(0)+'%'}</td>
     <td class="${cls(r.pnl)}"><b>${r.pnl>=0?'+':''}${r.pnl.toFixed(3)}</b></td>
     <td class="g">${r.avgWin.toFixed(3)}</td><td class="r">${r.avgLoss.toFixed(3)}</td>
     <td class="${r.maxLossStreak>=3?'r':''}">${r.maxLossStreak} / ${r.currentLossStreak}</td><td>${r.openPositions}</td><td>${per}<div class="lbl">${r.swaps} swap</div></td></tr>`}).join('')||'<tr><td class="lbl">Belum ada data. Klik "Analisis semua wallet".</td></tr>');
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
const es=new EventSource('/api/stream');
es.onmessage=e=>render(JSON.parse(e.data));
refresh();
