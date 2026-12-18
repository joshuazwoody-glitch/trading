"use client";
import { useMemo, useState } from "react";

type Result = {
  id:string; name:string; family:string; description:string; market:string; leverage:number; params:Record<string,number>;
  train:{returnPct:number;drawdownPct:number;trades:number;winRatePct:number};
  validation:{returnPct:number;drawdownPct:number;trades:number;winRatePct:number};
  full:{returnPct:number;drawdownPct:number;winRatePct:number;trades:number;tradesPerDay:number;onePctNetTrades:number;onePctDays:number;profitableDaysPct:number;averageTradePct:number;feesPaid:number;fundingPaid:number;liquidationCount:number};
  test:{returnPct:number;drawdownPct:number;winRatePct:number;profitFactor:number|null;trades:number;tradesPerDay:number;onePctNetTrades:number;onePctDays:number;profitableDaysPct:number;averageTradePct:number;feesPaid:number;fundingPaid:number;liquidationCount:number;maxConsecutiveLosses:number;exposurePct:number};
  consistency:boolean;
};
type Report={symbol:string;interval:string;daysRequested:number;candles:number;from:string;to:string;assumptions:{startingCash:number;feeRate:number;slippageRate:number;fundingRate:number;leverage:number;marginModel:string;fill:string;intrabarConflict:string;provider:string};results:Result[];error?:string};
const pct=(n:number)=>`${n>=0?"+":""}${n.toFixed(2)}%`;
const money=(n:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2}).format(n||0);

export default function BacktestPage(){
 const [symbol,setSymbol]=useState("XRPUSDT"),[interval,setInterval]=useState("15m"),[days,setDays]=useState("365"),[leverage,setLeverage]=useState("1");
 const [fee,setFee]=useState("0.10"),[slippage,setSlippage]=useState("0.05"),[cash,setCash]=useState("10000");
 const [report,setReport]=useState<Report|null>(null),[selected,setSelected]=useState<string|null>(null);
 const [loading,setLoading]=useState(false),[error,setError]=useState("");
 const chosen=useMemo(()=>report?.results.find(x=>x.id===selected)||report?.results[0]||null,[report,selected]);
 async function run(){
  setLoading(true);setError("");setReport(null);setSelected(null);
  try{
   const res=await fetch("/api/backtest",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({symbol,interval,days:Number(days),startingCash:Number(cash),feeRate:Number(fee)/100,slippageRate:Number(slippage)/100,leverage:Number(leverage),fundingRate:0.0001})});
   const data=await res.json();if(!res.ok||data.error)throw new Error(data.error||"Backtest failed.");
   setReport(data);setSelected(data.results?.[0]?.id||null);
  }catch(e){setError(e instanceof Error?e.message:"Unable to run the backtest.");}finally{setLoading(false);}
 }
 return <main className="mx-auto max-w-[1600px] p-4 md:p-8">
  <header className="mb-7 flex flex-wrap items-start justify-between gap-4">
   <div><a href="/" className="text-sm text-cyan-400 hover:underline">← Crypto Arena</a><div className="mt-4 text-xs font-bold tracking-[.3em] text-cyan-400">RESEARCH LAB / HISTORICAL SIMULATION</div><h1 className="mt-2 text-4xl font-black">STRATEGY <span className="text-cyan-400">BACKTEST</span></h1><p className="mt-2 text-sm text-slate-400">Compare 250 strategies across 25 signal families on historical crypto candles.</p></div>
   <div className="rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-xs text-slate-400"><b className="text-emerald-300">PAPER RESEARCH ONLY</b><div>Leveraged isolated-margin approximation; no wallet or live orders.</div></div>
  </header>
  <section className="mb-6 grid grid-cols-2 gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4 md:grid-cols-3 xl:grid-cols-6">
   <label className="text-xs text-slate-400">Market<select value={symbol} onChange={e=>setSymbol(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm text-white"><option value="XRPUSDT">XRP / USDT</option><option value="BTCUSDT">BTC / USDT</option><option value="ETHUSDT">ETH / USDT</option><option value="SOLUSDT">SOL / USDT</option><option value="BNBUSDT">BNB / USDT</option><option value="DOGEUSDT">DOGE / USDT</option><option value="ADAUSDT">ADA / USDT</option><option value="LINKUSDT">LINK / USDT</option></select></label>
   <label className="text-xs text-slate-400">Candle interval<select value={interval} onChange={e=>setInterval(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm text-white"><option value="5m">5 minutes</option><option value="15m">15 minutes</option><option value="1h">1 hour</option></select></label>
   <label className="text-xs text-slate-400">History<select value={days} onChange={e=>setDays(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm text-white"><option value="90">90 days</option><option value="180">180 days</option><option value="365">1 year</option></select></label>
   <label className="text-xs text-slate-400">Paper leverage<select value={leverage} onChange={e=>setLeverage(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm text-white"><option value="1">1× (spot)</option><option value="2">2× isolated</option><option value="3">3× isolated</option><option value="5">5× isolated</option></select></label>\n   <label className="text-xs text-slate-400">Starting balance<input type="number" min="100" value={cash} onChange={e=>setCash(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm text-white"/></label>
   <label className="text-xs text-slate-400">Fee per side (%)<input type="number" min="0" max="1" step="0.01" value={fee} onChange={e=>setFee(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm text-white"/></label>
   <label className="text-xs text-slate-400">Slippage per side (%)<input type="number" min="0" max="1" step="0.01" value={slippage} onChange={e=>setSlippage(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm text-white"/></label>
   <div className="col-span-2 flex items-end md:col-span-3 xl:col-span-6"><button onClick={run} disabled={loading} className="rounded-lg bg-cyan-400 px-5 py-3 text-sm font-black text-slate-950 disabled:opacity-60">{loading?"Downloading candles + testing 250 strategies…":"RUN 250-STRATEGY TOURNAMENT"}</button><span className="ml-3 self-center text-xs text-slate-500">First run may take a few seconds.</span></div>
  </section>
  {error&&<div className="mb-5 rounded-lg border border-rose-900 bg-rose-950/40 p-4 text-sm text-rose-200">{error}</div>}
  {report&&<>
   <section className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4"><div className="text-xs text-slate-500">STRATEGIES TESTED</div><div className="mt-2 text-2xl font-bold">{report.results.length}</div></div>
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4"><div className="text-xs text-slate-500">VALID CANDLES</div><div className="mt-2 text-2xl font-bold">{report.candles.toLocaleString()}</div></div>
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4"><div className="text-xs text-slate-500">DATA WINDOW</div><div className="mt-2 text-sm font-bold">{new Date(report.from).toLocaleDateString()} – {new Date(report.to).toLocaleDateString()}</div></div>
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4"><div className="text-xs text-slate-500">BEST TEST RESULT</div><div className={`mt-2 text-2xl font-bold ${(report.results[0]?.test.returnPct||0)>=0?"text-emerald-400":"text-rose-400"}`}>{report.results[0]?pct(report.results[0].test.returnPct):"—"}</div><div className="mt-1 truncate text-xs text-slate-400">{report.results[0]?.name}</div></div>
   </section>
   <section className="mb-5 grid grid-cols-1 gap-4 xl:grid-cols-[1.5fr_.8fr]">
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/70"><div className="border-b border-slate-800 p-4"><h2 className="font-bold">250-BOT OUT-OF-SAMPLE LEADERBOARD</h2><p className="mt-1 text-xs text-slate-500">Ranked by final holdout net return after fees and slippage.</p></div>
     <div className="max-h-[680px] overflow-auto"><table className="w-full min-w-[900px] text-xs"><thead className="sticky top-0 bg-slate-950 text-slate-500"><tr>{["#","STRATEGY","MARKET","LEVERAGE","FULL NET","TEST NET","TEST DD","WIN RATE","PROFIT FACTOR","TRADES/DAY","1% TRADES","LIQUIDATIONS"].map(x=><th key={x} className="p-3 text-left font-medium">{x}</th>)}</tr></thead>
      <tbody>{report.results.map((r,i)=><tr key={r.id} onClick={()=>setSelected(r.id)} className={`cursor-pointer border-t border-slate-800/70 hover:bg-slate-800/60 ${chosen?.id===r.id?"bg-cyan-950/30":""}`}><td className="p-3 text-slate-500">{i+1}</td><td className="p-3"><b>{r.name}</b><div className="text-[10px] text-slate-500">{r.family}</div></td><td className="p-3">{r.market}</td><td className="p-3">{r.leverage}×</td><td className={`p-3 font-bold ${r.full.returnPct>=0?"text-emerald-400":"text-rose-400"}`}>{pct(r.full.returnPct)}</td><td className={`p-3 font-bold ${r.test.returnPct>=0?"text-emerald-400":"text-rose-400"}`}>{pct(r.test.returnPct)}</td><td className="p-3 text-rose-300">{r.test.drawdownPct.toFixed(2)}%</td><td className="p-3">{r.test.winRatePct.toFixed(1)}%</td><td className="p-3">{r.test.profitFactor===null?"∞":r.test.profitFactor.toFixed(2)}</td><td className="p-3">{r.test.tradesPerDay.toFixed(2)}</td><td className="p-3">{r.test.onePctNetTrades}</td><td className="p-3">{r.test.liquidationCount}</td></tr>)}</tbody></table></div>
    </div>
    <aside className="space-y-4">
     {chosen&&<div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4"><div className="text-xs font-bold tracking-widest text-cyan-300">SELECTED STRATEGY</div><h2 className="mt-2 text-xl font-black">{chosen.name}</h2><p className="mt-1 text-xs text-slate-500">{chosen.family} · {chosen.market} · {chosen.leverage}× · {chosen.id}</p><p className="mt-3 text-sm text-slate-300">{chosen.description}</p>
      <div className="mt-4 grid grid-cols-2 gap-2 text-sm"><div className="rounded-lg bg-slate-950 p-3"><div className="text-[10px] text-slate-500">TEST RETURN</div><b className={chosen.test.returnPct>=0?"text-emerald-400":"text-rose-400"}>{pct(chosen.test.returnPct)}</b></div><div className="rounded-lg bg-slate-950 p-3"><div className="text-[10px] text-slate-500">TEST DRAWDOWN</div><b>{chosen.test.drawdownPct.toFixed(2)}%</b></div><div className="rounded-lg bg-slate-950 p-3"><div className="text-[10px] text-slate-500">TRADES</div><b>{chosen.test.trades}</b></div><div className="rounded-lg bg-slate-950 p-3"><div className="text-[10px] text-slate-500">AVG TRADE</div><b>{pct(chosen.test.averageTradePct)}</b></div></div>
      <div className="mt-4 text-xs text-slate-400">Parameters</div><pre className="mt-2 overflow-auto rounded-lg bg-slate-950 p-3 text-xs text-cyan-100">{JSON.stringify(chosen.params,null,2)}</pre>
      <div className="mt-4 space-y-2 text-xs"><div className="flex justify-between border-b border-slate-800 pb-2"><span className="text-slate-500">Full selected history</span><span>{pct(chosen.full.returnPct)} · {chosen.full.trades} trades · {chosen.full.tradesPerDay.toFixed(2)}/day</span></div>{(["train","validation","test"] as const).map(k=><div key={k} className="flex justify-between border-b border-slate-800 pb-2"><span className="capitalize text-slate-500">{k}</span><span>{pct(chosen[k].returnPct)} · {chosen[k].trades} trades · {chosen[k].winRatePct.toFixed(1)}% wins</span></div>)}</div>
      <div className="mt-4 space-y-1 text-xs text-slate-400"><div>Fees paid in test: {money(chosen.test.feesPaid)}</div><div>Funding paid in test: {money(chosen.test.fundingPaid)}</div><div>Liquidations in test: {chosen.test.liquidationCount}</div><div>Full-history 1% net trades: {chosen.full.onePctNetTrades}</div><div>Full-history days ≥1%: {chosen.full.onePctDays}</div><div>Full-history profitable days: {chosen.full.profitableDaysPct.toFixed(1)}%</div><div>Test profitable days: {chosen.test.profitableDaysPct.toFixed(1)}%</div><div>Max losing streak: {chosen.test.maxConsecutiveLosses}</div><div>Time in market: {chosen.test.exposurePct.toFixed(1)}%</div></div>
     </div>}
     <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4"><h3 className="font-bold">SIMULATION ASSUMPTIONS</h3><div className="mt-3 space-y-2 text-xs text-slate-400"><div>Starting balance: {money(report.assumptions.startingCash)}</div><div>Fees per side: {(report.assumptions.feeRate*100).toFixed(3)}%</div><div>Slippage per side: {(report.assumptions.slippageRate*100).toFixed(3)}%</div><div>Leverage: {report.assumptions.leverage}×</div><div>Funding per 8h: {(report.assumptions.fundingRate*100).toFixed(3)}%</div><div>Margin model: {report.assumptions.marginModel}</div><div>Execution: {report.assumptions.fill}</div><div>Intrabar conflict: {report.assumptions.intrabarConflict}</div><div>Long-only isolated-margin simulation</div><div>Feed: {report.assumptions.provider}</div></div></div>
    </aside>
   </section>
  </>}
  <div className="mt-8 rounded-xl border border-amber-900/60 bg-amber-950/20 p-4 text-xs leading-6 text-amber-100/80">Historical simulation is not a forecast or proof of future profitability. The leaderboard is ranked on a chronological holdout, but strategy variants can still overfit by chance. OHLC candles cannot reveal exact intrabar ordering. The simulator applies a simplified isolated-margin liquidation estimate and a configurable funding assumption; real exchange margin tiers, mark-price rules, funding schedules, borrow costs and slippage can differ materially. Shorts are not included in this version. This page has no live-trading capability.</div>
 </main>;
}
