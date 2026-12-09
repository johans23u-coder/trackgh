// GHI Phase 2 — Website Experience reports: journeys, confusion, friction, heatmaps, navigation,
// filters, feature adoption, mobile experience and website performance.
// Input: per-day session summaries (sessionsIn) and day-level detail (detailIn) built by ghi.js.
'use strict';

/** Which website feature a click belongs to (from the anonymous component name). */
function featureOf(c) {
  const n = String(c.c || '');
  if (/add to (cart|bag)/i.test(n)) return 'Add to cart';
  if (/buy now/i.test(n)) return 'Buy now';
  if (/wish|favou?rite|heart/i.test(n)) return 'Wishlist';
  if (/share|copy link/i.test(n)) return 'Share';
  if (c.tpl === 'product' && (n === 'image' || /zoom|gallery|photo/i.test(n))) return 'Product image / zoom';
  if (/^(\+|-|−)$|quantity|qty|increase|decrease/i.test(n)) return 'Quantity';
  if (/review|rating/i.test(n)) return 'Reviews';
  if (/chat|whatsapp|messenger/i.test(n)) return 'Chat';
  if (/coupon|promo code|voucher/i.test(n)) return 'Coupon';
  if (/sort/i.test(n)) return 'Sort';
  if ((c.tpl === 'collection' || c.tpl === 'search') && /price|min|max|filter/i.test(n)) return 'Filters';
  if (/search/i.test(n) || /^input:(search|text):(q|search)/.test(n)) return 'Search box';
  if ((c.r === 'nav' || c.r === 'header') && /collections|categor|shop/i.test(n)) return 'Category menu';
  if (c.r === 'breadcrumb') return 'Breadcrumb';
  if (/account|log ?in|sign ?(in|up)|register/i.test(n)) return 'Account / login';
  if (c.r === 'footer') return 'Footer links';
  return null;
}
const FEATURE_PAGES = { 'Add to cart': ['product'], 'Buy now': ['product'], Wishlist: ['product', 'collection', 'search'], Share: ['product'], 'Product image / zoom': ['product'], Quantity: ['product', 'cart'], Reviews: ['product'], Coupon: ['cart', 'checkout'], Sort: ['collection', 'search'], Filters: ['collection', 'search'] };

// Core Web Vitals thresholds (good / poor)
const LIMITS = { lcp: [2500, 4000], cls: [0.1, 0.25], inp: [200, 500], fcp: [1800, 3000], ttfb: [800, 1800] };
const rate = (k, v) => (v == null ? null : v <= LIMITS[k][0] ? 'good' : v <= LIMITS[k][1] ? 'needs work' : 'poor');
const pctl = (arr, p = 0.75) => { const a = arr.filter((x) => x != null && Number.isFinite(x)).sort((x, y) => x - y); if (!a.length) return null; return a[Math.min(a.length - 1, Math.floor(p * a.length))]; };
const median = (arr) => pctl(arr, 0.5);
const STEP = { home: 'Home', product: 'Product', collection: 'Collection', search: 'Search', cart: 'Cart', checkout: 'Checkout', 'order-success': 'Order placed', content: 'Blog', sparkles: 'Sparkles', account: 'Account', support: 'Chat', admin: 'Admin', info: 'Info page' };

function createExperience({ range, sessionsIn, detailIn, namesIn, pct, avg, change, tally, now, dayKey }) {
  const outcome = (x) => (x.purchases > 0 ? 'ordered' : x.checkout ? 'checkout' : x.adds > 0 ? 'cart' : x.productViews > 0 ? 'product' : 'left');
  const success = (x) => x.purchases > 0 || x.adds > 0;
  const steps = (x) => { const out = []; for (const p of x.pages) { const st = STEP[p.tpl] || p.tpl; if (out[out.length - 1] !== st) out.push(st); } if (x.purchases && out[out.length - 1] !== 'Order placed') out.push('Order placed'); return out; };
  const loopOf = (x) => { const c = {}; for (const p of x.pages) c[p.path] = (c[p.path] || 0) + 1; const top = Object.entries(c).sort((a, b) => b[1] - a[1])[0]; return top && top[1] >= 3 ? top[0] : null; };
  const avgOf = (arr) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : null);

  // ---------- 1. Visitor Journey Explorer ----------
  function journeys(q) {
    const r = range(q); const ss = sessionsIn(r.list);
    const one = q.get('s');
    if (one) {
      const x = ss.find((y) => y.s.startsWith(one));
      if (!x) return { error: 'session not found in this date range' };
      const d = detailIn(r.list);
      const tl = [
        ...x.pages.map((p) => ({ t: p.t, k: 'page', what: `${STEP[p.tpl] || p.tpl}: ${p.path}`, extra: [p.nav === 'back_forward' ? 'back button' : p.nav === 'reload' ? 'reload' : '', p.active ? `${p.active}s active` : '', p.scroll != null ? `scrolled ${p.scroll}%` : '', p.filters ? 'filtered' : ''].filter(Boolean).join(' · ') })),
        ...x.searches.map((sr) => ({ t: sr.t, k: 'search', what: `Searched “${sr.q}”`, extra: `${sr.results ?? '?'} results${sr.clicked ? ` · clicked #${sr.clicked.pos}` : ''}` })),
        ...d.clicks.filter((c) => c.s === x.s).map((c) => ({ t: c.t, k: c.dead ? 'dead' : 'click', what: `${c.dead ? 'Clicked (nothing happened)' : 'Clicked'} “${c.c}”`, extra: c.r })),
        ...d.rage.filter((c) => c.s === x.s).map((c) => ({ t: c.t, k: 'rage', what: `Rage clicks on “${c.c}”`, extra: c.p })),
        ...d.invalid.filter((c) => c.s === x.s).map((c) => ({ t: c.t, k: 'form', what: `Form problem: ${c.f}`, extra: c.why })),
        ...d.errors.filter((c) => c.s === x.s).map((c) => ({ t: c.t, k: 'error', what: 'Technical error', extra: c.what })),
        ...x.products.map((p) => ({ t: p.t, k: 'product', what: `Viewed product: ${p.name || p.slug}`, extra: '' })),
      ].sort((a, b) => a.t - b.t);
      return { session: { s: x.s.slice(0, 8), v: x.v.slice(0, 8), start: x.start, end: x.end, dev: x.dev, br: x.br, channel: x.channel, isNew: x.isNew, outcome: outcome(x), adds: x.adds, purchases: x.purchases, revenue: x.revenue }, timeline: tl.slice(0, 400) };
    }
    const paths = {}; const pathOk = {};
    for (const x of ss) { const k = steps(x).slice(0, 6).join(' → ') || '(no pages)'; paths[k] = (paths[k] || 0) + 1; if (success(x)) pathOk[k] = (pathOk[k] || 0) + 1; }
    const trans = {};
    for (const x of ss) { const st = steps(x); for (let i = 0; i < st.length; i++) { const k = `${st[i]} → ${st[i + 1] || 'Left the site'}`; trans[k] = (trans[k] || 0) + 1; } }
    const loops = ss.map((x) => ({ x, p: loopOf(x) })).filter((y) => y.p);
    const ok = ss.filter(success); const bad = ss.filter((x) => !success(x) && x.engaged);
    const prof = (arr) => ({ sessions: arr.length, avgPages: avgOf(arr.map((x) => x.pages.length)), avgActiveS: avgOf(arr.map((x) => x.active)), searchShare: pct(arr.filter((x) => x.searches.length).length, arr.length), backShare: pct(arr.filter((x) => x.backs > 0).length, arr.length), topFirstSteps: tally(arr, (x) => steps(x).slice(0, 3).join(' → '), 5) });
    const latest = [...ss].sort((a, b) => b.start - a.start).slice(0, 60).map((x) => ({ s: x.s.slice(0, 8), start: x.start, dev: x.dev, channel: x.channel, pages: x.pages.length, activeS: x.active, steps: steps(x).slice(0, 8).join(' → '), outcome: outcome(x), rage: x.rage, backs: x.backs }));
    return {
      range: { from: r.from, to: r.to }, sessions: ss.length,
      topPaths: Object.entries(paths).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([p, n]) => ({ path: p, sessions: n, successRate: pct(pathOk[p] || 0, n) })),
      transitions: Object.entries(trans).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([p, n]) => ({ step: p, count: n })),
      loops: { sessions: loops.length, share: pct(loops.length, ss.length), pages: tally(loops, (y) => y.p, 10) },
      successful: prof(ok), unsuccessful: prof(bad), latest,
    };
  }

  // ---------- 2. Customer Confusion Detector ----------
  const SIGNALS = [
    ['rage', 'Rage clicks', 25, (x) => x.rage > 0],
    ['dead', 'Clicked things that do nothing (3+)', 15, (x) => x.dead >= 3],
    ['zero', 'Search found nothing', 15, (x) => x.searches.some((sr) => sr.results === 0)],
    ['research', 'Searched 3+ times', 10, (x) => x.searches.length >= 3],
    ['loop', 'Went round in circles (same page 3+ times)', 15, (x) => !!loopOf(x)],
    ['back', 'Used the back button 2+ times', 10, (x) => x.backs >= 2],
    ['form', 'Form rejected their input', 10, (x) => x.invalid > 0],
    ['browse', 'Viewed 5+ products, added nothing', 10, (x) => x.productViews >= 5 && x.adds === 0],
    ['stuck', 'Stayed 2+ minutes on one page without clicking', 10, (x) => x.pages.some((p) => p.active >= 120 && !p.clicks)],
    ['checkout', 'Reached checkout but did not order', 15, (x) => x.checkout && !x.purchases],
    ['error', 'Saw a technical error', 10, (x) => x.errors > 0],
  ];
  const scoreOf = (x) => Math.min(100, SIGNALS.reduce((a, [, , w, fn]) => a + (fn(x) ? w : 0), 0));
  function confusionScore(ss) { const eng = ss.filter((x) => x.engaged); return eng.length ? Math.round(eng.reduce((a, x) => a + scoreOf(x), 0) / eng.length) : null; }
  function confusion(q) {
    const r = range(q); const ss = sessionsIn(r.list); const ps = sessionsIn(r.prev.list); const d = detailIn(r.list);
    const eng = ss.filter((x) => x.engaged);
    const signals = SIGNALS.map(([key, label, weight, fn]) => { const hit = eng.filter(fn); return { key, label, weight, sessions: hit.length, share: pct(hit.length, eng.length), cartRate: pct(hit.filter((x) => x.adds > 0).length, hit.length) }; }).sort((a, b) => b.sessions - a.sessions);
    const cur = confusionScore(ss); const prev = confusionScore(ps);
    const where = {};
    const W = (p) => (where[p] ||= { path: p, rage: 0, dead: 0, form: 0, loops: 0 });
    for (const c of d.rage) W(c.p).rage++;
    for (const c of d.clicks) if (c.dead) W(c.p).dead++;
    for (const c of d.invalid) W(c.p).form++;
    for (const x of ss) { const l = loopOf(x); if (l) W(l).loops++; }
    const confused = eng.filter((x) => scoreOf(x) >= 30).sort((a, b) => scoreOf(b) - scoreOf(a)).slice(0, 40).map((x) => ({ s: x.s.slice(0, 8), score: scoreOf(x), start: x.start, dev: x.dev, steps: steps(x).slice(0, 6).join(' → '), why: SIGNALS.filter(([, , , fn]) => fn(x)).map(([, l]) => l), outcome: outcome(x) }));
    const recs = [];
    const top = signals.filter((s2) => s2.sessions > 0).slice(0, 3);
    for (const s2 of top) {
      if (s2.key === 'dead') recs.push('Visitors click on things that are not clickable (see Heatmaps → dead clicks). Make those elements clickable or make it clear they are not.');
      if (s2.key === 'rage') recs.push('Rage clicks mean something looked like it should work but did not respond fast enough. Check the pages listed below.');
      if (s2.key === 'zero') recs.push('Searches with no results confuse visitors — see Search Intelligence for the words to add.');
      if (s2.key === 'loop' || s2.key === 'back') recs.push('Visitors go back and forth between the same pages — they may not find what they expect. Check Navigation.');
      if (s2.key === 'checkout') recs.push('Visitors reach checkout but leave — check delivery charge clarity and the form (see Website Friction).');
      if (s2.key === 'browse') recs.push('Visitors view many products without adding — prices, photos or descriptions may not convince them.');
    }
    return { range: { from: r.from, to: r.to }, score: cur, prevScore: prev, scoreChange: change(cur, prev), engaged: eng.length, confusedShare: pct(eng.filter((x) => scoreOf(x) >= 30).length, eng.length), signals, pages: Object.values(where).map((w) => ({ ...w, total: w.rage * 3 + w.dead + w.form * 2 + w.loops * 2 })).sort((a, b) => b.total - a.total).slice(0, 20), confused, recommendations: [...new Set(recs)] };
  }

  // ---------- 3. Website Friction (per page) ----------
  function pageStats(ss, d) {
    const m = {};
    const P = (p, tpl) => (m[p] ||= { path: p, tpl, views: 0, active: [], scroll: [], exits: 0, sessions: new Set(), rage: 0, dead: 0, clicks: 0, form: 0, errors: 0, layout: 0, lcp: [], cls: [], inp: [], backsFrom: 0, reloads: 0 });
    for (const x of ss) {
      x.pages.forEach((pg, i) => { const p = P(pg.path, pg.tpl); p.views++; p.sessions.add(x.s); if (pg.active) p.active.push(pg.active); if (pg.scroll != null) p.scroll.push(pg.scroll); if (pg.nav === 'reload') p.reloads++; const nx = x.pages[i + 1]; if (nx && nx.nav === 'back_forward') p.backsFrom++; });
      if (x.exit) P(x.exit, x.pages[x.pages.length - 1]?.tpl || 'info').exits++;
    }
    for (const c of d.clicks) { const p = m[c.p]; if (!p) continue; p.clicks++; if (c.dead) p.dead++; }
    for (const c of d.rage) if (m[c.p]) m[c.p].rage++;
    for (const c of d.invalid) if (m[c.p]) m[c.p].form++;
    for (const c of d.errors) if (m[c.p]) m[c.p].errors++;
    for (const c of d.layout) if (m[c.p]) m[c.p].layout++;
    for (const c of d.perf) if (m[c.p]) { m[c.p].lcp.push(c.lcp); m[c.p].cls.push(c.cls); m[c.p].inp.push(c.inp); }
    return Object.values(m).map((p) => {
      const views = p.views || 1; const lcp = pctl(p.lcp);
      const exitRate = pct(p.exits, p.sessions.size);
      // friction score 0–100: problems per view, weighted
      const raw = (p.rage * 8 + p.dead * 2 + p.form * 4 + p.errors * 4 + p.layout * 5 + p.backsFrom * 2 + p.reloads * 2) / views * 10 + (lcp && lcp > 4000 ? 15 : lcp && lcp > 2500 ? 7 : 0) + ((exitRate || 0) > 70 ? 10 : 0);
      return { path: p.path, tpl: p.tpl, views: p.views, avgActiveS: avgOf(p.active), avgScroll: avgOf(p.scroll), exitRate, rage: p.rage, dead: p.dead, deadShare: pct(p.dead, p.clicks), form: p.form, errors: p.errors, layout: p.layout, backsFrom: p.backsFrom, reloads: p.reloads, lcpP75: lcp, clsP75: pctl(p.cls), inpP75: pctl(p.inp), friction: Math.min(100, Math.round(raw)) };
    });
  }
  function friction(q) {
    const r = range(q); const ss = sessionsIn(r.list); const d = detailIn(r.list);
    const pages = pageStats(ss, d).filter((p) => p.views >= 1);
    const byTpl = {};
    for (const p of pages) { const t = (byTpl[p.tpl] ||= { tpl: p.tpl, views: 0, score: 0 }); t.views += p.views; t.score += p.friction * p.views; }
    const recs = [];
    for (const p of [...pages].sort((a, b) => b.friction - a.friction).slice(0, 5)) {
      if (p.friction < 15) continue;
      const why = [p.rage && `${p.rage} rage clicks`, p.dead && `${p.dead} dead clicks`, p.form && `${p.form} form problems`, p.errors && `${p.errors} errors`, p.layout && 'page wider than the phone screen', p.lcpP75 > 2500 && `slow (${(p.lcpP75 / 1000).toFixed(1)}s to show)`, p.exitRate > 70 && `${p.exitRate}% leave here`].filter(Boolean);
      recs.push(`${p.path}: ${why.join(', ')}.`);
    }
    const forms = tally(d.invalid, (c) => `${c.p} · ${c.f} (${c.why})`, 20);
    return { range: { from: r.from, to: r.to }, pages: pages.sort((a, b) => b.friction - a.friction || b.views - a.views).slice(0, 60), templates: Object.values(byTpl).map((t) => ({ tpl: t.tpl, views: t.views, friction: Math.round(t.score / (t.views || 1)) })).sort((a, b) => b.friction - a.friction), forms, recommendations: recs };
  }

  // ---------- 4. Heatmaps ----------
  function heatmaps(q) {
    const r = range(q); const ss = sessionsIn(r.list); const d = detailIn(r.list);
    const dev = q.get('dev') || 'all';
    const clicks = d.clicks.filter((c) => dev === 'all' || c.d === dev || (dev === 'mobile' && c.d === 'tablet'));
    const paths = tally(clicks, (c) => c.p, 40);
    const path = q.get('path') || paths[0]?.name || null;
    const here = clicks.filter((c) => c.p === path);
    const views = ss.flatMap((x) => x.pages.filter((p) => p.path === path && (dev === 'all' || x.dev === dev || (dev === 'mobile' && x.dev === 'tablet'))));
    const comps = {};
    for (const c of here) { const k = c.c || '(unknown)'; const x = (comps[k] ||= { name: k, region: c.r, clicks: 0, dead: 0, small: 0 }); x.clicks++; if (c.dead) x.dead++; if (c.small) x.small++; }
    const scrolls = views.map((p) => p.scroll).filter((x) => x != null);
    const reach = [25, 50, 75, 90].map((n) => ({ depth: n, share: pct(scrolls.filter((x) => x >= n).length, scrolls.length) }));
    const sec = {};
    for (const p of views) if (p.secAll) for (const name of p.secAll) { const x = (sec[name] ||= { name, shown: 0, seen: 0 }); x.shown++; if ((p.secSeen || []).includes(name)) x.seen++; }
    const rage = d.rage.filter((c) => c.p === path && (dev === 'all' || c.d === dev));
    return {
      range: { from: r.from, to: r.to }, dev, path, paths,
      dots: here.slice(-3000).map((c) => [c.x, c.y, c.dead ? 1 : 0]),
      totals: { clicks: here.length, dead: here.filter((c) => c.dead).length, rage: rage.length, aboveFold: pct(here.filter((c) => c.fold).length, here.length), views: views.length, avgScroll: avgOf(scrolls) },
      components: Object.values(comps).sort((a, b) => b.clicks - a.clicks).slice(0, 30).map((x) => ({ ...x, share: pct(x.clicks, here.length), deadShare: pct(x.dead, x.clicks) })),
      deadComponents: Object.values(comps).filter((x) => x.dead > 0).sort((a, b) => b.dead - a.dead).slice(0, 15),
      rageComponents: tally(rage, (c) => c.c, 10), scrollReach: reach,
      sections: Object.values(sec).map((x) => ({ ...x, seenRate: pct(x.seen, x.shown) })).sort((a, b) => b.shown - a.shown).slice(0, 20),
    };
  }

  // ---------- 5. Navigation Intelligence ----------
  function navigation(q) {
    const r = range(q); const ss = sessionsIn(r.list); const ps = sessionsIn(r.prev.list); const d = detailIn(r.list);
    const regions = tally(d.clicks.filter((c) => !c.dead), (c) => ({ header: 'Header', nav: 'Menu', footer: 'Footer', breadcrumb: 'Breadcrumb', popup: 'Pop-up', aside: 'Side panel', main: 'Page content' }[c.r] || c.r), 8);
    const menu = tally(d.clicks.filter((c) => (c.r === 'header' || c.r === 'nav') && !c.dead), (c) => c.c, 20);
    const footer = tally(d.clicks.filter((c) => c.r === 'footer' && !c.dead), (c) => c.c, 10);
    function find(arr) {
      const toFirst = []; const depth = []; let reached = 0; let quick = 0;
      for (const x of arr) {
        const i = x.pages.findIndex((p) => p.tpl === 'product');
        if (i < 0) continue; reached++; depth.push(i + 1); toFirst.push(Math.round((x.pages[i].t - x.start) / 1000)); if (i < 3) quick++;
      }
      const known = arr.flatMap((x) => x.searches).filter((sr) => sr.results != null);
      const searchOk = pct(known.filter((sr) => sr.results > 0 && (sr.clicked || sr.productAfter)).length, known.length);
      const disc = pct(reached, arr.filter((x) => x.engaged).length);
      const quickRate = pct(quick, reached);
      const parts = [disc, quickRate, searchOk].filter((x) => x != null);
      return { reached, discovery: disc, quickRate, searchSuccess: searchOk, medianSecondsToProduct: median(toFirst), avgPagesToProduct: avgOf(depth), findability: parts.length ? Math.round(Math.min(100, parts.reduce((a, b) => a + b, 0) / parts.length)) : null };
    }
    const cur = find(ss); const prev = find(ps);
    const entryNext = {};
    for (const x of ss) { if (!x.pages.length) continue; const a = STEP[x.pages[0].tpl] || x.pages[0].tpl; const b = x.pages[1] ? STEP[x.pages[1].tpl] || x.pages[1].tpl : 'Left the site'; const k = `${a} → ${b}`; entryNext[k] = (entryNext[k] || 0) + 1; }
    const recs = [];
    if (cur.findability != null && cur.findability < 50) recs.push('Visitors struggle to reach products. Put popular categories and best sellers higher on the home page.');
    if (cur.medianSecondsToProduct > 60) recs.push(`Half of visitors need more than ${cur.medianSecondsToProduct}s to open their first product.`);
    const fshare = footer.reduce((a, x) => a + x.count, 0); if (fshare > 0 && menu.length && fshare > menu.reduce((a, x) => a + x.count, 0) / 3) recs.push('Many visitors use the footer to navigate — the top menu may be missing links they need.');
    return { range: { from: r.from, to: r.to }, ...cur, prevFindability: prev.findability, findabilityChange: change(cur.findability, prev.findability), regions, menu, footer, depth: tally(ss.filter((x) => x.engaged), (x) => { const n = x.pages.length; return n >= 10 ? '10+ pages' : n >= 5 ? '5–9 pages' : n >= 3 ? '3–4 pages' : n === 2 ? '2 pages' : '1 page'; }, 6), entryNext: Object.entries(entryNext).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([step, count]) => ({ step, count })), backShare: pct(ss.filter((x) => x.backs > 0).length, ss.length), recommendations: recs };
  }

  // ---------- 6. Filter Intelligence ----------
  function filters(q) {
    const r = range(q); const ss = sessionsIn(r.list); const d = detailIn(r.list);
    const listers = ss.filter((x) => x.pages.some((p) => p.tpl === 'collection' || p.tpl === 'search'));
    const users = listers.filter((x) => x.filtersUsed > 0); const non = listers.filter((x) => !x.filtersUsed);
    const fp = ss.flatMap((x) => x.pages.filter((p) => p.filters).map((p) => ({ ...p, s: x.s })));
    const usage = ['sort', 'min', 'max', 'page'].map((k) => ({ name: { sort: 'Sort', min: 'Minimum price', max: 'Maximum price', page: 'Next pages' }[k], count: fp.filter((p) => p.filters[k] && !(k === 'page' && p.filters[k] === '1')).length }));
    const band = (p) => { const min = Number(p.filters.min) || 0; const max = Number(p.filters.max) || 0; if (!min && !max) return null; return `৳${min || 0} – ${max ? `৳${max}` : 'any'}`; };
    const zero = d.lists.filter((l) => l.n === 0);
    const comps = tally(d.clicks.filter((c) => featureOf(c) === 'Filters' || featureOf(c) === 'Sort'), (c) => c.c, 15);
    const outcomeRow = (arr) => ({ sessions: arr.length, productRate: pct(arr.filter((x) => x.productViews > 0).length, arr.length), cartRate: pct(arr.filter((x) => x.adds > 0).length, arr.length), orderRate: pct(arr.filter((x) => x.purchases > 0).length, arr.length) });
    return {
      range: { from: r.from, to: r.to }, listSessions: listers.length, filterShare: pct(users.length, listers.length), usage,
      sorts: tally(fp.filter((p) => p.filters.sort), (p) => p.filters.sort, 10), priceBands: tally(fp, band, 12), categories: tally(fp, (p) => p.category || (p.q ? `search: ${p.q}` : null), 12),
      zeroResults: tally(zero, (l) => `${l.cat || 'all'} · ${Object.entries(l.f || {}).filter(([, b]) => b).map(([a, b]) => `${a}=${b}`).join(' ')}`, 15), zeroCount: zero.length,
      withFilters: outcomeRow(users), withoutFilters: outcomeRow(non), controls: comps,
    };
  }

  // ---------- 7. Feature Adoption ----------
  function features(q) {
    const r = range(q); const ss = sessionsIn(r.list); const d = detailIn(r.list);
    const names = [...new Set(d.clicks.map(featureOf).filter(Boolean))];
    const list = names.map((f) => {
      const pages = FEATURE_PAGES[f];
      const eligible = pages ? ss.filter((x) => x.pages.some((p) => pages.includes(p.tpl))) : ss.filter((x) => x.engaged);
      const used = eligible.filter((x) => (x.features || []).includes(f)); const notUsed = eligible.filter((x) => !(x.features || []).includes(f));
      const clicks = d.clicks.filter((c) => featureOf(c) === f);
      return { feature: f, clicks: clicks.length, sessions: used.length, adoption: pct(used.length, eligible.length), eligible: eligible.length, cartRateUsers: pct(used.filter((x) => x.adds > 0).length, used.length), cartRateOthers: pct(notUsed.filter((x) => x.adds > 0).length, notUsed.length), orderRateUsers: pct(used.filter((x) => x.purchases > 0).length, used.length), orderRateOthers: pct(notUsed.filter((x) => x.purchases > 0).length, notUsed.length), mobileShare: pct(clicks.filter((c) => c.d !== 'desktop').length, clicks.length), deadShare: pct(clicks.filter((c) => c.dead).length, clicks.length) };
    }).sort((a, b) => b.sessions - a.sessions);
    return { range: { from: r.from, to: r.to }, features: list, note: 'Features are recognised from the names of buttons and links visitors click (for example “Add to cart”, “Buy now”, the wishlist heart). A feature nobody clicked does not appear.' };
  }

  // ---------- 8. Mobile Experience ----------
  function mobile(q) {
    const r = range(q); const ss = sessionsIn(r.list); const d = detailIn(r.list);
    const groups = ['mobile', 'tablet', 'desktop'].map((dv) => {
      const arr = ss.filter((x) => x.dev === dv); const n = arr.length;
      const pf = d.perf.filter((p) => p.d === dv);
      return { device: dv, sessions: n, engagementRate: pct(arr.filter((x) => x.engaged).length, n), avgActiveS: avgOf(arr.map((x) => x.active)), pagesPerSession: avgOf(arr.map((x) => x.pages.length)), productRate: pct(arr.filter((x) => x.productViews > 0).length, n), cartRate: pct(arr.filter((x) => x.adds > 0).length, n), orderRate: pct(arr.filter((x) => x.purchases > 0).length, n), ragePer100: n ? Math.round((arr.reduce((a, x) => a + x.rage, 0) / n) * 1000) / 10 : null, deadPer100: n ? Math.round((arr.reduce((a, x) => a + x.dead, 0) / n) * 1000) / 10 : null, lcpP75: pctl(pf.map((p) => p.lcp)), confusion: confusionScore(arr) };
    }).filter((g) => g.sessions);
    const mob = ss.filter((x) => x.dev !== 'desktop');
    const small = tally(d.clicks.filter((c) => c.small), (c) => `${c.c} (${c.p})`, 15);
    const layout = {}; for (const l of d.layout) { const k = `${l.p}`; const x = (layout[k] ||= { path: l.p, times: 0, maxBy: 0, el: l.el, widths: new Set() }); x.times++; x.maxBy = Math.max(x.maxBy, l.by || 0); if (l.vw) x.widths.add(l.vw); }
    const recs = [];
    const m = groups.find((g) => g.device === 'mobile'); const dk = groups.find((g) => g.device === 'desktop');
    if (m && dk && m.cartRate != null && dk.cartRate != null && m.cartRate < dk.cartRate * 0.7) recs.push(`Phone visitors add to cart much less often (${m.cartRate}%) than computer visitors (${dk.cartRate}%). Check the product page on a phone.`);
    if (small.length) recs.push(`Some buttons are too small to tap easily on phones: ${small.slice(0, 3).map((x) => x.name).join(', ')}.`);
    if (Object.keys(layout).length) recs.push(`${Object.keys(layout).length} page(s) are wider than the phone screen, so visitors have to scroll sideways.`);
    if (m && m.lcpP75 > 2500) recs.push(`Pages take ${(m.lcpP75 / 1000).toFixed(1)}s to show on phones for 1 in 4 visitors — compress images.`);
    return { range: { from: r.from, to: r.to }, devices: groups, mobileShare: pct(mob.length, ss.length), browsers: tally(mob, (x) => x.br, 8), os: tally(mob, (x) => x.os, 5), smallTargets: small, layoutIssues: Object.values(layout).map((x) => ({ ...x, widths: [...x.widths].sort((a, b) => a - b).slice(0, 6) })).sort((a, b) => b.times - a.times).slice(0, 20), recommendations: recs };
  }

  // ---------- 9. Website Performance ----------
  function performance(q) {
    const r = range(q); const ss = sessionsIn(r.list); const d = detailIn(r.list);
    const summarize = (arr) => { const o = { samples: arr.length }; for (const k of Object.keys(LIMITS)) { const v = pctl(arr.map((p) => p[k])); o[k] = v; o[`${k}Rating`] = rate(k, v); } o.goodShare = pct(arr.filter((p) => p.lcp && p.lcp <= 2500 && (p.cls ?? 0) <= 0.1 && (p.inp == null || p.inp <= 200)).length, arr.length); return o; };
    const overall = summarize(d.perf);
    const groupBy = (key) => { const m = {}; for (const p of d.perf) (m[key(p)] ||= []).push(p); return Object.entries(m).map(([name, arr]) => ({ name, ...summarize(arr) })).sort((a, b) => b.samples - a.samples); };
    // regressions: last 7 days vs the 7 days before, per page
    const today = dayKey(now()); const t0 = Date.parse(`${today}T00:00:00Z`);
    const lastK = []; const prevK = [];
    for (let i = 0; i < 7; i++) lastK.push(new Date(t0 - i * 86400000).toISOString().slice(0, 10));
    for (let i = 7; i < 14; i++) prevK.push(new Date(t0 - i * 86400000).toISOString().slice(0, 10));
    const lastP = detailIn(lastK).perf; const prevP = detailIn(prevK).perf;
    const by = (arr) => { const m = {}; for (const p of arr) (m[p.p] ||= []).push(p.lcp); return m; };
    const lm = by(lastP); const pm = by(prevP);
    const regressions = Object.keys(lm).filter((p) => pm[p] && lm[p].length >= 3 && pm[p].length >= 3).map((p) => ({ path: p, now: pctl(lm[p]), before: pctl(pm[p]) })).filter((x) => x.now && x.before && x.now > x.before * 1.2 && x.now > 2500).map((x) => ({ ...x, change: change(x.now, x.before) })).sort((a, b) => b.change - a.change).slice(0, 15);
    const slow = {}; for (const p of d.perf) for (const s2 of p.slow || []) { const x = (slow[s2.u] ||= { file: s2.u, kind: s2.k, times: 0, ms: [] }); x.times++; x.ms.push(s2.ms); }
    const errs = {}; for (const e of d.errors) { const k = `${e.n === 'js_error' ? 'Script' : 'File'}: ${e.what}`; const x = (errs[k] ||= { error: k, times: 0, sessions: new Set(), pages: new Set(), browsers: new Set(), last: 0 }); x.times++; x.sessions.add(e.s); x.pages.add(e.p); x.browsers.add(e.br); x.last = Math.max(x.last, e.t); }
    const fast = ss.filter((x) => x.lcp && x.lcp <= 2500); const slowS = ss.filter((x) => x.lcp && x.lcp > 4000);
    const recs = [];
    if (overall.lcpRating === 'poor' || overall.lcpRating === 'needs work') recs.push(`The main content takes ${(overall.lcp / 1000).toFixed(1)}s to appear for 1 in 4 visits (target: under 2.5s). Large product images are the usual cause — serve smaller, compressed images.`);
    if (overall.clsRating && overall.clsRating !== 'good') recs.push('The page jumps while loading (layout shift). Give images and banners a fixed size.');
    if (overall.inpRating && overall.inpRating !== 'good') recs.push('Buttons react slowly after a tap. Heavy scripts may be running on the page.');
    const topSlow = Object.values(slow).sort((a, b) => b.times - a.times)[0]; if (topSlow) recs.push(`Slowest file to load: ${topSlow.file} (${topSlow.times}× over 1.5s).`);
    return {
      range: { from: r.from, to: r.to }, overall, limits: LIMITS, byTemplate: groupBy((p) => p.tpl), byDevice: groupBy((p) => p.d), byNetwork: groupBy((p) => p.net || 'unknown'), byPage: groupBy((p) => p.p).slice(0, 30),
      regressions, slowFiles: Object.values(slow).map((x) => ({ file: x.file, kind: x.kind, times: x.times, msP75: pctl(x.ms) })).sort((a, b) => b.times - a.times).slice(0, 20),
      errors: Object.values(errs).map((x) => ({ error: x.error, times: x.times, sessions: x.sessions.size, pages: [...x.pages].slice(0, 5), browsers: [...x.browsers].filter(Boolean).slice(0, 4), last: x.last })).sort((a, b) => b.times - a.times).slice(0, 30),
      speedVsSales: { fast: { sessions: fast.length, cartRate: pct(fast.filter((x) => x.adds > 0).length, fast.length), orderRate: pct(fast.filter((x) => x.purchases > 0).length, fast.length) }, slow: { sessions: slowS.length, cartRate: pct(slowS.filter((x) => x.adds > 0).length, slowS.length), orderRate: pct(slowS.filter((x) => x.purchases > 0).length, slowS.length) } },
      recommendations: recs,
    };
  }

  return { journeys, confusion, friction, heatmaps, navigation, filters, features, mobile, performance };
}

module.exports = { featureOf, createExperience, LIMITS };
