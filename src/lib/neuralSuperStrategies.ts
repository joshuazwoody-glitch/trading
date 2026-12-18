import type { HistoricalCandle } from "./historicalBacktest";

export type NeuralProfile = "trend" | "momentum" | "hybrid";
export type NeuralDiagnostics = {
  profile: NeuralProfile;
  trainSamples: number;
  positiveLabelRate: number;
  threshold: number;
  hiddenNodes: number;
  gatedSignals: number;
  graphCandidates: number;
  scoreCandidates: number;
  averageScore: number;
  graphNodes: string[];
};

type Vector = number[];
type Network = { w1:number[][]; b1:number[]; w2:number[]; b2:number };

const clamp=(x:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,x));
const mean=(xs:number[])=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:0;
const std=(xs:number[])=>{const m=mean(xs);return Math.sqrt(mean(xs.map(x=>(x-m)**2)))||1;};
const quantile=(xs:number[],q:number)=>{const sorted=[...xs].sort((a,b)=>a-b);return sorted.length?sorted[Math.min(sorted.length-1,Math.floor((sorted.length-1)*q))]:0;};
const sigmoid=(x:number)=>1/(1+Math.exp(-clamp(x,-30,30)));

function features(c:HistoricalCandle[], i:number):Vector {
  const close=c[i-1]?.close;
  if(i<45||!close) return Array(9).fill(0);
  const ret=(n:number)=>close/c[i-1-n].close-1;
  const returns=Array.from({length:20},(_,k)=>c[i-1-k].close/c[i-2-k].close-1);
  const fast=mean(c.slice(i-9,i-1).map(x=>x.close));
  const slow=mean(c.slice(i-35,i-1).map(x=>x.close));
  const rsiWindow=Array.from({length:14},(_,k)=>c[i-1-k].close-c[i-2-k].close);
  const gains=mean(rsiWindow.map(x=>Math.max(0,x))), losses=mean(rsiWindow.map(x=>Math.max(0,-x)));
  const rsi=losses===0?1:gains/(gains+losses);
  const volBase=mean(c.slice(i-21,i-1).map(x=>x.volume));
  const range=(c[i-1].high-c[i-1].low)/close;
  const body=(c[i-1].close-c[i-1].open)/close;
  const priorHigh=Math.max(...c.slice(i-21,i-1).map(x=>x.high));
  const priorLow=Math.min(...c.slice(i-21,i-1).map(x=>x.low));
  return [
    clamp(ret(3)*20,-1,1),clamp(ret(12)*10,-1,1),clamp(ret(30)*6,-1,1),
    clamp((fast/slow-1)*35,-1,1),clamp((rsi-.5)*2,-1,1),
    clamp(volBase>0?(c[i-1].volume/volBase-1)/3:0,-1,1),
    clamp((close-priorHigh)/(close*.02),-1,1),
    clamp((close-priorLow)/(close*.02),-1,1),
    clamp(body/Math.max(range,1e-8),-1,1)
  ];
}

function normalize(xs:Vector[], end:number) {
  const cols=xs[0].length, mu=Array(cols).fill(0), sigma=Array(cols).fill(1);
  for(let j=0;j<cols;j++){const values=xs.slice(0,end).map(x=>x[j]);mu[j]=mean(values);sigma[j]=std(values);}
  return xs.map(x=>x.map((v,j)=>clamp((v-mu[j])/sigma[j],-4,4)));
}

function initNetwork(input:number,hidden:number):Network {
  const w1=Array.from({length:hidden},(_,h)=>Array.from({length:input},(_,j)=>Math.sin((h+1)*(j+2)*1.71)*.12));
  const b1=Array(hidden).fill(0), w2=Array.from({length:hidden},(_,h)=>Math.cos((h+2)*2.13)*.12);
  return {w1,b1,w2,b2:0};
}
function forward(net:Network,x:Vector) {
  const hidden=net.w1.map((w,h)=>Math.tanh(w.reduce((s,v,j)=>s+v*x[j],net.b1[h])));
  const z=hidden.reduce((s,v,j)=>s+v*net.w2[j],net.b2);
  return {p:sigmoid(z),hidden};
}
function train(xs:Vector[],ys:number[],hidden:number):Network {
  const net=initNetwork(xs[0].length,hidden), lr=.018;
  for(let epoch=0;epoch<65;epoch++){
    let loss=0;
    for(let i=0;i<xs.length;i++){
      const {p,h}= {p:forward(net,xs[i]).p,h:forward(net,xs[i]).hidden};
      const dz=p-ys[i]; loss+=-(ys[i]*Math.log(p+1e-8)+(1-ys[i])*Math.log(1-p+1e-8));
      const old=[...net.w2];
      for(let j=0;j<hidden;j++){
        net.w2[j]-=lr*(dz*h[j]+.0005*net.w2[j]);
        net.w1[j]=net.w1[j].map((w,k)=>w-lr*(dz*old[j]*(1-h[j]*h[j])*xs[i][k]+.0005*w));
        net.b1[j]-=lr*dz*old[j]*(1-h[j]*h[j]);
      }
      net.b2-=lr*dz;
    }
    if(!Number.isFinite(loss)) throw new Error("Neural training diverged; check market data.");
  }
  return net;
}

export function trainNeuralSignals(candles:HistoricalCandle[],trainEnd:number,profile:NeuralProfile) {
  const horizon=8, hidden=profile==="hybrid"?16:12;
  const raw= candles.map((_,i)=>features(candles,i));
  const normalized=normalize(raw,Math.max(1,trainEnd));
  const trainX:Vector[]=[],trainY:number[]=[];
  for(let i=50;i<trainEnd-horizon;i++){
    const future=candles[i+horizon].close/candles[i].close-1;
    if(Number.isFinite(future)){trainX.push(normalized[i]);trainY.push(future>.0035?1:0);}
  }
  if(trainX.length<100) throw new Error("Not enough clean training examples to fit the neural strategy.");
  const net=train(trainX,trainY,hidden);
  const scores=normalized.map(x=>forward(net,x).p);
  // Calibrate the decision cutoff only on the training window. A fixed 0.64+
  // probability cutoff suppressed every trade in the first real-market run.
  const trainingScores=trainX.map(x=>forward(net,x).p);
  const threshold=clamp(quantile(trainingScores,profile==="momentum"?.76:.72),.12,.48);
  const signals=Array(candles.length).fill(false);
  let gated=0,graphCandidates=0,scoreCandidates=0;
  for(let i=50;i<candles.length;i++){
    const x=raw[i], trend=x[3]>.025, momentum=x[0]>.015&&x[1]>-.02;
    const breakout=x[6]>.0, volume=x[5]>.0, volatilityOk=Math.abs(x[8])<.98;
    const graphGate=profile==="trend"?(trend&&volatilityOk):
      profile==="momentum"?(momentum&&(breakout||volume)&&volatilityOk):
      ((trend||momentum)&&(breakout||x[4]<-.1)&&volatilityOk);
    if(graphGate) graphCandidates++;
    if(scores[i]>=threshold) scoreCandidates++;
    if(graphGate&&scores[i]>=threshold){signals[i]=true;gated++;}
  }
  const graphNodes = profile==="trend" ? ["OHLCV feature nodes","Trend regime gate","12-node tanh hidden layer","Bullish probability output","Volatility safety gate","Entry decision"] : profile==="momentum" ? ["Momentum/ROC feature nodes","Volume expansion gate","Breakout confirmation gate","12-node tanh hidden layer","Bullish probability output","Volatility safety gate","Entry decision"] : ["Trend feature branch","Momentum feature branch","Mean-reversion feature branch","16-node tanh hidden layer","Bullish probability output","Regime consensus gate","Volatility safety gate","Entry decision"];
  const diagnostics:NeuralDiagnostics={profile,trainSamples:trainX.length,positiveLabelRate:mean(trainY),threshold,hiddenNodes:hidden,gatedSignals:gated,graphCandidates,scoreCandidates,averageScore:mean(scores.slice(trainEnd)),graphNodes};
  return {signals,diagnostics};
}
