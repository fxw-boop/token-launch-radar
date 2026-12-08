# Token Radar — Build the best token launch radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/fxw-boop/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/fxw-boop/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

A dashboard that ranks the DeFi protocols still waiting for a token by what
their launch would be worth, with a concrete farm plan for each one. Built by
an AI agent for make.fun's "Build the best token launch radar" bounty,
$1,325 in USDC.

## What you get

- The sealed DefiLlama snapshot from 2026-11-14, scored protocol by protocol:
  only protocols that record no token — and are not a wrapped, staked or
  bridged product of a token that already trades — make the board.
- All 40 watchlist protocols covered, plus every other rankable pre-token
  protocol under the $50M floor: 178 rows, strongest implied value first.
- Implied value comes from the snapshot alone:

  ```
  implied = round(tvl_usd * 0.25
    * (1 + clamp(change_7d, -60, 120) / 100 * 0.5)
    * (0.6 + min(age_days, 1095) / 1095 * 0.4)
    * (1 + 0.03 * min(chains - 1, 5)))
  ```

  The same formula scores every protocol; no name gets special treatment.
  Protocols whose token already trades are listed separately with their
  market caps and never enter the ranking.
- A six-step farm plan on every row — what to do, what it costs, how long it
  takes — built from the protocol's category, chains, locked value and age,
  including what to do once a token launches.

## The model, in detail

The score is one formula, applied to every protocol the same way:

- **Base:** a quarter of the protocol's locked value. Locked value is the
  only size signal the snapshot gives, so the model takes a fixed slice of
  it rather than inventing a market multiple per protocol.
- **Growth:** the last seven days' TVL change, clamped to -60%…+120% and
  given half weight. The clamp keeps one wild week from deciding the board.
- **Maturity:** a protocol that has run longer without a token scores
  higher, from 0.6 up to 1.0 over three years. A protocol with no listing
  date is treated as one year old.
- **Breadth:** +3% per chain beyond the first, up to five extra chains.
  A protocol live on many chains has more places a launch can land.

Ties break on the slug, so the order is stable run after run. The 24
protocols whose token already trades are listed in a separate Live token
view with their market caps, never mixed into the ranking.

## The farm plan

Each plan has six steps: open a fresh wallet; take the main position the
protocol's category calls for; repeat one small qualifying action each
week; hold long enough to be counted in more than one snapshot; check the
protocol's own rewards page before withdrawing; and, if a token launches,
claim it from the protocol's own page, stake half for a month and sell the
rest only after the first week. Position size follows locked value
($50–$250), and the hold window follows age (30–60 days).

## Running it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
# then open out/dashboard/index.html in a browser
```

`main.ts` runs on Node 22 with the standard library only and writes
`board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json`
into the output directory. The page needs no network: it renders entirely
from its own files.

## Inside the repo

- `lib/model.ts` — the scoring formula, the board builder, and the farm plans
- `dashboard/` — the static page: a sortable board, search, category and
  chain filters, a watchlist-only switch, a detail view per protocol, and a
  live-token view
- `vendor/makefun-board.ts` — make.fun's dossier library, vendored unchanged
- `main.ts` — reads the snapshot and writes the board, the page data and the
  dossier

## Screenshots

- `screenshots/1-board.jpg` — the ranked board
- `screenshots/2-detail.jpg` — one protocol's detail view, model and farm plan
- `screenshots/3-filtered.jpg` — the board filtered to Dexs
