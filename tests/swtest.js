// Sweeps tab + sub-category grid: renders, no errors, grid opens/closes/navigates. Realistic 30m candles (deterministic by time).
const { chromium } = require('playwright'); const fs = require('fs'); const mock = require('./mock.js');
const PX = { okx:'https://www.okx.com', kraken:'https://futures.kraken.com', mexc:'https://contract.mexc.com', bingx:'https://open-api.bingx.com', bybit:'https://api.bybit.com', bnf:'https://fapi.binance.com' };
const now = Math.floor(Date.now() / 1000);
function rnd(i) { const x = Math.sin(i * 12.9898) * 43758.5453; return x - Math.floor(x); }
const SER = (() => { const sec = 1800, n = 1600, t0 = (Math.floor(now / sec) - n + 1) * sec, m = new Map(); let p = 90000;
  for (let i = 0; i < n; i++) { const t = t0 + i * sec, o = p, c = o * (1 + (rnd(i) - 0.5) * 0.008 + Math.sin(i / 40) * 0.0006); const h = Math.max(o, c) * (1 + rnd(i + 7) * 0.003), l = Math.min(o, c) * (1 - rnd(i + 13) * 0.003);
    m.set(t, [t * 1000, o.toFixed(2), h.toFixed(2), l.toFixed(2), c.toFixed(2), '100', 0, 0, 0, '50']); p = c; } return { m, sec }; })();
function k30(q) { let rows = [...SER.m.values()]; if (q.endTime) rows = rows.filter((r) => r[0] <= +q.endTime); return rows.slice(-(+q.limit || 500)); }
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await p.addInitScript(() => { try { localStorage.setItem('v2.tab', '"sweeps"'); } catch (e) {} });
  await p.routeWebSocket(/./, (ws) => ws.close());
  await p.route('**/*', async (r) => { const u = r.request().url();
    if (u === 'http://dash.test/') return r.fulfill({ body: fs.readFileSync('../site/index.html'), contentType: 'text/html' });
    const sf = u.match(/^http:\/\/dash\.test\/(\w+\.js)(?:\?.*)?$/); if (sf) return r.fulfill({ body: fs.readFileSync('../site/' + sf[1]), contentType: 'text/javascript' });
    let target = u; const m = u.match(/^http:\/\/dash\.test\/px\/(\w+)(\/.*)$/); if (m) { if (!PX[m[1]]) return r.abort(); target = PX[m[1]] + m[2]; }
    const U = new URL(target), q = Object.fromEntries(U.searchParams);
    if (U.pathname.endsWith('/klines') && q.symbol === 'BTCUSDT' && q.interval === '30m') return r.fulfill({ body: JSON.stringify(k30(q)), contentType: 'application/json', headers: { 'access-control-allow-origin': '*' } });
    if (U.pathname.endsWith('/ticker/24hr') && q.symbol === 'BTCUSDT') { const last = [...SER.m.values()].pop(); return r.fulfill({ body: JSON.stringify({ lastPrice: last[4], priceChangePercent: '-0.5', highPrice: last[2], lowPrice: last[3], volume: '1000', quoteVolume: '90000000' }), contentType: 'application/json', headers: { 'access-control-allow-origin': '*' } }); }
    const res = mock(target); if (res && res.__status) return r.fulfill({ status: res.__status, body: '{}' });
    if (res) return r.fulfill({ body: typeof res === 'string' ? res : JSON.stringify(res), contentType: 'application/json', headers: { 'access-control-allow-origin': '*' } });
    return r.abort(); });
  await p.goto('http://dash.test/'); await p.waitForTimeout(5000);
  const info = await p.evaluate(() => { const v = swCalc(); return v && { m30: v.m30.ev.length, sweeps30: v.m30.ev.filter((e) => e.st === 'sweep' || e.st === 'late').length, breaks30: v.m30.ev.filter((e) => e.st === 'break').length, h4: v.h4.ev.length, rest30: v.m30.rest.length, rest4: v.h4.rest.length, kinds: [...new Set(v.m30.ev.map((e) => e.P.kind))] }; });
  console.log('calc', JSON.stringify(info));
  const hit = await p.evaluate(() => { const h = SWCH.hits[SWCH.hits.length - 1]; const r = document.getElementById('swCv').getBoundingClientRect(); return h && { x: r.left + h.x, y: r.top + h.y + window.scrollY }; });
  if (hit) { await p.mouse.click(hit.x, hit.y - (await p.evaluate(() => window.scrollY))); await p.waitForTimeout(200); console.log('tip', await p.evaluate(() => document.getElementById('swTip').textContent)); }
  await p.locator('#swCv').evaluate((c) => c.closest('.panel').scrollIntoView()); await p.locator('#swCv').evaluate(() => 0);
  await p.locator('#swCv').screenshot({ path: '/tmp/swchart-30m.png' });
  await p.click('[data-swz="2"]'); await p.waitForTimeout(200); await p.locator('#swCv').screenshot({ path: '/tmp/swchart-3d.png' });
  await p.screenshot({ path: '/tmp/sw-30m.png', fullPage: true });
  await p.click('[data-swtf="4H"]'); await p.waitForTimeout(300); await p.screenshot({ path: '/tmp/sw-4h.png', fullPage: true }); await p.locator('#swCv').screenshot({ path: '/tmp/swchart-4h.png' });
  // grid: tap Flow (switch), tap again (open), pick Liquidations
  await p.click('.mtab[data-main="flow"]'); await p.waitForTimeout(300);
  await p.click('.mtab[data-main="flow"]'); await p.waitForTimeout(400);
  console.log('sheet open', await p.evaluate(() => !document.getElementById('gsheet').hidden && document.querySelectorAll('.gst').length));
  await p.screenshot({ path: '/tmp/grid-flow.png' });
  await p.click('.gst[data-gs="liq"]'); await p.waitForTimeout(300);
  console.log('after pick', await p.evaluate(() => [ST.tab, document.getElementById('gsheet').hidden, document.querySelector('.mtab[data-main="flow"] .msub').textContent]));
  await p.click('.mtab[data-main="signals"]'); await p.waitForTimeout(200); await p.click('.mtab[data-main="signals"]'); await p.waitForTimeout(400);
  await p.screenshot({ path: '/tmp/grid-signals.png' });
  await p.click('#gsbg', { position: { x: 30, y: 60 } }); await p.waitForTimeout(200);
  console.log('closed by backdrop', await p.evaluate(() => document.getElementById('gsheet').hidden));
  await p.click('.mtab[data-main="chart"]'); await p.waitForTimeout(200); await p.click('.mtab[data-main="chart"]'); await p.waitForTimeout(200);
  console.log('chart (1 view) no sheet', await p.evaluate(() => document.getElementById('gsheet').hidden));
  console.log(errs.length ? errs.slice(0, 8) : 'no errors'); await b.close();
})();
