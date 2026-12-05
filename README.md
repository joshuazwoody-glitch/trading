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
- The AI-labelled captains currently run the deterministic fallback engine; LLM decision integration is not wired yet.
- Exact 60-minute round clock, forced liquidation, anti-timidity forfeits, seeding/bracket progression, matchup scoring, and durable round history are not implemented yet.
- The speed selector is a UI control only at this milestone; simulation time acceleration is not implemented.
- Free public APIs can rate-limit or change. A guaranteed always-on free feed cannot be promised.
- This is a software simulation, not evidence that any strategy is profitable.
