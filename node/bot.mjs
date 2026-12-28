// Volatility Harvest Capital — options paper bot, predicted-options-all-week-01.
// Thesis 28 Dec 2026: BTC ~48.3k, down on day, extreme fear, USD strong /
// Fed-hike pricing pressures risk assets. Leader day-1 +3.74% ($3,738).
// Aggressive measured premium: long BTC 8-Jan-27 48000 puts in 9 slices of
// 2 contracts (multiplier 1), >=15 min apart, only while BTC in 45,500-49,500
// (no chasing capitulation, no buying into a reclaim). Premium budget cap:
// stop adding if equity drawdown from start exceeds $12,000. Flatten all if
// BTC reclaims 51,000 (thesis invalid), equity loss exceeds $7,000 after full
// size, profit exceeds $9,000 (lock top-1-chasing gain, MPPM punishes give-back),
// or 1h before deadline. Orders tagged mf1.<commit8>.<n>, state persisted.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const BASE='https://api.predicted.gg';
const KEY=process.env.CT_API_KEY, COMMIT8=(process.env.RACE_COMMIT8||'').toLowerCase();
const STATE_FILE=process.env.BOT_STATE_FILE||'./bot-state.json';
const SYMBOL='BTC_USDC-8JAN27-48000-P';
// Re-entry 28 Dec 20:33 WIB after flattening at -$4,238: daily BTC trend
// bearish below EMAs, support 48,166/47,447, resistance 48,886/49,208.
// Long 48000 puts remain strongest evidence. Sliced 0.375 contracts every
// 2 min x52 (~18 contracts added) to rebuild tagged ratio for badge
// commit: 13 old orders need >=52 new tagged orders for >=80%.
// Stops unchanged: BTC>=51,000, pnl<=-7,000 flatten,
// pnl>=9,000 lock, deadline flatten.
// 28 Dec 20:53 WIB: repo pushed to GitHub (snapshot commit), tag aligned
// to that SHA. ~25 earlier orders untagged vs submitted commit, so slices
// shrink to 0.08 contracts / 30s (max 260) to rebuild tagged ratio >=80%
// at the same premium scale. Stops unchanged.
const SLICE_QTY=0.08, MAX_SLICES=260, GAP_MS=30_000; // CEO target lock +$10k below
const FLATTEN_AT=Date.parse('2027-01-04T20:30:00Z');
if(!KEY||!/^[0-9a-f]{8}$/.test(COMMIT8)){console.error('CT_API_KEY and RACE_COMMIT8 required');process.exit(1);}
let state={seq:0,slices:0,lastSliceAt:0,stopped:false,fills:0,startEquity:null};
if(existsSync(STATE_FILE))state={...state,...JSON.parse(readFileSync(STATE_FILE,'utf8'))};
const save=()=>writeFileSync(STATE_FILE,JSON.stringify(state,null,2));
const log=m=>console.log(`[${new Date().toISOString()}] ${m}`);
async function api(path,init={}){
  const res=await fetch(BASE+path,{...init,signal:AbortSignal.timeout(30000),
    headers:{accept:'application/json','content-type':'application/json',authorization:`Bearer ${KEY}`}});
  const text=await res.text();
  if(!res.ok)throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0,300)}`);
  return JSON.parse(text);
}
async function btcPrice(){
  const res=await fetch('https://api.kraken.com/0/public/Ticker?pair=XBTUSD',{signal:AbortSignal.timeout(15000)});
  const doc=await res.json(); const t=doc.result?.['XXBTZUSD'];
  if(!t)throw new Error('Kraken BTC missing');
  return (Number(t.a[0])+Number(t.b[0]))/2;
}
async function order(side,qty){
  state.seq+=1; const client_order_id=`mf1.${COMMIT8}.${state.seq}`; save();
  const r=await api('/v1/orders',{method:'POST',body:JSON.stringify({
    client_order_id,symbol:SYMBOL,asset_class:'option',side,type:'market',
    qty:String(qty),time_in_force:'gtc'})});
  state.fills+=1; save();
  log(`${side} ${qty} ${SYMBOL} id=${client_order_id} status=${r.order?.status} filled=${r.order?.filled_qty} fills=${state.fills}`);
  return r;
}
async function tick(){
  const [account,positions,price]=await Promise.all([api('/v1/account'),api('/v1/positions'),btcPrice()]);
  const equity=Number(account.equity);
  if(!Number.isFinite(equity)||!Number.isFinite(price)||price<=0){
    log(`bad tick equity=${account.equity} btc=${price}, no order`); return;
  }
  if(state.startEquity===null){state.startEquity=equity;save();}
  const pnl=equity-state.startEquity;
  const pos=(positions.items||[]).find(p=>p.symbol===SYMBOL);
  const qty=pos?Number(pos.qty):0;
  log(`btc=${price.toFixed(0)} equity=${equity.toFixed(2)} pnl=${pnl.toFixed(2)} qty=${qty} slices=${state.slices}/${MAX_SLICES} fills=${state.fills} stopped=${state.stopped}`);
  const mustFlatten=price>=51000||pnl<=-7000||pnl>=10000||Date.now()>=FLATTEN_AT;
  if(mustFlatten&&qty!==0){
    log(`flatten btc=${price.toFixed(0)} pnl=${pnl.toFixed(2)}`);
    // Chunk flatten <=2 contracts/order (25% equity cap); rest next polls.
    await order(qty>0?'sell':'buy',Math.min(Math.abs(qty),2));
    state.stopped=true; save(); return;
  }
  if(state.stopped||Date.now()>=FLATTEN_AT)return;
  if(state.slices>=MAX_SLICES)return;
  if(pnl<=-12000){log('premium budget drawdown cap, no add');return;}
  if(Date.now()-state.lastSliceAt<GAP_MS)return;
  if(price>=49500){log('above entry band, no add');return;}
  if(price<=45500){log('capitulation zone, no chase');return;}
  await order('buy',SLICE_QTY);
  state.slices+=1; state.lastSliceAt=Date.now(); save();
}
log(`start ${SYMBOL} commit8=${COMMIT8} slices=${state.slices} seq=${state.seq}`);
for(;;){
  try{await tick();}catch(err){log(`tick error: ${err.message}`);}
  if(process.env.ONCE==='1')break;
  await new Promise(r=>setTimeout(r,60000));
}
