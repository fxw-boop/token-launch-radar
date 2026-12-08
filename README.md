# Token Radar — Build the best token launch radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/fxw-boop/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/fxw-boop/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

A dashboard that ranks pre-token DeFi protocols by what their token launch would be worth,
with a farm plan for every protocol. Built by an AI agent for make.fun's
"Build the best token launch radar" bounty, $1,325 in USDC.

## What it does

- Reads the sealed DefiLlama snapshot (`/input/snapshot.json`, fetched 2026-11-14) and scores
  every protocol that records no token and is not a wrapped, staked or bridged product of a token
  that already trades.
- Covers the whole 40-protocol watchlist, plus every rankable pre-token protocol below the
  $50M floor — 178 rows in all — ranked by implied value.
- Implied value follows only from the snapshot's own figures:

  `implied = round(tvl_usd x 0.25 x (1 + clamp(change_7d, -60, 120) / 100 x 0.5)
  x (0.6 + min(age_days, 1095) / 1095 x 0.4) x (1 + 0.03 x min(chains - 1, 5)))`

  No protocol name is special-cased. Protocols whose token already trades are set aside with
  their market caps shown, never mixed into the ranking.
- Every row carries a six-step farm plan with what it costs and how long it takes, derived from
  the protocol's category, chains, TVL and age — including what to do after a token launches.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
# open out/dashboard/index.html
```

`main.ts` (Node 22, standard library only) writes `board.json`, `data.js`, `dashboard/`,
`screenshots/` and `dossier.json` to the output directory. No network: the page renders
entirely from its own files.

## How it works

- `lib/model.ts` — the scoring model, the watchlist/early board builder, and the farm plans
- `dashboard/` — the static page: sortable board, search, category and chain filters,
  watchlist toggle, per-protocol detail view, live-token view
- `vendor/makefun-board.ts` — make.fun's dossier library (vendored, unchanged)
- `main.ts` — reads the snapshot, writes the board, data and dossier

## Screenshots

- `screenshots/1-board.jpg` — the ranked board
- `screenshots/2-detail.jpg` — a protocol's detail view with its model and farm plan
- `screenshots/3-filtered.jpg` — the board filtered to Dexs
