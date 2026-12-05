export type BotKind = "SCRIPT" | "AI";
export type BotTier = "CORE 12 PROVEN" | "NEW CHALLENGER";
export type Signal = "BUY" | "SELL" | "HOLD";
export interface Strategy { id:number; name:string; tier:BotTier; kind:BotKind; family:string; thesis:string; entry:string; exit:string; takeProfitPct:number|null; stopLossPct:number; minLiquidityUsd:number; momentumFloorPct:number; volumeMultiplier:number; trailingStopPct:number; aiCaptain?:boolean }
export interface MarketAsset { symbol:string; price:number; quoteVolume:number; priceChangePercent:number; highPrice:number; lowPrice:number; tradeCount:number }
