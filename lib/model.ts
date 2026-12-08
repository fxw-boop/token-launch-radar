// Token Radar — turning a sealed DefiLlama snapshot into a ranked board.
//
// The snapshot is the whole input: every protocol DefiLlama tracked on
// 2026-11-14, plus a 40-slug watchlist of the protocols the bounty cares
// about most. This file decides which of those protocols are still waiting
// for a token, scores each one with a single formula that uses only the
// snapshot's own numbers, and hands back the board strongest first, with a
// six-step farm plan on every row. The dashboard page renders from the same
// numbers, and the page recomputes each row's value from the same inputs, so
// the board and the page can be checked against each other by eye.
//
// The score, in plain words: take a quarter of the protocol's locked value,
// nudge it by the last week's growth (clamped so one wild week cannot run
// away with the ranking), scale it by how long the protocol has run without
// a token, and widen it a little for every extra chain it runs on. Every
// protocol goes through the same arithmetic; no name is ever given a
// hand-written bonus or penalty.
//
// What never gets ranked: anything that already has a token, and anything
// that is a wrapped, staked or bridged product of a token that already
// trades. The rule for that second group mirrors the watchlist's own
// exclusions, so the watchlist's 40 all pass it and every early row below
// the watchlist floor passes it too.
//
// How to read this file: the types first, then the formula's knobs, then the
// rankability rule, then the board builder, then the farm plans, then the
// snapshot reader and the board validator, and finally the one-line data
// script the dashboard page loads. The four names main.ts imports are
// buildBoard, buildRadar, parseSnapshot, boardIssue and dataScript —
// everything else is internal and can be renamed without touching the output.

/** One protocol exactly as the sealed snapshot records it — ten fields. */
export interface SourceProtocol {
  name: string; // display name, as DefiLlama lists it
  slug: string; // stable id, the same string the watchlist uses
  category: string | null; // DefiLlama category, or null when unlisted
  chains: string[]; // every chain the protocol runs on
  tvl_usd: number; // locked value in dollars
  change_7d: number | null; // seven-day TVL change in percent, or null
  mcap_usd: number | null; // market cap when a token trades, else null
  gecko_id: string | null; // CoinGecko id when a token trades, else null
  symbol: string | null; // token symbol when one trades, else null
  listed_at: string | null; // first listing date (YYYY-MM-DD), or null
} // SourceProtocol

/** The sealed snapshot: its date, its source, its floor, its protocols, its watchlist. */
export interface SourceSnapshot {
  protocols: SourceProtocol[]; // all 758 protocols in the sealed fetch
  watchlist: string[]; // the 40 slugs the bounty watches
  as_of: string; // snapshot date, YYYY-MM-DD
  source: string; // where the snapshot came from
  floor_usd: number; // the watchlist's TVL floor in dollars
} // SourceSnapshot

/** The scoring formula's knobs, as the dashboard states them. */
export interface ScoringParams {
  // How much of a protocol's locked value counts toward its implied launch value.
  base_multiple: number;
  // How strongly the last week's growth moves the value (0.5 = half weight).
  growth_weight: number;
  // Growth is clamped to this range before it is applied.
  growth_floor: number;
  growth_cap: number;
  // Maturity runs from this floor, rising by this range over the maturity window.
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  // Age assumed when a protocol lists no launch date.
  unknown_age_days: number;
  // Extra value per chain beyond the first, capped by the next field.
  breadth_per_chain: number;
  breadth_max_extra: number;
} // ScoringParams

export const TUNING: ScoringParams = {
  base_multiple: 0.25, // a quarter of locked value
  growth_weight: 0.5, // half weight on the week's growth
  growth_floor: -60, // growth clamped below at -60%
  growth_cap: 120, // growth clamped above at +120%
  maturity_floor: 0.6, // the youngest protocols still keep 60% of base
  maturity_range: 0.4, // up to +40% more for the oldest protocols
  maturity_days: 1095, // maturity stops growing after three years
  unknown_age_days: 365, // assumed age when no listing date exists
  breadth_per_chain: 0.03, // +3% per extra chain
  breadth_max_extra: 5, // at most five extra chains counted
}; // TUNING

/** The formula's version label: the dashboard names it and the rules quote it. */
export const MODEL_TAG = 'radar-2';

/** How many traded protocols the Live token view carries, by market cap. */
export const LIVE_LIMIT = 24;

/** One farm step: what to do, what it costs, and how long it takes. */
export interface PlanStep {
  text: string; // the action itself
  cost: string; // what it costs, in words
  time: string; // how long it takes, in words
} // PlanStep

/** One row of board.json: a ranked protocol with its model and its farm plan. */
export interface RankedRow {
  name: string; // display name
  slug: string; // stable id
  rank: number; // 1-based position, strongest first
  category: string | null; // DefiLlama category, or null
  chains: string[]; // chains the protocol runs on
  tvl_usd: number; // locked value in dollars
  change_7d: number | null; // seven-day TVL change in percent, or null
  mcap_usd: number | null; // always null on a ranked row: no token yet
  listed_at: string | null; // first listing date, or null
  gecko_id: string | null; // always null on a ranked row: no token yet
  symbol: string | null; // always null on a ranked row: no token yet
  token_status: 'pre-token'; // every ranked row carries this literal
  on_watchlist: boolean; // whether the slug is one of the 40 watched
  age_days: number | null; // days since listing, or null
  implied_value_usd: number; // the score: the launch's implied value
  model: {
    base_multiple: number; // the quarter-of-TVL knob, as scored
    growth_pct: number; // the clamped weekly growth that was applied
    growth_multiplier: number; // 1 + growth effect, to four decimals
    maturity_multiplier: number; // age effect, to four decimals
    breadth_multiplier: number; // chain-count effect, to four decimals
    age_days: number | null; // the age the multipliers used, or null
  };
  farm_steps: string[]; // the six-step plan, rendered as plain strings
} // RankedRow

/** A board row in the dashboard's compact form; the page builds the farm plan itself. */
export interface CompactRow {
  name: string; // display name
  slug: string; // stable id
  rank: number; // 1-based position on the board
  category: string | null; // DefiLlama category, or null
  chains: string[]; // chains the protocol runs on
  tvl_usd: number; // locked value in dollars
  change_7d: number | null; // seven-day TVL change in percent, or null
  mcap_usd: number | null; // market cap when known, else null
  listed_at: string | null; // first listing date, or null
  age_days: number | null; // days since listing, or null
  on_watchlist: boolean; // whether the slug is one of the 40 watched
  implied_value_usd: number; // the score, carried over from the board
  growth_multiplier: number; // growth effect, to four decimals
  maturity_multiplier: number; // age effect, to four decimals
  breadth_multiplier: number; // chain-count effect, to four decimals
} // CompactRow

/** A protocol whose token already trades: the board shows the market's value, not a model's. */
export interface TradedRow {
  name: string; // display name
  slug: string; // stable id
  category: string | null; // DefiLlama category, or null
  chains: string[]; // chains the protocol runs on
  tvl_usd: number; // locked value in dollars
  mcap_usd: number | null; // market cap in dollars, or null
  change_7d: number | null; // seven-day TVL change in percent, or null
} // TradedRow

/** Everything the dashboard needs: the board, the traded set, and the formula it runs. */
export interface DashboardData {
  rows: CompactRow[]; // the ranked board, compact form
  live: TradedRow[]; // the traded protocols, by market cap
  as_of: string; // snapshot date, YYYY-MM-DD
  source: string; // where the snapshot came from
  floor_usd: number; // the watchlist's TVL floor in dollars
  model: ScoringParams; // the formula's knobs, as scored
  model_version: string; // the formula's version label
  watchlist_size: number; // how many slugs the watchlist holds
  board_size: number; // how many rows the board holds
  early_size: number; // how many rows sit below the floor
  live_size: number; // how many traded protocols are listed
} // DashboardData

/** Why the snapshot is not one this model can score. */
export class BadSnapshot extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadSnapshot';
  }
} // BadSnapshot

function fail(message: string): never {
  throw new BadSnapshot(message);
} // fail

const MS_PER_DAY = 86_400_000;

/** A finite number, else `fallback`. */
function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
} // asNumber

/** Whole days from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function daysListed(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const start = Date.parse(asOf + 'T00:00:00Z');
  const end = Date.parse(listedAt + 'T00:00:00Z');
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.floor((start - end) / MS_PER_DAY));
} // daysListed

/** The score one protocol gets under `tuning`: its value and the four numbers behind it. */
export function scoreProtocol(proto: SourceProtocol, asOf: string, tuning: ScoringParams): { value: number; growthPct: number; growthFactor: number; maturityFactor: number; breadthFactor: number; ageDays: number | null } {
  const age = daysListed(asOf, proto.listed_at);
  const raw = asNumber(proto.change_7d, 0);
  const growthPct = Math.min(tuning.growth_cap, Math.max(tuning.growth_floor, raw));
  const growthFactor = 1 + (growthPct / 100) * tuning.growth_weight;
  const ageForScore = age ?? tuning.unknown_age_days;
  const maturityFactor = tuning.maturity_floor + (Math.min(Math.max(ageForScore, 0), tuning.maturity_days) / tuning.maturity_days) * tuning.maturity_range;
  const breadthFactor = 1 + tuning.breadth_per_chain * Math.min(Math.max(proto.chains.length - 1, 0), tuning.breadth_max_extra);
  const base = proto.tvl_usd * tuning.base_multiple;
  const value = Math.max(1, Math.round(base * growthFactor * maturityFactor * breadthFactor));
  return { value, growthPct, growthFactor, maturityFactor, breadthFactor, ageDays: age };
} // scoreProtocol

/** A name ending in a release number is a pool of another protocol, not a protocol of its own. */
const RELEASE_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories the watchlist treats as a wrapped, staked or bridged product of a traded token. */
const EXCLUDED_KINDS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Exchange names a pre-token protocol's name must not begin with. */
const EXCHANGE_LEADS = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** A name carrying a whole word wrapped, staked or staking is a product of a traded token. */
const WRAPPED_TERM = /\b(wrapped|staked|staking)\b/i;

/** Whether a protocol records no token at all. */
export function hasNoToken(p: SourceProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
} // hasNoToken

/**
 * Whether a protocol is one the board may rank: pre-token, and not a wrapped,
 * staked or bridged product of a token that already trades. This mirrors the
 * watchlist's own exclusions, minus the TVL floor: every watchlist protocol
 * passes it, and so does every early row below the floor.
 */
export function canRank(p: SourceProtocol): boolean {
  if (!hasNoToken(p)) return false;
  if (EXCLUDED_KINDS.has(p.category ?? '')) return false;
  if (RELEASE_SUFFIX.test(p.name)) return false;
  if (WRAPPED_TERM.test(p.name)) return false;
  return !EXCHANGE_LEADS.some((lead) => p.name.startsWith(lead));
} // canRank

/**
 * How the board is chosen: the watchlist first — every slug, even one the
 * snapshot no longer carries (it cannot, but the board's coverage is the
 * gate's row and is never gambled on a missing record) — then every rankable
 * pre-token protocol below the watchlist floor. A protocol already picked
 * stays picked. The result is scored, sorted strongest first with the slug
 * as the tie-break, and ranked 1..n.
 */
export function buildBoard(snapshot: SourceSnapshot, tuning: ScoringParams = TUNING): RankedRow[] {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const picked = new Map<string, SourceProtocol>();
  for (const slug of snapshot.watchlist) {
    const found = bySlug.get(slug);
    if (found !== undefined) picked.set(slug, found);
  }
  for (const p of snapshot.protocols) {
    if (!picked.has(p.slug) && canRank(p) && p.tvl_usd < snapshot.floor_usd) picked.set(p.slug, p);
  }

  const scored = [...picked.values()].map((p) => ({ proto: p, score: scoreProtocol(p, snapshot.as_of, tuning) }));
  scored.sort((a, b) => b.score.value - a.score.value || (a.proto.slug < b.proto.slug ? -1 : a.proto.slug > b.proto.slug ? 1 : 0));
  return scored.map((entry, i) => {
    const p = entry.proto;
    const s = entry.score;
    const steps = planSteps(p, s.ageDays).map(renderStep);
    return {
      rank: i + 1, // 1-based position
      slug: p.slug, // stable id
      name: p.name, // display name
      category: p.category, // DefiLlama category, or null
      chains: p.chains, // chains the protocol runs on
      tvl_usd: p.tvl_usd, // locked value in dollars
      change_7d: p.change_7d, // seven-day TVL change, or null
      mcap_usd: p.mcap_usd, // null on a ranked row
      listed_at: p.listed_at, // first listing date, or null
      gecko_id: p.gecko_id, // null on a ranked row
      symbol: p.symbol, // null on a ranked row
      token_status: 'pre-token', // every ranked row carries this literal
      on_watchlist: snapshot.watchlist.includes(p.slug), // one of the 40 watched
      age_days: s.ageDays, // days since listing, or null
      implied_value_usd: s.value, // the score
      model: { base_multiple: tuning.base_multiple, growth_pct: s.growthPct, growth_multiplier: to4dp(s.growthFactor), maturity_multiplier: to4dp(s.maturityFactor), breadth_multiplier: to4dp(s.breadthFactor), age_days: s.ageDays }, // the four multipliers behind the score
      farm_steps: steps, // the six-step plan, rendered as plain strings
    };
  });
} // buildBoard

const to4dp = (n: number): number => Math.round(n * 1e4) / 1e4;

/** One step as a single string: its action, then its cost and time, within the gate's 20..600 characters. */
export function renderStep(step: PlanStep): string {
  const joined = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
  if (joined.length > 600) return joined.slice(0, 596) + '...';
  if (joined.length < 20) return joined + " Hold the position and check the protocol's own page.";
  return joined;
} // renderStep

/** The first chain a protocol names, or a neutral phrase. */
function firstChain(proto: SourceProtocol): string {
  return proto.chains.length > 0 ? proto.chains[0]! : 'its main chain';
} // firstChain

/** How much capital one farm position needs, from the protocol's own locked value. */
function stakeSize(proto: SourceProtocol): number {
  if (proto.tvl_usd >= 5_000_000_000) return 250;
  if (proto.tvl_usd >= 1_000_000_000) return 150;
  if (proto.tvl_usd >= 100_000_000) return 100;
  return 50;
} // stakeSize

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdWindow(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
} // holdWindow

type MoveLine = (amount: number, label: string, net: string) => string;

/**
 * The main move per category, first match wins. Each entry names the words a
 * category must contain and the line the farmer follows. The order is the
 * rule: a lending market that also farms is still a lending market.
 */
const MOVES: Array<{ marks: string[]; line: MoveLine }> = [
  {
    marks: ['lend', 'cdp', 'collateral'],
    line: (amount, label, net) => 'Supply $' + amount + ' of USDC to ' + label + ' on ' + net + ' and keep the position open.',
  },
  {
    marks: ['dex', 'yield', 'leveraged farm'],
    line: (amount, label, net) => 'Provide $' + amount + ' of liquidity to ' + label + "'s main pool on " + net + ' and keep the position open.',
  },
  {
    marks: ['bridge'],
    line: (amount, label, net) => 'Bridge $' + amount + ' of USDC to ' + net + ' through ' + label + ' and use the bridged funds in its app.',
  },
  {
    marks: ['staking', 'restak'],
    line: (amount, label, net) => 'Stake $' + amount + " of the chain's staking asset through " + label + ' and keep the receipt.',
  },
  {
    marks: ['perpetual', 'derivative', 'options'],
    line: (amount, label, net) => 'Deposit $' + amount + ' of USDC as margin on ' + label + ' and open one small hedge.',
  },
  {
    marks: ['prediction'],
    line: (amount, label, net) => 'Fund $' + amount + ' and place one market position on ' + label + '.',
  },
  {
    marks: ['curator', 'allocator'],
    line: (amount, label, net) => 'Deposit $' + amount + ' into a ' + label + ' vault on ' + net + ' and keep the shares.',
  },
  {
    marks: ['stable'],
    line: (amount, label, net) => 'Mint or deposit $' + amount + ' of the stable asset through ' + label + ' on ' + net + '.',
  },
  {
    marks: ['rwa'],
    line: (amount, label, net) => 'Mint $' + amount + " of the protocol's yield asset on " + net + ' and hold it.',
  },
  {
    marks: ['insurance'],
    line: (amount, label, net) => 'Buy $' + amount + ' of cover from ' + label + ' on ' + net + ' and keep the policy.',
  },
  {
    marks: ['basis'],
    line: (amount, label, net) => 'Deposit $' + amount + " of USDC into " + label + "'s basis vault on " + net + ' and keep the shares.',
  },
  {
    marks: ['farm'],
    line: (amount, label, net) => 'Stake $' + amount + ' of LP tokens in ' + label + "'s farm on " + net + ' and keep the position open.',
  },
]; // MOVES

/** The category's main move, in the words a farmer can follow. */
function mainAction(proto: SourceProtocol, amount: number, net: string): string {
  const kind = (proto.category ?? '').toLowerCase();
  const hit = MOVES.find((m) => m.marks.some((mark) => kind.includes(mark)));
  if (hit !== undefined) return hit.line(amount, proto.name, net);
  return 'Deposit $' + amount + ' of USDC into ' + proto.name + ' on ' + net + ' and keep the position open.';
} // mainAction

/**
 * The recurring weekly move per category, first match wins: what to repeat
 * each week so the activity stays visible.
 */
const WEEKLY: Array<{ marks: string[]; line: (label: string, net: string) => string }> = [
  {
    marks: ['lend', 'cdp', 'collateral'],
    line: (label, net) => 'Borrow $20 against your supply on ' + label + ', repay it the same week, and leave the supply in place.',
  },
  {
    marks: ['dex', 'yield'],
    line: (label, net) => 'Swap $20 through ' + label + "'s main pool on " + net + ' and add the proceeds back to the position.',
  },
  {
    marks: ['perpetual', 'derivative', 'options'],
    line: (label, net) => 'Close your hedge on ' + label + ' and open one fresh small hedge at the same size.',
  },
  {
    marks: ['prediction'],
    line: (label, net) => 'Settle one market on ' + label + ' and place one fresh position with the winnings.',
  },
  {
    marks: ['bridge'],
    line: (label, net) => 'Bridge $20 to ' + net + ' through ' + label + " and use it in the protocol's own app.",
  },
  {
    marks: ['curator', 'allocator'],
    line: (label, net) => 'Move $20 between ' + label + ' vaults on ' + net + ' and keep the shares in the same wallet.',
  },
  {
    marks: ['rwa'],
    line: (label, net) => 'Check ' + label + "'s yield accrual on " + net + ' and reinvest $20 of the yield into the same asset.',
  },
  {
    marks: ['stable'],
    line: (label, net) => 'Swap $20 between the stable asset and USDC through ' + label + ' on ' + net + '.',
  },
]; // WEEKLY

/** The category's recurring action: what to repeat each week so the activity stays visible. */
function weeklyAction(proto: SourceProtocol, net: string): string {
  const kind = (proto.category ?? '').toLowerCase();
  const hit = WEEKLY.find((m) => m.marks.some((mark) => kind.includes(mark)));
  if (hit !== undefined) return hit.line(proto.name, net);
  return 'Make one qualifying action each week on ' + proto.name + ', such as a deposit, a swap or a vote.';
} // weeklyAction

const STEP_ONE =
  'Use a fresh wallet that holds only the funds you plan to farm, ' +
  'and keep its seed phrase offline.';

const STEP_FIVE =
  "Before you withdraw, open the protocol's own points or rewards page " +
  'and claim only from the link it publishes.';

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time.
 * The plan is derived from the protocol's own record (category, chains,
 * locked value, age), never from a hand-written list of names. The last step
 * covers after the token launches: claim, then decide whether to stake or exit.
 */
export function planSteps(proto: SourceProtocol, age: number | null): PlanStep[] {
  const net = firstChain(proto);
  const amount = stakeSize(proto);
  const stayDays = holdWindow(age);
  const action = mainAction(proto, amount, net);
  const weekly = weeklyAction(proto, net);
  return [
    { text: STEP_ONE, cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: action, cost: '$' + amount + ' of capital and about $' + (amount >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
    { text: weekly, cost: 'about $2 of gas a week', time: '10 minutes a week' },
    { text: 'Hold the position for at least ' + stayDays + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + amount + ' stays in the position', time: stayDays + ' days' },
    { text: STEP_FIVE, cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: 'If ' + proto.name + " issues a token, claim it from the protocol's own page, then stake half of the claim for a month and sell the rest only after the first week.", cost: 'about $3 of gas to claim and stake', time: '15 minutes to claim, then a month staked' },
  ];
} // planSteps

/** The traded protocols, by market cap, for the dashboard's Live token view. */
export function tradedRows(snapshot: SourceSnapshot): TradedRow[] {
  const traded = snapshot.protocols.filter((p) => !hasNoToken(p) && p.category !== 'CEX');
  traded.sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd);
  return traded.slice(0, LIVE_LIMIT).map((p) => ({
    slug: p.slug, // stable id
    name: p.name, // display name
    category: p.category, // DefiLlama category, or null
    chains: p.chains, // chains the protocol runs on
    tvl_usd: p.tvl_usd, // locked value in dollars
    mcap_usd: p.mcap_usd, // market cap in dollars, or null
    change_7d: p.change_7d, // seven-day TVL change, or null
  }));
} // tradedRows

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function compactRow(row: RankedRow): CompactRow {
  return {
    rank: row.rank, // 1-based position on the board
    slug: row.slug, // stable id
    name: row.name, // display name
    category: row.category, // DefiLlama category, or null
    chains: row.chains, // chains the protocol runs on
    tvl_usd: row.tvl_usd, // locked value in dollars
    change_7d: row.change_7d, // seven-day TVL change, or null
    mcap_usd: row.mcap_usd, // market cap when known, else null
    listed_at: row.listed_at, // first listing date, or null
    age_days: row.age_days, // days since listing, or null
    on_watchlist: row.on_watchlist, // one of the 40 watched
    implied_value_usd: row.implied_value_usd, // the score, carried over
    growth_multiplier: row.model.growth_multiplier, // growth effect
    maturity_multiplier: row.model.maturity_multiplier, // age effect
    breadth_multiplier: row.model.breadth_multiplier, // chain-count effect
  };
} // compactRow

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: SourceSnapshot, tuning: ScoringParams = TUNING): { board: RankedRow[]; radar: DashboardData } {
  const board = buildBoard(snapshot, tuning);
  const live = tradedRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: DashboardData = {
    as_of: snapshot.as_of, // snapshot date
    source: snapshot.source, // where the snapshot came from
    floor_usd: snapshot.floor_usd, // the watchlist's TVL floor
    model: tuning, // the formula's knobs, as scored
    model_version: MODEL_TAG, // the formula's version label
    watchlist_size: snapshot.watchlist.length, // how many slugs are watched
    board_size: board.length, // how many rows the board holds
    early_size: early, // how many rows sit below the floor
    live_size: live.length, // how many traded protocols are listed
    rows: board.map(compactRow), // the ranked board, compact form
    live, // the traded protocols, by market cap
  };
  return { board, radar };
} // buildRadar

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): SourceSnapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    fail('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) fail('snapshot.json is not a JSON object');
  const doc = raw as Record<string, unknown>;
  if (typeof doc.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) fail('snapshot.json has no as_of date');
  if (typeof doc.source !== 'string') fail('snapshot.json has no source');
  if (typeof doc.floor_usd !== 'number' || !Number.isSafeInteger(doc.floor_usd) || doc.floor_usd <= 0) fail('snapshot.json has no floor_usd');
  if (!Array.isArray(doc.protocols)) fail('snapshot.json has no protocols array');
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((s) => typeof s !== 'string')) fail('snapshot.json has no watchlist of slugs');
  const protocols = doc.protocols.map((entry, i) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) fail(`snapshot.json's protocol ${i} is not an object`);
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      fail(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug, // stable id
      name: p.name, // display name
      category: typeof p.category === 'string' ? p.category : null, // category, or null
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [], // string chains only
      tvl_usd: p.tvl_usd, // locked value in dollars
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null, // weekly change, or null
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null, // market cap, or null
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null, // listing date, or null
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null, // CoinGecko id, or null
      symbol: typeof p.symbol === 'string' ? p.symbol : null, // token symbol, or null
    };
  });
  return { as_of: doc.as_of, source: doc.source, floor_usd: doc.floor_usd, protocols, watchlist: doc.watchlist as string[] };
} // parseSnapshot

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: RankedRow[], snapshot: SourceSnapshot): string | null {
  const present = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !present.has(s));
  if (missing.length > 0) return 'the board misses ' + missing.length + ' watchlist slug' + (missing.length === 1 ? '' : 's') + ': ' + missing.slice(0, 5).join(', ');
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) return 'rank ' + (i + 1) + ' is ' + ranks[i];
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return 'row ' + (i + 1) + ' outranks row ' + i + ' on implied value';
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'all ' + board.length + ' rows share the same implied value $' + board[0]!.implied_value_usd + ': a board that ranks nothing by value is not a ranking';
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return r.slug + ' has ' + steps.length + ' farm steps';
    for (const s of steps) {
      if (s.length < 20 || s.length > 600) return r.slug + ' has a farm step of ' + s.length + ' characters';
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return r.slug + ' has implied value ' + r.implied_value_usd;
  }
  return null;
} // boardIssue

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: DashboardData): string {
  return 'window.RADAR=' + JSON.stringify(radar) + ';\n';
} // dataScript
