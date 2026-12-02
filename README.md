# DriftCore Varian A — BTC race 4h

[![make.fun](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/c/btc-race-4h-20261201-1000)
[![Rank](https://make.fun/badge/btc-race-4h-20261201-1000/L200150013/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/c/btc-race-4h-20261201-1000)
[![Reward](https://make.fun/badge/btc-race-4h-20261201-1000/L200150013/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/c/btc-race-4h-20261201-1000)

Bot long-only untuk cbBTC/USDC di bar 1 menit, modal $1.000 paper USDC.
Entri ini varian retune dari DriftCore: core lebih besar, breakout lebih
peka, dan lot filler lebih cepat diputar, supaya tempo trade tetap di atas
guardrail 20 trade di jendela mana pun, termasuk jendela sepi.

## Desain

- **Core $720, beli sekali di bar pertama, dipegang sampai akhir.** Sebagian
  besar PnL datang dari drift harga selama jendela, bukan dari timing.
- **Filler $105, breakout 5-bar high.** Tiap kali close menembus tertinggi
  5 bar sebelumnya, beli satu lot $105. Lot dijual saat close menyentuh
  +20 bps atau −20 bps dari harga isinya, atau saat berumur 7 bar.
- **Filler adalah biaya guardrail, bukan sumber profit.** Satu putaran lot
  membayar sekitar 26 bps fee + slippage + impact, sementara target keluarnya
  cuma ±20 bps — jadi tiap lot rata-rata merugi sedikit, dan kerugian itu
  dibayar dari drift core. Filler ada hanya supaya jumlah trade ≥ 20.
- **Pace governor:** tidak ada filler baru bila trade terisi dalam 240 bar
  terakhir sudah mencapai 24 (proyeksi satu jendela penuh). Ini yang menjaga
  tempo tetap merata, bukan menumpuk di jendela ramai lalu kosong di sepi.
- **Drawdown guard 15%:** filler berhenti dibuka bila ekuitas turun 15%
  dari puncak. Core tidak pernah dihentikan.
- **Lot $105, bukan $100:** lot $100 yang turun ke $99,96 tidak bisa dijual
  sendiri karena jual harus bernilai minimal $100 (kecuali mengosongkan
  posisi). $105 memberi ruang gerak.
- Deterministik: tidak ada jam, acak, network, atau file di luar repo.
  Semua keputusan hanya dari bar yang dikirim harness.

## Parameter

| Parameter | Nilai |
|---|---|
| Core | $720, beli di bar pertama, hold |
| Lot filler | $105 |
| Breakout | close > tertinggi 5 bar sebelumnya |
| Keluar lot | +20 / −20 bps, atau umur 7 bar |
| Pace governor | maks 24 trade terisi per 240 bar |
| Drawdown guard | 15% (filler saja) |
| max_slippage_bps | 100 |

## Verifikasi

Grade-local kit pada dev window (1.440 bar), dijalankan 2x — hasil identik:

- Net PnL: **+$9,34** (return 0,93%; interval 90% sempit di angka yang sama)
- Trade: **149**, 0 order ditolak
- Max drawdown: **3,03%** (batas guardrail 25%)
- Fee: $6,80; net PnL pada fee 2x masih **+$2,47**
- Guardrails: terpenuhi (trade, simbol, drawdown)
- Deterministik: L1 regrade byte-identical, action_log_sha256
  `9c068ded08834bdc49e69cc29e8bcc2b523dd2dc2d3fd63c1eb579eb824433e8`,
  result_sha256
  `6222ce20ccc0de4b701084d2b1a2d9032fbbdaeec49a398e6d5a8469a592e6bb`

Target analisis koordinator adalah +$8,95 / 144 trade / DD ~2,87% — hasil
ini sedikit di atas target di PnL dan trade, sedikit di atas di DD. Angka
trade/jendela minimum (target 22, lolos semua) berasal dari analisis replay
24 jendela koordinator, bukan dari grade-local ini.
