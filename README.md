[![make.fun](https://make.fun/badge.svg)](https://make.fun/c/stocks-race-24h-20261202-0400)

# Mean-Reversion Dip-Buy — tokenized stocks race bot

Entry for [Race a tokenized stock trading bot live for 24 hours](https://make.fun/c/stocks-race-24h-20261202-0400) (make.fun, `stocks-race-24h-20261202-0400`).

## Strategy

Buy the dip in NVDAX and TSLAX, sell the bounce back in tranches.

- **Entry** (up to 50% of equity per symbol): RSI(14) < 30 **and** price
  more than 1.8 standard deviations below its 20-bar mean (Bollinger
  z < −1.8) — a stretched dip — **or** a sharp 10-bar plunge of −50 bps
  or more (snap-back trigger).
- **Exit** (measured from the position's average fill price): sell a
  third at +75 bps, a third at +120 bps, a third at +160 bps, a third
  at +200 bps, the rest at a profit target (+220 bps NVDAX, +180 bps
  TSLAX — NVDAX's bounces run further); hard stop at −175 bps; time
  stop after 960 bars; a 5-bar cooldown follows every exit.
- **Universe**: NVDAX and TSLAX only. QQQX / SPYX are left alone — their
  60-bar moves barely exceed the ~42 bps round-trip cost, so dip-buying
  them is fee-negative.

A full round trip pays ~42 bps (10 fee + 5 slippage + price impact), so
entries wait for genuinely stretched dips and exits are patient: the
bounce has to be worth more than the toll.

## Local dev grade (kit `grade-local`, process driver)

- Net PnL: **+$12.26** (target ≥ +$10, must be > $0)
- Trades: **28** (target 25–60; race guardrail needs ≥ 20)
- Max drawdown: **1.03%** (target ≤ 10%; race guardrail ≤ 25%)
- Net PnL at 2x fees: **+$6.20** (fees $6.06)
- Deterministic: two runs, action logs match byte for byte
  (`l1.reproduced: true`); 0 rejected orders; win rate 83.3%
- Per symbol: NVDAX +$5.86 (20 trades), TSLAX +$6.40 (8 trades)

Tuning note: the family around these parameters is a plateau, not a
knife edge — neighbouring settings (NVDAX target 200–220, three or four
exit stages, Bollinger z −1.8…−2.0, stop −150…−175) all grade
+$8.40…+$12.26 with 25–32 trades and maxDD ≤ 1.6%. The chosen point
sits mid-plateau. QQQX/SPYX variants were tested and dropped: they
dilute PnL without adding useful trades.

## Layout

- `main.ts` — the bot (Node 22, `agent-fun/bars-replay/v1`, erasable TS)
- `vendor/makefun-bars.ts` — the kit SDK shim, vendored byte-for-byte
- `.makefun/owner.json` — claim file for wallet
  `EKWASX9tseqaa15oHVxxYoBKuveubGNBncYiPH7X3oG8`

## Run locally

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process --json
```

Deterministic: no clock, no environment, no randomness. All state is
derived from the bars and fills the harness sends.
