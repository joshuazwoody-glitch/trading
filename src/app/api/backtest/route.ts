import { NextResponse } from "next/server";
import { DEFAULT_BACKTEST_CONFIG, generateSuperStrategyCatalog, runHistoricalBacktest, validateHistoricalCandles, type HistoricalCandle } from "@/lib/historicalBacktest";
import { trainNeuralSignals, type NeuralProfile } from "@/lib/neuralSuperStrategies";
export const runtime = "nodejs";
export const maxDuration = 300;
const INTERVAL_SECONDS: Record<string, number> = { "5m": 300, "15m": 900, "1h": 3600 };
const PRODUCTS: Record<string, string> = { XRPUSD:"XRP-USD", BTCUSD:"BTC-USD", ETHUSD:"ETH-USD", SOLUSD:"SOL-USD", DOGEUSD:"DOGE-USD", ADAUSD:"ADA-USD", LINKUSD:"LINK-USD" };
const cache = new Map<string, { expires:number; candles:HistoricalCandle[] }>();
async function loadCandles(symbol:string, interval:string, days:number) {
 const product=PRODUCTS[symbol]; if(!product) throw new Error("Unsupported Coinbase USD market.");
 const key=product+":"+interval+":"+days; const cached=cache.get(key); if(cached && cached.expires>Date.now()) return cached.candles;
 const granularity=INTERVAL_SECONDS[interval]; const endTime=Math.floor(Date.now()/1000/granularity)*granularity; let cursor=endTime-days*86400;
 const rows:HistoricalCandle[]=[]; let pages=0;
 while(cursor<endTime && pages<500) {
  const windowEnd=Math.min(endTime,cursor+granularity*300);
  const url=new URL("https://api.exchange.coinbase.com/products/"+product+"/candles");
  url.searchParams.set("granularity",String(granularity)); url.searchParams.set("start",new Date(cursor*1000).toISOString()); url.searchParams.set("end",new Date(windowEnd*1000).toISOString());
  let response:Response|null=null;
  for(let attempt=0;attempt<4;attempt++){ response=await fetch(url,{cache:"no-store",headers:{Accept:"application/json","User-Agent":"CryptoArena-PaperResearch/1.0"},signal:AbortSignal.timeout(20000)}); if(response.ok) break; if(response.status!==429 && response.status<500) throw new Error("Coinbase market data returned HTTP "+response.status+" for "+product+"."); await new Promise(resolve=>setTimeout(resolve,750*(attempt+1))); }
  if(!response?.ok) throw new Error("Coinbase market data is temporarily rate-limiting requests.");
  const batch=await response.json() as unknown[][];
  for(const row of batch){ if(!Array.isArray(row)||row.length<6) continue; rows.push({time:Number(row[0]),low:Number(row[1]),high:Number(row[2]),open:Number(row[3]),close:Number(row[4]),volume:Number(row[5])}); }
  cursor=windowEnd; pages++; await new Promise(resolve=>setTimeout(resolve,120));
 }
 if(pages>=500 && cursor<endTime) throw new Error("Historical data request exceeded the pagination safety limit.");
 const candles=validateHistoricalCandles(rows); if(candles.length<500) throw new Error("Coinbase returned only "+candles.length+" valid candles for "+product+"; try another market or interval.");
 cache.set(key,{expires:Date.now()+6*60*60_000,candles}); return candles;
}
export async function POST(request:Request){ try {
 const body=await request.json().catch(()=>({})); const symbol=String(body.symbol||"XRPUSD").toUpperCase(); const interval=String(body.interval||"15m");
 const days=Math.max(30,Math.min(365,Math.round(Number(body.days)||365))); const startingCash=Math.max(100,Math.min(1000000,Number(body.startingCash)||10000));
 const feeInput=Number(body.feeRate), slipInput=Number(body.slippageRate); const feeRate=Number.isFinite(feeInput)?Math.max(0,Math.min(.01,feeInput)):.001; const slippageRate=Number.isFinite(slipInput)?Math.max(0,Math.min(.01,slipInput)):.0005;
 const levInput=Number(body.leverage); const leverage=Number.isFinite(levInput)?Math.max(1,Math.min(5,levInput)):1; const fundInput=Number(body.fundingRate); const fundingRate=Number.isFinite(fundInput)?Math.max(0,Math.min(.005,fundInput)):.0001;
 if(!PRODUCTS[symbol]) return NextResponse.json({error:"Unsupported market. Choose a listed Coinbase USD pair."},{status:400}); if(!INTERVAL_SECONDS[interval]) return NextResponse.json({error:"Choose 5m, 15m, or 1h candles."},{status:400});
 const candles=await loadCandles(symbol,interval,days); const warmup=Math.max(100,Math.floor(candles.length*.05)); const trainEnd=Math.floor(candles.length*.60)-1; const validationEnd=Math.floor(candles.length*.80)-1; const testStart=validationEnd+1;
 if(trainEnd<=warmup||testStart>=candles.length-10) throw new Error("Not enough candles for chronological train, validation, and test windows.");
 const config={...DEFAULT_BACKTEST_CONFIG,startingCash,feeRate,slippageRate,leverage,fundingRate};
 const results=generateSuperStrategyCatalog().map(strategy=>{
  const profile:NeuralProfile = strategy.id==="super-trend"?"trend":strategy.id==="super-momentum"?"momentum":"hybrid";
  const neural=trainNeuralSignals(candles,trainEnd,profile);
  const neuralConfig={...config,entrySignals:neural.signals};
  const train=runHistoricalBacktest(candles,strategy,{...neuralConfig,startIndex:warmup,endIndex:trainEnd}); const validation=runHistoricalBacktest(candles,strategy,{...neuralConfig,startIndex:trainEnd+1,endIndex:validationEnd}); const test=runHistoricalBacktest(candles,strategy,{...neuralConfig,startIndex:testStart,endIndex:candles.length-1}); const full=runHistoricalBacktest(candles,strategy,{...neuralConfig,startIndex:1,endIndex:candles.length-1});
  return {id:strategy.id,name:strategy.name,family:strategy.family,description:strategy.description??"",neural:neural.diagnostics,market:symbol,leverage,params:{fast:strategy.fast,slow:strategy.slow,threshold:strategy.threshold,stopPct:strategy.stopPct,targetPct:strategy.targetPct,maxBars:strategy.maxBars},
   train:{returnPct:train.totalReturnPct,drawdownPct:train.maxDrawdownPct,trades:train.tradeCount,winRatePct:train.winRatePct},validation:{returnPct:validation.totalReturnPct,drawdownPct:validation.maxDrawdownPct,trades:validation.tradeCount,winRatePct:validation.winRatePct},
   full:{returnPct:full.totalReturnPct,drawdownPct:full.maxDrawdownPct,winRatePct:full.winRatePct,trades:full.tradeCount,tradesPerDay:full.tradesPerDay,onePctNetTrades:full.targetOnePctTrades,onePctDays:full.targetOnePctDays,profitableDaysPct:full.profitableDaysPct,averageTradePct:full.averageTradePct,feesPaid:full.feesPaid,fundingPaid:full.fundingPaid,liquidationCount:full.liquidationCount},
   test:{returnPct:test.totalReturnPct,drawdownPct:test.maxDrawdownPct,winRatePct:test.winRatePct,profitFactor:Number.isFinite(test.profitFactor)?test.profitFactor:null,trades:test.tradeCount,tradesPerDay:test.tradesPerDay,onePctNetTrades:test.targetOnePctTrades,onePctDays:test.targetOnePctDays,profitableDaysPct:test.profitableDaysPct,averageTradePct:test.averageTradePct,feesPaid:test.feesPaid,fundingPaid:test.fundingPaid,liquidationCount:test.liquidationCount,maxConsecutiveLosses:test.maxConsecutiveLosses,exposurePct:test.exposurePct},consistency:train.totalReturnPct>0&&validation.totalReturnPct>0&&test.totalReturnPct>0};
 }).sort((a,b)=>b.test.returnPct-a.test.returnPct||a.test.drawdownPct-b.test.drawdownPct||(b.test.profitFactor??0)-(a.test.profitFactor??0));
 return NextResponse.json({symbol,product:PRODUCTS[symbol],quoteCurrency:"USD",interval,daysRequested:days,actualDays:(candles[candles.length-1].time-candles[0].time)/86400,candles:candles.length,from:new Date(candles[0].time*1000).toISOString(),to:new Date(candles[candles.length-1].time*1000).toISOString(),splits:{train:[warmup,trainEnd],validation:[trainEnd+1,validationEnd],test:[testStart,candles.length-1]},assumptions:{startingCash,feeRate,slippageRate,fundingRate,longOnly:true,leverage,marginModel:"isolated-margin approximation with 0.5% maintenance margin",fill:"next candle open",intrabarConflict:"liquidation then stop then target",provider:"Coinbase Exchange public spot candles (USD quote)"},results});
 } catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Backtest failed."},{status:502});} }