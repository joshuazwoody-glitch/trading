import db from "./db";
import { strategies } from "./strategies";
import type { MarketAsset } from "./types";

const FEE = 0.001;
const ROUND_MS = 60 * 60 * 1000;
let market: MarketAsset[] = [];
let lastPoll = 0;
let lastTick = 0;
let running = false;
let speed = 1;
let trending = new Set<string>();
let socialCount = 0;

db.exec(`
CREATE TABLE IF NOT EXISTS tournament_meta (
  id INTEGER PRIMARY KEY CHECK(id=1),
  stage TEXT NOT NULL,
  round_no INTEGER NOT NULL,
  active_ids TEXT NOT NULL,
  champion_id INTEGER,
  elapsed_ms INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS round_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_no INTEGER NOT NULL,
  bot_id INTEGER NOT NULL,
  opponent_id INTEGER,
  pnl REAL NOT NULL,
  outcome TEXT NOT NULL,
  rank INTEGER NOT NULL,
  UNIQUE(round_no, bot_id)
);
`);
db.prepare("INSERT OR IGNORE INTO tournament_meta(id,stage,round_no,active_ids,champion_id,elapsed_ms) VALUES(1,'SEEDING',0,?,NULL,0)")
  .run(JSON.stringify(strategies.map(s => s.id)));

type TournamentRow = { stage: string; round_no: number; active_ids: string; champion_id: number | null; elapsed_ms: number };
const meta = () => db.prepare("SELECT * FROM tournament_meta WHERE id=1").get() as TournamentRow;
const saveMeta = (stage: string, roundNo: number, ids: number[], champion: number | null, elapsed: number) =>
  db.prepare("UPDATE tournament_meta SET stage=?,round_no=?,active_ids=?,champion_id=?,elapsed_ms=? WHERE id=1")
    .run(stage, roundNo, JSON.stringify(ids), champion, elapsed);
const activeIds = () => JSON.parse(meta().active_ids) as number[];

async function getJson(url: string) {
  const r = await fetch(url, { cache: "no-store", headers: { "User-Agent": "CryptoArenaS2/1.0" }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error("Feed returned " + r.status);
  return r.json();
}
export async function pollMarket(force = false) {
  if (!force && Date.now() - lastPoll < 20000) return market;
  const [binance, gecko, reddit] = await Promise.allSettled([
    getJson("https://api.binance.com/api/v3/ticker/24hr"),
    getJson("https://api.coingecko.com/api/v3/search/trending"),
    getJson("https://www.reddit.com/r/CryptoCurrency/hot.json?limit=40")
  ]);
  if (binance.status === "fulfilled") {
    const allowed = new Set(["BTC","ETH","SOL","DOGE","PEPE","SUI","AVAX","XRP","LINK","ADA","BNB","TRX"]);
    market = (binance.value as any[]).filter(x => x.symbol.endsWith("USDT") && allowed.has(x.symbol.slice(0,-4)))
      .map(x => ({ symbol:x.symbol.slice(0,-4), price:+x.lastPrice, quoteVolume:+x.quoteVolume, priceChangePercent:+x.priceChangePercent, highPrice:+x.highPrice, lowPrice:+x.lowPrice, tradeCount:+x.count }))
      .filter(x => Number.isFinite(x.price) && x.price > 0);
  }
  if (gecko.status === "fulfilled") trending = new Set((gecko.value?.coins || []).map((x:any) => String(x.item?.symbol || "").toUpperCase()));
  if (reddit.status === "fulfilled") {
    const posts = reddit.value?.data?.children || [];
    socialCount = posts.length;
    const words = posts.map((x:any) => String(x.data?.title || "").toUpperCase()).join(" ");
    for (const a of market) if (words.includes(a.symbol)) trending.add(a.symbol);
  }
  lastPoll = Date.now();
  db.prepare("INSERT INTO snapshots(created_at,payload) VALUES(?,?)").run(new Date().toISOString(), JSON.stringify({market,trending:[...trending],socialCount}));
  return market;
}
function signal(s:any, a:MarketAsset, btc?:MarketAsset) {
  const range = a.highPrice > a.lowPrice ? (a.price-a.lowPrice)/(a.highPrice-a.lowPrice) : .5;
  const rel = a.priceChangePercent - (btc?.priceChangePercent || 0);
  let ok = a.quoteVolume >= s.minLiquidityUsd && a.priceChangePercent >= s.momentumFloorPct;
  if (s.family.includes("Social")) ok = a.quoteVolume >= s.minLiquidityUsd && (trending.has(a.symbol) || a.priceChangePercent >= s.momentumFloorPct*2);
  if (s.family.includes("Relative")) ok = a.quoteVolume >= s.minLiquidityUsd && rel > .5;
  if (s.family.includes("Dip") || s.family.includes("Pullback")) ok = a.quoteVolume >= s.minLiquidityUsd && range > .35 && range < .85 && a.priceChangePercent > 0;
  if (s.family.includes("Range") || s.family.includes("Breakout")) ok = a.quoteVolume >= s.minLiquidityUsd && range > .82 && a.priceChangePercent > 0;
  if (s.family.includes("Trade") || s.family.includes("Order")) ok = a.quoteVolume >= s.minLiquidityUsd && a.tradeCount > 10000 && a.priceChangePercent > 0;
  return { buy:ok, sell:false, reason:ok ? s.family+" filters passed" : "Entry filters not met" };
}
async function aiSignals() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return new Map<number,{buy:boolean;sell:boolean;reason:string}>();
  const captains = strategies.filter(s => s.kind === "AI" && activeIds().includes(s.id));
  if (!captains.length) return new Map<number,{buy:boolean;sell:boolean;reason:string}>();
  const prompt = "You are a conservative paper-trading signal classifier. Return ONLY a JSON array with objects {id,action,reason}. action must be BUY, SELL, or HOLD. Only use supplied symbols; no leverage; do not invent data. Base decisions on liquidity and observed momentum.\nStrategies: "+JSON.stringify(captains.map(s=>({id:s.id,name:s.name,thesis:s.thesis,entry:s.entry})))+"\nMarket: "+JSON.stringify(market);
  try {
    const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent?key="+encodeURIComponent(key), {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{temperature:.1,responseMimeType:"application/json"}}),
      signal:AbortSignal.timeout(12000)
    });
    if (!response.ok) return new Map();
    const body:any = await response.json();
    const parsed = JSON.parse(String(body.candidates?.[0]?.content?.parts?.[0]?.text || "[]").replace(/\x60\x60\x60(?:json)?/g,"").trim());
    const entries = (Array.isArray(parsed) ? parsed : []).filter((x:any)=>captains.some(s=>s.id===Number(x.id)))
      .map((x:any)=>[Number(x.id),{buy:x.action==="BUY",sell:x.action==="SELL",reason:"AI Captain: "+String(x.reason||x.action).slice(0,180)}]);
    return new Map<number,{buy:boolean;sell:boolean;reason:string}>(entries as [number,{buy:boolean;sell:boolean;reason:string}][]);
  } catch { return new Map<number,{buy:boolean;sell:boolean;reason:string}>(); }
}
function liquidate(ids:number[], reason:string) {
  const get = db.prepare("SELECT * FROM bot_state WHERE bot_id=?");
  const close = db.prepare("INSERT INTO trades(bot_id,symbol,side,qty,price,fee,reason,created_at) VALUES(?,?,?,?,?,?,?,?)");
  for (const id of ids) {
    const r:any = get.get(id);
    let cash = r.cash;
    const asset = market.find(a=>a.symbol===r.symbol);
    if (r.qty>0 && asset) {
      const gross=r.qty*asset.price, fee=gross*FEE;
      cash += gross-fee;
      close.run(id,asset.symbol,"SELL",r.qty,asset.price,fee,reason,new Date().toISOString());
    }
    db.prepare("UPDATE bot_state SET cash=?,qty=0,avg_entry=0,peak_price=0,equity=?,pnl=?,last_signal=?,last_reason=? WHERE bot_id=?")
      .run(cash,cash,cash-1000,"SELL",reason,id);
  }
}
function resetBotStates(ids:number[], reason:string) {
  const update=db.prepare("UPDATE bot_state SET cash=1000,qty=0,avg_entry=0,peak_price=0,equity=1000,pnl=0,exposure=0,wins=0,losses=0,last_signal='HOLD',last_reason=?,symbol=NULL WHERE bot_id=?");
  const tx=db.transaction((list:number[])=>list.forEach(id=>update.run(reason,id)));
  tx(ids);
}
function finishRound() {
  const m=meta(), ids=activeIds();
  liquidate(ids,"Round "+m.round_no+" forced liquidation");
  const ranked:any[] = ids.map(id=>db.prepare("SELECT bot_id,pnl,equity,exposure FROM bot_state WHERE bot_id=?").get(id))
    .sort((a:any,b:any)=>b.pnl-a.pnl || b.equity-a.equity || a.bot_id-b.bot_id);
  const insert=db.prepare("INSERT OR REPLACE INTO round_results(round_no,bot_id,opponent_id,pnl,outcome,rank) VALUES(?,?,?,?,?,?)");
  let survivors:number[]=[];
  if (m.round_no===0) {
    ranked.forEach((r,i)=>{ const won=i<64; insert.run(0,r.bot_id,null,r.pnl,won?"QUALIFIED":"ELIMINATED",i+1); if(won)survivors.push(r.bot_id); });
  } else {
    for(let i=0;i<ranked.length;i+=2) {
      const left=ranked[i], right=ranked[i+1];
      if(!right){survivors.push(left.bot_id);insert.run(m.round_no,left.bot_id,null,left.pnl,"BYE",i+1);continue;}
      const winner=left.pnl>right.pnl || (left.pnl===right.pnl && (left.equity>right.equity || (left.equity===right.equity && left.bot_id<right.bot_id))) ? left : right;
      const loser=winner.bot_id===left.bot_id?right:left;
      survivors.push(winner.bot_id);
      insert.run(m.round_no,left.bot_id,right.bot_id,left.pnl,winner.bot_id===left.bot_id?"WON":"ELIMINATED",i+1);
      insert.run(m.round_no,right.bot_id,left.bot_id,right.pnl,winner.bot_id===right.bot_id?"WON":"ELIMINATED",i+2);
    }
  }
  if(survivors.length===1) {
    saveMeta("CHAMPION",m.round_no,survivors,survivors[0],ROUND_MS);
    running=false;
    return;
  }
  const nextRound=m.round_no+1;
  const stage=survivors.length===64?"ROUND OF 64":survivors.length===32?"ROUND OF 32":survivors.length===16?"ROUND OF 16":survivors.length===8?"QUARTERFINALS":survivors.length===4?"SEMIFINALS":survivors.length===2?"FINAL":"ROUND "+survivors.length;
  resetBotStates(survivors,"Qualified for "+stage);
  saveMeta(stage,nextRound,survivors,null,0);
}
export async function tick() {
  await pollMarket();
  if(!running || !market.length || lastTick===lastPoll) return;
  lastTick=lastPoll;
  const ids=new Set(activeIds());
  const ai=await aiSignals();
  const btc=market.find(a=>a.symbol==="BTC");
  const get=db.prepare("SELECT * FROM bot_state WHERE bot_id=?");
  const update=db.prepare("UPDATE bot_state SET cash=?,qty=?,avg_entry=?,peak_price=?,equity=?,pnl=?,exposure=?,last_signal=?,last_reason=?,symbol=? WHERE bot_id=?");
  const log=db.prepare("INSERT INTO trades(bot_id,symbol,side,qty,price,fee,reason,created_at) VALUES(?,?,?,?,?,?,?,?)");
  for(const s of strategies) {
    if(!ids.has(s.id)) continue;
    const r:any=get.get(s.id);
    const held=market.find(a=>a.symbol===r.symbol);
    const asset=held || market.filter(a=>a.quoteVolume>=s.minLiquidityUsd).sort((a,b)=>b.priceChangePercent-a.priceChangePercent)[0];
    if(!asset) continue;
    const d=ai.get(s.id)||signal(s,asset,btc);
    let cash=r.cash,qty=r.qty,avg=r.avg_entry,peak=r.peak_price||r.avg_entry,wins=r.wins,losses=r.losses,action="HOLD",reason=d.reason;
    if(qty>0) {
      const ret=asset.price/avg-1;
      const stop=ret<=-s.stopLossPct; peak=Math.max(peak,asset.price);
      const target=s.takeProfitPct!==null&&ret>=s.takeProfitPct;
      const trail=s.trailingStopPct>0&&peak>=avg*1.03&&asset.price<=peak*(1-s.trailingStopPct);
      const invalidation=!d.buy&&ret<0;
      if(stop||target||trail||invalidation||d.sell) {
        const gross=qty*asset.price,fee=gross*FEE;cash+=gross-fee;
        log.run(s.id,asset.symbol,"SELL",qty,asset.price,fee,stop?"stop-loss":target?"take-profit":trail?"trailing-stop":d.sell?"AI sell":"momentum invalidation",new Date().toISOString());
        if(ret>0)wins++;else losses++;qty=0;avg=0;peak=0;action="SELL";
        reason=stop?"Stop loss":target?"Take profit":trail?"Trailing stop":d.sell?"AI sell":"Momentum invalidation";
      }
    } else if(d.buy&&cash>20) {
      const spend=cash*.5,fee=spend*FEE;qty=spend*(1-FEE)/asset.price;cash-=spend;avg=asset.price;peak=asset.price;
      log.run(s.id,asset.symbol,"BUY",qty,asset.price,fee,reason,new Date().toISOString());action="BUY";
    }
    const equity=cash+qty*asset.price;
    const exposure=r.exposure+(qty>0?qty*asset.price/3*speed:0);
    update.run(cash,qty,avg,peak,equity,equity-1000,exposure,action,reason,asset.symbol,s.id);
  }
  const m=meta(), elapsed=m.elapsed_ms+20000*speed;
  if(elapsed>=ROUND_MS) finishRound();
  else saveMeta(m.stage,m.round_no,activeIds(),m.champion_id,elapsed);
}
export function control(action:string,value?:number) {
  if(action==="start") {
    if(meta().stage==="CHAMPION") {
      db.prepare("DELETE FROM round_results").run();
      db.prepare("DELETE FROM trades").run();
      resetBotStates(strategies.map(s=>s.id),"New tournament");
      saveMeta("SEEDING",0,strategies.map(s=>s.id),null,0);
    }
    if(meta().stage!=="CHAMPION") running=true;
  }
  if(action==="pause") running=false;
  if(action==="speed"&&value&&[1,5,10].includes(value)) speed=value;
  if(action==="reset") {
    running=false;db.prepare("DELETE FROM round_results").run();db.prepare("DELETE FROM trades").run();
    resetBotStates(strategies.map(s=>s.id),"Tournament reset");
    saveMeta("SEEDING",0,strategies.map(s=>s.id),null,0);
  }
  return state();
}
export function state() {
  const rows:any[]=db.prepare("SELECT * FROM bot_state").all(),m=meta(),active=activeIds();
  const bots=strategies.map(s=>{const r=rows.find(x=>x.bot_id===s.id);return {...s,cash:r.cash,qty:r.qty,avgEntry:r.avg_entry,equity:r.equity,pnl:r.pnl,pnlPct:r.pnl/10,exposureDollarMinutes:r.exposure,status:active.includes(s.id)?(running?"RUNNING":"ACTIVE"):"ELIMINATED",lastSignal:r.last_signal,lastReason:r.last_reason,wins:r.wins,losses:r.losses};}).sort((a,b)=>b.pnl-a.pnl);
  const results=db.prepare("SELECT rr.*,b.name FROM round_results rr JOIN bots b ON b.id=rr.bot_id ORDER BY rr.round_no DESC,rr.rank ASC LIMIT 100").all();
  const currentMatches=active.map((id,i)=>i%2===0?{match:Math.floor(i/2)+1,botA:id,botB:active[i+1]??null}:null).filter(Boolean);
  return {bots,market,status:running?"RUNNING":"PAUSED",stage:m.stage,round:m.round_no,speed,updatedAt:lastPoll?new Date(lastPoll).toISOString():null,totalPnl:bots.filter(b=>active.includes(b.id)).reduce((v,b)=>v+b.pnl,0),trades:db.prepare("SELECT * FROM trades ORDER BY id DESC LIMIT 30").all(),counts:{total:bots.length,active:active.length,eliminated:bots.length-active.length,core:bots.filter(b=>b.tier==="CORE 12 PROVEN").length,script:bots.filter(b=>b.kind==="SCRIPT").length,ai:bots.filter(b=>b.kind==="AI").length},roundElapsedMs:m.elapsed_ms,champion:m.champion_id?bots.find(b=>b.id===m.champion_id):null,results,currentMatches};
}
