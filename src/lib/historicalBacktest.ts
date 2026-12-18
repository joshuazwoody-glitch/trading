export type HistoricalCandle = {
  time: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type StrategyFamily =
  | "sma-cross" | "ema-cross" | "rsi-reversion" | "bollinger-reversion"
  | "donchian-breakout" | "macd-trend" | "stochastic-reversion"
  | "volume-breakout" | "atr-breakout" | "trend-pullback";

export type HistoricalStrategy = {
  id: string;
  name: string;
  family: StrategyFamily;
  fast: number;
  slow: number;
  threshold: number;
  stopPct: number;
  targetPct: number;
  maxBars: number;
};

export type BacktestConfig = {
  startingCash: number;
  feeRate: number;       // e.g. 0.001 = 0.10% per side
  slippageRate: number;  // e.g. 0.0005 = 0.05% per side
  riskFraction: number;  // fraction of available cash, capped at 1
  startIndex?: number;    // evaluation window; earlier candles remain indicator warm-up
  endIndex?: number;
};

export type BacktestTrade = {
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  netReturnPct: number;
  pnl: number;
  barsHeld: number;
  reason: "signal" | "stop" | "target" | "time";
};

export type BacktestMetrics = {
  startingCash: number;
  endingEquity: number;
  netPnl: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  winRatePct: number;
  profitFactor: number;
  averageTradePct: number;
  medianTradePct: number;
  tradeCount: number;
  tradesPerDay: number;
  targetOnePctTrades: number;
  targetOnePctDays: number;
  activeDays: number;
  profitableDaysPct: number;
  exposurePct: number;
  maxConsecutiveLosses: number;
  feesPaid: number;
  trades: BacktestTrade[];
  equityCurve: { time: number; equity: number }[];
};

export const DEFAULT_BACKTEST_CONFIG: BacktestConfig = {
  startingCash: 10_000,
  feeRate: 0.001,
  slippageRate: 0.0005,
  riskFraction: 0.95,
};

export function validateHistoricalCandles(rows: HistoricalCandle[]): HistoricalCandle[] {
  return rows
    .filter(c => Number.isFinite(c.time) && c.time > 0 &&
      Number.isFinite(c.open) && c.open > 0 &&
      Number.isFinite(c.high) && Number.isFinite(c.low) &&
      Number.isFinite(c.close) && c.close > 0 &&
      Number.isFinite(c.volume) && c.volume >= 0 &&
      c.high >= Math.max(c.open, c.close, c.low) &&
      c.low <= Math.min(c.open, c.close, c.high))
    .sort((a, b) => a.time - b.time)
    .filter((c, i, all) => i === 0 || c.time > all[i - 1].time);
}

function sma(values: number[], period: number, i: number): number {
  if (i + 1 < period) return NaN;
  let sum = 0;
  for (let j = i - period + 1; j <= i; j++) sum += values[j];
  return sum / period;
}

function ema(values: number[], period: number): number[] {
  const out = Array(values.length).fill(NaN);
  const alpha = 2 / (period + 1);
  let prev = NaN;
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(prev)) {
      if (i + 1 < period) continue;
      prev = values.slice(i + 1 - period, i + 1).reduce((a, b) => a + b, 0) / period;
    } else prev = values[i] * alpha + prev * (1 - alpha);
    out[i] = prev;
  }
  return out;
}

function rsi(values: number[], period: number): number[] {
  const out = Array(values.length).fill(NaN);
  let gain = 0, loss = 0;
  for (let i = 1; i <= period && i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain += Math.max(0, d); loss += Math.max(0, -d);
  }
  if (values.length <= period) return out;
  let avgGain = gain / period, avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(0, d)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(0, -d)) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function rollingStd(values: number[], period: number, i: number): number {
  if (i + 1 < period) return NaN;
  const mean = sma(values, period, i);
  let sum = 0;
  for (let j = i - period + 1; j <= i; j++) sum += (values[j] - mean) ** 2;
  return Math.sqrt(sum / period);
}

function atr(c: HistoricalCandle[], period: number): number[] {
  const tr = c.map((x, i) => i === 0 ? x.high - x.low :
    Math.max(x.high - x.low, Math.abs(x.high - c[i - 1].close), Math.abs(x.low - c[i - 1].close)));
  return ema(tr, period);
}

function highest(values: number[], period: number, i: number): number {
  if (i < period) return NaN;
  return Math.max(...values.slice(i - period, i)); // excludes current candle
}

function lowest(values: number[], period: number, i: number): number {
  if (i < period) return NaN;
  return Math.min(...values.slice(i - period, i)); // excludes current candle
}

type Features = {
  closes: number[]; volumes: number[]; fastEma: number[]; slowEma: number[];
  macd: number[]; macdSignal: number[]; rsi: number[]; atr: number[];
  highs: number[]; lows: number[];
};

function buildFeatures(c: HistoricalCandle[], s: HistoricalStrategy): Features {
  const closes = c.map(x => x.close), volumes = c.map(x => x.volume);
  const fastEma = ema(closes, Math.max(2, s.fast));
  const slowEma = ema(closes, Math.max(s.fast + 1, s.slow));
  const macd = closes.map((_, i) => fastEma[i] - slowEma[i]);
  const macdSignal = ema(macd.map(x => Number.isFinite(x) ? x : 0), 9);
  return { closes, volumes, fastEma, slowEma, macd, macdSignal,
    rsi: rsi(closes, Math.max(2, s.fast)), atr: atr(c, Math.max(2, s.fast)),
    highs: c.map(x => x.high), lows: c.map(x => x.low) };
}

function entrySignal(c: HistoricalCandle[], f: Features, s: HistoricalStrategy, i: number): boolean {
  if (i < Math.max(s.slow, s.fast) + 2) return false;
  const p = i - 1;
  const close = f.closes[p], prior = f.closes[p - 1];
  const fast = f.fastEma[p], slow = f.slowEma[p];
  const fastPrev = f.fastEma[p - 1], slowPrev = f.slowEma[p - 1];
  const r = f.rsi[p];
  const volBase = sma(f.volumes, s.fast, p);
  const volOk = Number.isFinite(volBase) && volBase > 0 && f.volumes[p] >= volBase * s.threshold;
  switch (s.family) {
    case "sma-cross": {
      const currentFast = sma(f.closes, s.fast, p), currentSlow = sma(f.closes, s.slow, p);
      const previousFast = sma(f.closes, s.fast, p - 1), previousSlow = sma(f.closes, s.slow, p - 1);
      return currentFast > currentSlow && previousFast <= previousSlow;
    }
    case "ema-cross": return fast > slow && close > fast && fast > fastPrev;
    case "rsi-reversion": return r > s.threshold && f.rsi[p - 1] <= s.threshold;
    case "bollinger-reversion": {
      const mid = sma(f.closes, s.slow, p), sd = rollingStd(f.closes, s.slow, p);
      return Number.isFinite(sd) && close < mid - sd * (s.threshold / 10) && close > prior;
    }
    case "donchian-breakout": return close > highest(f.highs, s.slow, p);
    case "macd-trend": return f.macd[p] > f.macdSignal[p] && f.macd[p - 1] <= f.macdSignal[p - 1];
    case "stochastic-reversion": {
      const lo = lowest(f.lows, s.fast, p), hi = highest(f.highs, s.fast, p);
      const k = hi > lo ? 100 * (close - lo) / (hi - lo) : 50;
      return k < s.threshold && close > prior;
    }
    case "volume-breakout": return volOk && close > highest(f.highs, s.slow, p);
    case "atr-breakout": return Number.isFinite(f.atr[p]) && close > prior + f.atr[p] * (s.threshold / 10);
    case "trend-pullback": return fast > slow && close > slow && close < fast && close > prior && r > 40 && r < 65;
  }
}

function exitSignal(c: HistoricalCandle[], f: Features, s: HistoricalStrategy, i: number): boolean {
  const p = i;
  if (p < 1) return false;
  const fast = f.fastEma[p], slow = f.slowEma[p];
  switch (s.family) {
    case "rsi-reversion": return f.rsi[p] > 55;
    case "bollinger-reversion": return f.closes[p] >= sma(f.closes, s.slow, p);
    case "stochastic-reversion": return f.rsi[p] > 60;
    default: return fast < slow;
  }
}

function percentile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))];
}

export function generateStrategyCatalog(): HistoricalStrategy[] {
  const families: { family: StrategyFamily; label: string; fast: number; slow: number; thresholds: number[] }[] = [
    { family: "sma-cross", label: "SMA Crossover", fast: 8, slow: 34, thresholds: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1] },
    { family: "ema-cross", label: "EMA Trend", fast: 8, slow: 34, thresholds: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1] },
    { family: "rsi-reversion", label: "RSI Reversion", fast: 14, slow: 40, thresholds: [22, 24, 26, 28, 30, 32, 34, 36, 38, 40] },
    { family: "bollinger-reversion", label: "Bollinger Reversion", fast: 14, slow: 30, thresholds: [10, 12, 14, 16, 18, 20, 22, 24, 26, 28] },
    { family: "donchian-breakout", label: "Donchian Breakout", fast: 10, slow: 20, thresholds: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1] },
    { family: "macd-trend", label: "MACD Trend", fast: 12, slow: 26, thresholds: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1] },
    { family: "stochastic-reversion", label: "Stochastic Reversion", fast: 14, slow: 40, thresholds: [10, 14, 18, 22, 26, 30, 34, 38, 42, 46] },
    { family: "volume-breakout", label: "Volume Breakout", fast: 20, slow: 20, thresholds: [1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2, 2.1] },
    { family: "atr-breakout", label: "ATR Expansion", fast: 14, slow: 30, thresholds: [1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6] },
    { family: "trend-pullback", label: "Trend Pullback", fast: 10, slow: 40, thresholds: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1] },
  ];
  const stops = [0.006, 0.0075, 0.009, 0.01, 0.012, 0.014, 0.016, 0.018, 0.02, 0.022];
  const targets = [0.01, 0.012, 0.014, 0.016, 0.018, 0.02, 0.022, 0.024, 0.026, 0.028];
  const maxBars = [6, 9, 12, 15, 18, 24, 30, 36, 48, 60];
  return families.flatMap((x, familyIndex) => x.thresholds.map((threshold, variant) => ({
    id: `${x.family}-${variant + 1}`,
    name: `${x.label} ${variant + 1}`,
    family: x.family,
    fast: Math.max(3, x.fast + (variant - 4) * (familyIndex < 2 || familyIndex === 2 || familyIndex === 6 ? 2 : 0)),
    slow: Math.max(8, x.slow + (variant - 4) * (familyIndex < 2 || familyIndex === 2 || familyIndex === 6 ? 4 : familyIndex === 4 || familyIndex === 7 ? 2 : 0)),
    threshold,
    stopPct: stops[variant],
    targetPct: targets[variant],
    maxBars: maxBars[variant],
  })));
}

export function runHistoricalBacktest(
  input: HistoricalCandle[],
  strategy: HistoricalStrategy,
  config: BacktestConfig = DEFAULT_BACKTEST_CONFIG,
): BacktestMetrics {
  const candles = validateHistoricalCandles(input);
  if (candles.length < Math.max(strategy.slow * 3, 100)) throw new Error("At least 100 valid candles are required.");
  const f = buildFeatures(candles, strategy);
  const startingCash = Math.max(0, config.startingCash);
  const feeRate = Math.max(0, config.feeRate), slip = Math.max(0, config.slippageRate);
  const risk = Math.min(1, Math.max(0, config.riskFraction));
  const startIndex = Math.max(1, Math.min(candles.length - 1, config.startIndex ?? 1));
  const endIndex = Math.max(startIndex, Math.min(candles.length - 1, config.endIndex ?? (candles.length - 1)));
  let cash = startingCash, qty = 0, entry = 0, entryTime = 0, entryIndex = 0;
  let positionCost = 0, feesPaid = 0, peakEquity = startingCash, maxDd = 0, exposureBars = 0;
  let pendingEntry = false, pendingExit: BacktestTrade["reason"] | null = null;
  const trades: BacktestTrade[] = [];
  const curve: { time: number; equity: number }[] = [];
  const daily = new Map<number, number>();
  let dayStartEquity = startingCash;
  let lastDay = Math.floor(candles[startIndex].time / 86400);

  const closePosition = (i: number, rawPrice: number, reason: BacktestTrade["reason"]) => {
    const fill = rawPrice * (1 - slip);
    const gross = qty * fill;
    const fee = gross * feeRate;
    feesPaid += fee;
    cash += gross - fee;
    const tradePnl = gross - fee - positionCost;
    const net = tradePnl / Math.max(1e-12, positionCost);
    trades.push({ entryTime, exitTime: candles[i].time, entryPrice: entry,
      exitPrice: fill, netReturnPct: net * 100, pnl: tradePnl,
      barsHeld: i - entryIndex, reason });
    qty = 0; entry = 0; entryTime = 0; entryIndex = 0; positionCost = 0; pendingExit = null;
  };

  for (let i = startIndex; i <= endIndex; i++) {
    const c = candles[i];
    const day = Math.floor(c.time / 86400);
    if (day !== lastDay) {
      daily.set(lastDay, (cash + qty * candles[i - 1].close - dayStartEquity) / Math.max(1e-12, dayStartEquity) * 100);
      dayStartEquity = cash + qty * c.open;
      lastDay = day;
    }

    if (qty === 0 && !pendingEntry && entrySignal(candles, f, strategy, i)) pendingEntry = true;

    if (pendingEntry && qty === 0) {
      const fill = c.open * (1 + slip);
      const spend = cash * risk;
      const fee = spend * feeRate;
      const units = (spend - fee) / fill;
      if (units > 0 && Number.isFinite(units)) {
        cash -= spend; qty = units; entry = fill; entryTime = c.time; entryIndex = i;
        positionCost = spend; feesPaid += fee;
      }
      pendingEntry = false;
    }

    if (qty > 0) {
      exposureBars++;
      const stop = entry * (1 - strategy.stopPct);
      const target = entry * (1 + strategy.targetPct);
      // Conservative intrabar assumption: if both levels are touched, count the stop first.
      if (c.low <= stop) closePosition(i, Math.min(c.open, stop), "stop");
      else if (c.high >= target) closePosition(i, Math.max(c.open, target), "target");
      else if (pendingExit) closePosition(i, c.open, pendingExit);
      else if (i - entryIndex >= strategy.maxBars) closePosition(i, c.close, "time");
      else if (exitSignal(candles, f, strategy, i)) pendingExit = "signal";
    }
    const equity = cash + qty * c.close;
    peakEquity = Math.max(peakEquity, equity);
    if (peakEquity > 0) maxDd = Math.max(maxDd, (peakEquity - equity) / peakEquity);
    curve.push({ time: c.time, equity });
  }

  if (qty > 0) closePosition(endIndex, candles[endIndex].close, "time");
  peakEquity = Math.max(peakEquity, cash);
  if (peakEquity > 0) maxDd = Math.max(maxDd, (peakEquity - cash) / peakEquity);
  if (curve.length) curve[curve.length - 1].equity = cash;
  daily.set(lastDay, (cash - dayStartEquity) / Math.max(1e-12, dayStartEquity) * 100);
  const endingEquity = cash;
  const netPnl = endingEquity - startingCash;
  const returns = trades.map(t => t.netReturnPct);
  const wins = trades.filter(t => t.pnl > 0);
  const losses = trades.filter(t => t.pnl < 0);
  const grossWin = wins.reduce((sum, t) => sum + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, t) => sum + t.pnl, 0));
  const totalDays = Math.max(1, (candles[endIndex].time - candles[startIndex].time) / 86400);
  const dayPnls = [...daily.values()];
  const targetOnePctDays = dayPnls.filter(x => x >= 1).length;
  let streak = 0, maxStreak = 0;
  for (const t of trades) { streak = t.pnl < 0 ? streak + 1 : 0; maxStreak = Math.max(maxStreak, streak); }
  return {
    startingCash, endingEquity, netPnl,
    totalReturnPct: startingCash ? netPnl / startingCash * 100 : 0,
    maxDrawdownPct: maxDd * 100,
    winRatePct: trades.length ? wins.length / trades.length * 100 : 0,
    profitFactor: grossLoss ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
    averageTradePct: returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : 0,
    medianTradePct: percentile(returns, 0.5),
    tradeCount: trades.length,
    tradesPerDay: trades.length / totalDays,
    targetOnePctTrades: trades.filter(t => t.netReturnPct >= 1).length,
    targetOnePctDays,
    activeDays: dayPnls.length,
    profitableDaysPct: dayPnls.length ? dayPnls.filter(x => x > 0).length / dayPnls.length * 100 : 0,
    exposurePct: (endIndex - startIndex + 1) > 0 ? exposureBars / (endIndex - startIndex + 1) * 100 : 0,
    maxConsecutiveLosses: maxStreak,
    feesPaid, trades, equityCurve: curve,
  };
}
