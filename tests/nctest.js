// Next-candle tab: loads with mocks, checks cards, Kalshi, model, screenshots at iPhone width
const { chromium } = require('playwright'); const fs = require('fs'); const mock = require('./mock.js');
const PX = { kalshi:'https://api.elections.kalshi.com', okx:'https://www.okx.com', cz:'https://api.coinalyze.net', fng:'https://api.alternative.me', ff:'https://nfs.faireconomy.media', krakens:'https://api.kraken.com', bitstamp:'https://www.bitstamp.net', gemini:'https://api.gemini.com', mexcs:'https://api.mexc.com', gnews:'https://news.google.com' };
(async () => {
  const w = +(process.argv[2] || 390), out = process.argv[3] || 's3', theme = process.argv[4] || 'neon'; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport:{width:w,height:844}, colorScheme:'dark', hasTouch:w<600, isMobile:w<600, deviceScaleFactor:2 });
  const p = await ctx.newPage(); const errs=[];
  p.on('pageerror', e=>errs.push('PAGEERR '+e.message)); p.on('console', m=>{ if(m.type()==='error' && !/Failed to load resource/.test(m.text())) errs.push('CONSOLE '+m.text().slice(0,200)); });
  await p.addInitScript((t)=>{ localStorage.setItem('v2.cstyle', JSON.stringify(t)); localStorage.setItem('v2.tab', '"next"'); }, theme);
  await p.routeWebSocket(/./, ws => ws.close());
  await p.route('**/*', async r => { const u=r.request().url();
    if (u==='http://dash.test/') return r.fulfill({ body: fs.readFileSync('../site/index.html'), contentType:'text/html' });
    const sf = u.match(/^http:\/\/dash\.test\/([\w.]+\.(js|webmanifest|png))(?:\?.*)?$/); if (sf) return r.fulfill({ body: fs.readFileSync('../site/'+sf[1]), contentType: sf[2]==='js'?'text/javascript':'application/octet-stream' });
    let target=u; const m=u.match(/^http:\/\/dash\.test\/px\/(\w+)(\/.*)$/); if (m) { if (!PX[m[1]]) return r.abort(); target = PX[m[1]] + m[2]; }
    let res = null; try { res = mock(target); } catch (e) {}
    if (res && res.__xml) return r.fulfill({ body: res.__xml, contentType:'application/rss+xml' });
    if (res && res.__status) return r.fulfill({ status: res.__status, body:'{}', headers:{'access-control-allow-origin':'*'} });
    if (res) return r.fulfill({ body: JSON.stringify(res), contentType:'application/json', headers:{'access-control-allow-origin':'*'} });
    return r.abort(); });
  await p.goto('http://dash.test/'); await p.waitForTimeout(7000);
  const info = await p.evaluate(() => { const nowS=Date.now()/1000, r = ncCalc('15m', nowS), r5 = ncCalc('5m', nowS);
    return { tab: ST.tab, cards: document.querySelectorAll('.ncc').length, sw: document.documentElement.scrollWidth, p15: r && +r.W.p.toFixed(3), next15: r && +r.pNext.toFixed(3), K: r && r.K, P: r && r.P, mk: !!(r && r.mk), edge: r && r.edge, p5: r5 && +r5.W.p.toFixed(3), next5: r5 && +r5.pNext.toFixed(3),
      m15: NC.model['15m'] && { hit: NC.model['15m'].hit, skill: NC.model['15m'].skill, shrink: NC.model['15m'].shrink }, m5: NC.model['5m'] && { hit: NC.model['5m'].hit, skill: NC.model['5m'].skill }, tilts: r && r.tilts.map(t=>t.name+':'+t.z.toFixed(3)), stats: ['nc1','nc5','nc15','ncBook','ncKal','ncKalH'].map(id=>id+':'+status(id)) }; });
  console.log(JSON.stringify(info, null, 1));
  await p.screenshot({ path: `${out}/next-${w}-${theme}.png`, fullPage: true });
  // tap the 5m card
  const c5 = await p.$('.ncc[data-nctf="5m"]'); if (c5) { await c5.tap ? c5.tap() : c5.click(); await p.waitForTimeout(600); console.log('tf after tap', await p.evaluate(()=>NC.tf)); }
  // timing
  const ms = await p.evaluate(() => { const t=performance.now(); for (let i=0;i<10;i++) drawNext(); return (performance.now()-t)/10; }); console.log('drawNext ms', ms.toFixed(1));
  const tt = await p.evaluate(() => { NC.model={}; const t=performance.now(); ncModel('15m'); ncModel('5m'); return performance.now()-t; }); console.log('train ms', tt.toFixed(0));
  console.log(errs.length ? [...new Set(errs)].slice(0, 10) : 'no errors');
  await b.close();
})();
