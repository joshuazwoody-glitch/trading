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
  | "volume-breakout" | "atr-breakout" | "trend-pullback"
  | "vwap-reclaim" | "supertrend" | "ichimoku" | "roc-momentum" | "cci-reversion"
  | "williams-reversion" | "keltner-breakout" | "obv-trend" | "adx-trend"
  | "range-breakout" | "pivot-breakout" | "squeeze-breakout" | "dual-rsi-trend"
  | "ema-ribbon" | "volatility-expansion" | "zscore-reversion"
  | "volume-momentum" | "hma-trend" | "rsi-divergence-proxy" | "atr-trailing-trend"
  | "super-trend" | "super-momentum" | "super-hybrid";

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
  description?: string;
};

export type BacktestConfig = {
  startingCash: number;
  feeRate: number;       // e.g. 0.001 = 0.10% per side
  slippageRate: number;  // e.g. 0.0005 = 0.05% per side
  riskFraction: number;  // fraction of available cash, capped at 1
  leverage?: number;       // isolated-margin paper simulation, 1x-5x
  fundingRate?: number;     // funding rate per 8 hours, e.g. 0.0001
  startIndex?: number;    // evaluation window; earlier candles remain indicator warm-up
  endIndex?: number;
  entrySignals?: boolean[];
};

export type BacktestTrade = {
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  netReturnPct: number;
  pnl: number;
  barsHeld: number;
  reason: "signal" | "stop" | "target" | "time" | "liquidation";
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
  fundingPaid: number;
  liquidationCount: number;
  leverage: number;
  trades: BacktestTrade[];
  equityCurve: { time: number; equity: number }[];
};

export const DEFAULT_BACKTEST_CONFIG: BacktestConfig = {
  startingCash: 10_000,
  feeRate: 0.001,
  slippageRate: 0.0005,
  riskFraction: 0.95,
  leverage: 1,
  fundingRate: 0.0001,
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
  highs: number[]; lows: number[]; obv: number[];
};

function buildFeatures(c: HistoricalCandle[], s: HistoricalStrategy): Features {
  const closes = c.map(x => x.close), volumes = c.map(x => x.volume);
  const fastEma = ema(closes, Math.max(2, s.fast));
  const slowEma = ema(closes, Math.max(s.fast + 1, s.slow));
  const macd = closes.map((_, i) => fastEma[i] - slowEma[i]);
  const macdSignal = ema(macd.map(x => Number.isFinite(x) ? x : 0), 9);
  const obv = Array(closes.length).fill(0);
  for (let i = 1; i < closes.length; i++) obv[i] = obv[i - 1] + (closes[i] > closes[i - 1] ? volumes[i] : closes[i] < closes[i - 1] ? -volumes[i] : 0);
  return { closes, volumes, fastEma, slowEma, macd, macdSignal,
    rsi: rsi(closes, Math.max(2, s.fast)), atr: atr(c, Math.max(2, s.fast)),
    highs: c.map(x => x.high), lows: c.map(x => x.low), obv };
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
    case "vwap-reclaim": {
      const n = Math.min(s.slow, p + 1); let pv = 0, vv = 0;
      for (let j = p - n + 1; j <= p; j++) { const typical = (c[j].high + c[j].low + c[j].close) / 3; pv += typical * c[j].volume; vv += c[j].volume; }
      return vv > 0 && close > pv / vv && prior <= pv / vv;
    }
    case "supertrend": return close > slow + f.atr[p] * (s.threshold / 10) && prior <= slow + f.atr[p - 1] * (s.threshold / 10);
    case "ichimoku": {
      const tenkan = (highest(f.highs, 9, p) + lowest(f.lows, 9, p)) / 2;
      const kijun = (highest(f.highs, 26, p) + lowest(f.lows, 26, p)) / 2;
      return close > tenkan && tenkan > kijun && close > slow;
    }
    case "roc-momentum": return p >= s.fast && close / f.closes[p - s.fast] - 1 > s.threshold / 1000 && close > prior;
    case "cci-reversion": {
      const mean = sma(f.closes, s.fast, p); const dev = f.closes.slice(p-s.fast+1,p+1).reduce((a,x)=>a+Math.abs(x-mean),0)/s.fast;
      const cci = dev ? (close-mean)/(0.015*dev) : 0; return cci < -s.threshold && close > prior;
    }
    case "williams-reversion": {
      const hi = highest(f.highs,s.fast,p), lo = lowest(f.lows,s.fast,p);
      const wr = hi > lo ? -100*(hi-close)/(hi-lo) : -50; return wr < -s.threshold && close > prior;
    }
    case "keltner-breakout": return close > slow + f.atr[p] * (s.threshold / 10);
    case "obv-trend": return f.obv[p] > f.obv[p-1] && f.obv[p-1] > f.obv[p-2] && close > slow;
    case "adx-trend": return Math.abs(f.fastEma[p]-f.slowEma[p]) / Math.max(f.atr[p],1e-9) > s.threshold/10 && fast > slow;
    case "range-breakout": return close > highest(f.highs,s.slow,p) && (highest(f.highs,s.slow,p)-lowest(f.lows,s.slow,p))/close > s.threshold/100;
    case "pivot-breakout": {
      const prevHigh=c[p-1].high, prevLow=c[p-1].low, prevClose=c[p-1].close; const pivot=(prevHigh+prevLow+prevClose)/3;
      return close > pivot + (prevHigh-prevLow)*(s.threshold/100);
    }
    case "squeeze-breakout": {
      const mid=sma(f.closes,s.slow,p), sd=rollingStd(f.closes,s.slow,p);
      const prevSd=rollingStd(f.closes,s.slow,p-1);
      return Number.isFinite(sd)&&Number.isFinite(prevSd)&&sd>prevSd*1.15&&close>mid&&close>prior;
    }
    case "dual-rsi-trend": return r > 50+s.threshold && f.rsi[p-1] <= 50+s.threshold && fast > slow;
    case "ema-ribbon": return fast > slow && f.fastEma[p-1] <= f.slowEma[p-1] && close > fast;
    case "volatility-expansion": return f.atr[p] > f.atr[p-1]*(1+s.threshold/100) && close > prior && close > fast;
    case "zscore-reversion": {
      const mid=sma(f.closes,s.slow,p), sd=rollingStd(f.closes,s.slow,p);
      return sd>0 && (close-mid)/sd < -s.threshold/10 && close>prior;
    }
    case "volume-momentum": return volOk && close > prior && fast > slow && close > highest(f.highs,s.fast,p);
    case "hma-trend": {
      const half=Math.max(2,Math.floor(s.fast/2)), root=Math.max(2,Math.floor(Math.sqrt(s.fast)));
      const weighted=(period:number,idx:number)=>{let sum=0,w=0;for(let j=idx-period+1;j<=idx;j++){const weight=j-(idx-period);sum+=f.closes[j]*weight;w+=weight;}return w?sum/w:NaN;};
      const raw=2*weighted(half,p)-weighted(s.fast,p), prevRaw=2*weighted(half,p-1)-weighted(s.fast,p-1);
      return Number.isFinite(raw)&&Number.isFinite(prevRaw)&&raw>prevRaw&&close>raw;
    }
    case "rsi-divergence-proxy": return r < 45 && f.rsi[p] > f.rsi[p-1] && close < f.closes[p-1] && close > c[p-1].low;
    case "atr-trailing-trend": return fast>slow && close>slow+f.atr[p]*(s.threshold/10) && close>prior;
    case "super-trend": return compositeVote(c,f,s,i,[["ema-cross",8,34,1],["macd-trend",12,26,1],["ichimoku",9,26,1],["adx-trend",14,40,18],["hma-trend",16,40,1],["supertrend",10,30,18],["atr-trailing-trend",14,40,12]],4);
    case "super-momentum": return compositeVote(c,f,s,i,[["roc-momentum",8,30,5],["volume-breakout",20,20,1.5],["volume-momentum",20,40,1.4],["donchian-breakout",10,20,1],["atr-breakout",14,30,3],["squeeze-breakout",14,30,1]],3);
    case "super-hybrid": return compositeHybridVote(c,f,s,i);
  }
}


function compositeVote(c: HistoricalCandle[], f: Features, s: HistoricalStrategy, i: number,
  components: [StrategyFamily, number, number, number][], required: number): boolean {
  let votes = 0;
  for (const [family, fast, slow, threshold] of components) {
    const candidate = { ...s, family, fast, slow, threshold };
    if (entrySignal(c, f, candidate, i)) votes++;
  }
  return votes >= required;
}

function compositeHybridVote(c: HistoricalCandle[], f: Features, s: HistoricalStrategy, i: number): boolean {
  const trend: [StrategyFamily, number, number, number][] = [
    ["ema-cross",8,34,1],["macd-trend",12,26,1],["adx-trend",14,40,18],["supertrend",10,30,18]
  ];
  const momentum: [StrategyFamily, number, number, number][] = [
    ["roc-momentum",8,30,5],["volume-momentum",20,40,1.4],["donchian-breakout",10,20,1]
  ];
  const reversal: [StrategyFamily, number, number, number][] = [
    ["bollinger-reversion",14,30,18],["zscore-reversion",14,40,18],["rsi-divergence-proxy",14,40,1]
  ];
  const count = (items: [StrategyFamily, number, number, number][]) => items.reduce((n,[family,fast,slow,threshold]) =>
    n + (entrySignal(c,f,{...s,family,fast,slow,threshold},i) ? 1 : 0),0);
  const trendVotes=count(trend), momentumVotes=count(momentum), reversalVotes=count(reversal);
  return trendVotes + momentumVotes + reversalVotes >= 4 &&
    (trendVotes >= 2 || momentumVotes >= 2 || reversalVotes >= 2);
}

function exitSignal(c: HistoricalCandle[], f: Features, s: HistoricalStrategy, i: number): boolean {
  const p = i;
  if (p < 1) return false;
  const fast = f.fastEma[p], slow = f.slowEma[p];
  switch (s.family) {
    case "rsi-reversion": return f.rsi[p] > 55;
    case "bollinger-reversion": return f.closes[p] >= sma(f.closes, s.slow, p);
    case "stochastic-reversion": return f.rsi[p] > 60;
    case "cci-reversion": case "williams-reversion": case "zscore-reversion": return fast < slow || f.rsi[p] > 60;
    default: return fast < slow;
  }
}

function percentile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))];
}

export function generateStrategyCatalog(): HistoricalStrategy[] {
  const families: { family: StrategyFamily; label: string; fast: number; slow: number; thresholds: number[]; description: string }[] = [
    {family:"sma-cross",label:"SMA Crossover",fast:8,slow:34,thresholds:[1,1,1,1,1,1,1,1,1,1],description:"Buys bullish simple moving-average crossovers."},
    {family:"ema-cross",label:"EMA Trend",fast:8,slow:34,thresholds:[1,1,1,1,1,1,1,1,1,1],description:"Follows bullish exponential moving-average trends."},
    {family:"rsi-reversion",label:"RSI Reversion",fast:14,slow:40,thresholds:[22,24,26,28,30,32,34,36,38,40],description:"Looks for RSI recovery from oversold levels."},
    {family:"bollinger-reversion",label:"Bollinger Reversion",fast:14,slow:30,thresholds:[10,12,14,16,18,20,22,24,26,28],description:"Buys rebounds below the lower Bollinger band."},
    {family:"donchian-breakout",label:"Donchian Breakout",fast:10,slow:20,thresholds:Array(10).fill(1),description:"Buys breakouts above prior range highs."},
    {family:"macd-trend",label:"MACD Trend",fast:12,slow:26,thresholds:Array(10).fill(1),description:"Follows bullish MACD signal-line crosses."},
    {family:"stochastic-reversion",label:"Stochastic Reversion",fast:14,slow:40,thresholds:[10,14,18,22,26,30,34,38,42,46],description:"Buys rebounds from low stochastic readings."},
    {family:"volume-breakout",label:"Volume Breakout",fast:20,slow:20,thresholds:[1.2,1.3,1.4,1.5,1.6,1.7,1.8,1.9,2,2.1],description:"Requires elevated volume and a range breakout."},
    {family:"atr-breakout",label:"ATR Expansion",fast:14,slow:30,thresholds:[1.5,2,2.5,3,3.5,4,4.5,5,5.5,6],description:"Enters on price expansion relative to ATR."},
    {family:"trend-pullback",label:"Trend Pullback",fast:10,slow:40,thresholds:Array(10).fill(1),description:"Buys pullbacks inside established uptrends."},
    {family:"vwap-reclaim",label:"VWAP Reclaim",fast:14,slow:30,thresholds:Array(10).fill(1),description:"Buys price reclaiming rolling volume-weighted average price."},
    {family:"supertrend",label:"Supertrend Proxy",fast:10,slow:30,thresholds:[12,14,16,18,20,22,24,26,28,30],description:"Uses an ATR channel trend flip as a Supertrend-style proxy."},
    {family:"ichimoku",label:"Ichimoku Cloud",fast:9,slow:26,thresholds:Array(10).fill(1),description:"Requires bullish conversion/base lines and price above trend."},
    {family:"roc-momentum",label:"Rate of Change",fast:8,slow:30,thresholds:[2,3,4,5,6,7,8,9,10,12],description:"Buys positive price rate-of-change acceleration."},
    {family:"cci-reversion",label:"CCI Reversion",fast:20,slow:40,thresholds:[70,80,90,100,110,120,130,140,150,160],description:"Looks for recovery after deeply negative CCI readings."},
    {family:"williams-reversion",label:"Williams %R",fast:14,slow:40,thresholds:[70,75,80,82,84,86,88,90,92,95],description:"Buys rebounds from Williams %R oversold territory."},
    {family:"keltner-breakout",label:"Keltner Breakout",fast:14,slow:30,thresholds:[10,12,14,16,18,20,22,24,26,28],description:"Buys closes above an ATR-based Keltner upper channel."},
    {family:"obv-trend",label:"OBV Trend",fast:14,slow:40,thresholds:Array(10).fill(1),description:"Combines rising on-balance volume with price trend."},
    {family:"adx-trend",label:"Trend Strength",fast:14,slow:40,thresholds:[10,12,14,16,18,20,22,24,26,28],description:"Uses normalized moving-average separation as a trend-strength proxy, not a formal ADX."},
    {family:"range-breakout",label:"Range Expansion",fast:10,slow:30,thresholds:[2,3,4,5,6,7,8,9,10,12],description:"Requires a close above a prior range with sufficient range width."},
    {family:"pivot-breakout",label:"Pivot Breakout",fast:10,slow:30,thresholds:[5,7,9,11,13,15,17,19,21,23],description:"Buys moves above a prior-session-style pivot resistance proxy."},
    {family:"squeeze-breakout",label:"Volatility Squeeze",fast:14,slow:30,thresholds:Array(10).fill(1),description:"Looks for volatility expansion after compression."},
    {family:"dual-rsi-trend",label:"Dual RSI Trend",fast:7,slow:34,thresholds:[2,3,4,5,6,7,8,9,10,12],description:"Combines RSI momentum confirmation with a bullish trend filter."},
    {family:"ema-ribbon",label:"EMA Ribbon Flip",fast:5,slow:34,thresholds:Array(10).fill(1),description:"Enters on a fast/slow EMA ribbon bullish transition."},
    {family:"volatility-expansion",label:"Volatility Expansion",fast:14,slow:34,thresholds:[5,7,9,11,13,15,17,19,21,23],description:"Requires ATR expansion and bullish price confirmation."},
    {family:"zscore-reversion",label:"Z-Score Reversion",fast:14,slow:40,thresholds:[10,12,14,16,18,20,22,24,26,28],description:"Buys a rebound from statistically stretched prices."},
    {family:"volume-momentum",label:"Volume Momentum",fast:20,slow:40,thresholds:[1.1,1.2,1.3,1.4,1.5,1.6,1.7,1.8,1.9,2],description:"Requires a volume surge, bullish trend and range break."},
    {family:"hma-trend",label:"Hull MA Trend",fast:16,slow:40,thresholds:Array(10).fill(1),description:"Uses a weighted Hull-style moving-average slope."},
    {family:"rsi-divergence-proxy",label:"RSI Reversal Proxy",fast:14,slow:40,thresholds:Array(10).fill(1),description:"Tests a simplified price/RSI reversal condition, not confirmed divergence."},
    {family:"atr-trailing-trend",label:"ATR Trend Filter",fast:14,slow:40,thresholds:[5,7,9,11,13,15,17,19,21,23],description:"Requires an uptrend and ATR-buffered price strength."}
  ];
  const stops=[0.006,0.0075,0.009,0.01,0.012,0.014,0.016,0.018,0.02,0.022];
  const targets=[0.01,0.012,0.014,0.016,0.018,0.02,0.022,0.024,0.026,0.028];
  const maxBars=[6,9,12,15,18,24,30,36,48,60];
  return families.slice(0,25).flatMap((x,fi)=>x.thresholds.map((threshold,v)=>({
    id:`${x.family}-${v+1}`,name:`${x.label} ${v+1}`,family:x.family,
    fast:Math.max(3,x.fast+(v-4)*(fi<2||fi===2||fi===6?2:0)),
    slow:Math.max(8,x.slow+(v-4)*(fi<2||fi===2||fi===6?4:fi===4||fi===7?2:0)),
    threshold,stopPct:stops[v],targetPct:targets[v],maxBars:maxBars[v],description:x.description
  })));
}


export function generateSuperStrategyCatalog(): HistoricalStrategy[] {
  return [
    {id:"super-trend",name:"SUPER TREND",family:"super-trend",fast:10,slow:34,threshold:18,stopPct:0.012,targetPct:0.024,maxBars:36,description:"Seven-way trend confirmation combining EMA, MACD, Ichimoku, trend strength, HMA, Supertrend and ATR trend filters."},
    {id:"super-momentum",name:"SUPER MOMENTUM",family:"super-momentum",fast:14,slow:30,threshold:1.5,stopPct:0.01,targetPct:0.022,maxBars:24,description:"Multi-signal momentum confirmation combining ROC, volume surges, Donchian breakouts, ATR expansion and volatility squeeze releases."},
    {id:"super-hybrid",name:"SUPER HYBRID",family:"super-hybrid",fast:14,slow:34,threshold:18,stopPct:0.012,targetPct:0.026,maxBars:36,description:"Adaptive consensus across trend, momentum and mean-reversion signal groups; requires multiple independent confirmations."}
  ];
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
  const leverage = Math.min(5, Math.max(1, config.leverage ?? 1));
  const fundingRate = Math.max(0, config.fundingRate ?? 0.0001);
  let cash = startingCash, qty = 0, entry = 0, entryTime = 0, entryIndex = 0, borrowed = 0;
  let positionCost = 0, feesPaid = 0, fundingPaid = 0, liquidationCount = 0, peakEquity = startingCash, maxDd = 0, exposureBars = 0;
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
    const funding = qty * entry * fundingRate * Math.max(0, candles[i].time - entryTime) / 28_800;
    feesPaid += fee; fundingPaid += funding;
    cash += gross - borrowed - fee - funding;
    const tradePnl = gross - borrowed - fee - funding - positionCost;
    if (reason === "liquidation") liquidationCount++;
    const net = tradePnl / Math.max(1e-12, positionCost);
    trades.push({ entryTime, exitTime: candles[i].time, entryPrice: entry,
      exitPrice: fill, netReturnPct: net * 100, pnl: tradePnl,
      barsHeld: i - entryIndex, reason });
    qty = 0; entry = 0; entryTime = 0; entryIndex = 0; positionCost = 0; borrowed = 0; pendingExit = null;
  };

  for (let i = startIndex; i <= endIndex; i++) {
    const c = candles[i];
    const day = Math.floor(c.time / 86400);
    if (day !== lastDay) {
      daily.set(lastDay, (cash + qty * candles[i - 1].close - borrowed - (qty > 0 ? qty * entry * fundingRate * Math.max(0, candles[i - 1].time - entryTime) / 28_800 : 0) - dayStartEquity) / Math.max(1e-12, dayStartEquity) * 100);
      dayStartEquity = cash + qty * c.open - borrowed - (qty > 0 ? qty * entry * fundingRate * Math.max(0, c.time - entryTime) / 28_800 : 0);
      lastDay = day;
    }

    if (qty === 0 && !pendingEntry && (config.entrySignals ? config.entrySignals[i] === true : entrySignal(candles, f, strategy, i))) pendingEntry = true;

    if (pendingEntry && qty === 0) {
      const fill = c.open * (1 + slip);
      const spend = cash * risk;
      const fee = spend * feeRate;
      const units = (spend - fee) * leverage / fill;
      if (units > 0 && Number.isFinite(units)) {
        cash -= spend; qty = units; entry = fill; entryTime = c.time; entryIndex = i;
        positionCost = spend; borrowed = Math.max(0, units * fill - spend); feesPaid += fee;
      }
      pendingEntry = false;
    }

    if (qty > 0) {
      exposureBars++;
      const stop = entry * (1 - strategy.stopPct);
      const target = entry * (1 + strategy.targetPct);
      const liquidationPrice = leverage > 1 ? entry * (1 - (1 / leverage - 0.005)) : 0;
      // Conservative intrabar assumption: liquidation/stop is processed before targets.
      if (leverage > 1 && c.low <= liquidationPrice) closePosition(i, Math.min(c.open, liquidationPrice), "liquidation");
      else if (c.low <= stop) closePosition(i, Math.min(c.open, stop), "stop");
      else if (c.high >= target) closePosition(i, Math.max(c.open, target), "target");
      else if (pendingExit) closePosition(i, c.open, pendingExit);
      else if (i - entryIndex >= strategy.maxBars) closePosition(i, c.close, "time");
      else if (exitSignal(candles, f, strategy, i)) pendingExit = "signal";
    }
    const accruedFunding = qty > 0 ? qty * entry * fundingRate * Math.max(0, c.time - entryTime) / 28_800 : 0;
    const equity = cash + qty * c.close - borrowed - accruedFunding;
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
    feesPaid, fundingPaid, liquidationCount, leverage, trades, equityCurve: curve,
  };
}
