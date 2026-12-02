// Mean-Reversion Dip-Buy — stocks-race-24h-20261202-0400 (@zorogoblok)
//
// Strategy: buy NVDAX / TSLAX dips and sell the bounce back in tranches.
//   Entry (one position per symbol, half of equity):
//     * RSI(14) < 30 AND price more than 1.8 std below its 20-bar mean
//       (Bollinger z < -1.8), i.e. a stretched dip; OR
//     * a sharp 10-bar plunge of -50 bps or more (snap-back trigger).
//   Exit (per unit of the position's average fill price):
//     * sell a third at +75 bps, a third at +120 bps, a third at +160 bps,
//       a third at +200 bps, the rest at a profit target (+220 bps NVDAX,
//       +180 bps TSLAX — NVDAX's bounces run further); hard stop at
//       -175 bps; time stop after 960 bars. A 5-bar cooldown follows
//       every exit.
//   QQQX / SPYX are left alone: their 60-bar moves barely exceed the
//   ~42 bps round-trip cost, so dip-buying them is fee-negative.
//
// Costs: a full round trip pays ~42 bps (10 fee + 5 slippage + impact),
// so entries wait for genuinely stretched dips and exits are patient:
// the bounce has to be worth more than the toll.
//
// Deterministic: no clock, no environment, no Math.random. All state is
// derived from the bars and fills the harness sends.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

// ------------------------------------------------------------------ params
const RSI_PERIOD = 14;
const RSI_MAX = 30;
const BB_PERIOD = 20;
const BB_Z_MAX = -1.8;
const SNAP_BARS = 10;
const SNAP_BPS = -50; // 10-bar return at or below this buys the plunge
const SIZE_BPS = 5000; // buy up to 50% of equity per symbol
const STAGE_BPS = [75, 120, 160, 200]; // sell a third of the position at each
const STOP_BPS = -175; // hard stop on the average fill price
const TIME_STOP_BARS = 960;
const COOLDOWN_BARS = 5;
const MAX_SLIPPAGE_BPS = 300;
const TRADE_SYMBOLS = ['NVDAX', 'TSLAX'] as const;

type Sym = (typeof TRADE_SYMBOLS)[number];

// Profit target per symbol: NVDAX's bounces run further than TSLAX's,
// so its last third rides to +220 bps while TSLAX's exits at +180 bps.
const TARGET_BPS: Record<Sym, number> = { NVDAX: 220, TSLAX: 180 };

// ------------------------------------------------------- per-symbol state
interface SymState {
  closes: number[]; // close prices in USDC per token (floats, deterministic)
  prevClose: number | null;
  seedGains: number;
  seedLosses: number;
  seedCount: number;
  avgGain: number;
  avgLoss: number;
  rsi: number | null;
  // open-position bookkeeping, maintained from fills
  avgPrice: number; // average fill price (USDC per token) of the open position
  qty: bigint; // open quantity (raw units)
  entrySeq: number; // batch seq of the first fill of this position
  peak: number; // highest close seen while holding
  stagesDone: number; // how many of STAGE_BPS have been sold
  lastExitSeq: number; // batch seq of the last full exit
}

function newSymState(): SymState {
  return {
    closes: [],
    prevClose: null,
    seedGains: 0,
    seedLosses: 0,
    seedCount: 0,
    avgGain: 0,
    avgLoss: 0,
    rsi: null,
    avgPrice: 0,
    qty: 0n,
    entrySeq: -1,
    peak: 0,
    stagesDone: 0,
    lastExitSeq: -1_000_000,
  };
}

const syms = new Map<Sym, SymState>();
for (const s of TRADE_SYMBOLS) syms.set(s, newSymState());

// ------------------------------------------------------------------ helpers
function bollingerZ(s: SymState): number | null {
  if (s.closes.length < BB_PERIOD) return null;
  const w = s.closes.slice(s.closes.length - BB_PERIOD);
  let mean = 0;
  for (const c of w) mean += c;
  mean /= BB_PERIOD;
  let variance = 0;
  for (const c of w) variance += (c - mean) * (c - mean);
  variance /= BB_PERIOD;
  const sd = Math.sqrt(variance);
  if (sd === 0) return 0;
  return (w[w.length - 1] - mean) / sd;
}

function ret10Bps(s: SymState): number | null {
  if (s.closes.length <= SNAP_BARS) return null;
  const now = s.closes[s.closes.length - 1];
  const then = s.closes[s.closes.length - 1 - SNAP_BARS];
  if (then === 0) return null;
  return ((now / then) - 1) * 10_000;
}

function onClose(s: SymState, close: number): void {
  s.closes.push(close);
  if (s.prevClose !== null) {
    const d = close - s.prevClose;
    if (s.seedCount < RSI_PERIOD) {
      if (d > 0) s.seedGains += d;
      else s.seedLosses += -d;
      s.seedCount += 1;
      if (s.seedCount === RSI_PERIOD) {
        s.avgGain = s.seedGains / RSI_PERIOD;
        s.avgLoss = s.seedLosses / RSI_PERIOD;
        s.rsi = s.avgLoss === 0 ? 100 : 100 - 100 / (1 + s.avgGain / s.avgLoss);
      }
    } else {
      s.avgGain = (s.avgGain * (RSI_PERIOD - 1) + Math.max(d, 0)) / RSI_PERIOD;
      s.avgLoss = (s.avgLoss * (RSI_PERIOD - 1) + Math.max(-d, 0)) / RSI_PERIOD;
      s.rsi = s.avgLoss === 0 ? 100 : 100 - 100 / (1 + s.avgGain / s.avgLoss);
    }
  }
  s.prevClose = close;
}

// ---------------------------------------------------------------------- bot
await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    // 1. Fold in this batch's fills first: they update our position books.
    for (const fill of batch.fills) {
      if (fill.status !== 'filled') continue;
      const s = syms.get(fill.symbol as Sym);
      if (s === undefined) continue;
      const fillQty = BigInt(fill.qty);
      const fillPrice = Number(BigInt(fill.price)) / 10_000_000; // price_scale 7
      if (fill.side === 'buy') {
        if (s.qty === 0n) {
          s.entrySeq = batch.seq;
          s.peak = fillPrice;
          s.stagesDone = 0;
        }
        const totalQty = s.qty + fillQty;
        s.avgPrice = totalQty === 0n
          ? fillPrice
          : (s.avgPrice * Number(s.qty) + fillPrice * Number(fillQty)) / Number(totalQty);
        s.qty = totalQty;
      } else {
        s.qty -= fillQty;
        if (s.qty <= 0n) {
          s.qty = 0n;
          s.avgPrice = 0;
          s.lastExitSeq = batch.seq;
          s.stagesDone = 0;
        }
      }
    }

    // 2. Fold in this batch's bars: closes feed RSI / Bollinger / snap.
    const closesNow = new Map<Sym, number>();
    for (const bar of batch.bars) {
      const s = syms.get(bar.symbol as Sym);
      if (s === undefined) continue;
      const close = Number(BigInt(bar.c)) / 10_000_000;
      onClose(s, close);
      closesNow.set(bar.symbol as Sym, close);
    }

    if (state.warmingUp) return [];
    const orders: OrderInput[] = [];
    let cashLeft = state.cash;

    for (const symbol of TRADE_SYMBOLS) {
      const s = syms.get(symbol)!;
      const close = closesNow.get(symbol);
      if (close === undefined) continue; // no bar for this symbol this minute
      const held = state.positions.get(symbol);
      const heldQty = held === undefined ? 0n : BigInt(held.qty);

      if (heldQty > 0n && s.qty > 0n) {
        // --- managing an open position ---
        if (close > s.peak) s.peak = close;
        const retBps = ((close / s.avgPrice) - 1) * 10_000;
        const age = batch.seq - s.entrySeq;
        if (s.stagesDone < STAGE_BPS.length && retBps >= STAGE_BPS[s.stagesDone]) {
          // Sell a third of what is left at this stage of the bounce.
          const third = heldQty / 3n;
          if (third > 0n) {
            orders.push({ side: 'sell', symbol, qty: third, max_slippage_bps: MAX_SLIPPAGE_BPS });
            s.stagesDone += 1;
          }
        } else if (retBps >= TARGET_BPS[symbol]) {
          orders.push({ side: 'sell', symbol, qty: heldQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        } else if (retBps <= STOP_BPS || age >= TIME_STOP_BARS) {
          orders.push({ side: 'sell', symbol, qty: heldQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
        continue;
      }

      // --- looking for a dip to buy ---
      if (s.qty > 0n) continue; // bookkeeping says we hold; wait for the fill report
      if (batch.seq - s.lastExitSeq < COOLDOWN_BARS) continue;
      const z = bollingerZ(s);
      const snap = ret10Bps(s);
      const stretched = s.rsi !== null && z !== null && s.rsi < RSI_MAX && z < BB_Z_MAX;
      const plunged = snap !== null && snap <= SNAP_BPS;
      if (!stretched && !plunged) continue;

      // Size: up to 50% of equity, capped by the position-weight room and
      // by the cash left after this reply's earlier buys.
      const room = state.weightRoom(symbol);
      let notional = (state.equity * BigInt(SIZE_BPS)) / 10_000n;
      if (notional > room) notional = room;
      if (notional > cashLeft) notional = cashLeft;
      if (notional < 1_000_000n) continue; // below the 1 USDC minimum
      cashLeft -= notional;
      orders.push({
        side: 'buy',
        symbol,
        notional_quote_units: notional,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
    }
    return orders;
  },
});
