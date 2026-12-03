// stocks-race-bot-24h: an equal-weight, drift-rebalancing bot for the
// make.fun tokenized-stocks race (agent-fun/bars-replay/v1).
//
// Idea: the four xStocks drift slowly and chop around on one-minute bars,
// so chasing short-term momentum pays more in fees than it earns. This bot
// instead stays invested in all four names at equal weight, harvests the
// small drifts between them by rebalancing whenever a name drifts, and only steps
// aside to cash when the broad market (SPYX) slides hard over two hours.
// Every trade is sized from cash on hand at decision time, never from the
// proceeds of a sell in the same reply, and every order stays well inside
// the 50%-of-equity weight cap and the 1 USDC minimum notional.
//
// Deterministic: no clock, no environment, no randomness. All decisions
// are pure functions of the bars the harness has sent so far.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

// The four xStocks in the universe, in the order the harness lists them.
const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'] as const;
// Target weight per name: 25% of equity each.
const TARGET_BPS = 2500n;
// Trim overweight names every bar; a drift that appears and reverses
// within minutes is still caught.
const REBALANCE_EVERY = 1;
// Only move a position when it has drifted by at least 0.1% of equity.
const DRIFT_BPS = 10n;
// Never send an order worth less than $1.10 (the 1 USDC minimum, with room).
const MIN_TRADE = 1_100_000n;
// Circuit breaker: SPYX trailing return over this many bars.
const BREAK_LOOKBACK = 120;
// Exit everything when SPYX is down more than 1.5% over the lookback.
const EXIT_BPS = -150n;
// Re-enter when the slide has eased to better than -0.5%.
const REENTER_BPS = -50n;
// Slippage allowance for ordinary orders (2%).
const SLIP_NORMAL = 200;
// Slippage allowance for protective exits (10%: getting out matters more).
const SLIP_EXIT = 1000;

const BPS = 10_000n;

// SPYX closes seen so far, oldest first, as raw price units.
const spyxCloses: bigint[] = [];

function marketReturnBps(): bigint | null {
  if (spyxCloses.length <= BREAK_LOOKBACK) return null;
  const now = spyxCloses[spyxCloses.length - 1];
  const then = spyxCloses[spyxCloses.length - 1 - BREAK_LOOKBACK];
  if (then === 0n) return null;
  return ((now - then) * BPS) / then;
}

function heldValue(state: BarsState, symbol: string): bigint {
  const held = state.positions.get(symbol);
  if (held === undefined) return 0n;
  return state.value(symbol, held.qty);
}

function invested(state: BarsState): boolean {
  for (const symbol of SYMBOLS) {
    if ((state.positions.get(symbol)?.qty ?? 0n) > 0n) return true;
  }
  return false;
}

function buyEqualWeights(state: BarsState): OrderInput[] {
  const orders: OrderInput[] = [];
  let planned = 0n;
  for (const symbol of SYMBOLS) {
    const price = state.close(symbol);
    if (price === null) continue;
    const target = (state.equity * TARGET_BPS) / BPS;
    const room = state.weightRoom(symbol);
    let amount = target;
    if (amount > room) amount = room;
    const cashLeft = state.cash - planned;
    if (amount > cashLeft) amount = cashLeft;
    if (amount < MIN_TRADE) continue;
    orders.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: SLIP_NORMAL });
    planned += amount;
  }
  return orders;
}

function sellEverything(state: BarsState): OrderInput[] {
  const orders: OrderInput[] = [];
  for (const symbol of SYMBOLS) {
    const held = state.positions.get(symbol);
    if (held === undefined || held.qty === 0n) continue;
    orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: SLIP_EXIT });
  }
  return orders;
}

function trimOverweight(state: BarsState): OrderInput[] {
  const orders: OrderInput[] = [];
  const drift = (state.equity * DRIFT_BPS) / BPS;
  for (const symbol of SYMBOLS) {
    const price = state.close(symbol);
    if (price === null) continue;
    const target = (state.equity * TARGET_BPS) / BPS;
    const current = heldValue(state, symbol);
    if (current <= target + drift) continue;
    // Trim the excess back to target weight.
    const excess = current - target;
    if (excess < MIN_TRADE) continue;
    // qty = value * 10^(qty_scale + price_scale) / (price * 10^quote_scale)
    //     = value * 10^9 / price  (qty_scale 8, price_scale 7, quote_scale 6).
    const qty = (excess * 1_000_000_000n) / price;
    if (qty === 0n) continue;
    orders.push({ side: 'sell', symbol, qty, max_slippage_bps: SLIP_NORMAL });
  }
  return orders;
}

// Top up any name that has drifted below target weight, spending only the
// cash actually on hand at decision time. A sell's proceeds never fund a
// buy of the same reply, so this runs as its own leg: the cash a trim
// frees on bar k is spent by this leg on bar k + 1, once it has landed.
function topUpUnderweight(state: BarsState): OrderInput[] {
  const orders: OrderInput[] = [];
  let planned = 0n;
  const drift = (state.equity * DRIFT_BPS) / BPS;
  for (const symbol of SYMBOLS) {
    const price = state.close(symbol);
    if (price === null) continue;
    const target = (state.equity * TARGET_BPS) / BPS;
    const current = heldValue(state, symbol);
    if (current >= target - drift) continue;
    const shortfall = target - current;
    if (shortfall < MIN_TRADE) continue;
    const room = state.weightRoom(symbol);
    let amount = shortfall;
    if (amount > room) amount = room;
    const cashLeft = state.cash - planned;
    if (amount > cashLeft) amount = cashLeft;
    if (amount < MIN_TRADE) continue;
    orders.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: SLIP_NORMAL });
    planned += amount;
  }
  return orders;
}

await runBars({
  onBatch(state: BarsState, _batch: Batch): OrderInput[] {
    if (state.warmingUp) return [];

    const spyx = state.close('SPYX');
    if (spyx !== null) {
      spyxCloses.push(spyx);
      if (spyxCloses.length > BREAK_LOOKBACK + 1) spyxCloses.shift();
    }

    const isInvested = invested(state);
    const market = marketReturnBps();

    // First bar: no history yet, so just get invested at equal weight.
    if (!isInvested && market === null) return buyEqualWeights(state);

    // Circuit breaker: a hard two-hour slide in the broad market -> cash.
    if (isInvested && market !== null && market <= EXIT_BPS) {
      return sellEverything(state);
    }

    // Re-enter once the slide has eased, back at equal weight.
    if (!isInvested && market !== null && market > REENTER_BPS) {
      return buyEqualWeights(state);
    }

    // Otherwise, stay invested and harvest drift: trim the overweight
    // names on schedule, and top up the underweight ones whenever the
    // cash to do it is actually in hand.
    if (isInvested) {
      const orders: OrderInput[] = [];
      if (state.seq % REBALANCE_EVERY === 0) orders.push(...trimOverweight(state));
      orders.push(...topUpUnderweight(state));
      return orders;
    }
    return [];
  },
});
