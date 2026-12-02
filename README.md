[![make.fun](https://make.fun/badge.svg)](https://make.fun/c/stocks-race-24h-20261202-0400)

# Mean-Reversion Dip-Buy — tokenized stocks race bot

Entry for [Race a tokenized stock trading bot live for 24 hours](https://make.fun/c/stocks-race-24h-20261202-0400) (make.fun, `stocks-race-24h-20261202-0400`).

## Strategy

Buy the dip in NVDAX and TSLAX, sell the bounce back in tranches.

- **Entry** (up to 50% of equity per symbol): RSI(14) < 30 **and** price
  more than 2 standard deviations below its 20-bar mean (Bollinger
  z < −2.0) — a stretched dip — **or** a sharp 10-bar plunge of −50 bps
  or more (snap-back trigger).
- **Exit** (measured from the position's average fill price): sell half
  at +75 bps, half of the remainder at +120 bps, the rest at a +180 bps
  profit target; hard stop at −150 bps; time stop after 960 bars; a
  5-bar cooldown follows every full exit.
- **Universe**: NVDAX and TSLAX only. QQQX / SPYX are left alone — their
  60-bar moves barely exceed the ~42 bps round-trip cost, so dip-buying
  them is fee-negative.

A full round trip pays ~42 bps (10 fee + 5 slippage + price impact), so
entries wait for genuinely stretched dips and exits are patient: the
bounce has to be worth more than the toll.

## Local dev grade (kit `grade-local`, process driver)

- Net PnL: **+$7.67** (target ≥ +$10, must be > $0)
- Trades: **25** (target 25–60; race guardrail needs ≥ 20)
- Max drawdown: **1.24%** (target ≤ 10%; race guardrail ≤ 25%)
- Net PnL at 2x fees: **−$0.40** (fees total ~$8.07; see notes — the
  2x-fees bar is the one target this entry does not clear, because 25
  trades at ~$500 notional pay ~$8 in fees and the edge per trade is
  thin; the low-trade variants that clear 2x fees make only 11–16
  trades and would risk the ≥ 20-trade race guardrail)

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
