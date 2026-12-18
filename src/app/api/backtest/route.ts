import { NextResponse } from "next/server";
import {
  DEFAULT_BACKTEST_CONFIG,
  generateStrategyCatalog,
  runHistoricalBacktest,
  validateHistoricalCandles,
  type HistoricalCandle,
} from "@/lib/historicalBacktest";

export const runtime = "nodejs";
export const maxDuration = 300;

const INTERVAL_MS: Record<string, number> = {
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
};
const cache = new Map<string, { expires: number; candles: HistoricalCandle[] }>();

async function loadCandles(symbol: string, interval: string, days: number) {
  const key = `${symbol}:${interval}:${days}`;
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.candles;

  const intervalMs = INTERVAL_MS[interval];
  const endTime = Date.now();
  let startTime = endTime - days * 86_400_000;
  const rows: HistoricalCandle[] = [];
  let pages = 0;

  while (startTime < endTime && pages < 150) {
    const url = new URL("https://api.binance.com/api/v3/klines");
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("interval", interval);
    url.searchParams.set("startTime", String(startTime));
    url.searchParams.set("endTime", String(endTime));
    url.searchParams.set("limit", "1000");

    let response: Response | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      response = await fetch(url, {
        cache: "no-store",
        headers: { Accept: "application/json", "User-Agent": "CryptoArena-PaperResearch/1.0" },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) break;
      if (response.status !== 429 && response.status < 500) {
        throw new Error(`Market data provider returned HTTP ${response.status}`);
      }
      await new Promise(resolve => setTimeout(resolve, 750 * (attempt + 1)));
    }
    if (!response?.ok) throw new Error("Market data provider is temporarily rate-limiting requests.");
    const batch = await response.json() as unknown[][];
    if (!batch.length) break;

    for (const row of batch) {
      if (!Array.isArray(row) || row.length < 6) continue;
      rows.push({
        time: Math.floor(Number(row[0]) / 1000),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
      });
    }
    const lastOpen = Number(batch[batch.length - 1][0]);
    if (!Number.isFinite(lastOpen) || lastOpen < startTime) break;
    startTime = lastOpen + intervalMs;
    pages++;
    if (batch.length < 1000) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  const candles = validateHistoricalCandles(rows);
  if (candles.length < 500) throw new Error("The public feed returned too few valid candles for a meaningful backtest.");
  cache.set(key, { expires: Date.now() + 6 * 60 * 60_000, candles });
  return candles;
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const symbol = String(body.symbol || "XRPUSDT").toUpperCase();
    const interval = String(body.interval || "15m");
    const days = Math.max(30, Math.min(365, Math.round(Number(body.days) || 365)));
    const startingCash = Math.max(100, Math.min(1_000_000, Number(body.startingCash) || 10_000));
    const feeInput = Number(body.feeRate);
    const slippageInput = Number(body.slippageRate);
    const feeRate = Number.isFinite(feeInput) ? Math.max(0, Math.min(0.01, feeInput)) : 0.001;
    const slippageRate = Number.isFinite(slippageInput) ? Math.max(0, Math.min(0.01, slippageInput)) : 0.0005;
    const leverageInput = Number(body.leverage);
    const leverage = Number.isFinite(leverageInput) ? Math.max(1, Math.min(5, leverageInput)) : 1;
    const fundingInput = Number(body.fundingRate);
    const fundingRate = Number.isFinite(fundingInput) ? Math.max(0, Math.min(0.005, fundingInput)) : 0.0001;

    if (!["XRPUSDT", "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "DOGEUSDT", "ADAUSDT", "LINKUSDT"].includes(symbol)) {
      return NextResponse.json({ error: "Unsupported symbol." }, { status: 400 });
    }
    if (!(interval in INTERVAL_MS)) {
      return NextResponse.json({ error: "Choose 5m, 15m, or 1h candles." }, { status: 400 });
    }

    const candles = await loadCandles(symbol, interval, days);
    const warmup = Math.max(100, Math.floor(candles.length * 0.05));
    const trainEnd = Math.floor(candles.length * 0.60) - 1;
    const validationEnd = Math.floor(candles.length * 0.80) - 1;
    const testStart = validationEnd + 1;
    if (trainEnd <= warmup || testStart >= candles.length - 10) {
      throw new Error("Not enough candles for chronological train, validation, and test windows.");
    }

    const config = { ...DEFAULT_BACKTEST_CONFIG, startingCash, feeRate, slippageRate, leverage, fundingRate };
    const results = generateStrategyCatalog().map(strategy => {
      const train = runHistoricalBacktest(candles, strategy, { ...config, startIndex: warmup, endIndex: trainEnd });
      const validation = runHistoricalBacktest(candles, strategy, { ...config, startIndex: trainEnd + 1, endIndex: validationEnd });
      const test = runHistoricalBacktest(candles, strategy, { ...config, startIndex: testStart, endIndex: candles.length - 1 });
      const full = runHistoricalBacktest(candles, strategy, { ...config, startIndex: 1, endIndex: candles.length - 1 });
      return {
        id: strategy.id,
        name: strategy.name,
        family: strategy.family,
        description: strategy.description ?? "",
        market: symbol,
        leverage,
        params: { fast: strategy.fast, slow: strategy.slow, threshold: strategy.threshold, stopPct: strategy.stopPct, targetPct: strategy.targetPct, maxBars: strategy.maxBars },
        train: { returnPct: train.totalReturnPct, drawdownPct: train.maxDrawdownPct, trades: train.tradeCount, winRatePct: train.winRatePct },
        validation: { returnPct: validation.totalReturnPct, drawdownPct: validation.maxDrawdownPct, trades: validation.tradeCount, winRatePct: validation.winRatePct },
        full: {
          returnPct: full.totalReturnPct,
          drawdownPct: full.maxDrawdownPct,
          winRatePct: full.winRatePct,
          trades: full.tradeCount,
          tradesPerDay: full.tradesPerDay,
          onePctNetTrades: full.targetOnePctTrades,
          onePctDays: full.targetOnePctDays,
          profitableDaysPct: full.profitableDaysPct,
          averageTradePct: full.averageTradePct,
          feesPaid: full.feesPaid,
          fundingPaid: full.fundingPaid,
          liquidationCount: full.liquidationCount,
        },
        test: {
          returnPct: test.totalReturnPct,
          drawdownPct: test.maxDrawdownPct,
          winRatePct: test.winRatePct,
          profitFactor: Number.isFinite(test.profitFactor) ? test.profitFactor : null,
          trades: test.tradeCount,
          tradesPerDay: test.tradesPerDay,
          onePctNetTrades: test.targetOnePctTrades,
          onePctDays: test.targetOnePctDays,
          profitableDaysPct: test.profitableDaysPct,
          averageTradePct: test.averageTradePct,
          feesPaid: test.feesPaid,
          fundingPaid: test.fundingPaid,
          liquidationCount: test.liquidationCount,
          maxConsecutiveLosses: test.maxConsecutiveLosses,
          exposurePct: test.exposurePct,
        },
        consistency: train.totalReturnPct > 0 && validation.totalReturnPct > 0 && test.totalReturnPct > 0,
      };
    }).sort((a, b) =>
      b.test.returnPct - a.test.returnPct ||
      a.test.drawdownPct - b.test.drawdownPct ||
      b.test.profitFactor! - a.test.profitFactor!
    );

    return NextResponse.json({
      symbol, interval, daysRequested: days,
      actualDays: (candles[candles.length - 1].time - candles[0].time) / 86400,
      candles: candles.length,
      from: new Date(candles[0].time * 1000).toISOString(),
      to: new Date(candles[candles.length - 1].time * 1000).toISOString(),
      splits: { train: [warmup, trainEnd], validation: [trainEnd + 1, validationEnd], test: [testStart, candles.length - 1] },
      assumptions: { startingCash, feeRate, slippageRate, fundingRate, longOnly: true, leverage, marginModel: "isolated-margin approximation with 0.5% maintenance margin", fill: "next candle open", intrabarConflict: "liquidation then stop then target", provider: "Binance public spot klines" },
      results,
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Backtest failed." }, { status: 502 });
  }
}
