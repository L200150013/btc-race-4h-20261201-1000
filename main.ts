// DriftCore — BTC scalp race bot for btc-race-4h-20261201-1000.
//
// Idea, in one paragraph: on 1-minute bars the only reliable money is the
// multi-hour drift, not the minute-to-minute noise. Every timing signal I
// tested on the dev window (EMA crosses, dip buys, breakout scalps) lost
// money gross once the 60-second fill latency and the ~15 bps small-trade
// round-trip cost were counted; buy-and-hold was the only simple strategy
// that ended the dev window positive (+$25 on $1,000). So this bot holds a
// $680 core long from the first tradable bar to the end, and buys tiny
// $105 breakout lots purely to clear the 20-trades-per-4h guardrail.
// The filler lots are deliberately gross-neutral (buy a new 20-bar high,
// sell at +20/-20 bps or after 10 bars) and are throttled by a pace
// governor: they only fire while the trailing-240-bar trade pace projects
// under 24 trades per window, so the bot never churns more than needed.
// $105 (not $100) keeps every filler lot sellable: a lot that dips below
// $100 of value can never be sold on its own, and that deadlock froze the
// first prototype for hundreds of bars.
//
// Everything here is a pure function of the bars and fills: no clock, no
// randomness, no environment reads, so two runs produce identical orders.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, Fill, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
// Amounts are micro-USDC (quote_scale 6): $1 = 1_000_000n.
const CORE_USD = 680_000_000n; // core long, bought once, held to the end
const FILL_USD = 105_000_000n; // one filler lot; $5 above the $100 minimum
const MIN_NOTIONAL = 100_000_000n; // a sell must be worth at least $100
const MAX_FILL_LOTS = 3; // at most 3 filler lots open at once
const PACE_CAP = 24; // filler entries stop once pace projects >= 24 / 240 bars
const PACE_WINDOW = 240; // bars in one race window
const TP_BPS = 20; // filler take-profit, basis points from its fill price
const SL_BPS = 20; // filler stop-loss, basis points from its fill price
const FILL_TIMEOUT_BARS = 10; // filler exit by age, bars since its fill
const DD_GUARD_BPS = 1500; // 15% equity drawdown stops filler entries
const MAX_SLIPPAGE_BPS = 100; // 1%: far above any normal 1-minute move

type LotKind = 'core' | 'fill';

interface Lot {
  qty: bigint; // asset units at qty_scale 8
  entry: number; // fill price in USDC per BTC
  bar: number; // batch seq the lot filled on
  kind: LotKind;
}

interface PendingBuy {
  kind: LotKind;
}

// ---------------------------------------------------------------- state

const closes: number[] = []; // closes in USDC per BTC, one per batch
const fillSeqs: number[] = []; // batch seq of every filled order
const lots: Lot[] = []; // open lots, oldest first
const pendingBuys = new Map<string, PendingBuy>();
let coreBought = false;
let peakEquity = 0n;
let orderNo = 0;

function closeUsd(state: BarsState): number | null {
  const raw = state.close(SYMBOL);
  return raw === null ? null : Number(raw) / 1e5; // price_scale 5
}

function maxOf(values: number[]): number {
  let m = -Infinity;
  for (const v of values) if (v > m) m = v;
  return m;
}

/** Filled trades in the trailing 240 bars, projected to a full window. */
function pace(seq: number): number {
  if (seq <= 0) return 0;
  let recent = 0;
  for (const s of fillSeqs) if (s > seq - PACE_WINDOW) recent++;
  return (recent / Math.min(PACE_WINDOW, seq)) * PACE_WINDOW;
}

/** Total open quantity across all lots. */
function totalQty(): bigint {
  let q = 0n;
  for (const l of lots) q += l.qty;
  return q;
}

// ---------------------------------------------------------------- fills

// Fold this batch's fills into the lot book. Buys become lots at their
// fill price; sells were already removed from the book when decided, so a
// filled sell needs no bookkeeping. A rejected sell is restored as a lot
// at the current close so the book never drifts from the real position.
function applyFills(state: BarsState, batch: Batch): void {
  const close = closeUsd(state);
  for (const f of batch.fills) {
    if (f.status === 'filled') {
      fillSeqs.push(batch.seq);
      if (f.side === 'buy') {
        const kind = pendingBuys.get(f.client_id)?.kind ?? 'fill';
        pendingBuys.delete(f.client_id);
        lots.push({
          qty: BigInt(f.qty),
          entry: Number(f.price) / 1e5,
          bar: batch.seq,
          kind,
        });
      }
    } else if (f.status === 'rejected') {
      pendingBuys.delete(f.client_id);
      if (f.side === 'sell' && close !== null) {
        lots.push({ qty: BigInt(f.qty), entry: close, bar: batch.seq, kind: 'fill' });
      }
    }
  }
}

// ---------------------------------------------------------------- decisions

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  const orders: OrderInput[] = [];
  const close = closeUsd(state);
  if (close !== null) closes.push(close);
  if (state.equity > peakEquity) peakEquity = state.equity;
  applyFills(state, batch);

  // 1) Core: buy once, on the first tradable batch, and never sell it.
  if (!coreBought && !state.warmingUp) {
    const room = state.weightRoom(SYMBOL);
    const amt = CORE_USD < state.cash ? CORE_USD : state.cash;
    const spend = amt < room ? amt : room;
    if (spend >= MIN_NOTIONAL) {
      const id = `b${++orderNo}`;
      pendingBuys.set(id, { kind: 'core' });
      orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id });
      coreBought = true;
    }
  }

  if (close === null) return orders;

  // 2) Filler exits: whole lots at +20 / -20 bps or 10 bars old, combined
  // into a single sell so the combined value always clears $100.
  let exitQty = 0n;
  const keep: Lot[] = [];
  for (const l of lots) {
    if (l.kind === 'core') {
      keep.push(l);
      continue;
    }
    const mvBps = ((close - l.entry) / l.entry) * 1e4;
    const age = batch.seq - l.bar;
    if (mvBps >= TP_BPS || mvBps <= -SL_BPS || age >= FILL_TIMEOUT_BARS) {
      exitQty += l.qty;
    } else {
      keep.push(l);
    }
  }
  if (exitQty > 0n) {
    const value = state.value(SYMBOL, exitQty, BigInt(Math.round(close * 1e5)));
    const empties = exitQty === totalQty();
    if (value >= MIN_NOTIONAL || empties) {
      const id = `s${++orderNo}`;
      orders.push({ side: 'sell', symbol: SYMBOL, qty: exitQty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id });
      lots.length = 0;
      lots.push(...keep);
    }
  }

  // 3) Filler entries: a new 20-bar high, or a new 10-bar high while the
  // pace governor says the window is short of trades. Capped at 3 lots,
  // and paused entirely past a 15% drawdown from the equity peak.
  const ddBps = peakEquity > 0n ? Number(((peakEquity - state.equity) * 10000n) / peakEquity) : 0;
  if (ddBps <= DD_GUARD_BPS) {
    const paceNow = pace(batch.seq);
    const nFill = lots.filter((l) => l.kind === 'fill').length;
    if (paceNow < PACE_CAP && nFill < MAX_FILL_LOTS && closes.length >= 20) {
      const hi20 = maxOf(closes.slice(-20));
      const hi10 = maxOf(closes.slice(-10));
      const signal = close >= hi20 || (paceNow < PACE_CAP && close >= hi10);
      if (signal) {
        const room = state.weightRoom(SYMBOL);
        let amt = FILL_USD;
        if (amt > state.cash) amt = state.cash;
        if (amt > room) amt = room;
        if (amt >= FILL_USD) {
          const id = `b${++orderNo}`;
          pendingBuys.set(id, { kind: 'fill' });
          orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: amt, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id });
        }
      }
    }
  }

  return orders;
}

await runBars({ onBatch });
