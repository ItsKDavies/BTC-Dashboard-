"use strict";
/* ===================== Sweeps: liquidity grabs on 30m and 4H =====================
   A sweep = price trades through a level where stop orders rest (week / day / session highs and lows, equal highs/lows,
   swing highs/lows) and closes back inside, on that candle or within the next 2. A close beyond that holds = a break.
   Built from Binance spot BTC/USDT 30m candles (31 days, Sessions source) plus a small live feed for the forming candle. */
ST.swTf = LS.get("swTf", "30m"); ST.swKey = LS.get("swKey", true);
def("sw30", "Binance spot 30m (recent)", "Sweeps: the forming candle, sweep alerts", 60000, async () => {
  const k = (await getJSON(`${BN}/klines?symbol=BTCUSDT&interval=30m&limit=60`)).map(pk);
  if (!k.length) throw new Error("no candles"); return { k };
});
Object.defineProperty(SRC.sw30, "ms", { get: () => (ST.tab === "sweeps" ? 15000 : 60000), set() {} });

const SWK = { wk: ["Week", 4], day: ["Day", 3], eq: ["Equal H/L", 3], sess: ["Session", 2], s4: ["4H swing", 2], s30: ["30m swing", 1] };
const SWAGE = { wk: 35 * 86400, day: 7 * 86400, eq: 4 * 86400, sess: 3 * 86400, s4: 14 * 86400, s30: 2 * 86400 };
const swT2 = (t) => { const d = new Date(t * 1000); return `${d.toLocaleDateString([], { weekday: "short" })}<br>${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`; };
const swT = (t) => new Date(t * 1000).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
const swWd = (t) => new Date(t * 1000).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });

function swBars() {
  if (!live("sess30")) return null;
  const m = new Map(); D.sess30.k.forEach((x) => m.set(x.t, x)); if (live("sw30")) D.sw30.k.forEach((x) => m.set(x.t, x));
  const k = [...m.values()].sort((a, b) => a.t - b.t); return k.length >= 200 ? k : null;
}
function swAgg(k, sec) {
  const out = []; let cur = null;
  for (const x of k) {
    const b = Math.floor(x.t / sec) * sec;
    if (!cur || cur.t !== b) { cur = { t: b, o: x.o, h: x.h, l: x.l, c: x.c, n: 1 }; out.push(cur); } else { cur.h = Math.max(cur.h, x.h); cur.l = Math.min(cur.l, x.l); cur.c = x.c; cur.n++; }
  }
  if (out.length && out[0].n < sec / 1800) out.shift(); return out;
}
// swing highs/lows: higher (lower) than n candles each side; usable once the n-th candle after it has closed
function swPiv(b, n, sec, kind, w, tag) {
  const out = [];
  for (let j = n; j + n < b.length; j++) {
    const x = b[j]; let hi = true, lo = true;
    for (let q = j - n; q <= j + n && (hi || lo); q++) { if (q === j) continue; const y = b[q]; if (q < j ? y.h >= x.h : y.h > x.h) hi = false; if (q < j ? y.l <= x.l : y.l < x.l) lo = false; }
    const from = b[j + n].t + sec;
    if (hi) out.push({ p: x.h, side: 1, kind, w, from, at: x.t, lab: `${tag} swing high` });
    if (lo) out.push({ p: x.l, side: -1, kind, w, from, at: x.t, lab: `${tag} swing low` });
  }
  return out;
}
// completed day / week ranges (UTC, like the exchange's daily candle; weeks start Monday)
function swRange(k, len, off, kind, w, name) {
  const g = new Map();
  for (const x of k) { const b = Math.floor((x.t - off) / len) * len + off; let r = g.get(b); if (!r) g.set(b, (r = { t: b, h: x.h, l: x.l, n: 0 })); r.h = Math.max(r.h, x.h); r.l = Math.min(r.l, x.l); r.n++; }
  const out = [];
  for (const r of g.values()) { if (r.n < (len / 1800) * 0.9) continue; out.push({ p: r.h, side: 1, kind, w, from: r.t + len, at: r.t, lab: name(r.t, "high") }, { p: r.l, side: -1, kind, w, from: r.t + len, at: r.t, lab: name(r.t, "low") }); }
  return out;
}
function swSess(k) {
  const out = [], now = Date.now() / 1000;
  for (const s of sessions(k[0].t, now)) {
    if (s.t1 > now || s.t0 < k[0].t) continue;
    const sd = SESS.find((x) => x.name === s.name), wd = new Intl.DateTimeFormat("en-US", { timeZone: sd.tz, weekday: "short" }).format(new Date((s.t0 + 60) * 1000));
    if (wd === "Sat" || wd === "Sun") continue;
    const bars = k.filter((x) => x.t >= s.t0 && x.t + 1800 <= s.t1); if (bars.length < 4) continue;
    const from = Math.ceil(s.t1 / 1800) * 1800, nm = s.name === "New York" ? "NY" : s.name;
    out.push({ p: Math.max(...bars.map((x) => x.h)), side: 1, kind: "sess", w: 2, from, at: s.t0, lab: `${nm} high · ${wd}` }, { p: Math.min(...bars.map((x) => x.l)), side: -1, kind: "sess", w: 2, from, at: s.t0, lab: `${nm} low · ${wd}` });
  }
  return out;
}
const swDayName = (t, hl) => { const y = Math.floor(Date.now() / 86400000) * 86400 - 86400; return t === y ? (hl === "high" ? "Prev day high (PDH)" : "Prev day low (PDL)") : `${swWd(t)} ${hl}`; };
const swWkName = (t, hl) => { const y = Math.floor((Date.now() / 1000 - 345600) / 604800) * 604800 + 345600 - 604800; return t === y ? (hl === "high" ? "Prev week high (PWH)" : "Prev week low (PWL)") : `Wk ${new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} ${hl}`; };

// walk the candles in order: levels appear when they're known, and disappear the first time price trades through them
function swScan(b, sec, births, nowS) {
  births = births.slice().sort((a, c) => a.from - c.from);
  const act = [], ev = [], H = sec === 1800 ? 16 : 12, thr = sec === 1800 ? 0.6 : 1.5, tf = sec === 1800 ? "30m" : "4H", isLive = (y) => y.t + sec > nowS;
  let bi = 0;
  for (let i = 0; i < b.length; i++) {
    const x = b[i];
    while (bi < births.length && births[bi].from <= x.t) {
      const L = { ...births[bi++], n: 1 };
      if (L.kind === "s30" || L.kind === "s4") { // a new swing next to an untaken one = equal highs/lows (stops stack there)
        const m = act.find((a) => !a.gone && a.side === L.side && (a.kind === "s30" || a.kind === "s4" || a.kind === "eq") && Math.abs(a.p - L.p) / L.p < 0.0008);
        if (m) { m.kind = "eq"; m.w = 3; m.n++; m.from = Math.max(m.from, L.from); m.lab = `Equal ${m.side > 0 ? "highs" : "lows"} ×${m.n}`; m.p = m.side > 0 ? Math.max(m.p, L.p) : Math.min(m.p, L.p); continue; }
      }
      act.push(L);
    }
    const hit = { 1: [], "-1": [] };
    for (const L of act) {
      if (L.gone || L.from > x.t) continue;
      if (x.t - L.from > SWAGE[L.kind]) { L.gone = "old"; continue; }
      if (L.side > 0 ? x.h > L.p * 1.00005 : x.l < L.p * 0.99995) { L.gone = "taken"; hit[L.side].push(L); }
    }
    for (const side of [1, -1]) {
      const ls = hit[side]; if (!ls.length) continue;
      ls.sort((a, c) => c.w - a.w || side * (c.p - a.p)); const P = ls[0];
      const back = (y) => (side > 0 ? y.c < P.p : y.c > P.p);
      let st, ci = i;
      if (isLive(x)) st = back(x) ? "live" : "testing";
      else if (back(x)) st = "sweep";
      else {
        st = null; let closed = 0;
        for (let j = i + 1; j < b.length && closed < 2; j++) { const y = b[j]; if (back(y)) { st = isLive(y) ? "live" : "late"; ci = j; break; } if (isLive(y)) break; closed++; }
        if (!st) st = closed >= 2 ? "break" : "testing";
      }
      let ext = side > 0 ? -Infinity : Infinity; for (let j = i; j <= ci; j++) ext = side > 0 ? Math.max(ext, b[j].h) : Math.min(ext, b[j].l);
      const e = { t: x.t, ct: b[ci].t + sec, tf, side, P, all: ls, st, ext, depth: (Math.abs(ext - P.p) / P.p) * 100, w: Math.max(...ls.map((q) => q.w)) };
      if (st === "sweep" || st === "late") {
        const ref = b[ci].c; let fav = 0, out = null, end = ci;
        for (let j = ci + 1; j <= ci + H && j < b.length; j++) {
          const y = b[j]; if (isLive(y)) break; end = j;
          fav = Math.max(fav, ((side > 0 ? ref - y.l : y.h - ref) / ref) * 100);
          if (fav >= thr) { out = "rev"; e.revAt = y.t; break; }
          if (side > 0 ? y.c > ext : y.c < ext) { out = "fail"; break; }
        }
        if (!out) out = end >= ci + H ? "fade" : "open";
        const last = b[b.length - 1].c; Object.assign(e, { out, fav, ref, since: ((side > 0 ? ref - last : last - ref) / ref) * 100 });
        let rx = null; for (let j = ci + 1; j <= ci + H && j < b.length; j++) { const y = b[j], p2 = side > 0 ? y.l : y.h; if (!rx || (side > 0 ? p2 < rx.p : p2 > rx.p)) rx = { t: y.t, p: p2 }; }
        if (rx) e.rx = { ...rx, pct: ((side > 0 ? ref - rx.p : rx.p - ref) / ref) * 100 };
      }
      ev.push(e);
    }
  }
  return { ev, rest: act.filter((L) => !L.gone && L.from <= nowS && nowS - L.from <= SWAGE[L.kind]), tf, sec, b };
}
let SWC = { key: "", v: null };
function swCalc() {
  const k = swBars(); if (!k) return null; const last = k[k.length - 1], key = k.length + ":" + last.t + ":" + last.c + ":" + last.h + ":" + last.l;
  if (SWC.key === key) return SWC.v;
  const nowS = Date.now() / 1000, k4 = swAgg(k, 14400), piv4 = swPiv(k4, 2, 14400, "s4", 2, "4H");
  const big = [...swRange(k, 86400, 0, "day", 3, swDayName), ...swRange(k, 604800, 345600, "wk", 4, swWkName)];
  const v = { m30: swScan(k, 1800, [...big, ...swSess(k), ...piv4, ...swPiv(k, 4, 1800, "s30", 1, "30m")], nowS), h4: swScan(k4, 14400, [...big, ...piv4], nowS), px: last.c, k };
  SWC = { key, v }; return v;
}

/* ---------- drawing ---------- */
const swSideTxt = (side) => (side > 0 ? "buy-side" : "sell-side");
const swAb = (side) => (side > 0 ? "above" : "below");
function swOutTag(e) {
  if (e.st === "break") return `<span class="swo mut">Broke · held</span>`;
  if (e.st === "live") return `<span class="swo wn">Sweeping now</span>`;
  if (e.st === "testing") return `<span class="swo wn">Testing</span>`;
  const m = { rev: [`Reversed ${pct(-e.side * e.fav, 1)}`, -e.side > 0 ? "up" : "dn"], fail: ["Failed", "mut"], fade: [`Faded ${pct(-e.side * e.fav, 1)}`, "mut"], open: [`Open ${pct(-e.side * e.since, 1)}`, "acc"] }[e.out];
  return `<span class="swo ${m[1]}">${m[0]}</span>`;
}
function swNowCard(S, px) {
  const tf = S.tf, sec = S.sec, ev = S.ev, nowS = Date.now() / 1000, cur = ev.filter((e) => e.st === "live" || e.st === "testing").sort((a, c) => c.w - a.w)[0];
  const R = swMerge(S.rest.slice().sort((a, c) => c.w - a.w)), above = R.filter((L) => L.side > 0 && L.p > px).sort((a, c) => a.p - c.p), below = R.filter((L) => L.side < 0 && L.p < px).sort((a, c) => c.p - a.p);
  const near = (L) => (L ? `<b>${n0(L.p)}</b> <span class="${L.side > 0 ? "up" : "dn"}">${pct(((L.p - px) / px) * 100, 2)}</span><small>${esc(L.lab)}</small>` : `<span class="mut">none in range</span>`);
  let hero;
  if (cur) {
    const left = Math.max(0, Math.round((Math.floor(nowS / sec) * sec + sec - nowS) / 60)), dir = -cur.side;
    hero = cur.st === "live"
      ? `<div class="swh ${dir > 0 ? "up" : "dn"}"><i>${tf} · sweep forming</i><b>Sweeping ${esc(cur.P.lab)} ${n0(cur.P.p)}</b><span>Wick went ${nd(cur.depth, 2)}% ${swAb(cur.side)} and price is back ${swAb(-cur.side)}. It confirms if this ${tf} candle closes ${swAb(-cur.side)} ${n0(cur.P.p)} (${left} min left). A confirmed ${swSideTxt(cur.side)} sweep leans ${dir > 0 ? "bullish" : "bearish"}.</span></div>`
      : `<div class="swh wn"><i>${tf} · level being tested</i><b>Holding ${swAb(cur.side)} ${esc(cur.P.lab)} ${n0(cur.P.p)}</b><span>A close back ${swAb(-cur.side)} ${n0(cur.P.p)} within 2 candles turns this into a sweep (reversal tell). Staying ${swAb(cur.side)} makes it a breakout.</span></div>`;
  } else {
    const lastS = ev.filter((e) => e.st === "sweep" || e.st === "late").filter((e) => !ST.swKey || e.w >= 2).pop();
    if (lastS && nowS - lastS.ct < (sec === 1800 ? 86400 : 4 * 86400)) {
      const dir = -lastS.side, holds = lastS.out !== "fail";
      hero = `<div class="swh ${holds ? (dir > 0 ? "up" : "dn") : "mut"}"><i>${tf} · last sweep · ${swT(lastS.t)}</i><b>${dir > 0 ? "▲" : "▼"} ${lastS.side > 0 ? "Buy" : "Sell"}-side swept: ${esc(lastS.P.lab)} ${n0(lastS.P.p)}</b><span>${lastS.st === "late" ? "Reclaimed a candle later" : "Wicked through and closed back inside"}${lastS.all.length > 1 ? `, taking ${lastS.all.length} levels at once` : ""}. Price ${pct(dir * lastS.since, 2)} since. ${holds ? `The ${dir > 0 ? "bullish" : "bearish"} read holds while price stays ${swAb(-lastS.side)} the sweep ${lastS.side > 0 ? "high" : "low"} ${n0(lastS.ext)}.` : `It failed: price closed back beyond the sweep ${lastS.side > 0 ? "high" : "low"} ${n0(lastS.ext)}.`}</span> ${swOutTag(lastS)}</div>`;
    } else hero = `<div class="swh mut"><i>${tf}</i><b>No sweep in progress</b><span>Nothing swept recently. Stops are resting at the levels below; a wick through one that closes back inside is the setup to watch.</span></div>`;
  }
  return `${hero}<div class="swnr"><div><i>Nearest above · buy-side</i>${near(above[0])}</div><div><i>Nearest below · sell-side</i>${near(below[0])}</div></div>`;
}
// levels at (almost) the same price stack into one: more stops there, so one more star
function swMerge(list) {
  const out = [];
  for (const L of list) {
    const m = out.find((q) => q.side === L.side && Math.abs(q.p - L.p) / L.p < 0.0002);
    if (!m) { out.push({ ...L, labs: [L.lab] }); continue; }
    m.labs.push(L.lab); if (L.w > m.w) { m.w = L.w; m.kind = L.kind; } m.at = Math.min(m.at, L.at); m.stack = true;
  }
  return out.map((q) => ({ ...q, lab: q.labs.length > 1 ? `${q.labs[0]} + ${q.labs.length - 1} more` : q.lab, w: q.w + (q.stack ? 1 : 0) }));
}
function swPools(S, px) {
  const keep = (L) => !ST.swKey || L.w >= 2;
  const R = swMerge(S.rest.slice().sort((a, c) => c.w - a.w)), above = R.filter((L) => L.side > 0 && L.p > px && keep(L)).sort((a, c) => a.p - c.p).slice(0, 6).reverse(), below = R.filter((L) => L.side < 0 && L.p < px && keep(L)).sort((a, c) => c.p - a.p).slice(0, 6);
  const row = (L) => `<div class="swp ${L.side > 0 ? "hi" : "lo"}"><b>${n0(L.p)}</b><span class="${L.side > 0 ? "up" : "dn"}">${pct(((L.p - px) / px) * 100, 2)}</span><span class="swl">${esc(L.lab)}<i>${stars(Math.min(5, L.w + (L.n > 2 ? 1 : 0)))}</i></span><span class="mut">${agoS(L.at)}</span></div>`;
  return `${above.length ? above.map(row).join("") : `<div class="unavail">No untaken highs above</div>`}<div class="swpx"><span>Price ${n0(px)}</span></div>${below.length ? below.map(row).join("") : `<div class="unavail">No untaken lows below</div>`}`;
}
function swList(S) {
  const L = S.ev.filter((e) => (e.st === "break" ? e.w >= 3 : !ST.swKey || e.w >= 2)).slice(-14).reverse();
  if (!L.length) return `<div class="unavail">No sweeps of ${ST.swKey ? "key " : ""}levels in the last month</div>`;
  return L.map((e) => `<div class="swe"><span class="sld ${e.st === "break" ? "" : -e.side > 0 ? "up" : "dn"}"></span><span class="slt">${swT2(e.t)}</span><span><b>${e.st === "break" ? "Broke" : e.side > 0 ? "Swept high" : "Swept low"} ${n0(e.P.p)}</b><small>${esc(e.P.lab)}${e.all.length > 1 ? ` +${e.all.length - 1}` : ""} · ${e.st === "break" ? "held beyond" : `wick ${nd(e.depth, 2)}%${e.st === "late" ? " · late reclaim" : ""}`}</small></span>${swOutTag(e)}</div>`).join("");
}
function swStats(S) {
  const g = {}, done = S.ev.filter((e) => (e.st === "sweep" || e.st === "late") && e.out !== "open");
  for (const e of done) { const r = (g[e.P.kind] = g[e.P.kind] || { n: 0, rev: 0, fail: 0, mv: 0 }); r.n++; if (e.out === "rev") r.rev++; if (e.out === "fail") r.fail++; r.mv += e.fav; }
  const rows = Object.keys(SWK).filter((k) => g[k]).map((k) => [SWK[k][0], g[k]]);
  if (!rows.length) return `<div class="unavail">Not enough finished sweeps yet</div>`;
  const tot = rows.reduce((a, [, r]) => ({ n: a.n + r.n, rev: a.rev + r.rev, fail: a.fail + r.fail, mv: a.mv + r.mv }), { n: 0, rev: 0, fail: 0, mv: 0 });
  const tr = (nm, r, b) => `<tr${b ? ' class="tot"' : ""}><td style="text-align:left">${nm}</td><td>${r.n}</td><td class="${r.rev / r.n >= 0.5 ? "up" : ""}">${Math.round((r.rev / r.n) * 100)}%</td><td>${Math.round((r.fail / r.n) * 100)}%</td><td>${nd(r.mv / r.n, 2)}%</td></tr>`;
  return `<div class="tw"><table><thead><tr><th style="text-align:left">Level</th><th>#</th><th>Rev.</th><th>Failed</th><th>Move</th></tr></thead><tbody>${rows.map(([n, r]) => tr(n, r)).join("")}${tr("All", tot, true)}</tbody></table></div>`;
}
/* ---------- chart: candles, resting liquidity, sweeps and the reaction after each ---------- */
ST.swZ = LS.get("swZ", 1);
const SWZ = { "30m": [["12h", 24], ["1D", 48], ["3D", 144]], "4H": [["4D", 24], ["10D", 60], ["30D", 180]] };
let SWCH = null;
function swChart(S, px) {
  const cv = $("#swCv"); if (!cv) return; const W = cv.clientWidth, Hh = cv.clientHeight; if (!W) return;
  const dpr = Math.min(3, window.devicePixelRatio || 1); if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(Hh * dpr); }
  const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, Hh);
  const C = { up: cssv("--up"), dn: cssv("--dn"), fg: cssv("--fg"), fg2: cssv("--fg2"), fg3: cssv("--fg3"), grid: cssv("--weak"), acc: cssv("--acc"), warn: cssv("--warn"), pu: cssv("--purple"), panel: cssv("--panel") };
  const z = SWZ[S.tf][Math.min(2, ST.swZ)][1], b = S.b.slice(-z), sec = S.sec, t0 = b[0].t, n = b.length, padR = 62, padT = 10, padB = 18, cw = (W - padR) / (n + 2);
  let lo = Math.min(...b.map((x) => x.l)), hi = Math.max(...b.map((x) => x.h)); const span0 = hi - lo;
  const R = swMerge(S.rest.slice().sort((a, c) => c.w - a.w)).filter((L) => !ST.swKey || L.w >= 2);
  const nA = R.filter((L) => L.side > 0 && L.p > px).sort((a, c) => a.p - c.p)[0], nB = R.filter((L) => L.side < 0 && L.p < px).sort((a, c) => c.p - a.p)[0];
  if (nA && nA.p - hi < span0 * 0.6) hi = Math.max(hi, nA.p); if (nB && lo - nB.p < span0 * 0.6) lo = Math.min(lo, nB.p);
  const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  const X = (t) => (((t - t0) / sec) + 0.5) * cw, Y = (p) => padT + ((hi - p) / (hi - lo)) * (Hh - padT - padB);
  g.font = "10.5px system-ui,-apple-system,sans-serif"; g.textBaseline = "middle";
  // grid + price scale
  const stp = [50, 100, 250, 500, 1000, 2500, 5000].find((s2) => (hi - lo) / s2 <= 6) || 10000;
  g.strokeStyle = C.grid; g.lineWidth = 1; g.fillStyle = C.fg3; g.textAlign = "left";
  for (let p = Math.ceil(lo / stp) * stp; p < hi; p += stp) { const y = Math.round(Y(p)) + 0.5; g.beginPath(); g.moveTo(0, y); g.lineTo(W - padR, y); g.stroke(); g.fillText(n0(p), W - padR + 6, y); }
  // day separators
  g.fillStyle = C.fg3; g.textAlign = "center"; let lastD = "";
  for (const x of b) { const d = new Date(x.t * 1000), k = d.toDateString(); if (k !== lastD && lastD) { const xx = Math.round(X(x.t) - cw / 2) + 0.5; g.strokeStyle = C.grid; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(xx, padT); g.lineTo(xx, Hh - padB); g.stroke(); g.setLineDash([]); g.fillText(d.toLocaleDateString([], { weekday: "short" }), xx, Hh - 7); } lastD = k; }
  // resting liquidity
  const tags = [], used = [];
  for (const L of R) { if (L.p < lo || L.p > hi) continue; const y = Math.round(Y(L.p)) + 0.5, col = L.side > 0 ? C.warn : C.pu, x0 = Math.max(0, X(Math.max(L.from - sec, t0)));
    g.strokeStyle = col; g.globalAlpha = 0.35 + 0.15 * Math.min(4, L.w); g.lineWidth = L.w >= 4 ? 1.6 : 1; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(x0, y); g.lineTo(W - padR, y); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    tags.push({ y, col, txt: n0(L.p) }); if ((L.w >= 3 || L === nA || L === nB) && !used.some((u) => Math.abs(u - (y - 7)) < 13)) { used.push(y - 7); g.fillStyle = col; g.textAlign = "right"; g.fillText(L.lab.replace(/ \+ \d+ more$/, "+"), W - padR - 4, y - 7); } }
  // candles
  for (const x of b) { const cx = X(x.t), col = x.c >= x.o ? C.up : C.dn, bw = Math.max(1, cw * 0.62);
    g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1; g.beginPath(); g.moveTo(Math.round(cx) + 0.5, Y(x.h)); g.lineTo(Math.round(cx) + 0.5, Y(x.l)); g.stroke();
    const y1 = Y(Math.max(x.o, x.c)), y2 = Y(Math.min(x.o, x.c)); g.fillRect(cx - bw / 2, y1, bw, Math.max(1, y2 - y1)); }
  // sweeps + reactions
  const hits = [];
  const shown = S.ev.filter((e) => e.t >= t0 && (e.st === "break" ? e.w >= 3 : !ST.swKey || e.w >= 2)), withR = new Set(shown.filter((e) => e.rx && e.out !== "fail" && e.st !== "break").slice(-8));
  for (const e of shown) {
    const cx = X(e.t), yl = Y(e.P.p), dir = -e.side, oc = e.st === "break" ? C.fg3 : e.st === "live" || e.st === "testing" ? C.warn : e.out === "fail" ? C.fg3 : e.out === "open" ? C.acc : dir > 0 ? C.up : C.dn;
    // the level that got taken: solid stub into the sweep candle
    g.strokeStyle = e.side > 0 ? C.warn : C.pu; g.lineWidth = 1.4; g.beginPath(); g.moveTo(Math.max(0, cx - cw * 6), yl); g.lineTo(cx + cw * 0.6, yl); g.stroke();
    if (e.st === "break") { g.strokeStyle = C.fg3; g.lineWidth = 1.5; const yy = yl; g.beginPath(); g.moveTo(cx - 3.5, yy - 3.5); g.lineTo(cx + 3.5, yy + 3.5); g.moveTo(cx + 3.5, yy - 3.5); g.lineTo(cx - 3.5, yy + 3.5); g.stroke(); hits.push({ x: cx, y: yy, e }); continue; }
    // reaction: dotted arrow from the reclaim close to the furthest move the other way, with the %
    if (withR.has(e) && e.ref) { const xa = X(e.ct - sec), ya = Y(e.ref), xb = X(e.rx.t), yb = Y(e.rx.p);
      g.strokeStyle = oc; g.lineWidth = 1.5; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(xa, ya); g.lineTo(xb, yb); g.stroke(); g.setLineDash([]);
      const ang = Math.atan2(yb - ya, xb - xa); g.fillStyle = oc; g.beginPath(); g.moveTo(xb, yb); g.lineTo(xb - 7 * Math.cos(ang - 0.45), yb - 7 * Math.sin(ang - 0.45)); g.lineTo(xb - 7 * Math.cos(ang + 0.45), yb - 7 * Math.sin(ang + 0.45)); g.closePath(); g.fill();
      const lt = pct(dir * e.rx.pct, 1); g.font = "600 10.5px system-ui,-apple-system,sans-serif"; const tw = g.measureText(lt).width + 8, lx = Math.min(W - padR - tw / 2 - 2, Math.max(tw / 2, xb)), ly = yb + (dir > 0 ? -11 : 11);
      g.fillStyle = C.panel; g.globalAlpha = 0.85; g.fillRect(lx - tw / 2, ly - 7, tw, 14); g.globalAlpha = 1; g.fillStyle = oc; g.textAlign = "center"; g.fillText(lt, lx, ly); g.font = "10.5px system-ui,-apple-system,sans-serif"; }
    // marker at the wick: triangle pointing the way the sweep says price should go
    const ym = Y(e.ext) + (e.side > 0 ? -8 : 8); g.fillStyle = oc; g.beginPath();
    if (dir < 0) { g.moveTo(cx - 5, ym - 4); g.lineTo(cx + 5, ym - 4); g.lineTo(cx, ym + 4); } else { g.moveTo(cx - 5, ym + 4); g.lineTo(cx + 5, ym + 4); g.lineTo(cx, ym - 4); }
    g.closePath(); g.fill(); hits.push({ x: cx, y: ym, e });
  }
  // price line + scale tags
  const yp = Math.round(Y(px)) + 0.5; g.strokeStyle = C.acc; g.lineWidth = 1; g.setLineDash([2, 2]); g.beginPath(); g.moveTo(0, yp); g.lineTo(W - padR, yp); g.stroke(); g.setLineDash([]);
  tags.push({ y: yp, col: C.acc, txt: n0(px), solid: true });
  tags.sort((a, c) => (c.solid ? 1 : 0) - (a.solid ? 1 : 0)); const placed = [];
  for (const tg of tags) { let y2 = tg.y; for (let k = 0; k < 6 && placed.some((q) => Math.abs(q - y2) < 16); k++) { const q = placed.find((q2) => Math.abs(q2 - y2) < 16); y2 = q + (y2 >= q ? 16 : -16); } tg.y = y2; placed.push(y2); }
  g.textAlign = "left"; for (const tg of tags) { if (tg.y < padT || tg.y > Hh - padB) continue; g.fillStyle = tg.solid ? tg.col : C.panel; g.fillRect(W - padR + 1, tg.y - 8, padR - 2, 16); g.strokeStyle = tg.col; g.lineWidth = 1; g.strokeRect(W - padR + 1.5, tg.y - 7.5, padR - 3, 15); g.fillStyle = tg.solid ? C.panel : tg.col; g.fillText(tg.txt, W - padR + 5, tg.y); }
  SWCH = { hits, S };
}
function swTip(e) {
  if (!e) return `<span class="mut">Tap a ▲▼ marker for details</span>`;
  if (e.st === "break") return `<b>${swT(e.t)} · Broke ${esc(e.P.lab)} ${n0(e.P.p)}</b> · closed beyond and held`;
  const dir = -e.side;
  return `<b>${swT(e.t)} · ${e.side > 0 ? "Swept high" : "Swept low"} ${n0(e.P.p)}</b> ${esc(e.P.lab)}${e.all.length > 1 ? ` +${e.all.length - 1}` : ""} · wick ${nd(e.depth, 2)}%${e.st === "late" ? " · late reclaim" : ""}${e.rx ? ` · reaction <span class="${dir > 0 ? "up" : "dn"}">${pct(dir * e.rx.pct, 2)}</span> by ${swT(e.rx.t)}` : ""} ${swOutTag(e)}`;
}
document.addEventListener("click", (ev) => {
  const z = ev.target.closest("[data-swz]"); if (z) { ST.swZ = +z.dataset.swz; LS.set("swZ", ST.swZ); drawSweeps(); return; }
  const cv = ev.target.closest("#swCv"); if (!cv || !SWCH) return; const r = cv.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
  let best = null, bd = 22; for (const h of SWCH.hits) { const d = Math.hypot(h.x - x, h.y - y); if (d < bd) { bd = d; best = h.e; } }
  $("#swTip").innerHTML = swTip(best);
});
window.addEventListener("resize", () => { if (ST.tab === "sweeps") drawSweeps(); });
function drawSweeps() {
  const box = $("#swNow"); if (!box) return;
  $("#swTfSeg").innerHTML = ["30m", "4H"].map((t) => `<button data-swtf="${t}" aria-pressed="${ST.swTf === t}">${t}</button>`).join("");
  $("#swKey").setAttribute("aria-pressed", !!ST.swKey);
  const v = swCalc(); if (!v) { box.innerHTML = `<div class="unavail">Loading a month of 30m candles…</div>`; return; }
  const S = ST.swTf === "4H" ? v.h4 : v.m30, px = live("spot") ? D.spot.px : v.px;
  box.innerHTML = swNowCard(S, px);
  $("#swZoom").innerHTML = SWZ[S.tf].map(([l], i) => `<button data-swz="${i}" aria-pressed="${ST.swZ === i}">${l}</button>`).join("");
  swChart(S, px); if (!$("#swTip").innerHTML) $("#swTip").innerHTML = swTip(null);
  $("#swPools").innerHTML = swPools(S, px); $("#swList").innerHTML = swList(S); $("#swStats").innerHTML = swStats(S);
  $("#swThr").textContent = S.sec === 1800 ? "0.6% within 8 hours" : "1.5% within 2 days";
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-swtf]"); if (b) { ST.swTf = b.dataset.swtf; LS.set("swTf", ST.swTf); drawSweeps(); }
  if (e.target.closest("#swKey")) { ST.swKey = !ST.swKey; LS.set("swKey", ST.swKey); drawSweeps(); }
});
const _dSw = drawStage2;
drawStage2 = function (tab) { _dSw(tab); try { if (tab === "sweeps") drawSweeps(); } catch (e) { console.error(e); } };

/* ---------- alerts: a key sweep confirms (needs the 31-day history, which loads on start and every 10 min while Sweeps or Sessions is open) ---------- */
function swAlerts() {
  const v = swCalc(); if (!v) return; const seen = LS.get("swSeen", 0), nowS = Date.now() / 1000;
  const fresh = [...v.m30.ev.filter((e) => e.w >= 3), ...v.h4.ev.filter((e) => e.w >= 2)].filter((e) => (e.st === "sweep" || e.st === "late") && e.ct > seen && nowS - e.ct < 3600);
  LS.set("swSeen", Math.max(seen, nowS - 1)); if (!seen) return;
  fresh.slice(-2).forEach((e) => {
    const x = { t: Date.now(), dir: -e.side, kind: "sweep", tf: e.tf, txt: `Sweep: ${e.P.lab} ${n0(e.P.p)} taken and reclaimed (${swSideTxt(e.side)} liquidity), leans ${e.side > 0 ? "bearish" : "bullish"}` };
    if (typeof SIGLOG !== "undefined") { SIGLOG = [x, ...SIGLOG].slice(0, 120); LS.set("sigLog", SIGLOG); }
    if (typeof sigToast === "function") sigToast(x); if (typeof sigBadge === "function") sigBadge();
  });
}
setInterval(() => { try { swAlerts(); } catch (e) {} }, 20000);
tick("sw30");
