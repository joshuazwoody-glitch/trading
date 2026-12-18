# Crypto Trading Arena — Season 2

Local-first paper-trading tournament foundation: 100 strategy configurations (12 core baselines + 88 challengers), with 90 SCRIPT and 10 AI-labelled configurations, Next.js dashboard, SQLite persistence, and public market-data polling.

## Requirements
- Node.js 20.10+
- npm
- Internet access for public market data

## Run locally (Windows PowerShell)
```powershell
npm install
Copy-Item .env.example .env
npm run dev
```
Open http://localhost:3000.

## Current milestone
- 100 distinct strategy configurations are generated and seeded into SQLite.
- 12 Core archetypes and 88 new challengers; 78 challengers are SCRIPT and 10 are AI-labelled.
- Dashboard has leaderboard, strategy inspector, market ticker, trade log, and start/pause/reset controls.
- Binance public 24h ticker is primary market data; CoinGecko trending and Reddit public JSON are optional sentiment sources.
- All fills are simulated. There is no wallet integration or real order execution.

## Known limitations — not production complete
- Binance 24h ticker data is not a genuine 5m/60m candle feed. Current strategy filters use daily-return/range/trade-count proxies.
- The 10 AI Captains can use one optional Gemini API request per market poll. Without a key, they use the deterministic fallback engine.
- The 60-minute simulated clock, 1x/5x/10x accelerated round clock, forced liquidation, $1,000 dollar-minute exposure forfeiture checks, and persisted trailing-stop peak tracking are implemented. The 100-to-64 seeding qualification and single-elimination bracket progression/matchup scoring are still outstanding.
- Acceleration changes simulated round time and exposure accumulation; public market polling remains on its 20-second real-time cadence.
- Free public APIs can rate-limit or change. A guaranteed always-on free feed cannot be promised.
- This is a software simulation, not evidence that any strategy is profitable.

## Historical strategy research lab

Open `/backtest` from the dashboard to compare 250 parameterized rule-based strategies across 25 signal families using Coinbase Exchange public USD spot candles. The lab supports XRP-USD, BTC-USD, ETH-USD, SOL-USD, DOGE-USD, ADA-USD and LINK-USD at 5m, 15m and 1h intervals, with 90-, 180- or 365-day history windows. Coinbase candles are fetched in paginated batches of up to 300, avoiding the Binance HTTP 451 restriction that affects some US connections. It also supports 1x, 2x, 3x and 5x isolated-margin paper scenarios, with estimated liquidation and an assumed funding rate.

The backtest uses chronological train / validation / final holdout windows. The leaderboard is sorted by final holdout net return, while the inspector shows full-window results separately. It includes fees, slippage, funding assumptions, next-candle-open entries, stop/target handling, isolated-margin liquidation approximation, drawdown, win rate, profit factor, trades per day, net 1% trades and days with at least 1% simulated account return. The current tournament is long-only; short strategies are not yet implemented.

The historical lab is separate from the original Arena tournament. The original tournament still uses 24-hour ticker statistics as simplified strategy proxies; do not interpret its results as intraday historical backtests.

The historical lab is paper research only. It does not connect to wallets, accept exchange credentials, or submit live orders. Leveraged results are simplified isolated-margin estimates, not an exchange-grade liquidation engine. Public data can be incomplete or rate-limited. A backtest result is not a forecast or proof of future profitability.
