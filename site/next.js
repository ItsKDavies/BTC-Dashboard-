"use strict";
/* ===================== Next candle: up/down odds for the 5m and 15m candles (built for Kalshi's BTC 15-minute markets) =====================
   Kalshi KXBTC15M settles YES when the CF Benchmarks BRTI, averaged over the window's last 60 seconds, is at least the 60-second
   average taken just before the window opened (the "target"). Windows start on :00 :15 :30 :45, the same as 15m candles.
   This view works out, all in the browser:
   • THIS candle: the chance the live window finishes at or above its target, from the distance to the target, the time left,
     volatility and the 60-second averaging, plus a small drift from the read below.
   • NEXT candle: a logistic model trained here on the last ~1000 candles (11 price/flow features; tested walk-forward on the newest
     30% it never saw, and shrunk toward 50% by how much it actually beat a coin flip there), plus small live tilts that can't be
     backtested from candles (trade flow, order book, liquidations, Coinbase premium, funding, confluence, nearby liquidity).
   • Kalshi's own Yes/No prices (public API through /px/kalshi), the gap to the model after Kalshi's taker fee, recent results.
   Everything is an estimate. Short windows are close to coin flips; the "How much to trust it" panel shows how close. */

const NC = { tf: LS.get("ncTf", "15m"), log: LS.get("ncLog", []), px: [], flow: new Map(), cbAt: 0, cbPx: null, bnAt: 0, bnPx: null, model: {}, lastNext: {}, tgt: {}, off: null };
const NC_TF = { "5m": 300, "15m": 900 };
const ncOn = () => ST.tab === "next";
const ncSig = (x) => 1 / (1 + Math.exp(-x));
const ncPhi = (x) => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804014327 * Math.exp((-x * x) / 2), p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; };
function ncInv(p) { // inverse normal CDF (Acklam)
  p = Math.min(1 - 1e-9, Math.max(1e-9, p));
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239], b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783], d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const tail = (q) => (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  if (p < 0.02425) return tail(Math.sqrt(-2 * Math.log(p)));
  if (p > 1 - 0.02425) return -tail(Math.sqrt(-2 * Math.log(1 - p)));
  const q = p - 0.5, r = q * q; return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
const ncCt = (x) => (ok(x) ? `${Math.round(x * 100)}¢` : "–");
const ncFee = (p) => 0.07 * p * (1 - p); // Kalshi taker fee per contract (before rounding)
const ncClock = (s) => { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const ncTime = (t) => new Date(t * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const ncPct = (p) => (p >= 0.995 ? "99%+" : p <= 0.005 ? "<1%" : `${Math.round(p * 100)}%`);

/* ---------- live trades: every trade the big-trade sockets already receive (Binance spot, Coinbase, OKX perp) ---------- */
const _ncBigAdd = bigAdd;
bigAdd = function (venue, side, px, qty, tms) {
  _ncBigAdd(venue, side, px, qty, tms);
  if (!ok(px) || !ok(qty) || !ok(tms)) return;
  const s = Math.floor(tms / 1000); let f = NC.flow.get(s); if (!f) { f = { b: 0, s: 0 }; NC.flow.set(s, f); }
  if (side === "buy") f.b += px * qty; else f.s += px * qty;
  if (venue === "Coinbase" && tms >= NC.cbAt) { NC.cbAt = tms; NC.cbPx = px; }
  if (venue === "Binance" && tms >= NC.bnAt) { NC.bnAt = tms; NC.bnPx = px; }
};
// Coinbase (USD) minus Binance (USDT): Kalshi settles on a USD index, the candles are Binance
function ncSpread() {
  if (Date.now() - NC.cbAt < 15000 && Date.now() - NC.bnAt < 15000) return NC.cbPx - NC.bnPx;
  const cb = live("cb") ? D.cb.px : null, bn = live("spot") ? D.spot.px : null; return ok(cb) && ok(bn) ? cb - bn : 0;
}
// best live guess of the USD index (BRTI) right now; corrected by the offset seen against Kalshi's own targets
function ncPx() {
  let o = null;
  if (Date.now() - NC.cbAt < 10000 && ok(NC.cbPx)) o = { px: NC.cbPx, src: "Coinbase live trades" };
  else if (live("cb") && Date.now() - SRC.cb.st.okAt < 25000) o = { px: D.cb.px, src: "Coinbase ticker" };
  else { const bn = Date.now() - NC.bnAt < 10000 ? NC.bnPx : live("spot") ? D.spot.px : null; if (ok(bn)) o = { px: bn + ncSpread(), src: "Binance + USD spread" }; }
  if (o && NC.off && Date.now() - NC.off.at < 3 * 3600e3) { o.raw = o.px; o.px += NC.off.v; }
  return o;
}

/* ---------- data (only loads while this view is open) ---------- */
async function ncKl(prev, iv, lim, fullMs) {
  const full = !prev || Date.now() - prev.fullAt > fullMs;
  const rows = (await getJSON(`${BN}/klines?symbol=BTCUSDT&interval=${iv}&limit=${full ? lim : 3}`)).map(pk);
  if (!rows.length) throw new Error("no candles");
  if (full) return { k: rows, fullAt: Date.now() };
  const k = prev.k.slice();
  for (const r of rows) { let i = k.length - 1; while (i >= 0 && k[i].t > r.t) i--; if (i >= 0 && k[i].t === r.t) k[i] = r; else if (r.t > k[k.length - 1].t) k.push(r); }
  return { k: k.slice(-lim), fullAt: prev.fullAt };
}
def("nc1", "Binance spot 1m", "Next candle: live candle, short-term volatility", 5000, (prev) => ncKl(prev, "1m", 240, 10 * 60000));
def("nc5", "Binance spot 5m · 3.5 days", "Next candle: 5m model and history", 15000, (prev) => ncKl(prev, "5m", 1000, 30 * 60000));
def("nc15", "Binance spot 15m · 10 days", "Next candle: 15m model and history", 20000, (prev) => ncKl(prev, "15m", 1000, 60 * 60000));
def("ncBook", "Binance spot order book", "Next candle: bid/ask imbalance", 5000, async () => {
  const j = await getJSON(`${BN}/depth?symbol=BTCUSDT&limit=500`), b = (j.bids || []).map((x) => [+x[0], +x[1]]), a = (j.asks || []).map((x) => [+x[0], +x[1]]);
  if (!b.length || !a.length) throw new Error("empty book"); return { b, a, mid: (b[0][0] + a[0][0]) / 2 };
});
PROXY["api.elections.kalshi.com"] = "/px/kalshi";
const KAL = "https://api.elections.kalshi.com/trade-api/v2";
const kNum = (m, a, b) => { const v = m[a] != null && m[a] !== "" ? +m[a] : m[b] != null ? +m[b] / 100 : NaN; return ok(v) ? v : NaN; };
function kMkt(m) {
  let K = +m.floor_strike; if (!ok(K) || K <= 0) { const s = `${m.yes_sub_title || ""} ${m.subtitle || ""}`, mm = /\$?\s*([\d,]{4,}(?:\.\d+)?)/.exec(s); K = mm ? +mm[1].replace(/,/g, "") : NaN; }
  return { tk: m.ticker, open: Date.parse(m.open_time) / 1000, close: Date.parse(m.close_time) / 1000, K, yb: kNum(m, "yes_bid_dollars", "yes_bid"), ya: kNum(m, "yes_ask_dollars", "yes_ask"),
    nb: kNum(m, "no_bid_dollars", "no_bid"), na: kNum(m, "no_ask_dollars", "no_ask"), last: kNum(m, "last_price_dollars", "last_price"), vol: +(m.volume_fp != null ? m.volume_fp : m.volume),
    oi: +(m.open_interest_fp != null ? m.open_interest_fp : m.open_interest), res: m.result, exp: +m.expiration_value, st: m.status };
}
const kGet = async (series, status, limit) => { const j = await getJSONp(`${KAL}/markets?series_ticker=${series}&status=${status}&limit=${limit}`); return (j.markets || []).map(kMkt).filter((m) => ok(m.close)); };
def("ncKal", "Kalshi BTC up/down markets", "Next candle: Kalshi Yes/No prices", 5000, async (prev) => {
  const m15 = await kGet("KXBTC15M", "open", 20);
  let m5 = [], no5At = prev ? prev.no5At : 0; // Kalshi may not list a 5-minute series: look every 30 min, use it if it's there
  if (!no5At || Date.now() - no5At > 30 * 60000) { try { m5 = await kGet("KXBTC5M", "open", 20); no5At = m5.length ? 0 : Date.now(); } catch (e) { no5At = Date.now(); } }
  return { m15, m5, no5At };
}, true);
def("ncKalH", "Kalshi settled windows", "Next candle: recent Kalshi results", 90000, async () => {
  const s = await kGet("KXBTC15M", "settled", 24); return { s: s.sort((a, b) => b.close - a.close) };
}, true);
["nc1", "nc5", "nc15", "ncBook", "ncKal", "ncKalH"].forEach((id) => (SRC[id].when = ncOn));
if (SRC.sess30) { const w0 = SRC.sess30.when; SRC.sess30.when = () => ncOn() || (w0 ? w0() : true); } // nearby liquidity uses the Sweeps levels
const kCur = (arr, sec, nowS) => { const t1 = Math.floor(nowS / sec) * sec + sec; return (arr || []).find((m) => Math.abs(m.close - t1) < 2) || null; };

/* ---------- the backtested part: a small logistic model on candle features ---------- */
const NC_FN = ["Last candle's move", "Last 3 candles", "Last 12 candles (trend)", "Taker buy/sell, last candle", "Taker buy/sell, last 3", "RSI", "Bollinger position", "Distance from 50 EMA", "Volume surge", "Same-colour streak", "Wick balance"];
function ncSeries(k) {
  const n = k.length, r = new Array(n).fill(0), sd = new Array(n).fill(0), rsi = new Array(n).fill(50), bb = new Array(n).fill(0), ema = new Array(n).fill(0), vavg = new Array(n).fill(0);
  for (let i = 1; i < n; i++) r[i] = Math.log(k[i].c / k[i - 1].c);
  let v2 = null; for (let i = 1; i < n; i++) { v2 = v2 == null ? r[i] * r[i] : 0.96 * v2 + 0.04 * r[i] * r[i]; sd[i] = Math.sqrt(v2); }
  let ag = 0, al = 0; for (let i = 1; i < n; i++) { const g = Math.max(0, r[i]), l = Math.max(0, -r[i]); if (i <= 14) { ag += g / 14; al += l / 14; } else { ag = (ag * 13 + g) / 14; al = (al * 13 + l) / 14; } rsi[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al); }
  let e = k[0].c; for (let i = 0; i < n; i++) { e = i ? e + (2 / 51) * (k[i].c - e) : k[i].c; ema[i] = e; }
  let s = 0, s2 = 0, vs = 0;
  for (let i = 0; i < n; i++) {
    s += k[i].c; s2 += k[i].c * k[i].c; vs += k[i].v; if (i >= 20) { s -= k[i - 20].c; s2 -= k[i - 20].c * k[i - 20].c; vs -= k[i - 20].v; }
    const m = Math.min(i + 1, 20), mu = s / m, sdv = Math.sqrt(Math.max(0, s2 / m - mu * mu)); bb[i] = sdv ? (k[i].c - mu) / (2 * sdv) : 0; vavg[i] = vs / m;
  }
  return { r, sd, rsi, bb, ema, vavg };
}
function ncFeat(k, i, S) { // what's known at the close of candle i
  const c = k[i], sd = S.sd[i] || 1e-4, r = S.r, sum = (n) => { let x = 0; for (let j = Math.max(1, i - n + 1); j <= i; j++) x += r[j]; return x; };
  const imb = (j) => (j >= 0 && k[j].v > 0 ? (2 * k[j].tb - k[j].v) / k[j].v : 0);
  let st = 0; for (let j = i; j > i - 6 && j >= 0; j--) { const d = Math.sign(k[j].c - k[j].o); if (!d || (st && Math.sign(st) !== d)) break; st += d; }
  const rng = c.h - c.l || 1e-9;
  const f = [r[i] / sd, sum(3) / (sd * 1.732), sum(12) / (sd * 3.464), imb(i) * 3, imb(i) + imb(i - 1) + imb(i - 2), (S.rsi[i] - 50) / 20, S.bb[i], Math.log(c.c / S.ema[i]) / (sd * 4.47),
    Math.log(c.v / (S.vavg[i] || c.v || 1)) * Math.sign(r[i]), st / 3, (c.h - Math.max(c.o, c.c) - (Math.min(c.o, c.c) - c.l)) / rng];
  return f.map((x) => (ok(x) ? Math.max(-3, Math.min(3, x)) : 0));
}
function ncFit(X, y, lam = 25, it = 220) { // L2-regularised logistic regression, plain gradient descent
  const m = X[0].length, n = X.length, w = new Array(m + 1).fill(0);
  for (let t = 0; t < it; t++) {
    const g = new Array(m + 1).fill(0);
    for (let i = 0; i < n; i++) { const x = X[i]; let z = w[m]; for (let j = 0; j < m; j++) z += w[j] * x[j]; const e = ncSig(z) - y[i]; for (let j = 0; j < m; j++) g[j] += e * x[j]; g[m] += e; }
    for (let j = 0; j < m; j++) w[j] -= 0.6 * ((g[j] + lam * w[j]) / n); w[m] -= (0.6 * g[m]) / n;
  }
  return w;
}
const ncZ = (w, x) => { let z = w[x.length]; for (let j = 0; j < x.length; j++) z += w[j] * x[j]; return z; };
function ncStats(k, S) {
  const n = k.length, g = (x) => x.c >= x.o, st = { 1: [0, 0], 2: [0, 0], 3: [0, 0] }, big = [0, 0], hv = new Array(24).fill(0), hn = new Array(24).fill(0); let up = 0;
  for (let i = 1; i < n - 1; i++) {
    if (g(k[i + 1])) up++;
    let s = 1; while (s < 3 && i - s >= 0 && g(k[i - s]) === g(k[i])) s++;
    st[s][1]++; if (g(k[i + 1]) === g(k[i])) st[s][0]++;
    if (Math.abs(S.r[i]) > 2 * (S.sd[i - 1] || 1)) { big[1]++; if (g(k[i + 1]) === g(k[i])) big[0]++; }
  }
  for (let i = 1; i < n; i++) { const h = new Date(k[i].t * 1000).getUTCHours(); hv[h] += Math.abs(S.r[i]); hn[h]++; }
  const all = hv.reduce((a, b) => a + b, 0) / Math.max(1, hn.reduce((a, b) => a + b, 0));
  return { up: up / Math.max(1, n - 2), st, big, hour: hv.map((x, h) => (hn[h] && all ? x / hn[h] / all : 1)) };
}
function ncModel(tf) {
  const id = tf === "5m" ? "nc5" : "nc15"; if (!live(id)) return null;
  const sec = NC_TF[tf], nowS = Date.now() / 1000, k = D[id].k.filter((x) => x.t + sec <= nowS); if (k.length < 300) return null;
  const key = `${k.length}:${k[k.length - 1].t}:${k[k.length - 1].c}`; if (NC.model[tf] && NC.model[tf].key === key) return NC.model[tf];
  const S = ncSeries(k), X = [], y = [];
  for (let i = 30; i < k.length - 1; i++) { X.push(ncFeat(k, i, S)); y.push(k[i + 1].c >= k[i + 1].o ? 1 : 0); }
  const cut = Math.floor(X.length * 0.7), w0 = ncFit(X.slice(0, cut), y.slice(0, cut)), base = y.slice(0, cut).reduce((a, b) => a + b, 0) / cut, pts = [];
  let bm = 0, b0 = 0, hit = 0;
  for (let i = cut; i < X.length; i++) { const p = ncSig(ncZ(w0, X[i])); bm += (p - y[i]) ** 2; b0 += (base - y[i]) ** 2; if ((p >= 0.5) === (y[i] === 1)) hit++; pts.push([p, y[i]]); }
  const nT = X.length - cut, skill = b0 ? 1 - bm / b0 : 0, shrink = Math.max(0.2, Math.min(1, 0.3 + skill * 25)); // no out-of-sample edge → mostly ignored
  const conf = pts.filter(([p]) => Math.abs(p - 0.5) >= 0.04);
  const bins = [[0, 0.47, "under 47%"], [0.47, 0.5, "47–50%"], [0.5, 0.53, "50–53%"], [0.53, 1, "over 53%"]].map(([a, b, l]) => { const s = pts.filter(([p]) => p >= a && p < b); return { l, n: s.length, p: s.length ? s.reduce((x, q) => x + q[0], 0) / s.length : null, y: s.length ? s.reduce((x, q) => x + q[1], 0) / s.length : null }; });
  const v = { key, w: ncFit(X, y), shrink, skill, hit: hit / nT, nT, bins, confN: conf.length, confHit: conf.length ? conf.filter(([p, q]) => (p >= 0.5) === (q === 1)).length / conf.length : null, k, S, days: (k[k.length - 1].t - k[0].t) / 86400, stats: ncStats(k, S) };
  NC.model[tf] = v; return v;
}

/* ---------- live inputs ---------- */
function ncForming(tf, t0) { // the candle that's printing now, from 1m candles (fresher) or the tf feed
  const sec = NC_TF[tf];
  if (live("nc1")) { const m = D.nc1.k.filter((x) => x.t >= t0 && x.t < t0 + sec); if (m.length) return { t: t0, o: m[0].o, h: Math.max(...m.map((x) => x.h)), l: Math.min(...m.map((x) => x.l)), c: m[m.length - 1].c, v: m.reduce((a, x) => a + x.v, 0), tb: m.reduce((a, x) => a + x.tb, 0) }; }
  const id = tf === "5m" ? "nc5" : "nc15"; if (live(id)) { const x = D[id].k[D[id].k.length - 1]; if (x.t === t0) return x; }
  return null;
}
function ncVol() { // per-second log volatility: recent 1m candles blended with the 15m read, a little extra for fat tails
  let v1 = null, v2 = null;
  if (live("nc1") && D.nc1.k.length > 30) { const a = D.nc1.k, rr = []; for (let i = Math.max(1, a.length - 90); i < a.length; i++) rr.push(Math.log(a[i].c / a[i - 1].c)); const m = rr.reduce((x, y) => x + y, 0) / rr.length; v1 = Math.sqrt(rr.reduce((x, y) => x + (y - m) ** 2, 0) / (rr.length - 1) / 60); }
  const M = NC.model["15m"] || NC.model["5m"]; if (M) v2 = M.S.sd[M.S.sd.length - 1] / Math.sqrt(M === NC.model["15m"] ? 900 : 300);
  const v = ok(v1) && ok(v2) ? Math.sqrt(0.55 * v1 * v1 + 0.45 * v2 * v2) : ok(v1) ? v1 : v2;
  return ok(v) && v > 0 ? v * 1.08 : null;
}
function ncTarget(tf, t0, mk, P) { // Kalshi's target if listed, else the average of the minute before the window opened
  if (mk && ok(mk.K) && mk.K > 0) {
    const pre = NC.px.filter(([t]) => t >= t0 - 60 && t < t0); // learn how far our price runs from the index Kalshi uses
    if (pre.length >= 30 && (!NC.off || NC.off.t0 !== t0)) { const raw = pre.reduce((a, x) => a + (x[2] != null ? x[2] : x[1]), 0) / pre.length, v = mk.K - raw; if (Math.abs(v) < P * 0.001) NC.off = { v, at: Date.now(), t0 }; }
    return { K: mk.K, src: "Kalshi target" };
  }
  const key = tf + t0; if (NC.tgt[key]) return NC.tgt[key];
  const pre = NC.px.filter(([t]) => t >= t0 - 60 && t < t0); let K = null, src = "";
  if (pre.length >= 20) { K = pre.reduce((a, x) => a + x[1], 0) / pre.length; src = "est. 1-min avg before open"; }
  else if (live("nc1")) { const m = D.nc1.k.find((x) => x.t === t0 - 60); if (m) { K = (m.o + m.h + m.l + m.c) / 4 + ncSpread() + (NC.off ? NC.off.v : 0); src = "est. from the 1m candle before open"; } }
  if (!ok(K)) return { K: P, src: "est. (no history yet)" };
  if (Object.keys(NC.tgt).length > 20) NC.tgt = {}; NC.tgt[key] = { K, src }; return NC.tgt[key];
}
function ncWindow(tf, P, K, sigS, mu, nowS) { // P(final 60s average ≥ target)
  const sec = NC_TF[tf], t0 = Math.floor(nowS / sec) * sec, close = t0 + sec, tau = close - nowS; let mean, sd;
  if (tau > 60) { mean = P * (1 + mu * (tau - 30)); sd = P * sigS * Math.sqrt(tau - 40); } // = σ²(τ−60) + σ²·60/3
  else { const have = NC.px.filter(([t]) => t >= close - 60 && t <= nowS), kn = 60 - tau, kAvg = have.length ? have.reduce((a, b) => a + b[1], 0) / have.length : P;
    mean = (kAvg * kn + P * tau * (1 + (mu * tau) / 2)) / 60; sd = (P * sigS * Math.sqrt(tau ** 3 / 3)) / 60; }
  sd = Math.max(sd, P * 2e-6);
  return { p: ncPhi((mean - K) / sd), mean, sd, tau, t0, close };
}
function ncTilts(tf, P, sigS, nowS) { // live reads that candles can't backtest: kept small, ±0.25 logit each (about ±6 points)
  const sec = NC_TF[tf], hz = tf === "5m" ? 1 : 0.65, out = [], add = (name, why, z) => out.push({ name, why, z: ok(z) ? Math.max(-0.25, Math.min(0.25, z)) : 0 });
  const w = tf === "5m" ? 60 : 180; let b = 0, s = 0;
  for (const [t, f] of NC.flow) if (t > nowS - w) { b += f.b; s += f.s; }
  if (b + s > 2e5) { const imb = (b - s) / (b + s); add("Live trade flow", `${pct(imb * 100, 0)} buy vs sell, last ${w / 60} min · ${usd(b + s)} traded (Binance, Coinbase, OKX perp)`, imb * 0.55 * hz); }
  else if (live("nc1")) { const a = D.nc1.k.slice(-3), v = a.reduce((x, y) => x + y.v, 0), imb = v ? a.reduce((x, y) => x + 2 * y.tb - y.v, 0) / v : 0; add("Taker flow", `${pct(imb * 100, 0)} buy vs sell, last 3 min (Binance 1m)`, imb * 0.45 * hz); }
  if (live("ncBook")) { const B = D.ncBook, band = B.mid * 0.0025; let bq = 0, aq = 0; B.b.forEach(([p, q]) => { if (p >= B.mid - band) bq += q; }); B.a.forEach(([p, q]) => { if (p <= B.mid + band) aq += q; }); const imb = (bq - aq) / (bq + aq || 1); add("Order book", `${nd(bq, 1)} BTC bids vs ${nd(aq, 1)} BTC asks within 0.25% (Binance)`, imb * 0.3 * hz); }
  let ll = 0, sl = 0; for (const e of LIQ.values()) if (e.t > (nowS - 300) * 1000) { if (e.side === "long") ll += e.usd; else sl += e.usd; }
  add("Liquidations, 5 min", ll + sl > 3e5 ? `${usd(ll)} longs vs ${usd(sl)} shorts wiped` : "Quiet", ll + sl > 3e5 ? ((sl - ll) / (sl + ll)) * 0.22 * Math.min(1, 0.3 + (ll + sl) / 3e6) : 0);
  const bn = live("spot") ? D.spot.px : null, sp = ncSpread(); if (bn && ok(sp) && NC.spE && NC.spE.n >= 120) { const dv = sp - NC.spE.v, bp = (dv / bn) * 1e4; add("Coinbase premium", `${sgn(sp, 0)} vs Binance, ${sgn(dv, 0)} vs its last half hour (US spot ${dv >= 0 ? "bidding" : "selling"})`, bp * 0.06); } else add("Coinbase premium", "Learning its normal level (2 min)…", 0);
  const A = aggr(); if (ok(A.f8)) { const f = A.f8 * 100; add("Funding", `${f.toFixed(4)}% per 8h · ${f > 0.02 ? "longs crowded" : f < -0.005 ? "shorts crowded" : "neutral"}`, f > 0.02 ? -(f - 0.02) * 2 : f < -0.005 ? -(f + 0.005) * 4 : 0); }
  try { const v = typeof sigCompute === "function" ? sigCompute() : null; if (v && v.conf) add("Confluence", `Signals score ${v.conf.score > 0 ? "+" : ""}${v.conf.score} · ${String(v.conf.strength).toLowerCase()}`, v.conf.score * 0.002 * (tf === "15m" ? 1 : 0.6)); } catch (e) {}
  try {
    const sv = typeof swCalc === "function" ? swCalc() : null, p0 = bn || P;
    if (sv) { const R = sv.m30.rest.filter((L) => L.w >= 2), up = R.filter((L) => L.side > 0 && L.p > p0).sort((a, c) => a.p - c.p)[0], dn = R.filter((L) => L.side < 0 && L.p < p0).sort((a, c) => c.p - a.p)[0], s1 = p0 * sigS * Math.sqrt(sec) * 2;
      const du = up ? (up.p - p0) / s1 : 9, dd = dn ? (p0 - dn.p) / s1 : 9, near = du < dd ? up : dn;
      add("Nearby liquidity", near && Math.min(du, dd) < 3 ? `${near.lab} ${n0(near.p)} is ${n0(Math.abs(near.p - p0))} away (untaken stops pull price)` : "Nothing untaken within reach", 0.18 * (Math.exp(-du) - Math.exp(-dd))); }
  } catch (e) {}
  return out;
}

/* ---------- putting it together ---------- */
function ncCalc(tf, nowS) {
  const sec = NC_TF[tf], pp = ncPx(), sigS = ncVol(); if (!pp || !sigS) return null;
  const P = pp.px, t0 = Math.floor(nowS / sec) * sec, M = ncModel(tf), form = ncForming(tf, t0), sp = ncSpread() + (NC.off ? NC.off.v : 0);
  let zCur = 0, zNext = 0, drivers = [];
  if (M) {
    const L = M.k.length - 1; if (M.k[L].t === t0 - sec) zCur = ncZ(M.w, ncFeat(M.k, L, M.S)) * M.shrink;
    if (form) { const k2 = M.k[L].t === t0 - sec ? M.k.concat([form]) : M.k, S2 = ncSeries(k2), f = ncFeat(k2, k2.length - 1, S2); zNext = ncZ(M.w, f) * M.shrink; drivers = f.map((x, j) => ({ name: NC_FN[j], z: x * M.w[j] * M.shrink })).sort((a, b) => Math.abs(b.z) - Math.abs(a.z)); }
  }
  const tilts = ncTilts(tf, P, sigS, nowS); let tz = tilts.reduce((a, t) => a + t.z, 0); const cap = 0.45; if (Math.abs(tz) > cap) { const f = cap / Math.abs(tz); tilts.forEach((t) => (t.z *= f)); tz = Math.sign(tz) * cap; }
  const pDir = Math.max(0.3, Math.min(0.7, ncSig(zCur + tz))), mu = (ncInv(pDir) * sigS) / Math.sqrt(sec);
  const mk = live("ncKal") ? kCur(tf === "5m" ? D.ncKal.m5 : D.ncKal.m15, sec, nowS) : null, T = ncTarget(tf, t0, mk, P), W = ncWindow(tf, P, T.K, sigS, mu, nowS);
  const pNext = ncSig(zNext + tz), s1 = P * sigS * Math.sqrt(sec), med = P + ncInv(pNext) * s1;
  let edge = null; if (mk && ok(mk.ya) && ok(mk.na) && mk.ya > 0 && mk.na > 0) edge = { yes: W.p - mk.ya - ncFee(mk.ya), no: 1 - W.p - mk.na - ncFee(mk.na), mid: ok(mk.yb) ? (mk.yb + mk.ya) / 2 : mk.ya };
  const hf = M ? M.stats.hour[new Date(nowS * 1000).getUTCHours()] : null;
  return { tf, sec, P, src: pp.src, sigS, t0, M, form, sp, zCur, zNext, tz, tilts, drivers, pDir, W, K: T.K, tsrc: T.src, mk, edge, pNext, s1, med, hf };
}
function ncTrack(R, nowS) { // remember the "next candle" call from a window's last 20 s, then score it when that candle closes
  const tf = R.tf, sec = R.sec, t0 = R.t0; let ch = false;
  if (R.W.tau <= 20) NC.lastNext[tf] = { t: t0 + sec, p: R.pNext };
  const ln = NC.lastNext[tf]; if (ln && ln.t === t0 && !NC.log.some((e) => e.tf === tf && e.t === t0)) { NC.log.push({ tf, t: t0, p: +ln.p.toFixed(3) }); ch = true; }
  const id = tf === "5m" ? "nc5" : "nc15", k = live(id) ? D[id].k : null;
  if (k) for (const e of NC.log) if (e.tf === tf && e.y == null && e.t + sec <= nowS - 3) { const c = k.find((x) => x.t === e.t); if (c && c.t + sec <= nowS - 3 && k[k.length - 1].t > c.t) { e.y = c.c >= c.o ? 1 : 0; ch = true; } }
  if (ch) { NC.log = NC.log.slice(-600); LS.set("ncLog", NC.log); }
}

/* ---------- drawing ---------- */
const ncRing = (f) => `<svg width="20" height="20" viewBox="0 0 22 22" aria-hidden="true"><circle cx="11" cy="11" r="8.5" fill="none" style="stroke:var(--weak)" stroke-width="3"/><circle cx="11" cy="11" r="8.5" fill="none" style="stroke:var(--acc)" stroke-width="3" stroke-linecap="round" stroke-dasharray="${(Math.max(0, Math.min(1, f)) * 53.4).toFixed(1)} 53.4" transform="rotate(-90 11 11)"/></svg>`;
function ncCard(R) {
  const W = R.W, up = W.p >= 0.5, side = up ? "up" : "dn", fav = up ? W.p : 1 - W.p, d = R.P - R.K, nUp = R.pNext >= 0.5, tfl = R.tf === "5m" ? "5 min" : "15 min";
  let kal;
  if (R.mk) {
    const e = R.edge, best = e ? (e.yes >= e.no ? ["Yes", e.yes] : ["No", e.no]) : null;
    kal = `<div class="nck"><div><span class="mut">Kalshi</span> <b class="up">Y ${ncCt(R.mk.ya)}</b> <b class="dn">N ${ncCt(R.mk.na)}</b></div>${best ? best[1] > 0.005 ? `<div class="${best[0] === "Yes" ? "up" : "dn"}"><b>${best[0]} ${sgn(best[1] * 100, 1)}¢</b> <span class="mut">vs model</span></div>` : `<div class="mut">No gap after fee</div>` : `<div class="mut">No asks right now</div>`}</div>`;
  } else kal = `<div class="nck mut">${R.tf === "5m" ? (live("ncKal") ? "Model only<br>no Kalshi 5m listed" : "Model only") : status("ncKal") === "wait" ? "Loading Kalshi…" : "Model only<br>Kalshi not answering"}</div>`;
  return `<button class="ncc" data-d="${side}" data-nctf="${R.tf}" aria-pressed="${NC.tf === R.tf}">
    <div class="nch"><span>${tfl}</span>${R.tf === "15m" && R.mk ? `<span class="nctag">K</span>` : ""}<span class="ncring">${ncRing(1 - W.tau / R.sec)}${ncClock(W.tau)}</span></div>
    <div class="ncl">This candle closes</div>
    <div class="ncbig"><span>${up ? "▲ UP" : "▼ DOWN"}</span><b>${ncPct(fav)}</b></div>
    <div class="ncbar"><i style="width:${(W.p * 100).toFixed(1)}%"></i><em></em></div>
    <div class="ncs"><span>Target</span><b>${n0(R.K)}</b><span>Now</span><b>${n0(R.P)} <em class="${cls(d)}">${sgn(d, 0)}</em></b></div>
    ${kal}
    <div class="ncn"><span>Next</span><b class="${nUp ? "up" : "dn"}">${nUp ? "▲" : "▼"} ${Math.round((nUp ? R.pNext : 1 - R.pNext) * 100)}%</b><span class="mut">±${n0(R.s1)}</span></div>
  </button>`;
}
function ncChart(R) {
  const cv = $("#ncCv"); if (!cv) return; const W = cv.clientWidth, H = cv.clientHeight; if (!W) return;
  const dpr = Math.min(3, window.devicePixelRatio || 1); if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const C = { up: cssv("--up"), dn: cssv("--dn"), fg: cssv("--fg"), fg2: cssv("--fg2"), fg3: cssv("--fg3"), grid: cssv("--weak"), acc: cssv("--acc"), warn: cssv("--warn"), panel: cssv("--panel") };
  g.font = "10.5px system-ui,-apple-system,sans-serif"; g.textBaseline = "middle";
  if (!R || !R.M) { g.fillStyle = C.fg3; g.fillText("Loading candles…", 12, 20); return; }
  const sec = R.sec, n0c = W < 500 ? 24 : 40, hist = R.M.k.filter((x) => x.t < R.t0).slice(-n0c).map((x) => ({ ...x, o: x.o + R.sp, h: x.h + R.sp, l: x.l + R.sp, c: x.c + R.sp }));
  const f = R.form ? { ...R.form, o: R.form.o + R.sp, h: Math.max(R.form.h + R.sp, R.P), l: Math.min(R.form.l + R.sp, R.P), c: R.P } : null, b = f ? hist.concat([f]) : hist;
  const padR = 62, padT = 22, padB = 18, slots = b.length + 3.2, cw = (W - padR) / slots, X = (i) => (i + 0.5) * cw, iF = b.length - 1, iN = b.length + 0.9;
  const zUp = ncInv(R.pNext), c68 = [R.P + (zUp - 1) * R.s1, R.P + (zUp + 1) * R.s1], c95 = [R.P + (zUp - 1.96) * R.s1, R.P + (zUp + 1.96) * R.s1];
  let lo = Math.min(...b.map((x) => x.l), R.K, c95[0]), hi = Math.max(...b.map((x) => x.h), R.K, c95[1]); const pad = (hi - lo) * 0.05; lo -= pad; hi += pad;
  const Y = (p) => padT + ((hi - p) / (hi - lo)) * (H - padT - padB);
  // grid
  const stp = [10, 25, 50, 100, 250, 500, 1000, 2500].find((s) => (hi - lo) / s <= 6) || 5000; g.strokeStyle = C.grid; g.lineWidth = 1; g.fillStyle = C.fg3; g.textAlign = "left";
  for (let p = Math.ceil(lo / stp) * stp; p < hi; p += stp) { const y = Math.round(Y(p)) + 0.5; g.beginPath(); g.moveTo(0, y); g.lineTo(W - padR, y); g.stroke(); g.fillText(n0(p), W - padR + 6, y); }
  // live window band + time-left fill
  if (f) { const x0 = X(iF) - cw / 2, fr = 1 - R.W.tau / sec; g.fillStyle = C.acc; g.globalAlpha = 0.07; g.fillRect(x0, padT - 14, cw, H - padT - padB + 14); g.globalAlpha = 0.5; g.fillRect(x0, H - padB + 3, cw * fr, 3); g.globalAlpha = 1;
    g.fillStyle = C.fg3; g.textAlign = "center"; g.fillText("now", X(iF), padT - 8); }
  // next-candle slot + cone
  const col = R.pNext >= 0.5 ? C.up : C.dn, xa = f ? X(iF) : X(iF) + cw / 2, xb = X(iN);
  g.fillStyle = col; g.globalAlpha = 0.08; g.beginPath(); g.moveTo(xa, Y(R.P)); g.lineTo(xb + cw * 0.45, Y(c95[1])); g.lineTo(xb + cw * 0.45, Y(c95[0])); g.closePath(); g.fill();
  g.globalAlpha = 0.16; g.beginPath(); g.moveTo(xa, Y(R.P)); g.lineTo(xb + cw * 0.45, Y(c68[1])); g.lineTo(xb + cw * 0.45, Y(c68[0])); g.closePath(); g.fill(); g.globalAlpha = 1;
  // ghost candle: body to the median close, wicks to the 68% range
  const bw = Math.max(3, cw * 0.9), yb1 = Y(Math.max(R.P, R.med)), yb2 = Y(Math.min(R.P, R.med));
  g.strokeStyle = col; g.lineWidth = 1.2; g.setLineDash([3, 2]); g.beginPath(); g.moveTo(Math.round(xb) + 0.5, Y(c68[1])); g.lineTo(Math.round(xb) + 0.5, Y(c68[0])); g.stroke();
  g.fillStyle = col; g.globalAlpha = 0.25; g.fillRect(xb - bw / 2, yb1, bw, Math.max(2, yb2 - yb1)); g.globalAlpha = 1; g.strokeRect(xb - bw / 2, yb1, bw, Math.max(2, yb2 - yb1)); g.setLineDash([]);
  g.font = "700 11.5px system-ui,-apple-system,sans-serif"; g.fillStyle = col; g.textAlign = "center"; const lbl = `${R.pNext >= 0.5 ? "▲" : "▼"} ${Math.round((R.pNext >= 0.5 ? R.pNext : 1 - R.pNext) * 100)}%`, lx = Math.min(W - padR - 22, xb);
  g.fillText(lbl, lx, Math.max(padT - 8, Y(c95[1]) - 10)); g.font = "10.5px system-ui,-apple-system,sans-serif"; g.fillStyle = C.fg3; g.fillText("next", lx, H - padB + 11);
  // candles
  b.forEach((x, i) => { const cx = X(i), cc = x.c >= x.o ? C.up : C.dn, w2 = Math.max(1, cw * 0.62); g.strokeStyle = cc; g.fillStyle = cc; g.lineWidth = 1; g.globalAlpha = i === iF ? 1 : 0.85;
    g.beginPath(); g.moveTo(Math.round(cx) + 0.5, Y(x.h)); g.lineTo(Math.round(cx) + 0.5, Y(x.l)); g.stroke(); const y1 = Y(Math.max(x.o, x.c)), y2 = Y(Math.min(x.o, x.c)); g.fillRect(cx - w2 / 2, y1, w2, Math.max(1, y2 - y1)); g.globalAlpha = 1; });
  // where this window's 60s settlement average is likely to land (68%)
  if (f) { const xm = X(iF) + cw * 0.5 + 3, y1 = Y(R.W.mean + R.W.sd), y2 = Y(R.W.mean - R.W.sd); g.strokeStyle = C.acc; g.lineWidth = 2; g.beginPath(); g.moveTo(xm, y1); g.lineTo(xm, y2); g.moveTo(xm - 3, y1); g.lineTo(xm + 3, y1); g.moveTo(xm - 3, y2); g.lineTo(xm + 3, y2); g.stroke(); }
  // target + price lines, scale tags
  const tags = [], line = (p, c, dash, lab) => { const y = Math.round(Y(p)) + 0.5; g.strokeStyle = c; g.lineWidth = 1; g.setLineDash(dash); g.beginPath(); g.moveTo(f ? X(iF) - cw / 2 : 0, y); g.lineTo(W - padR, y); g.stroke(); g.setLineDash([]); tags.push({ y, c, txt: n0(p), lab }); };
  { const y = Math.round(Y(R.K)) + 0.5; g.strokeStyle = C.warn; g.globalAlpha = 0.3; g.setLineDash([2, 4]); g.beginPath(); g.moveTo(0, y); g.lineTo(W - padR, y); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; }
  line(R.K, C.warn, [5, 4], "target"); line(R.P, C.acc, [2, 2], "");
  const yt = tags[0].y; g.fillStyle = C.warn; g.textAlign = "left"; g.font = "600 10.5px system-ui,-apple-system,sans-serif"; g.fillText(R.mk ? "Kalshi target" : "target (est.)", 4, yt + (Math.abs(yt - tags[1].y) < 14 ? (yt < tags[1].y ? -8 : 8) : -8)); g.font = "10.5px system-ui,-apple-system,sans-serif";
  if (Math.abs(tags[0].y - tags[1].y) < 16) tags[0].y += tags[0].y <= tags[1].y ? -16 : 16;
  tags.forEach((t) => { g.fillStyle = t.c; g.fillRect(W - padR + 1, t.y - 8, padR - 2, 16); g.fillStyle = C.panel; g.textAlign = "left"; g.font = "600 10.5px system-ui,-apple-system,sans-serif"; g.fillText(t.txt, W - padR + 6, t.y); });
}
function ncWhy(R) {
  if (!R) return `<div class="unavail">Waiting for prices…</div>`;
  const pp = (z0, z1) => (ncSig(z1) - ncSig(z0)) * 100, row = (name, why, v, sub) => { const w = Math.min(50, Math.abs(v) * 9); return `<div class="ncf${sub ? " sub" : ""}"><div><b>${esc(name)}</b>${why ? `<small>${why}</small>` : ""}</div><div class="ncfb"><i class="${v >= 0 ? "u" : "d"}" style="${v >= 0 ? `left:50%` : `right:50%`};width:${w}%"></i></div><b class="${Math.abs(v) < 0.05 ? "mut" : v > 0 ? "up" : "dn"}">${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}</b></div>`; };
  const out = [`<div class="ncf hd"><div>Read</div><div style="text-align:center">down · up</div><div style="text-align:right">pts</div></div>`];
  if (R.M) {
    out.push(row(`Candle model (backtested)`, `${NC_FN.length} features on ${R.M.k.length} candles · weighted ${Math.round(R.M.shrink * 100)}% by how it tested`, pp(0, R.zNext)));
    R.drivers.slice(0, 3).filter((d) => Math.abs(d.z) > 0.004).forEach((d) => out.push(row(d.name, "", d.z * 25, true)));
  } else out.push(row("Candle model", "Loading history…", 0));
  R.tilts.forEach((t) => out.push(row(t.name, esc(t.why), pp(R.zNext + R.tz - t.z, R.zNext + R.tz))));
  out.push(`<div class="nctot"><span>Next ${R.tf} candle</span><b class="${R.pNext >= 0.5 ? "up" : "dn"}">${(R.pNext * 100).toFixed(1)}% up</b></div>`);
  return out.join("");
}
function ncKalHTML(R15, nowS) {
  const out = [], K = live("ncKal") ? D.ncKal : null, H = live("ncKalH") ? D.ncKalH.s : null;
  if (!K) out.push(`<div class="unavail">${status("ncKal") === "wait" ? "Loading Kalshi…" : `Kalshi didn't answer (${esc(SRC.ncKal.st.err || "no data")}). Odds above are the model alone.`}</div>`);
  else {
    const m = R15 && R15.mk;
    if (m) out.push(`<div class="nkm"><div><i>Window</i><b>${ncTime(m.close - 900)}–${ncTime(m.close)}</b><small>${esc(m.tk)}</small></div><div><i>Target</i><b>${ok(m.K) ? n0(m.K) : "–"}</b><small>BRTI 60s avg</small></div><div><i>Yes bid / ask</i><b>${ncCt(m.yb)} / ${ncCt(m.ya)}</b><small>last ${ncCt(m.last)}</small></div><div><i>Model fair</i><b class="${R15.W.p >= 0.5 ? "up" : "dn"}">${ncCt(R15.W.p)}</b><small>Yes</small></div><div><i>Volume</i><b>${ok(m.vol) ? kfmt(m.vol) : "–"}</b><small>contracts</small></div><div><i>Fee at ask</i><b>${ok(m.ya) ? `${(ncFee(m.ya) * 100).toFixed(2)}¢` : "–"}</b><small>0.07×p×(1−p)</small></div></div>`);
    else out.push(`<div class="unavail">No open 15-minute window right now (Kalshi pauses for maintenance some early mornings).</div>`);
  }
  if (H && H.length) {
    const L = NC.log.filter((e) => e.tf === "15m"), cells = H.slice(0, 16).reverse().map((m) => { const y = m.res === "yes", n = m.res === "no", lg = L.find((e) => e.t === m.close - 900), call = lg ? (lg.p >= 0.5) === y ? "✓" : "✗" : "";
      return `<span class="${y ? "u" : n ? "d" : ""}" title="${esc(m.tk)}"><b>${y ? "▲" : n ? "▼" : "·"}</b><small>${ncTime(m.close).replace(/\s?[AP]M$/i, "")}</small>${call ? `<em>${call}</em>` : ""}</span>`; });
    const ny = H.filter((m) => m.res === "yes").length, nn = H.filter((m) => m.res === "no").length;
    out.push(`<div class="nkh">Last ${H.length} settled windows: <b class="up">${ny} up</b> · <b class="dn">${nn} down</b></div><div class="nkst">${cells.join("")}</div>`);
  }
  return out.join("");
}
function ncTrustHTML(nowS) {
  const blk = (tf) => {
    const M = NC.model[tf]; if (!M) return `<div class="nct"><b>${tf}</b><div class="unavail">Loading history…</div></div>`;
    const S = M.stats, st = (s) => (S.st[s][1] ? `${Math.round((S.st[s][0] / S.st[s][1]) * 100)}%` : "–"), L = NC.log.filter((e) => e.tf === tf && e.y != null), lh = L.filter((e) => (e.p >= 0.5) === (e.y === 1)).length;
    const br = L.length ? L.reduce((a, e) => a + (e.p - e.y) ** 2, 0) / L.length : null, hf = S.hour[new Date(nowS * 1000).getUTCHours()];
    const bins = M.bins.filter((x) => x.n).map((x) => `<div class="ncbin"><span>${x.l}</span><i style="--w:${Math.round(x.y * 100)}%"></i><b>${Math.round(x.y * 100)}%</b><small>n ${x.n}</small></div>`).join("");
    const sk = M.skill * 100;
    return `<div class="nct"><div class="ncth"><b>${tf} candles</b><span class="mut">${nd(M.days, 1)} days · ${M.k.length} candles</span></div>
      <div class="nkm"><div><i>Hit rate, unseen</i><b class="${M.hit >= 0.52 ? "up" : M.hit < 0.5 ? "dn" : ""}">${Math.round(M.hit * 100)}%</b><small>${M.nT} newest candles</small></div><div><i>Vs coin flip</i><b class="${sk > 0.3 ? "up" : sk < 0 ? "dn" : "mut"}">${sk >= 0 ? "+" : ""}${sk.toFixed(1)}%</b><small>Brier skill</small></div><div><i>Strong calls</i><b>${ok(M.confHit) ? `${Math.round(M.confHit * 100)}%` : "–"}</b><small>${M.confN} at 54%+ or 46%−</small></div><div><i>This device</i><b>${L.length ? `${Math.round((lh / L.length) * 100)}%` : "–"}</b><small>${L.length ? `${lh}/${L.length} · Brier ${br.toFixed(3)}` : "scored as candles close"}</small></div></div>
      <div class="ncsub">Model said → actually went up (newest ${M.nT})</div>${bins}
      <div class="ncsub">Base rates</div><div class="ncbr"><span>Up candles <b>${Math.round(S.up * 100)}%</b></span><span>Same colour again after 1 <b>${st(1)}</b> · 2 <b>${st(2)}</b> · 3+ <b>${st(3)}</b></span><span>After a 2σ candle, same colour <b>${S.big[1] ? `${Math.round((S.big[0] / S.big[1]) * 100)}%` : "–"}</b> <small>(n ${S.big[1]})</small></span><span>This hour moves <b>${nd(hf, 2)}×</b> the average hour</span></div></div>`;
  };
  return `<div class="nctg">${blk("5m")}${blk("15m")}</div>`;
}
function drawNext() {
  const hero = $("#ncHero"); if (!hero) return; const nowS = Date.now() / 1000;
  const R = { "5m": ncCalc("5m", nowS), "15m": ncCalc("15m", nowS) };
  ["5m", "15m"].forEach((tf) => { if (R[tf]) ncTrack(R[tf], nowS); });
  const ids = ["nc1", "nc5", "nc15", "ncKal"], s = ids.map(status), worst = s.every((x) => x === "ok") ? "ok" : s.some((x) => x === "down" || x === "blocked") ? "stale" : s.includes("wait") ? "wait" : "ok";
  $("#ncSt").className = "st " + worst; $("#ncSt").textContent = { ok: "live", stale: "partial", wait: "loading" }[worst];
  const ks = status("ncKal"); $("#ncKalSt").className = "st " + ks; $("#ncKalSt").textContent = { ok: "live", stale: "stale", down: "down", blocked: "blocked", wait: "loading", off: "off" }[ks] || ks;
  hero.innerHTML = R["5m"] || R["15m"] ? `<div class="ncg">${["5m", "15m"].map((tf) => (R[tf] ? ncCard(R[tf]) : `<div class="ncc mut"><div class="unavail">Loading ${tf}…</div></div>`)).join("")}</div>` : `<div class="unavail">Waiting for a live price and candles…</div>`;
  const A = R[NC.tf] || R["15m"] || R["5m"];
  $("#ncPxSrc").innerHTML = A ? `Price = ${esc(A.src)}${NC.off ? ` · ${sgn(NC.off.v, 0)} matched to Kalshi's index` : ""} · volatility ${nd(A.sigS * Math.sqrt(A.sec) * 100, 2)}% per ${A.tf}${A.hf ? ` (this hour ${nd(A.hf, 2)}× normal)` : ""} · tap a card to switch the chart` : "";
  $("#ncTfSeg").innerHTML = ["5m", "15m"].map((t) => `<button data-nctf="${t}" aria-pressed="${NC.tf === t}">${t}</button>`).join("");
  ncChart(A); $("#ncWhyTf").textContent = A ? `next ${A.tf} candle` : "";
  $("#ncWhy").innerHTML = ncWhy(A); $("#ncKal").innerHTML = ncKalHTML(R["15m"], nowS);
  const tk = `${NC.model["5m"] ? NC.model["5m"].key : ""}|${NC.model["15m"] ? NC.model["15m"].key : ""}|${NC.log.length}|${NC.log.filter((e) => e.y != null).length}|${new Date().getUTCHours()}`;
  if ($("#ncTrust").dataset.k !== tk) { $("#ncTrust").innerHTML = ncTrustHTML(nowS); $("#ncTrust").dataset.k = tk; }
}
// the cards are redrawn every second, so pick on pointer down/up (a click can get lost when the element is replaced mid-tap)
let ncPd = null;
document.addEventListener("pointerdown", (e) => { const b = e.target.closest("[data-nctf]"); ncPd = b ? { tf: b.dataset.nctf, x: e.clientX, y: e.clientY } : null; });
document.addEventListener("pointerup", (e) => { if (ncPd && Math.hypot(e.clientX - ncPd.x, e.clientY - ncPd.y) < 12) { NC.tf = ncPd.tf; LS.set("ncTf", NC.tf); drawNext(); } ncPd = null; });
window.addEventListener("resize", () => { if (ncOn()) drawNext(); });
const _dNc = drawStage2;
drawStage2 = function (tab) { _dNc(tab); try { if (tab === "next") drawNext(); } catch (e) { console.error(e); } };
// 1 s heartbeat: price samples for the 60-second averages, trim the trade buckets, redraw the countdowns
setInterval(() => {
  const nowS = Math.floor(Date.now() / 1000), p = ncPx();
  const sp = ncSpread(); if (ok(sp) && sp !== 0) NC.spE = NC.spE ? { v: NC.spE.v + (sp - NC.spE.v) / Math.min(NC.spE.n + 1, 1800), n: NC.spE.n + 1 } : { v: sp, n: 1 }; // the spread's normal level (USDT vs USD basis)
  if (p) { NC.px.push([nowS, p.px, p.raw]); if (NC.px.length > 1800) NC.px.splice(0, NC.px.length - 1500); }
  for (const k of NC.flow.keys()) if (k < nowS - 1200) NC.flow.delete(k);
  if (ncOn() && !document.hidden) { try { drawNext(); } catch (e) { console.error(e); } }
}, 1000);
