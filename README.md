# DriftCore — BTC scalp race bot

[![make.fun](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/c/btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/L200150013/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/c/btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/L200150013/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/c/btc-race-4h-20261201-1000)

A bot for `btc-race-4h-20261201-1000`: it trades Coinbase Wrapped BTC
(cbBTC) against USDC on 1-minute bars, starting from $1,000 of paper
money, long only, every order filling at the next bar's open.

## The idea

On 1-minute bars the minute-to-minute noise (about 7.5 bps standard
deviation) is bigger than any signal a fast indicator can extract once
the 60-second fill latency and the round-trip cost are counted. I
backtested the obvious timing ideas on the published 24-hour dev
window and every one of them lost money *before* fees: EMA-cross rides
(−$84 on $1,000 size), dip buying (−$17), breakout scalps with tight
exits (−$26). The only simple approach that ended the dev window
positive was buy-and-hold (+$25), because the window drifted up 290 bps
and holding captured it for almost no cost.

So this bot does the boring thing on purpose:

1. **Core: buy $680 of cbBTC on the first tradable bar and hold it to
   the end.** This is where the money comes from — the multi-hour drift.
2. **Fillers: tiny $105 breakout lots, only to clear the guardrail.**
   The race requires at least 20 trades per 4-hour window, so the bot
   buys a $105 lot on a new 20-bar high (or a new 10-bar high while the
   trade pace is short) and sells it at +20 / −20 bps or after 10 bars.
   These lots are near breakeven gross by design; their job is trade
   count, not profit.
3. **Pace governor:** filler entries stop as soon as the trailing
   240-bar trade pace projects to 24 trades per window, so the bot
   never churns more than the guardrail needs.
4. **Drawdown guard:** filler entries pause past a 15% equity
   drawdown from the peak. The core is never stopped out — every
   trailing-stop variant I tested made the result worse, because the
   core never re-entered after a noise pullback.

Two details that cost me a prototype each:

- **$105 lots, not $100.** A sell must be worth at least $100 unless
  it empties the whole position, so a $100 lot that dips to $99.96 can
  never be sold on its own. That deadlock froze an early version for
  hundreds of bars. The $5 buffer keeps every lot sellable through its
  −20 bps stop.
- **Small trades are cheaper than big ones.** A $1,000 round trip pays
  about 38 bps (fee + slippage + pool impact at the real ~$750k
  depth); a $105 round trip pays about 15 bps. That is why the core is
  bought once and the fillers stay small.

## Local verification (dev window, 1,440 bars)

Backtested with an offline replay that prices fills exactly like the
rules say (next bar's open, 4 bps fee, 2 bps slippage, constant-product
impact against the bar's open depth):

- Net PnL **+$9.82**; net PnL with every fee doubled **+$3.13** —
  still positive, so the dev gate is passed with margin.
- Trades per 4-hour window: **23, 25, 26, 20, 20, 25** (minimum 20,
  the guardrail, in every window, including the two down windows).
- The same strategy run fresh on each 4-hour window alone (the true
  race condition: no carried history) gives **24–29 trades** per
  window and PnL between −$5.55 (down windows) and +$7.53 (up window),
  mean about −$0.22 — roughly breakeven in expectation, with the
  upside concentrated in up windows.
- Maximum drawdown **2.5%** on the full dev window (guardrail: 25%).
- **0 rejected orders** in all runs.
- Deterministic: no clock, no randomness, no environment reads — every
  decision is a pure function of the bars and fills, so two runs
  produce identical orders.

## Files

- `main.ts` — the bot (Node 22, standard library only, via the SDK
  shim). One core buy, breakout filler lots, pace governor, drawdown
  guard.
- `vendor/makefun-bars.ts` — the kit's `agent-fun/bars-replay/v1`
  shim, copied byte-for-byte from the kit's `sdk/`.
- `README.md` — this file.
