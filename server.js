// Solana Wallet Tracker + Simulasi Copytrade (Helius). Tanpa dependency, Node 18+.
const http = require('http');
const fs = require('fs');
const path = require('path');

// ---- env ----
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const l of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const KEY = process.env.HELIUS_API_KEY;
const PORT = process.env.PORT || 3000;
const POLL_MS = 15000;
const WSOL = 'So11111111111111111111111111111111111111112';
const DATA = process.env.DATA_FILE || path.join(__dirname, 'data', 'sim.json');

// ---- state ----
const fresh = () => ({
  startBalance: 1, balance: 1,
  settings: { buySol: 0.1, feePct: 0.5, exit: { enabled: true, tp1x: 2, tp1pct: 50, tp2x: 5, tp2pct: 30, slPct: 40, followSell: true }, risk: { enabled: true, maxPosPct: 2, maxOpen: 5, dailyLossPct: 5 } },
  kill: { active: false, reason: '', since: 0 }, // kill switch: berhenti membuka posisi baru
  wallets: [],      // {address,label,copy,since}
  positions: {},    // mint -> {mint,symbol,amount,costSol,source,lastPrice}
  trades: [],       // riwayat simulasi
  seen: {},         // signature -> true
  security: {},     // mint -> hasil skor keamanan
  signals: [],      // sinyal exit: [{t,mint,kind,text}]
  tokens: {},       // mint -> {symbol,name,image} (metadata untuk tampilan)
  equityHistory: [], // [{t,equity,balance}] untuk grafik
});
let state = fresh();
if (fs.existsSync(DATA)) try { state = { ...fresh(), ...JSON.parse(fs.readFileSync(DATA, 'utf8')) }; } catch {}
// data lama belum punya pengaturan baru: lengkapi dengan nilai bawaan
state.settings = { ...fresh().settings, ...state.settings, exit: { ...fresh().settings.exit, ...(state.settings?.exit || {}) }, risk: { ...fresh().settings.risk, ...(state.settings?.risk || {}) } };
const save = () => { fs.mkdirSync(path.dirname(DATA), { recursive: true }); fs.writeFileSync(DATA, JSON.stringify(state, null, 1)); };

// ---- helius ----
async function rpc(method, params) {
  const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${KEY}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
async function enhancedTxs(address, limit = 30, before) {
  let r;
  for (let i = 0; i < 4; i++) {
    r = await fetch(`https://api.helius.xyz/v0/addresses/${address}/transactions?api-key=${KEY}&limit=${limit}${before ? `&before=${before}` : ''}`);
    if (r.status !== 429) break;
    await new Promise(ok => setTimeout(ok, 1500 * (i + 1))); // kena rate limit, coba lagi
  }
  if (!r.ok) throw new Error(`Helius ${r.status}: ${(await r.text()).slice(0, 150)}`);
  return r.json();
}

// Deteksi buy/sell memecoin dari sudut pandang wallet (events.swap Helius sering kosong,
// jadi dihitung dari arus token + perubahan saldo SOL wallet).
const STABLE = new Set(['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
function parseSwapCore(tx, wallet) {
  if (!wallet) return null;
  const net = {};
  let wsolIn = 0, wsolOut = 0;
  for (const t of tx.tokenTransfers || []) {
    const amt = Number(t.tokenAmount) || 0;
    const inn = t.toUserAccount === wallet, out = t.fromUserAccount === wallet;
    if (t.mint === WSOL) { if (inn) wsolIn += amt; if (out) wsolOut += amt; continue; }
    if (STABLE.has(t.mint)) continue;
    if (inn) net[t.mint] = (net[t.mint] || 0) + amt;
    if (out) net[t.mint] = (net[t.mint] || 0) - amt;
  }
  const moved = Object.entries(net).filter(([, v]) => Math.abs(v) > 1e-9);
  if (moved.length !== 1) return null; // bukan swap sederhana SOL <-> 1 token
  const [mint, delta] = moved[0];
  const nat = ((tx.accountData || []).find(a => a.account === wallet)?.nativeBalanceChange || 0) / 1e9;
  if (delta > 0) {
    const sol = Math.max(-nat, wsolOut - wsolIn);
    return sol > 0.0005 ? { side: 'buy', mint, tokenAmount: delta, sol } : null;
  }
  const sol = Math.max(nat, wsolIn - wsolOut);
  return sol > 0.0005 ? { side: 'sell', mint, tokenAmount: -delta, sol } : null;
}
// Nama venue dari program ID yang dipanggil transaksi (lebih akurat dari field `source` Helius)
const VENUES = {
  '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': 'Pump.fun',
  'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA': 'PumpSwap',
  'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj': 'Bonk.fun / Raydium LaunchLab',
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium AMM',
  'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C': 'Raydium CPMM',
  'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK': 'Raydium CLMM',
  'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc': 'Orca Whirlpool',
  '9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP': 'Orca',
  'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo': 'Meteora DLMM',
  'Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB': 'Meteora',
  'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG': 'Meteora',
};
const JUPITER = new Set(['JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', 'JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB']);
function venueOf(tx) {
  const progs = new Set();
  for (const i of tx.instructions || []) { progs.add(i.programId); for (const j of i.innerInstructions || []) progs.add(j.programId); }
  const dex = [...new Set([...progs].map(p => VENUES[p]).filter(Boolean))];
  const jup = [...progs].some(p => JUPITER.has(p));
  if (jup) return dex.length ? 'Jupiter › ' + dex.join(' + ') : 'Jupiter';
  return dex.length ? dex.join(' + ') : (tx.source || 'Lainnya');
}
function parseSwap(tx, wallet) {
  const s = parseSwapCore(tx, wallet);
  if (s) s.venue = venueOf(tx, s.mint, wallet);
  return s;
}
// ---- analytics per wallet ----
async function analyze(address, pages = 3) {
  let all = [], before;
  for (let i = 0; i < pages; i++) {
    const txs = await enhancedTxs(address, 100, before);
    all = all.concat(txs);
    if (txs.length < 100) break;
    before = txs[txs.length - 1].signature;
  }
  const swaps = all.map(t => ({ t, s: parseSwap(t, address) })).filter(x => x.s && x.t.timestamp)
    .sort((a, b) => a.t.timestamp - b.t.timestamp);
  const pos = {}; const closed = [];
  let buys = 0, sells = 0, unmatched = 0;
  for (const { t, s } of swaps) {
    if (s.side === 'buy') {
      buys++;
      const p = pos[s.mint] || (pos[s.mint] = { amount: 0, cost: 0, peak: 0, realized: 0, spent: 0, t0: t.timestamp * 1000 });
      p.amount += s.tokenAmount; p.cost += s.sol; p.spent += s.sol; p.peak = Math.max(p.peak, p.amount);
    } else {
      sells++;
      const p = pos[s.mint];
      if (!p || p.amount <= 0) { unmatched++; continue; } // beli terjadi sebelum periode data
      const frac = Math.min(1, s.tokenAmount / p.amount);
      const cost = p.cost * frac;
      p.realized += s.sol - cost;
      p.amount -= p.amount * frac; p.cost -= cost;
      // satu posisi (beli lalu jual sebagian/seluruhnya) dihitung 1 trade saat sisa <= 1% dari puncak
      if (p.amount <= p.peak * 0.01) { closed.push({ time: t.timestamp * 1000, mint: s.mint, pnl: p.realized, cost: p.spent, hold: t.timestamp * 1000 - p.t0 }); delete pos[s.mint]; }
    }
  }
  const wins = closed.filter(c => c.pnl > 0), losses = closed.filter(c => c.pnl <= 0);
  let streak = 0, maxLossStreak = 0;
  for (const c of closed) { streak = c.pnl > 0 ? 0 : streak + 1; maxLossStreak = Math.max(maxLossStreak, streak); }
  const sum = a => a.reduce((x, c) => x + c.pnl, 0);
  // ---- validasi smart money (hanya dari PnL realized pada posisi yang sudah tertutup) ----
  const winSum = sum(wins), lossSum = Math.abs(sum(losses)), closedPnl = sum(closed);
  const best = wins.length ? Math.max(...wins.map(c => c.pnl)) : 0;
  const bestShare = winSum > 0 ? best / winSum : null;
  const pnlExBest = closedPnl - best;
  const profitFactor = lossSum > 0 ? winSum / lossSum : (winSum > 0 ? 99 : null);
  const holds = closed.map(c => c.hold).sort((a, b) => a - b);
  const avgHoldMs = holds.length ? holds.reduce((a, b) => a + b, 0) / holds.length : null;
  const medianHoldMs = holds.length ? holds[Math.floor(holds.length / 2)] : null;
  const checks = [
    { ok: closed.length >= 20, text: `Minimal 20 posisi tertutup (ada ${closed.length}${closed.length >= 30 ? ', kuat' : ''})` },
    { ok: closedPnl > 0, text: `Realized PnL positif (${closedPnl.toFixed(3)} SOL)` },
    { ok: profitFactor != null && profitFactor >= 1.3, text: `Profit factor ≥ 1,3 (${profitFactor == null ? '-' : profitFactor >= 99 ? 'tanpa rugi' : profitFactor.toFixed(2)})` },
    { ok: closed.length > 0 && bestShare != null && bestShare < 0.5 && pnlExBest > 0, text: `Profit tersebar: trade terbaik ${bestShare == null ? '-' : (bestShare * 100).toFixed(0) + '%'} dari total profit, PnL tanpa trade terbaik ${pnlExBest.toFixed(3)} SOL` },
    { ok: maxLossStreak <= 5, text: `Loss beruntun maks ≤ 5 (ada ${maxLossStreak})` },
  ];
  const verdict = closed.length < 20 ? 'data-kurang' : checks.every(c => c.ok) ? 'lolos' : 'gagal';
  return {
    closedPnl, profitFactor, bestWin: best, bestShare, pnlExBest, avgHoldMs, medianHoldMs, checks, verdict,
    address, scannedTx: all.length, swaps: swaps.length, buys, sells, unmatchedSells: unmatched,
    closed: closed.length, wins: wins.length, losses: losses.length,
    winRate: closed.length ? wins.length / closed.length : null,
    pnl: sum(closed) + Object.values(pos).reduce((x, p) => x + p.realized, 0), avgWin: wins.length ? sum(wins) / wins.length : 0, avgLoss: losses.length ? sum(losses) / losses.length : 0,
    maxLossStreak, currentLossStreak: streak, openPositions: Object.keys(pos).length,
    from: swaps[0]?.t.timestamp * 1000 || null, to: swaps.at(-1)?.t.timestamp * 1000 || null,
  };
}
const anCache = {};

// ---- cari wallet baru dari early buyer sebuah token ----
// Biaya per pencarian: 1 (daftar signature tertua) + 1 (parse maks 100 tx) + N (analisis tiap buyer, 1 halaman).
async function parseMany(sigs) {
  const out = [];
  for (let i = 0; i < sigs.length; i += 100) {
    const r = await fetch(`https://api.helius.xyz/v0/transactions?api-key=${KEY}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ transactions: sigs.slice(i, i + 100) }),
    });
    if (!r.ok) throw new Error(`Helius ${r.status}`);
    out.push(...await r.json());
  }
  return out;
}
const discCache = {};
async function discover(mint, validate) {
  const c = discCache[mint];
  if (c && c.validate >= validate && Date.now() - c.t < 600000) return c.v;
  // transaksi TERTUA token ini (getTransactionsForAddress, sortOrder asc)
  const res = await rpc('getTransactionsForAddress', [mint, { transactionDetails: 'signatures', sortOrder: 'asc', limit: 100 }]);
  const sigs = (res?.data || []).filter(x => x.err === null).map(x => x.signature);
  if (!sigs.length) throw new Error('Tidak ada transaksi ditemukan untuk token ini');
  const parsed = await parseMany(sigs);
  const buyers = new Map(); // alamat -> {rank, sol, time}
  parsed.sort((a, b) => a.timestamp - b.timestamp);
  for (const tx of parsed) {
    const s = parseSwap(tx, tx.feePayer);
    if (s && s.side === 'buy' && s.mint === mint && !buyers.has(tx.feePayer)) buyers.set(tx.feePayer, { rank: buyers.size + 1, sol: s.sol, time: tx.timestamp * 1000 });
  }
  const list = [...buyers.entries()].slice(0, 40).map(([address, b]) => ({ address, ...b }));
  const rows = [];
  for (const b of list.slice(0, validate)) {
    try {
      const a = await analyze(b.address, 1);
      rows.push({ ...b, closed: a.closed, wins: a.wins, winRate: a.winRate, pnl: a.pnl, verdict: a.verdict, maxLossStreak: a.maxLossStreak, profitFactor: a.profitFactor });
    } catch (e) { rows.push({ ...b, error: e.message }); }
    await new Promise(r => setTimeout(r, 250));
  }
  const v = { mint, totalBuyers: list.length, scannedTx: sigs.length, unvalidated: list.slice(validate), rows };
  discCache[mint] = { t: Date.now(), validate, v };
  return v;
}
// Kandidat token yang sedang naik besar (DexScreener, gratis): dari daftar boost teratas dan profil terbaru
async function candidates() {
  const get = async u => { try { return await (await fetch(u)).json(); } catch { return []; } };
  const [a, b] = await Promise.all([get('https://api.dexscreener.com/token-boosts/top/v1'), get('https://api.dexscreener.com/token-profiles/latest/v1')]);
  const addrs = [...new Set([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])].filter(x => x.chainId === 'solana').map(x => x.tokenAddress))].slice(0, 60);
  const best = {};
  for (let i = 0; i < addrs.length; i += 30) {
    const j = await get(`https://api.dexscreener.com/latest/dex/tokens/${addrs.slice(i, i + 30).join(',')}`);
    for (const p of j.pairs || []) {
      if (p.chainId !== 'solana') continue;
      const m = p.baseToken.address;
      if (!best[m] || (p.liquidity?.usd || 0) > (best[m].liquidity?.usd || 0)) best[m] = p;
    }
  }
  return Object.values(best).map(p => ({ mint: p.baseToken.address, symbol: p.baseToken.symbol, name: p.baseToken.name, h24: p.priceChange?.h24 ?? null, h6: p.priceChange?.h6 ?? null, mcap: p.marketCap || p.fdv || null, liqUsd: p.liquidity?.usd ?? null, dex: p.dexId }))
    .filter(x => x.h24 != null).sort((x, y) => y.h24 - x.h24).slice(0, 15);
}

// ---- harga (DexScreener, gratis) ----
const priceCache = {};
async function tokenInfo(mint) {
  return priceCache[mint] || null;
}
// Ambil harga banyak token sekaligus (DexScreener maks 30 per request), cache 3 detik
async function prefetchPrices(mints) {
  const stale = mints.filter(m => !priceCache[m] || Date.now() - priceCache[m].t > 3000);
  for (let i = 0; i < stale.length; i += 30) {
    const chunk = stale.slice(i, i + 30);
    try {
      const r = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${chunk.join(',')}`);
      const j = await r.json();
      const best = {};
      for (const p of j.pairs || []) {
        if (p.chainId !== 'solana' || p.quoteToken?.address !== WSOL) continue;
        const m = p.baseToken.address;
        if (!best[m] || (p.liquidity?.usd || 0) > (best[m].liquidity?.usd || 0)) best[m] = p;
      }
      for (const [m, p] of Object.entries(best)) {
        priceCache[m] = { t: Date.now(), priceSol: Number(p.priceNative), symbol: p.baseToken.symbol };
        state.tokens[m] = { symbol: p.baseToken.symbol, name: p.baseToken.name, image: p.info?.imageUrl || state.tokens[m]?.image || null };
      }
    } catch {}
  }
}
// Metadata (nama, simbol, ikon) token yang belum dikenal; diambil sekali lalu disimpan
const metaTried = new Set();
async function ensureMeta(mints) {
  const miss = [...new Set(mints)].filter(m => m && !state.tokens[m] && !metaTried.has(m));
  for (let i = 0; i < miss.length; i += 30) {
    const chunk = miss.slice(i, i + 30);
    chunk.forEach(m => metaTried.add(m));
    try {
      const j = await (await fetch(`https://api.dexscreener.com/latest/dex/tokens/${chunk.join(',')}`)).json();
      const best = {};
      for (const p of j.pairs || []) {
        if (p.chainId !== 'solana') continue;
        const m = p.baseToken.address;
        if (!best[m] || (p.liquidity?.usd || 0) > (best[m].liquidity?.usd || 0)) best[m] = p;
      }
      for (const [m, p] of Object.entries(best)) state.tokens[m] = { symbol: p.baseToken.symbol, name: p.baseToken.name, image: p.info?.imageUrl || null };
    } catch {}
  }
}
// Kurs SOL/USD dari pair SOL paling likuid (cache 30 detik)
let solUsd = { v: 0, t: 0 };
async function getSolUsd() {
  if (Date.now() - solUsd.t < 30000) return solUsd.v;
  solUsd.t = Date.now();
  try {
    const j = await (await fetch(`https://api.dexscreener.com/latest/dex/tokens/${WSOL}`)).json();
    const ps = (j.pairs || []).filter(p => p.baseToken.address === WSOL && p.priceUsd);
    ps.sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));
    if (ps[0]) solUsd.v = Number(ps[0].priceUsd);
  } catch {}
  return solUsd.v;
}

// ---- skor keamanan token ----
// Biaya: sekitar 5-8 panggilan RPC Helius per token, hasilnya disimpan (state.security) dan tidak diulang otomatis.
const BURN = new Set(['1nc1nerator11111111111111111111111111111111', '11111111111111111111111111111111']);
// authority vault pool yang umum (supply di sini bukan holder sungguhan)
const POOL_AUTH = new Set(['5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1', 'GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL', 'WLHv2UAZm6z4KyaaELi5pjdbJh6RESMva1Rnn8pJVVh']);
async function dexPair(mint) {
  try {
    const j = await (await fetch(`https://api.dexscreener.com/latest/dex/tokens/${mint}`)).json();
    const ps = (j.pairs || []).filter(p => p.chainId === 'solana' && p.baseToken.address === mint);
    ps.sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));
    return ps[0] || null;
  } catch { return null; }
}
// ---- util base58 + PDA (tanpa library) untuk membaca akun bonding curve pump.fun ----
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58dec(s) {
  let n = 0n; for (const c of s) n = n * 58n + BigInt(B58.indexOf(c));
  const hex = n.toString(16); const bytes = Buffer.from(hex.length % 2 ? '0' + hex : hex, 'hex');
  const zeros = s.length - s.replace(/^1+/, '').length;
  return Buffer.concat([Buffer.alloc(zeros), n === 0n ? Buffer.alloc(0) : bytes]);
}
function b58enc(buf) {
  let n = BigInt('0x' + (buf.toString('hex') || '0')), out = '';
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of buf) { if (b === 0) out = '1' + out; else break; }
  return out;
}
const P25519 = (1n << 255n) - 19n;
const modpow = (b, e, m) => { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = r * b % m; b = b * b % m; e >>= 1n; } return r; };
function onCurve(buf) { // apakah 32 byte ini titik valid ed25519 (PDA harus TIDAK valid)
  const y = BigInt('0x' + Buffer.from(buf).reverse().toString('hex')) & ((1n << 255n) - 1n);
  if (y >= P25519) return false;
  const d = (P25519 - 121665n) * modpow(121666n, P25519 - 2n, P25519) % P25519;
  const y2 = y * y % P25519, u = (y2 - 1n + P25519) % P25519, v = (d * y2 + 1n) % P25519;
  const x2 = u * modpow(v, P25519 - 2n, P25519) % P25519;
  return x2 === 0n || modpow(x2, (P25519 - 1n) / 2n, P25519) === 1n;
}
function findPda(seeds, programId) {
  const pid = b58dec(programId);
  for (let bump = 255; bump >= 0; bump--) {
    const h = require('crypto').createHash('sha256').update(Buffer.concat([...seeds, Buffer.from([bump]), pid, Buffer.from('ProgramDerivedAddress')])).digest();
    if (!onCurve(h)) return b58enc(h);
  }
  return null;
}
const PUMP_PROGRAM = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
// Akun bonding curve: creator, status migrasi (complete), dan progres. Tetap ada setelah migrasi.
async function pumpCurve(mint) {
  const addr = findPda([Buffer.from('bonding-curve'), b58dec(mint)], PUMP_PROGRAM);
  const acc = await rpc('getAccountInfo', [addr, { encoding: 'base64' }]);
  const raw = acc?.value && Buffer.from(acc.value.data[0], 'base64');
  if (!raw || raw.length < 49 || raw.subarray(0, 8).toString('hex') !== '17b7f83760d8ac60') return null;
  const realTokens = Number(raw.readBigUInt64LE(24)), complete = raw[48] === 1;
  return {
    address: addr, complete,
    progress: complete ? 100 : Math.max(0, Math.min(100, (1 - realTokens / 793100000e6) * 100)),
    creator: raw.length >= 81 ? b58enc(raw.subarray(49, 81)) : null,
  };
}
// Cadangan untuk token non-pump.fun: penanda tangan transaksi tertua, hanya bila total tx < 1000
async function findCreator(mint) {
  const sigs = await rpc('getSignaturesForAddress', [mint, { limit: 1000 }]);
  if (!sigs.length || sigs.length >= 1000) return null;
  const tx = await rpc('getTransaction', [sigs[sigs.length - 1].signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]);
  const k = tx?.transaction?.message?.accountKeys?.[0];
  return typeof k === 'string' ? k : k?.pubkey || null;
}
async function checkToken(mint) {
  const [acc, largest, pair] = await Promise.all([
    rpc('getAccountInfo', [mint, { encoding: 'jsonParsed' }]),
    rpc('getTokenLargestAccounts', [mint]),
    dexPair(mint),
  ]);
  const info = acc?.value?.data?.parsed?.info;
  if (!info || info.supply === undefined) throw new Error('bukan mint token SPL');
  const supply = Number(info.supply);
  const flags = []; let score = 100;
  const hit = (pts, sev, text) => { score -= pts; flags.push({ sev, text }); };

  const mintAuth = !!info.mintAuthority, freezeAuth = !!info.freezeAuthority;
  if (mintAuth) hit(35, 'high', 'Mint authority masih aktif: dev bisa mencetak token baru');
  if (freezeAuth) hit(25, 'high', 'Freeze authority aktif: akun bisa dibekukan');
  for (const e of info.extensions || []) {
    if (e.extension === 'transferFeeConfig') {
      const bp = Math.max(Number(e.state?.newerTransferFee?.transferFeeBasisPoints || 0), Number(e.state?.olderTransferFee?.transferFeeBasisPoints || 0));
      if (bp > 0) hit(30, 'high', `Transfer fee ${bp / 100}% pada setiap transfer`);
    }
    if (e.extension === 'permanentDelegate' && e.state?.delegate) hit(40, 'high', 'Permanent delegate: pihak lain bisa memindahkan token Anda');
    if (e.extension === 'transferHook' && e.state?.programId) hit(15, 'med', 'Transfer hook aktif (program kustom saat transfer)');
  }

  // top 10 holder, di luar pool dan alamat burn
  const top = (largest?.value || []).slice(0, 20);
  let top10Pct = null, poolPct = 0, watchHolders = [];
  if (top.length && supply > 0) {
    const accs = await rpc('getMultipleAccounts', [top.map(t => t.address), { encoding: 'jsonParsed' }]);
    const real = [];
    top.forEach((t, i) => {
      const owner = accs?.value?.[i]?.data?.parsed?.info?.owner;
      const amt = Number(t.amount);
      if (!owner) return;
      if (BURN.has(owner) || POOL_AUTH.has(owner) || owner === pair?.pairAddress) poolPct += amt / supply * 100;
      else real.push({ acct: t.address, amt, owner });
    });
    watchHolders = real.slice(0, 5).map(r => ({ acct: r.acct, owner: r.owner, amount: r.amt })); // dipantau untuk sinyal exit
    top10Pct = real.slice(0, 10).reduce((a, b) => a + b.amt, 0) / supply * 100;
    if (top10Pct > 50) hit(25, 'high', `Top 10 holder menguasai ${top10Pct.toFixed(1)}% supply`);
    else if (top10Pct > 30) hit(12, 'med', `Top 10 holder menguasai ${top10Pct.toFixed(1)}% supply`);
  } else flags.push({ sev: 'info', text: 'Data holder tidak tersedia' });

  // dev holding
  let dev = null, curve = null;
  try {
    if (mint.endsWith('pump')) { try { curve = await pumpCurve(mint); } catch {} }
    const creator = curve?.creator || await findCreator(mint);
    if (creator) {
      const ta = await rpc('getTokenAccountsByOwner', [creator, { mint }, { encoding: 'jsonParsed' }]);
      const held = (ta?.value || []).reduce((a, x) => a + Number(x.account.data.parsed.info.tokenAmount.amount), 0);
      dev = { address: creator, pct: supply > 0 ? held / supply * 100 : 0, accts: (ta?.value || []).map(x => x.pubkey) };
      if (dev.pct > 5) hit(25, 'high', `Dev memegang ${dev.pct.toFixed(1)}% supply (di atas 5% = red flag)`);
      else if (dev.pct > 2) hit(8, 'med', `Dev memegang ${dev.pct.toFixed(1)}% supply`);
    } else flags.push({ sev: 'info', text: 'Dev tidak bisa ditentukan (token terlalu tua / terlalu ramai)' });
  } catch (e) { flags.push({ sev: 'info', text: 'Dev gagal dicek: ' + e.message.slice(0, 60) }); }

  // LP: tidak bisa diverifikasi dari sumber gratis, jadi tidak ditebak
  const lp = pair?.dexId === 'pumpfun' ? 'bonding curve (belum ada LP)' : 'tidak diketahui';
  flags.push({ sev: 'info', text: 'LP lock/burn: ' + lp });

  score = Math.max(0, Math.min(100, score));
  return { mint, t: Date.now(), score, level: score >= 80 ? 'aman' : score >= 55 ? 'waspada' : 'bahaya', mintAuth, freezeAuth, top10Pct, poolPct, dev, lp, dex: pair?.dexId || null, pump: curve ? { complete: curve.complete, progress: curve.progress } : null, watch: { holders: watchHolders, devAccts: dev?.accts || [] }, flags };
}
const secQ = [], secPending = new Set(); let secBusy = false;
function queueSecurity(mint) {
  const c = state.security[mint]; // entri lama tanpa data pantauan holder dicek ulang sekali
  if ((c && (c.watch || c.error)) || secPending.has(mint)) return;
  secPending.add(mint); secQ.push(mint); runSecQ();
}
async function runSecQ() {
  if (secBusy) return;
  secBusy = true;
  while (secQ.length) {
    const m = secQ.shift();
    try { state.security[m] = await checkToken(m); }
    catch (e) { state.security[m] = { mint: m, t: Date.now(), error: e.message }; }
    secPending.delete(m); save(); broadcast();
  }
  secBusy = false;
}

// ---- info token saat entry (DexScreener, gratis) ----
// Umur dihitung dari pair tertua yang dikenal DexScreener; holder count tidak tersedia dari sumber gratis.
async function fetchEntryInfo(mint) {
  const j = await (await fetch(`https://api.dexscreener.com/latest/dex/tokens/${mint}`)).json();
  const ps = (j.pairs || []).filter(p => p.chainId === 'solana' && p.baseToken.address === mint);
  if (!ps.length) return null;
  ps.sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));
  const best = ps[0], created = Math.min(...ps.map(p => p.pairCreatedAt || Infinity));
  return {
    t: Date.now(), mcap: best.marketCap || best.fdv || null, liqUsd: best.liquidity?.usd ?? null, priceUsd: Number(best.priceUsd) || null,
    ageMs: Number.isFinite(created) ? Date.now() - created : null, dex: best.dexId,
    // token pump.fun: masih di bonding curve bila pair terbaiknya masih "pumpfun", selain itu sudah migrasi
    migrated: mint.endsWith('pump') ? best.dexId !== 'pumpfun' : null,
  };
}
async function attachEntryInfo(mint, trade) {
  try {
    const info = await fetchEntryInfo(mint);
    if (!info) return;
    trade.info = info;
    const p = state.positions[mint];
    if (p && !p.entryInfo) p.entryInfo = info;
    save(); broadcast();
  } catch {}
}

// ---- sinyal exit: dev jual / holder besar jual (hanya untuk posisi terbuka) ----
// Satu panggilan getTokenLargestAccounts per posisi tiap 60 detik. Akun yang keluar dari 20 teratas
// dianggap bersaldo <= saldo terkecil di daftar (batas atas), jadi penurunan dihitung konservatif.
async function watchSignals() {
  for (const p of Object.values(state.positions)) {
    const sec = state.security[p.mint];
    if (!sec?.watch) continue;
    try {
      const res = await rpc('getTokenLargestAccounts', [p.mint]);
      const list = res?.value || [];
      const now = Object.fromEntries(list.map(x => [x.address, Number(x.amount)]));
      const floor = list.length >= 20 ? Number(list[list.length - 1].amount) : 0; // akun yang hilang dari daftar <= floor
      const targets = [
        ...sec.watch.devAccts.map(a => ({ acct: a, kind: 'dev', label: 'Dev' })),
        ...sec.watch.holders.map(h => ({ acct: h.acct, kind: 'holder', label: 'Top holder ' + h.owner.slice(0, 4) + '…' })),
      ];
      if (!p.watchBase) { // baseline = saldo saat pemantauan dimulai (sesudah posisi dibuka)
        p.watchBase = Object.fromEntries(targets.map(x => [x.acct, now[x.acct] ?? floor]));
        continue;
      }
      for (const x of targets) {
        const base = p.watchBase[x.acct], cur = now[x.acct] ?? floor;
        if (base == null || !(base > 0)) continue;
        const drop = (base - cur) / base;
        if (drop >= (x.kind === 'dev' ? 0.1 : 0.3)) {
          state.signals.unshift({ t: Date.now(), mint: p.mint, kind: x.kind, text: `${x.label} menjual ~${(drop * 100).toFixed(0)}% holding-nya` });
          p.signal = true; p.watchBase[x.acct] = cur; // baseline naik ke saldo terbaru agar tidak berulang
        }
      }
    } catch {}
  }
  state.signals = state.signals.slice(0, 50);
  save(); broadcast();
}
setInterval(() => { if (KEY && Object.keys(state.positions).length) watchSignals(); }, 60000);

// ---- copytrade ----
function copy(wallet, tx, sw) {
  const price = sw.sol / sw.tokenAmount; // harga eksekusi target (SOL/token)
  const fee = state.settings.feePct / 100;
  const base = { venue: sw.venue, time: tx.timestamp * 1000, signature: tx.signature, wallet: wallet.address, label: wallet.label, mint: sw.mint, price };
  if (sw.side === 'buy') {
    const skip = why => state.trades.unshift({ ...base, side: 'buy', status: 'skip: ' + why, sol: 0, amount: 0 });
    const rk = state.settings.risk;
    if (rk.enabled) {
      evaluateKill();
      if (state.kill.active) return skip('kill switch aktif');
      if (!state.positions[sw.mint] && Object.keys(state.positions).length >= rk.maxOpen) return skip('maks posisi terbuka (' + rk.maxOpen + ')');
    }
    let spend = Math.min(state.settings.buySol, state.balance);
    if (rk.enabled) spend = Math.min(spend, portfolioValue() * rk.maxPosPct / 100); // batas ukuran per posisi
    if (spend <= 0.0001) return skip('saldo habis / batas ukuran posisi');
    const amount = (spend * (1 - fee)) / price;
    state.balance -= spend;
    const p = state.positions[sw.mint] || { mint: sw.mint, symbol: sw.mint.slice(0, 4), amount: 0, costSol: 0, source: wallet.address, openedAt: Date.now() };
    p.amount += amount; p.costSol += spend; p.lastPrice = price;
    p.bought = (p.bought || 0) + amount; p.spent = (p.spent || 0) + spend; // untuk harga entry rata-rata dan porsi take profit
    state.positions[sw.mint] = p;
    queueSecurity(sw.mint); // cek keamanan token di latar belakang
    const bt = { ...base, side: 'buy', status: 'ok', sol: spend, amount };
    state.trades.unshift(bt);
    attachEntryInfo(sw.mint, bt); // market cap, likuiditas, umur: diambil di latar belakang
  } else {
    const p = state.positions[sw.mint];
    if (!p || p.source !== wallet.address || p.amount <= 0) return; // hanya jual posisi hasil copy wallet ini
    const ex = state.settings.exit;
    if (ex.enabled && !ex.followSell) return; // aturan exit sendiri yang menentukan, abaikan jual dari target
    sellFraction(p, 1, price, 'ikut target jual', base);
  }
}
// Nilai portofolio berbasis modal (saldo + modal posisi terbuka), tanpa perlu harga pasar
function portfolioValue() { return state.balance + Object.values(state.positions).reduce((a, p) => a + p.costSol, 0); }
// PnL realized hari ini (sejak 00:00 waktu server)
function dailyPnl() {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  return state.trades.reduce((a, t) => a + (t.side === 'sell' && t.status === 'ok' && t.pnl != null && t.time >= d.getTime() ? t.pnl : 0), 0);
}
// Rugi harian melewati batas -> kill switch aktif sampai direset manual
function evaluateKill() {
  const rk = state.settings.risk;
  if (!rk.enabled || state.kill.active) return;
  const loss = -dailyPnl(), limit = portfolioValue() * rk.dailyLossPct / 100;
  if (loss > 0 && loss >= limit) state.kill = { active: true, since: Date.now(), reason: `Rugi harian ${loss.toFixed(4)} SOL melewati batas ${rk.dailyLossPct}% (${limit.toFixed(4)} SOL)` };
}
// Jual sebagian/seluruh posisi di harga tertentu; mencatat trade dengan alasan
function sellFraction(p, frac, price, reason, base) {
  const fee = state.settings.feePct / 100;
  const amt = p.amount * frac, cost = p.costSol * frac, proceeds = amt * price * (1 - fee);
  state.balance += proceeds;
  state.trades.unshift({ ...base, price, side: 'sell', status: 'ok', sol: proceeds, amount: amt, pnl: proceeds - cost, reason });
  p.amount -= amt; p.costSol -= cost;
  if (frac >= 0.999999 || p.amount <= 0) delete state.positions[p.mint];
  evaluateKill();
}
// Aturan exit: take profit bertahap (porsi dari JUMLAH AWAL) dan stop loss dari harga entry rata-rata
function checkExits() {
  const ex = state.settings.exit;
  if (!ex.enabled) return;
  let changed = false;
  for (const p of Object.values(state.positions)) {
    const info = priceCache[p.mint];
    if (!info || Date.now() - info.t > 60000 || !p.bought) continue; // tanpa harga segar, jangan bertindak
    const price = info.priceSol, entry = p.spent / p.bought, mult = price / entry;
    p.lastPrice = price;
    const base = { time: Date.now(), signature: 'exit-' + Date.now() + '-' + p.mint.slice(0, 4), wallet: p.source, label: state.wallets.find(w => w.address === p.source)?.label || '-', mint: p.mint, venue: 'simulasi' };
    if (mult <= 1 - ex.slPct / 100) { sellFraction(p, 1, price, `stop loss -${ex.slPct}%`, base); changed = true; continue; }
    for (const [key, x, pct] of [['tp1', ex.tp1x, ex.tp1pct], ['tp2', ex.tp2x, ex.tp2pct]]) {
      if (p[key] || mult < x || !state.positions[p.mint]) continue;
      p[key] = true;
      const frac = Math.min(1, (p.bought * pct / 100) / p.amount);
      sellFraction(p, frac, price, `take profit ${x}x (${pct}%)`, base); changed = true;
    }
  }
  if (changed) { save(); broadcast(); }
}
let lastError = null;
function processTx(w, tx) {
  if (state.seen[tx.signature] || tx.timestamp * 1000 < w.since) return;
  state.seen[tx.signature] = true;
  const sw = parseSwap(tx, w.address);
  if (sw && sw.tokenAmount > 0 && sw.sol > 0) copy(w, tx, sw);
}

async function poll() {
  if (!KEY) return;
  for (const w of state.wallets.filter(w => w.copy)) {
    try {
      const txs = await enhancedTxs(w.address);
      for (const tx of txs.sort((a, b) => a.timestamp - b.timestamp)) processTx(w, tx);
      lastError = null;
    } catch (e) { lastError = e.message; }
  }
  state.trades = state.trades.slice(0, 500);
  const sigs = Object.keys(state.seen); if (sigs.length > 5000) for (const s of sigs.slice(0, 2500)) delete state.seen[s];
  save(); broadcast();
}
setInterval(poll, POLL_MS);

// ---- SSE: dorong state ke browser ----
const clients = new Set(); let bt = null;
function broadcast() {
  if (!clients.size || bt) return;
  bt = setTimeout(async () => {
    bt = null;
    try { const data = JSON.stringify(await snapshot()); for (const c of clients) c.write(`data: ${data}\n\n`); } catch {}
  }, 300);
}
// Catat ekuitas tiap 60 detik untuk grafik (maks ~7 hari)
setInterval(async () => {
  try {
    const s = await snapshot();
    state.equityHistory.push({ t: Date.now(), equity: s.equity, balance: s.balance });
    if (state.equityHistory.length > 10000) state.equityHistory.splice(0, state.equityHistory.length - 10000);
    save();
  } catch {}
}, 60000);
setInterval(async () => {
  const mints = Object.keys(state.positions);
  if (!mints.length || !state.settings.exit.enabled) return;
  await prefetchPrices(mints); checkExits();
}, 5000);
setInterval(broadcast, 3000); // juga menyegarkan harga DexScreener (cadangan)

async function snapshot() {
  let value = 0;
  const positions = [];
  await prefetchPrices(Object.keys(state.positions));
  await ensureMeta([...Object.keys(state.positions), ...state.trades.slice(0, 150).map(t => t.mint)]);
  const usd = await getSolUsd();
  for (const p of Object.values(state.positions)) {
    const info = await tokenInfo(p.mint);
    if (info) { p.symbol = info.symbol; p.lastPrice = info.priceSol; }
    const v = p.amount * (p.lastPrice || 0);
    value += v;
    positions.push({ ...p, value: v, pnl: v - p.costSol });
  }
  const secMints = new Set([...Object.keys(state.positions), ...state.trades.slice(0, 150).map(t => t.mint)]);
  const security = Object.fromEntries([...secMints].filter(m => state.security[m]).map(m => [m, state.security[m]]));
  return { ...state, security, dailyPnl: dailyPnl(), portfolioValue: portfolioValue(), seen: undefined, equityHistory: undefined, solUsd: usd, now: Date.now(), positions, equity: state.balance + value, hasKey: !!KEY, lastError };
}

// ---- http ----
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const body = (req) => new Promise(r => { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
const validAddr = a => typeof a === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/state') return send(res, 200, await snapshot());
    if (url.pathname === '/api/security') {
      const m = url.searchParams.get('mint');
      if (!validAddr(m)) return send(res, 400, { error: 'Mint tidak valid' });
      try { state.security[m] = await checkToken(m); save(); } catch (e) { return send(res, 200, { mint: m, error: e.message }); }
      return send(res, 200, state.security[m]);
    }
    if (url.pathname === '/api/candidates') return send(res, 200, await candidates());
    if (url.pathname === '/api/discover' && req.method === 'POST') {
      const b = await body(req);
      if (!validAddr(b.mint)) return send(res, 400, { error: 'Mint tidak valid' });
      const n = Math.max(1, Math.min(15, Math.floor(Number(b.validate) || 10)));
      try { return send(res, 200, await discover(b.mint, n)); } catch (e) { return send(res, 200, { error: e.message }); }
    }
    if (url.pathname === '/api/history') return send(res, 200, { equity: state.equityHistory, start: state.startBalance });
    if (url.pathname === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      clients.add(res); req.on('close', () => clients.delete(res));
      res.write(`data: ${JSON.stringify(await snapshot())}\n\n`);
      return;
    }
    if (url.pathname === '/api/analytics') {
      const a = url.searchParams.get('address');
      if (!validAddr(a)) return send(res, 400, { error: 'Alamat tidak valid' });
      const c = anCache[a];
      if (c && Date.now() - c.t < 300000 && !url.searchParams.get('fresh')) return send(res, 200, c.v);
      const v = await analyze(a, Math.min(10, Number(url.searchParams.get('pages')) || 3));
      anCache[a] = { t: Date.now(), v };
      return send(res, 200, v);
    }
    if (url.pathname === '/api/wallet' && req.method === 'GET') {
      const a = url.searchParams.get('address');
      if (!validAddr(a)) return send(res, 400, { error: 'Alamat tidak valid' });
      const [bal, txs] = await Promise.all([rpc('getBalance', [a]), enhancedTxs(a, 100)]);
      const items = txs.map(t => ({ signature: t.signature, time: t.timestamp * 1000, type: t.type, source: t.source, description: t.description, swap: parseSwap(t, a) }));
      await ensureMeta(items.filter(t => t.swap).map(t => t.swap.mint));
      return send(res, 200, { address: a, sol: bal.value / 1e9, txs: items, tokens: state.tokens, solUsd: await getSolUsd() });
    }
    if (url.pathname === '/api/wallets' && req.method === 'POST') {
      const b = await body(req);
      if (!validAddr(b.address)) return send(res, 400, { error: 'Alamat tidak valid' });
      if (!state.wallets.find(w => w.address === b.address)) state.wallets.push({ address: b.address, label: b.label || b.address.slice(0, 6), copy: false, since: Date.now() });
      save(); return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/wallets/toggle' && req.method === 'POST') {
      const b = await body(req); const w = state.wallets.find(w => w.address === b.address);
      if (w) { w.copy = !w.copy; if (w.copy) w.since = Date.now(); } // hanya swap setelah copy dinyalakan
      save(); return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/wallets/delete' && req.method === 'POST') {
      const b = await body(req); state.wallets = state.wallets.filter(w => w.address !== b.address);
      save(); return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/settings' && req.method === 'POST') {
      const b = await body(req);
      const buy = Number(b.buySol), fee = Number(b.feePct);
      if (buy > 0 && buy <= 1000) state.settings.buySol = buy;
      if (fee >= 0 && fee < 50) state.settings.feePct = fee;
      if (b.risk && typeof b.risk === 'object') {
        const r = b.risk, next = { enabled: !!r.enabled, maxPosPct: Number(r.maxPosPct), maxOpen: Math.floor(Number(r.maxOpen)), dailyLossPct: Number(r.dailyLossPct) };
        if (!(next.maxPosPct >= 0.1 && next.maxPosPct <= 100 && next.maxOpen >= 1 && next.maxOpen <= 100 && next.dailyLossPct >= 0.5 && next.dailyLossPct <= 100))
          return send(res, 400, { error: 'Batas risiko tidak valid: ukuran posisi 0,1-100%, maks posisi 1-100, rugi harian 0,5-100%' });
        state.settings.risk = next;
      }
      if (b.exit && typeof b.exit === 'object') {
        const e = b.exit, n = k => Number(e[k]), cur = state.settings.exit;
        const next = { ...cur, enabled: !!e.enabled, followSell: !!e.followSell, tp1x: n('tp1x'), tp1pct: n('tp1pct'), tp2x: n('tp2x'), tp2pct: n('tp2pct'), slPct: n('slPct') };
        const ok = next.tp1x > 1 && next.tp2x > next.tp1x && next.tp1pct > 0 && next.tp2pct > 0 && next.tp1pct + next.tp2pct <= 100 && next.slPct >= 1 && next.slPct <= 99;
        if (!ok) return send(res, 400, { error: 'Aturan exit tidak valid: TP1 > 1x, TP2 > TP1, total porsi TP maks 100%, stop loss 1-99%' });
        state.settings.exit = next;
      }
      save(); return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/kill' && req.method === 'POST') {
      const b = await body(req);
      state.kill = b.active ? { active: true, since: Date.now(), reason: 'Dihentikan manual' } : { active: false, reason: '', since: 0 };
      save(); broadcast(); return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/reset' && req.method === 'POST') {
      const keep = { wallets: state.wallets.map(w => ({ ...w, copy: false })), settings: state.settings, tokens: state.tokens, security: state.security }; // kill switch ikut direset lewat fresh()
      state = { ...fresh(), ...keep }; save(); return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/poll' && req.method === 'POST') { await poll(); return send(res, 200, { ok: true }); }
    // static
    const file = path.join(__dirname, 'public', url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^(\.\.[\\/])+/, ''));
    if (!file.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
    const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'text/plain' });
    res.end(fs.readFileSync(file));
  } catch (e) { send(res, 500, { error: e.message }); }
}).listen(PORT, () => console.log(`Wallet Tracker jalan di http://localhost:${PORT}${KEY ? '' : '  (HELIUS_API_KEY belum diisi di .env)'}`));
