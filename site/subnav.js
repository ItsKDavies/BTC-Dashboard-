"use strict";
/* ===================== Sub-category grid =====================
   Tap a main tab to go to it; tap it again (or the small arrow) to open a grid of everything inside it.
   The current view's name shows under the main tab. */
const SUBI = {
  odds: '<path d="M4 18h16"/><path d="M7 15l4-5 3 3 5-7"/><path d="M16 6h3v3"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  sweep: '<path d="M3 8h18" stroke-dasharray="2.5 2.5"/><path d="M10 4v15"/><rect x="7.5" y="10" width="5" height="6" rx="1"/><path d="M15 12l2.5 3.5L20 12"/>',
  gauge: '<path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l4-5"/><circle cx="12" cy="17" r="1.2"/>',
  zig: '<path d="M3 17l5-6 4 4 4-7 5 5"/>',
  lines: '<path d="M4 7h16M4 12h10M4 17h16"/><circle cx="18" cy="12" r="1.6"/>',
  candles: '<path d="M7 4v16M17 4v16"/><rect x="5" y="8" width="4" height="7" rx="1"/><rect x="15" y="6" width="4" height="9" rx="1"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/>',
  coins: '<circle cx="9" cy="9" r="5"/><circle cx="15" cy="15" r="5"/>',
  wave: '<path d="M3 12c2-5 4-5 6 0s4 5 6 0 4-5 6 0"/>',
  tri: '<path d="M4 19L12 5l8 14z"/><path d="M8 13h8"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>',
  bars: '<path d="M6 20V11M12 20V5M18 20v-6"/>',
  chart: '<path d="M4 19V5M4 19h16"/><path d="M7 15l4-4 3 3 5-6"/>',
  bolt: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  layers: '<path d="M12 4l8 4-8 4-8-4z"/><path d="M4 12l8 4 8-4M4 16l8 4 8-4"/>',
  news: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8 9h8M8 13h8M8 16h5"/>',
  chat: '<path d="M5 6h14v9H10l-4 3v-3H5z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
};
const SUBM = {
  now: ["clock", "Bias, levels and what changed"],
  next: ["odds", "Up/down odds, 5m & 15m · Kalshi"],
  sweeps: ["sweep", "Stops taken and reclaimed"],
  regime: ["gauge", "Trend, range or squeeze"],
  struct: ["zig", "BOS and CHoCH, 30m to daily"],
  levels: ["lines", "Ranked levels, big-move odds"],
  overview: ["candles", "Live chart with your overlays"],
  setups: ["target", "Entries with TP, SL and leverage"],
  alts: ["coins", "Alts to watch, short and long"],
  ta: ["wave", "Indicators across timeframes"],
  pat: ["tri", "Candle and chart patterns"],
  sess: ["globe", "Asia, London, New York"],
  derivs: ["bars", "Longs vs shorts opening, closing"],
  flow: ["chart", "Volume delta by exchange"],
  liq: ["bolt", "Live liqs and where they cluster"],
  gex: ["layers", "GEX, put/call and max pain"],
  news: ["news", "Crypto and macro headlines"],
  voices: ["chat", "What big BTC accounts say"],
  mkts: ["globe", "Calendar, stocks, dollar"],
  sources: ["gear", "Look, alerts and data sources"],
};
const tabName = (t) => (t.childNodes[0] ? t.childNodes[0].textContent : t.textContent).trim();
const subTabs = (g) => [...document.querySelectorAll(`.tabs .tab[data-grp="${g}"]`)];
function subMarks() {
  const cur = document.querySelector(`.tab[data-tab="${ST.tab}"]`), grp = cur ? cur.dataset.grp : null;
  document.querySelectorAll(".mtab").forEach((m) => {
    const g = m.dataset.main, n = subTabs(g).length;
    if (n > 1 && !m.querySelector(".mcar")) m.insertAdjacentHTML("beforeend", '<i class="mcar" aria-hidden="true"></i>');
    let s = m.querySelector(".msub"); if (!s) { s = document.createElement("em"); s.className = "msub"; m.appendChild(s); }
    const last = g === grp ? cur : document.querySelector(`.tab[data-tab="${LS.get("sub." + g, "")}"][data-grp="${g}"]`);
    s.textContent = g === grp && n > 1 && last ? tabName(last) : "";
  });
}
function subOpen(g) {
  const m = document.querySelector(`.mtab[data-main="${g}"]`), list = subTabs(g); if (list.length < 2) return;
  let bg = $("#gsbg"), sh = $("#gsheet");
  if (!sh) {
    bg = document.createElement("div"); bg.id = "gsbg"; bg.className = "sheetbg"; document.body.appendChild(bg);
    sh = document.createElement("div"); sh.id = "gsheet"; sh.className = "gsheet"; sh.setAttribute("role", "dialog"); document.body.appendChild(sh);
    bg.addEventListener("click", subClose);
    sh.addEventListener("click", (e) => { const t = e.target.closest("[data-gs]"); if (t) { setTab(t.dataset.gs); window.scrollTo({ top: 0 }); subClose(); } else if (e.target.closest(".gsh")) subClose(); });
    let y0 = null; sh.addEventListener("touchstart", (e) => { y0 = sh.scrollTop <= 0 ? e.touches[0].clientY : null; }, { passive: true });
    sh.addEventListener("touchmove", (e) => { if (y0 != null && e.touches[0].clientY - y0 > 70) { y0 = null; subClose(); } }, { passive: true });
  }
  const name = m ? m.getAttribute("aria-label") : g;
  sh.innerHTML = `<div class="gsh"><b>${esc(name)}</b><span>${list.length} views</span></div><div class="gsg">${list.map((t) => { const k = t.dataset.tab, mm = SUBM[k] || ["lines", ""], badge = t.querySelector(".nbadge"); return `<button class="gst" data-gs="${k}" aria-current="${k === ST.tab}"><span class="gsi"><svg viewBox="0 0 24 24" aria-hidden="true">${SUBI[mm[0]]}</svg></span><span class="gsn"><b>${esc(tabName(t))}</b><small>${esc(mm[1])}</small></span>${badge ? `<i class="nbadge">${badge.textContent}</i>` : ""}</button>`; }).join("")}</div>`;
  const nav = document.querySelector(".mtabs"), fixed = nav && getComputedStyle(nav).position === "fixed", off = fixed ? Math.max(0, window.innerHeight - nav.getBoundingClientRect().top) : 0;
  bg.style.bottom = off + "px"; sh.style.bottom = fixed ? off + 8 + "px" : "";
  bg.hidden = false; sh.hidden = false; document.body.classList.add("gsopen"); if (m) m.classList.add("open");
}
function subClose() { const bg = $("#gsbg"), sh = $("#gsheet"); if (bg) bg.hidden = true; if (sh) sh.hidden = true; document.body.classList.remove("gsopen"); document.querySelectorAll(".mtab.open").forEach((m) => m.classList.remove("open")); }
// runs before the normal main-tab handler: a second tap on the tab you're in opens its grid instead
document.addEventListener("click", (e) => {
  const m = e.target.closest(".mtab"); if (!m) return; const g = m.dataset.main, cur = document.querySelector(`.tab[data-tab="${ST.tab}"]`);
  if (m.classList.contains("open")) { e.stopPropagation(); subClose(); return; }
  if (document.body.classList.contains("gsopen")) subClose();
  if ((cur && cur.dataset.grp === g) || e.target.closest(".mcar")) { if (subTabs(g).length > 1) { e.stopPropagation(); e.preventDefault(); subOpen(g); } }
}, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") subClose(); });
const _setTabSub = setTab;
setTab = function (t) { _setTabSub(t); try { subMarks(); } catch (e) {} };
subMarks();
