# Solana Wallet Tracker

Pelacak wallet Solana dan **simulasi** copytrade memecoin. Tidak ada transaksi nyata: saldo awal 1 SOL virtual, semua beli/jual hanya dicatat di `data/sim.json`.

Data on-chain dari [Helius](https://www.helius.dev/), harga dan info token dari DexScreener (gratis, tanpa kunci). Server Node tanpa dependency; frontend HTML/CSS/JS biasa dengan Chart.js dari CDN.

## Menjalankan

Butuh Node.js 18 atau lebih baru dan API key Helius.

```bash
cp .env.example .env      # Windows: copy .env.example .env
# isi HELIUS_API_KEY di .env
npm start                 # atau: node server.js
```

Buka http://localhost:3000 (ubah dengan `PORT` di `.env`).

Variabel lingkungan:

| Nama | Fungsi |
|---|---|
| `HELIUS_API_KEY` | Wajib. API key Helius |
| `PORT` | Port server, default 3000 |
| `DATA_FILE` | Opsional. Lokasi file state simulasi, default `data/sim.json` |

## Fitur

- **Dashboard**: saldo, ekuitas, PnL (SOL dan USD), kurva ekuitas, PnL per trade, posisi terbuka, sinyal exit.
- **Wallet & Copytrade**: tambah wallet, nyalakan copytrade per wallet, atur ukuran beli, aturan exit, dan batas risiko.
- **Riwayat**: semua trade simulasi dengan filter (wallet, token, buy/sell, status), pencarian, dan export CSV.
- **Cek Wallet**: saldo dan buy/sell memecoin terakhir wallet mana pun, lengkap dengan venue.
- **Analytics**: win rate, realized PnL, profit factor, lama hold, dan validasi smart money per wallet.
- **Cari Wallet**: ambil early buyer sebuah token, validasi dengan metrik yang sama, lalu tambahkan ke daftar pantauan.

## Cara kerja simulasi

1. Setiap 15 detik server membaca transaksi terbaru wallet yang copytrade-nya aktif (Helius Enhanced Transactions). Hanya swap SOL ↔ satu memecoin yang dihitung. Swap lewat USDC dan swap multi-token dilewati. Venue yang dikenali: Pump.fun, PumpSwap, Bonk.fun (Raydium LaunchLab), Raydium, Orca, Meteora, dan Jupiter.
2. Saat wallet target membeli, simulasi membeli senilai "SOL per copy-buy" pada harga eksekusi target, dikurangi fee dan slippage.
3. **Batas risiko** (bawaan): maks 2% portofolio per posisi, maks 5 posisi terbuka, batas rugi harian 5% memicu **kill switch** (tidak ada posisi baru sampai diaktifkan manual).
4. **Aturan exit** (bawaan): jual 50% di 2x, 30% di 5x, 20% dibiarkan jalan, stop loss −40% dari harga entry rata-rata. Sisa posisi tetap ikut dijual saat wallet target menjual (bisa dimatikan). Pengecekan memakai harga DexScreener tiap 5 detik.
5. **Skor keamanan token** dihitung saat wallet yang dipantau membeli: mint/freeze authority, top 10 holder (di luar pool), dev holding (di atas 5% = red flag), ekstensi Token-2022 berbahaya. LP lock/burn tidak bisa diverifikasi dari sumber gratis dan ditandai "tidak diketahui".
6. **Sinyal exit**: tiap 60 detik untuk posisi terbuka, dicek apakah dev atau holder besar menjual (hanya tampil di dashboard).

## Perkiraan pemakaian kredit Helius

| Aksi | Biaya |
|---|---|
| Polling copytrade | 1 request per wallet aktif tiap 15 detik |
| Skor keamanan token | sekitar 6-8 panggilan RPC, sekali per token (disimpan) |
| Sinyal exit | 1 panggilan RPC per posisi terbuka tiap 60 detik |
| Analytics | 1 request per 100 transaksi per wallet (kedalaman bisa dipilih) |
| Cari Wallet | sekitar `N + 2` request untuk N pembeli yang divalidasi |
| Harga, info token, kandidat | gratis (DexScreener) |

Matikan copytrade di wallet yang tidak dipakai untuk menghemat kredit.

## Batasan

- Harga memakai pair SOL paling likuid di DexScreener, bukan harga eksekusi riil. Slippage dan antrean transaksi tidak disimulasikan selain fee tetap.
- Jumlah holder dan progres bonding curve non-pump.fun tidak tersedia dari sumber gratis.
- Posisi lama yang dibuat sebelum aturan exit ada tidak punya data entry, jadi aturan exit tidak berlaku untuknya.
- Ini alat riset, bukan saran investasi.

## Struktur

```
server.js          server HTTP, polling, simulasi, analytics, API
public/index.html  kerangka halaman
public/style.css   tema gelap
public/app.js      logika UI, grafik, dialog
data/sim.json      state simulasi (diabaikan git)
```

API ringkas: `GET /api/state`, `GET /api/stream` (SSE), `GET /api/wallet`, `GET /api/analytics`, `GET /api/security`, `POST /api/discover`, `POST /api/settings`, `POST /api/kill`, `POST /api/reset`.
