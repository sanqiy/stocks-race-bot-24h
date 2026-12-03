# stocks-race-bot-24h

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/sanqiy/stocks-race-bot-24h/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/sanqiy/stocks-race-bot-24h/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A tokenized-stock trading bot for make.fun's "Race a tokenized stock trading bot live for 24 hours" bounty, $100 in USDC. It trades the four xStocks (NVDAX, QQQX, SPYX, TSLAX) against USDC, minute by minute, in the bars-replay harness.

Strategy: stay invested at equal weight (25% of equity per name), harvest the small drifts between the names by rebalancing whenever a name drifts off target, and step aside to cash only when the broad market (SPYX) slides more than 1.5% over two hours. Short-term momentum chasing was tested on the dev window and loses to fees; this bot only trades when a drift is worth more than the round trip costs.

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/bars-replay/v1 on stdin/stdout (see `vendor/makefun-bars.ts`). To grade it on the dev window with the kit:

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
