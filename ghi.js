// Garnish Hunt Intelligence (GHI) — collection, processing and reports for the /int dashboard.
//
// Events from the website's GHI tracker (POST /g) are validated, de-duplicated and stored one file per
// day (ghi-YYYY-MM-DD.ndjson, UTC timestamps; days are Asia/Dhaka days). Per-day session summaries are
// computed once per file change and cached, and days that are over are saved as summary files, so the
// dashboard never re-reads raw events for past days. Reports also use the shop's existing tracking
// events (product views, carts, orders) from the same visitor / session ids.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { featureOf, createExperience } = require('./ghi-experience');

const SCHEMA = 1;
const NAMES = new Set(['session_start', 'page_view', 'page_engagement', 'search_results', 'search_click', 'product_click', 'js_error', 'resource_error',
  // Phase 2 — website experience
  'click', 'rage_click', 'perf', 'layout_issue', 'form_invalid', 'list_results']);
const SUMV = 2; // version of the saved per-day summaries (older ones are rebuilt from the raw events)
const TPL = new Set(['home', 'product', 'collection', 'search', 'cart', 'checkout', 'order-success', 'content', 'sparkles', 'account', 'support', 'admin', 'info']);
const BOT = /bot|crawl|spider|slurp|facebookexternalhit|preview|headless|lighthouse|python-requests|curl|wget/i;
const H = 3600000; const DAY = 86400000;

function createGhi({ dataDir, tz = 360, legacyDay, sourceOf, channelOf, now = () => Date.now(), onRow = null }) {
  const dayKey = (t) => new Date(t + tz * 60000).toISOString().slice(0, 10);
  const file = (k) => path.join(dataDir, `ghi-${k}.ndjson`);
  const sumFile = (k) => path.join(dataDir, `ghi-summary-${k}.json`);
  const SYN = path.join(dataDir, 'ghi-synonyms.json');
  const DQF = path.join(dataDir, 'ghi-quality.json');

  // ---------- data quality counters (per day) ----------
  let dq = {}; try { dq = JSON.parse(fs.readFileSync(DQF, 'utf8')); } catch { dq = {}; }
  const dqDay = (k) => (dq[k] ||= { received: 0, accepted: 0, invalid: 0, duplicate: 0, bot: 0, internal: 0, rateLimited: 0, missing: 0, late: 0, reasons: {} });
  let dqDirty = false;
  setInterval(() => { if (!dqDirty) return; dqDirty = false; const keep = Object.keys(dq).sort().slice(-120); dq = Object.fromEntries(keep.map((k) => [k, dq[k]])); fs.writeFile(DQF, JSON.stringify(dq), () => {}); }, 3000).unref();
  const debug = []; // last raw events (accepted / rejected) for the debugger
  const seen = new Map(); // event id → time (de-duplication)

  function reject(k, why, ev) { const d = dqDay(k); d.invalid++; d.reasons[why] = (d.reasons[why] || 0) + 1; dqDirty = true; pushDebug({ ok: false, why, n: ev?.n, t: now() }); }
  function pushDebug(x) { debug.push(x); if (debug.length > 120) debug.shift(); }
  const str = (v, n) => (v == null ? undefined : String(v).replace(/[\u0000-\u001f]/g, ' ').slice(0, n));
  const clean = (s, n = 100) => String(s || '').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]').replace(/(\+?\d[\d\s-]{6,}\d)/g, '[number]').replace(/\s+/g, ' ').trim().slice(0, n);

  function cleanMeta(m) {
    if (!m || typeof m !== 'object') return {};
    const out = {};
    for (const [k, v] of Object.entries(m).slice(0, 20)) {
      if (!/^[a-z_]{1,24}$/.test(k)) continue;
      if (v === null || typeof v === 'boolean') out[k] = v;
      else if (typeof v === 'number') out[k] = Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
      else if (typeof v === 'string') out[k] = k === 'q' || k === 'msg' ? clean(v, k === 'q' ? 100 : 200) : str(v, 200);
      else if (Array.isArray(v)) out[k] = v.slice(0, 20).map((x) => (x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).slice(0, 6).filter(([a]) => /^[a-z_]{1,12}$/.test(a)).map(([a, b]) => [a, typeof b === 'number' ? (Number.isFinite(b) ? Math.round(b) : null) : str(b, 120)])) : str(x, 60))).filter((x) => x != null);
      else if (k === 'filters' && typeof v === 'object') out.filters = Object.fromEntries(Object.entries(v).slice(0, 8).map(([a, b]) => [str(a, 20), b == null ? null : str(b, 30)]));
    }
    return out;
  }

  /** Accept one batch from the website. */
  function collect(batch, { ip, ua, limited }) {
    const k = dayKey(now()); const d = dqDay(k);
    const list = Array.isArray(batch) ? batch.slice(0, 50) : [];
    d.received += list.length; dqDirty = true;
    if (limited) { d.rateLimited += list.length; return 0; }
    if (BOT.test(ua || '')) { d.bot += list.length; return 0; }
    let n = 0; const lines = [];
    for (const ev of list) {
      if (!ev || typeof ev !== 'object') { reject(k, 'not an object', ev); continue; }
      if (ev.sv !== SCHEMA) { reject(k, 'unknown schema version', ev); continue; }
      if (!NAMES.has(ev.n)) { reject(k, 'unknown event name', ev); continue; }
      if (typeof ev.id !== 'string' || ev.id.length < 8 || ev.id.length > 64) { reject(k, 'bad event id', ev); continue; }
      if (!ev.v || !ev.s) { d.missing++; reject(k, 'missing visitor/session id', ev); continue; }
      if (seen.has(ev.id)) { d.duplicate++; dqDirty = true; continue; }
      seen.set(ev.id, now()); if (seen.size > 60000) { const cut = now() - H; for (const [a, t] of seen) { if (t < cut) seen.delete(a); if (seen.size < 40000) break; } }
      const t = Number(ev.t);
      const serverT = now();
      const late = !Number.isFinite(t) || Math.abs(serverT - t) > 10 * 60000;
      if (late) d.late++;
      if (ev.int) { d.internal++; }
      const row = {
        id: ev.id, n: ev.n, t: serverT, ct: Number.isFinite(t) ? t : null, v: str(ev.v, 40), s: str(ev.s, 40),
        tpl: TPL.has(ev.tpl) ? ev.tpl : 'info', path: str(ev.path, 200) || '/', dev: ['mobile', 'tablet', 'desktop'].includes(ev.dev) ? ev.dev : 'desktop',
        br: str(ev.br, 30), os: str(ev.os, 20), vw: Number(ev.vw) || null, vh: Number(ev.vh) || null, app: str(ev.app, 20),
        src: ev.src && typeof ev.src === 'object' ? Object.fromEntries(Object.entries(ev.src).filter(([a]) => /^(utm_(source|medium|campaign|content|term|id)|fbclid|gclid|ref|landing)$/.test(a)).map(([a, b]) => [a, str(b, 200)])) : undefined,
        int: ev.int ? 1 : undefined, ip: ip || undefined, m: cleanMeta(ev.m),
      };
      lines.push(JSON.stringify(row)); n++;
      if (onRow) { try { onRow(row); } catch { /* never block collecting */ } }
      pushDebug({ ok: true, n: row.n, t: row.t, tpl: row.tpl, path: row.path, v: row.v.slice(0, 8), m: row.m, int: row.int });
    }
    if (lines.length) { try { fs.appendFileSync(file(k), `${lines.join('\n')}\n`); } catch { /* disk */ } }
    d.accepted += n; dqDirty = true;
    return n;
  }

  // ---------- reading + per-day summaries ----------
  const cache = new Map();
  function rawDay(k) {
    let st; try { st = fs.statSync(file(k)); } catch { return []; }
    const c = cache.get(k); if (c && c.size === st.size && c.rows) return c.rows;
    const rows = [];
    for (const line of fs.readFileSync(file(k), 'utf8').split('\n')) if (line) try { rows.push(JSON.parse(line)); } catch { /* skip */ }
    cache.set(k, { size: st.size, rows, sum: null }); return rows;
  }
  /** Sessions of one day (internal staff traffic left out), merged with the shop's existing events. */
  function daySummary(k) {
    const today = dayKey(now());
    if (k < today) { try { const saved = JSON.parse(fs.readFileSync(sumFile(k), 'utf8')); if (saved.ver === SUMV) return saved; } catch { /* build below */ } }
    let size = -1; try { size = fs.statSync(file(k)).size; } catch { /* no file */ }
    const legacy = legacyDay(k);
    const c = cache.get(k);
    if (c && c.sum && c.size === size && c.lsize === legacy.length) return c.sum;
    const rows = rawDay(k).filter((r) => !r.int);
    const sessions = {};
    const S = (r) => (sessions[r.s] ||= { s: r.s, v: r.v, start: r.t, end: r.t, pages: [], dev: r.dev, br: r.br, os: r.os, src: r.src || {}, isNew: null, visitN: null, landing: null, searches: [], clicks: 0, errors: 0, products: [], adds: 0, purchases: 0, revenue: 0, checkout: false, active: 0, ip: r.ip || null, events: 0, rage: 0, dead: 0, taps: 0, backs: 0, reloads: 0, invalid: 0, layout: 0, filtersUsed: 0, features: [], lcp: null });
    // day-level detail for heatmaps, speed, errors and forms (Phase 2)
    const D = { clicks: [], perf: [], layout: [], invalid: [], errors: [], lists: [], rage: [] };
    for (const r of rows) {
      const x = S(r); x.start = Math.min(x.start, r.t); x.end = Math.max(x.end, r.t); x.events++;
      if (r.n === 'session_start') { x.isNew = !!r.m.new_visitor; x.visitN = r.m.visit_n || null; x.landing = r.m.landing || r.path; }
      else if (r.n === 'page_view') {
        const f = r.m.filters && (r.m.filters.sort || r.m.filters.min || r.m.filters.max || (r.m.filters.page && r.m.filters.page !== '1')) ? r.m.filters : null;
        x.pages.push({ t: r.t, path: r.path, tpl: r.tpl, active: 0, product: r.m.product || null, q: r.m.q || null, nav: r.m.nav || null, filters: f, category: r.m.category || null });
        if (r.tpl === 'checkout') x.checkout = true;
        if (r.m.nav === 'back_forward') x.backs++; if (r.m.nav === 'reload') x.reloads++; if (f) x.filtersUsed++;
      }
      else if (r.n === 'page_engagement') {
        const pg = [...x.pages].reverse().find((p) => p.path === (r.m.path || r.path)); x.active += r.m.active_s || 0;
        if (pg) { pg.active += r.m.active_s || 0; if (r.m.scroll != null) pg.scroll = Math.max(pg.scroll || 0, r.m.scroll); if (Array.isArray(r.m.sections_all)) { pg.secAll = r.m.sections_all; pg.secSeen = r.m.sections || []; } if (r.m.clicks != null) pg.clicks = r.m.clicks; }
      }
      else if (r.n === 'click') {
        x.taps++; if (r.m.dead) x.dead++;
        D.clicks.push({ s: r.s, p: r.m.path || r.path, tpl: r.tpl, d: r.dev, x: r.m.x, y: r.m.y, c: r.m.comp || '', r: r.m.region || 'main', dead: r.m.dead ? 1 : 0, small: r.m.small ? 1 : 0, fold: r.m.fold ? 1 : 0, t: r.t });
        const pg = [...x.pages].reverse().find((p) => p.path === (r.m.path || r.path)); if (pg) (pg.events ||= []).push({ t: r.t, k: r.m.dead ? 'dead' : 'click', c: r.m.comp || '' });
      }
      else if (r.n === 'rage_click') { x.rage++; D.rage.push({ s: r.s, p: r.m.path || r.path, d: r.dev, c: r.m.comp || '', r: r.m.region || 'main', t: r.t }); const pg = [...x.pages].reverse().find((p) => p.path === (r.m.path || r.path)); if (pg) (pg.events ||= []).push({ t: r.t, k: 'rage', c: r.m.comp || '' }); }
      else if (r.n === 'perf') { if (r.m.lcp) x.lcp = r.m.lcp; D.perf.push({ s: r.s, p: r.m.path || r.path, tpl: r.m.tpl || r.tpl, d: r.dev, br: r.br, lcp: r.m.lcp, cls: r.m.cls, inp: r.m.inp, fcp: r.m.fcp, ttfb: r.m.ttfb, load: r.m.load, net: r.m.net, slow: r.m.slow || [], t: r.t }); }
      else if (r.n === 'layout_issue') { x.layout++; D.layout.push({ s: r.s, p: r.m.path || r.path, d: r.dev, vw: r.vw, by: r.m.by, el: r.m.el, br: r.br, t: r.t }); }
      else if (r.n === 'form_invalid') { x.invalid++; D.invalid.push({ s: r.s, p: r.m.path || r.path, d: r.dev, f: r.m.field, why: r.m.why, t: r.t }); }
      else if (r.n === 'list_results') D.lists.push({ s: r.s, cat: r.m.category, f: r.m.filters || {}, n: r.m.results, t: r.t });
      else if (r.n === 'search_results') x.searches.push({ t: r.t, q: r.m.q, results: r.m.results, ms: r.m.ms, clicked: null, productAfter: false, cartAfter: false, dev: r.dev });
      else if (r.n === 'search_click') { x.clicks++; const sr = [...x.searches].reverse().find((q) => q.q === r.m.q && q.t <= r.t); if (sr) sr.clicked = { product: r.m.product, pos: r.m.pos }; }
      else if (r.n === 'product_click') x.clicks++;
      else if (r.n === 'js_error' || r.n === 'resource_error') { x.errors++; D.errors.push({ s: r.s, n: r.n, p: r.path, d: r.dev, br: r.br, what: r.n === 'js_error' ? r.m.msg : `${r.m.kind || 'file'} ${r.m.src || ''}`, t: r.t }); }
    }
    // join the shop's existing events (product views, add to cart, orders) by session id
    const names = {};
    for (const r of legacy) {
      const x = sessions[r.s]; if (!x) continue;
      if (r.e === 'ViewContent') { const id = r.params?.content_ids?.[0]; const slug = String(r.p || '').split('/')[2] || null; if (r.params?.content_name && slug) names[slug] = r.params.content_name; x.products.push({ t: r.t, id, slug, name: r.params?.content_name || null }); for (const sr of x.searches) if (sr.t <= r.t) sr.productAfter = true; }
      else if (r.e === 'AddToCart') { x.adds++; for (const sr of x.searches) if (sr.t <= r.t) sr.cartAfter = true; x.addSlugs = [...(x.addSlugs || []), String(r.p || '').split('/')[2] || null]; }
      else if (r.e === 'Purchase') { x.purchases++; x.revenue += r.params?.value || 0; }
    }
    const clicksBy = {}; for (const c of D.clicks) (clicksBy[c.s] ||= []).push(c);
    for (const x of Object.values(sessions)) {
      x.pages.sort((a, b) => a.t - b.t);
      x.entry = x.pages[0]?.path || x.landing; x.exit = x.pages[x.pages.length - 1]?.path || null;
      x.channel = channelOf({ src: x.src, r: x.src?.ref }).label; x.channelKey = channelOf({ src: x.src, r: x.src?.ref }).key;
      x.engaged = x.active >= 10 || x.pages.length >= 2 || x.searches.length > 0 || x.products.length > 0 || x.adds > 0;
      x.productViews = Math.max(x.products.length, x.pages.filter((p) => p.tpl === 'product').length);
      const comps = clicksBy[x.s] || [];
      x.features = [...new Set(comps.map((c) => featureOf(c)).filter(Boolean))];
    }
    const sum = { ver: SUMV, day: k, sessions: Object.values(sessions), names, detail: D, built: now() };
    cache.set(k, { ...(cache.get(k) || {}), size, lsize: legacy.length, rows: cache.get(k)?.rows, sum });
    if (k < today) { try { fs.writeFileSync(sumFile(k), JSON.stringify(sum)); } catch { /* ignore */ } }
    return sum;
  }

  // ---------- date ranges ----------
  function days(from, to) {
    const out = []; let t = Date.parse(`${from}T00:00:00Z`); const end = Date.parse(`${to}T00:00:00Z`);
    for (let i = 0; t <= end && i < 400; i++, t += DAY) out.push(new Date(t).toISOString().slice(0, 10));
    return out;
  }
  function range(q) {
    const today = dayKey(now());
    const rel = (n) => dayKey(now() - n * DAY);
    const preset = q.get('range') || '7d';
    let from; let to = today;
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.get('from') || '') && /^\d{4}-\d{2}-\d{2}$/.test(q.get('to') || '')) { from = q.get('from'); to = q.get('to'); if (from > to) [from, to] = [to, from]; }
    else if (preset === 'today') from = today;
    else if (preset === 'yesterday') { from = rel(1); to = rel(1); }
    else from = rel((preset === '30d' ? 30 : preset === '90d' ? 90 : 7) - 1);
    const list = days(from, to);
    const len = list.length;
    // previous period: the same number of days just before
    const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
    const f = Date.parse(`${from}T00:00:00Z`);
    const pTo = iso(f - DAY); const pFrom = iso(f - len * DAY);
    return { from, to, list, prev: { from: pFrom, to: pTo, list: days(pFrom, pTo) } };
  }
  const sessionsIn = (list) => list.flatMap((k) => daySummary(k).sessions);
  const namesIn = (list) => Object.assign({}, ...list.map((k) => daySummary(k).names));

  // ---------- metrics ----------
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  const avg = (a, b) => (b ? Math.round((a / b) * 10) / 10 : null);
  const change = (cur, prev) => (prev == null || cur == null ? null : prev === 0 ? (cur === 0 ? 0 : null) : Math.round(((cur - prev) / prev) * 1000) / 10);
  function core(ss) {
    const visitors = new Set(ss.map((x) => x.v));
    const searches = ss.flatMap((x) => x.searches);
    const known = searches.filter((q) => q.results != null);
    const success = known.filter((q) => q.results > 0 && (q.clicked || q.productAfter)).length;
    const returning = new Set(ss.filter((x) => x.visitN > 1 || x.isNew === false).map((x) => x.v));
    const newV = new Set(ss.filter((x) => x.isNew === true).map((x) => x.v));
    const pv = ss.reduce((a, x) => a + x.pages.length, 0);
    return {
      visitors: visitors.size, sessions: ss.length, newVisitors: newV.size, returningVisitors: returning.size,
      avgEngagementS: avg(ss.reduce((a, x) => a + x.active, 0), ss.length), pagesPerSession: avg(pv, ss.length), pageViews: pv,
      engagementRate: pct(ss.filter((x) => x.engaged).length, ss.length),
      productDiscoveryRate: pct(ss.filter((x) => x.productViews > 0).length, ss.length),
      searchSuccessRate: pct(success, known.length), searches: searches.length,
      cartRate: pct(ss.filter((x) => x.adds > 0).length, ss.length), orders: ss.reduce((a, x) => a + x.purchases, 0), revenue: ss.reduce((a, x) => a + x.revenue, 0),
      errorSessions: pct(ss.filter((x) => x.errors > 0).length, ss.length),
      returnFrequency: avg(ss.filter((x) => x.visitN > 1).reduce((a, x) => a + x.visitN, 0), ss.filter((x) => x.visitN > 1).length),
    };
  }
  const tally = (arr, key, n = 15) => { const m = {}; for (const x of arr) { const k = key(x); if (k == null || k === '') continue; m[k] = (m[k] || 0) + 1; } const total = arr.length || 1; return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count, share: Math.round((count / total) * 1000) / 10 })); };

  function overview(q) {
    const r = range(q); const ss = sessionsIn(r.list); const ps = sessionsIn(r.prev.list);
    const cur = core(ss); const prev = core(ps);
    const changes = Object.fromEntries(Object.keys(cur).map((k) => [k, typeof cur[k] === 'number' ? change(cur[k], prev[k]) : null]));
    // retention: visitors of the previous period who came back in this period
    const prevV = new Set(ps.map((x) => x.v)); const curV = new Set(ss.map((x) => x.v));
    const retained = [...prevV].filter((v) => curV.has(v)).length;
    const byDay = r.list.map((k) => { const d = daySummary(k).sessions; return { day: k, visitors: new Set(d.map((x) => x.v)).size, sessions: d.length, orders: d.reduce((a, x) => a + x.purchases, 0) }; });
    const hours = Array.from({ length: 24 }, (_, h) => ({ h, sessions: 0 }));
    for (const x of ss) hours[new Date(x.start + tz * 60000).getUTCHours()].sessions++;
    const today = r.to === dayKey(now()) && r.from === r.to;
    return {
      range: { from: r.from, to: r.to, prevFrom: r.prev.from, prevTo: r.prev.to }, cur, prev, changes,
      retentionRate: pct(retained, prevV.size), retained, prevVisitors: prevV.size,
      trend: today ? hours.map((x) => ({ label: `${String(x.h).padStart(2, '0')}:00`, value: x.sessions })) : byDay.map((d) => ({ label: d.day.slice(5), value: d.visitors, sessions: d.sessions, orders: d.orders })),
      trendKind: today ? 'Sessions per hour' : 'Visitors per day',
      peakHours: [...hours].sort((a, b) => b.sessions - a.sessions).slice(0, 3).filter((x) => x.sessions).map((x) => `${String(x.h).padStart(2, '0')}:00–${String((x.h + 1) % 24).padStart(2, '0')}:00`),
      hours,
      entryPages: tally(ss, (x) => x.entry), exitPages: tally(ss, (x) => x.exit),
      devices: tally(ss, (x) => x.dev, 5), browsers: tally(ss, (x) => x.br, 8), os: tally(ss, (x) => x.os, 8), sources: tally(ss, (x) => x.channel, 12),
      empty: !ss.length,
    };
  }

  function realtime() {
    const t = now(); const k = dayKey(t); const ky = dayKey(t - DAY);
    const rows = [...rawDay(ky), ...rawDay(k)].filter((r) => !r.int && t - r.t < 30 * 60000);
    const legacy = [...legacyDay(ky), ...legacyDay(k)].filter((r) => t - r.t < 30 * 60000);
    const by = {};
    for (const r of rows) (by[r.s] ||= { s: r.s, v: r.v, rows: [], legacy: [] }).rows.push(r);
    for (const r of legacy) if (by[r.s]) by[r.s].legacy.push(r);
    const stageOf = (x) => (x.legacy.some((r) => r.e === 'Purchase') ? 'Ordered' : x.rows.some((r) => r.tpl === 'checkout') || x.legacy.some((r) => r.e === 'InitiateCheckout') ? 'Checkout' : x.legacy.some((r) => r.e === 'AddToCart') || x.rows.some((r) => r.tpl === 'cart') ? 'Cart' : x.rows.some((r) => r.tpl === 'product') ? 'Viewing products' : x.rows.some((r) => r.tpl === 'search') ? 'Searching' : 'Browsing');
    const active = Object.values(by).filter((x) => t - Math.max(...x.rows.map((r) => r.t)) < 5 * 60000).map((x) => {
      const last = x.rows[x.rows.length - 1]; const first = x.rows[0];
      const startRow = x.rows.find((r) => r.n === 'session_start');
      const pages = x.rows.filter((r) => r.n === 'page_view').map((r) => r.path);
      return {
        v: x.v.slice(0, 8), s: x.s.slice(0, 8), current: last.path, tpl: last.tpl, durationS: Math.round((t - first.t) / 1000), pages: pages.slice(-8), pageCount: pages.length,
        stage: stageOf(x), searches: x.rows.filter((r) => r.n === 'search_results').map((r) => `${r.m.q} (${r.m.results ?? '?'})`).slice(-4),
        products: [...new Set(x.legacy.filter((r) => r.e === 'ViewContent').map((r) => r.params?.content_name).filter(Boolean))].slice(-4),
        filters: x.rows.filter((r) => r.n === 'page_view' && r.m.filters && (r.m.filters.sort || r.m.filters.min || r.m.filters.max)).map((r) => Object.entries(r.m.filters).filter(([, b]) => b).map(([a, b]) => `${a}=${b}`).join(' ')).slice(-2),
        dev: last.dev, br: last.br, os: last.os, source: channelOf({ src: last.src, r: last.src?.ref }).label,
        visitor: startRow ? (startRow.m.new_visitor ? 'New' : `Returning (visit ${startRow.m.visit_n || '?'})`) : '—',
        errors: x.rows.filter((r) => r.n === 'js_error' || r.n === 'resource_error').length, lastAt: last.t,
      };
    }).sort((a, b) => b.lastAt - a.lastAt);
    const label = { rage_click: 'Rage clicks', form_invalid: 'Form problem', layout_issue: 'Layout problem', page_view: 'Opened page', search_results: 'Searched', search_click: 'Clicked search result', product_click: 'Clicked product', js_error: 'Technical error', resource_error: 'Failed to load', session_start: 'Arrived', page_engagement: 'Left page' };
    const feed = [
      ...rows.filter((r) => !['page_engagement', 'click', 'perf', 'list_results'].includes(r.n)).map((r) => ({ t: r.t, v: r.v.slice(0, 8), what: label[r.n] || r.n, detail: r.n === 'search_results' ? `“${r.m.q}” → ${r.m.results ?? '?'} results` : r.n === 'search_click' ? `“${r.m.q}” → #${r.m.pos} ${r.m.product}` : r.n === 'product_click' ? r.m.product : r.n === 'js_error' ? r.m.msg : r.n === 'resource_error' ? `${r.m.kind} ${r.m.src}` : r.n === 'rage_click' ? `on “${r.m.comp}”` : r.n === 'form_invalid' ? `${r.m.field} (${r.m.why})` : r.n === 'layout_issue' ? `page ${r.m.by}px wider than screen` : r.n === 'session_start' ? `from ${channelOf({ src: r.src, r: r.src?.ref }).label} · ${r.m.new_visitor ? 'new' : 'returning'}` : '', path: r.path, dev: r.dev, error: r.n.endsWith('error') })),
      ...legacy.filter((r) => ['AddToCart', 'InitiateCheckout', 'Purchase'].includes(r.e)).map((r) => ({ t: r.t, v: String(r.v || '').slice(0, 8), what: { AddToCart: 'Added to cart', InitiateCheckout: 'Proceeded to checkout', Purchase: 'Placed order' }[r.e], detail: r.params?.content_name || (r.params?.value ? `৳${r.params.value}` : ''), path: r.p, dev: r.d })),
    ].sort((a, b) => b.t - a.t).slice(0, 80);
    return { active, feed, last30: rows.length };
  }

  // ---------- search intelligence ----------
  let synonyms = [];
  try { synonyms = JSON.parse(fs.readFileSync(SYN, 'utf8')); } catch { synonyms = []; }
  const norm = (s) => String(s || '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}\s%+.-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const groupOf = (q) => { const n = norm(q); for (const g of synonyms) if (g.terms.some((x) => norm(x) === n) || norm(g.name) === n) return g.name; return null; };
  const BANGLISH = /\b(ki|koto|dam|ache|nai|valo|bhalo|jonno|er|r|chai|kinbo|kothay|gula|guli|mukh|chul|tel|cream ta|face er|daam|ta)\b/i;
  const langOf = (q) => (/[ঀ-৿]/.test(q) ? 'Bangla' : BANGLISH.test(q) ? 'Banglish (guess)' : /[a-z]/i.test(q) ? 'English' : 'Other');
  function lev(a, b) { if (Math.abs(a.length - b.length) > 2) return 9; const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
  const KNOWN = [
    ['sunscreen', 'sunblock', 'sun block', 'sun cream', 'spf', 'sun screen', 'সানস্ক্রিন', 'সান স্ক্রিন'],
    ['moisturizer', 'moisturiser', 'moisturising cream', 'ময়েশ্চারাইজার'], ['cleanser', 'face wash', 'facewash', 'ফেসওয়াশ', 'ফেস ওয়াশ'],
    ['serum', 'সিরাম'], ['toner', 'টোনার'], ['vitamin c', 'vit c', 'vitamin-c', 'ভিটামিন সি'], ['niacinamide', 'niacin', 'nicinamide'],
    ['hyaluronic acid', 'hyaluronic', 'ha serum'], ['lip balm', 'lipbalm', 'লিপ বাম'], ['retinol', 'retinal', 'retinoid'], ['acne', 'pimple', 'ব্রণ', 'brono'],
  ];
  function searches(q) {
    const r = range(q); const ss = sessionsIn(r.list); const ps = sessionsIn(r.prev.list);
    const all = ss.flatMap((x) => x.searches.map((sr, i) => ({ ...sr, s: x.s, v: x.v, i, next: x.searches[i + 1] || null })));
    const prevAll = ps.flatMap((x) => x.searches);
    const keyOf = (q2) => groupOf(q2) || norm(q2);
    const terms = {};
    for (const sr of all) {
      const k = keyOf(sr.q); const x = (terms[k] ||= { term: k, grouped: !!groupOf(sr.q), variants: {}, n: 0, visitors: new Set(), zero: 0, low: 0, clicks: 0, productAfter: 0, cartAfter: 0, positions: [], ms: [], last: 0, lang: langOf(sr.q) });
      x.n++; x.visitors.add(sr.v); x.variants[norm(sr.q)] = (x.variants[norm(sr.q)] || 0) + 1; x.last = Math.max(x.last, sr.t);
      if (sr.results === 0) x.zero++; else if (sr.results != null && sr.results < 3) x.low++;
      if (sr.clicked) { x.clicks++; if (sr.clicked.pos) x.positions.push(sr.clicked.pos); }
      if (sr.productAfter || sr.clicked) x.productAfter++; if (sr.cartAfter) x.cartAfter++; if (sr.ms != null) x.ms.push(sr.ms);
    }
    const prevCount = {}; for (const sr of prevAll) { const k = keyOf(sr.q); prevCount[k] = (prevCount[k] || 0) + 1; }
    const list = Object.values(terms).map((x) => ({ term: x.term, grouped: x.grouped, variants: Object.entries(x.variants).sort((a, b) => b[1] - a[1]).map(([v]) => v).slice(0, 6), searches: x.n, visitors: x.visitors.size, zero: x.zero, low: x.low, ctr: pct(x.clicks, x.n), avgPos: x.positions.length ? avg(x.positions.reduce((a, b) => a + b, 0), x.positions.length) : null, discovery: pct(x.productAfter, x.n), toCart: pct(x.cartAfter, x.n), msAvg: x.ms.length ? Math.round(x.ms.reduce((a, b) => a + b, 0) / x.ms.length) : null, prev: prevCount[x.term] || 0, growth: change(x.n, prevCount[x.term] || 0), lang: x.lang, last: x.last })).sort((a, b) => b.searches - a.searches);
    const known = all.filter((s2) => s2.results != null);
    const reform = []; for (const sr of all) if (sr.next && sr.next.t - sr.t < 120000 && norm(sr.next.q) !== norm(sr.q)) reform.push({ from: sr.q, to: sr.next.q, fromResults: sr.results, toResults: sr.next.results });
    const repeatedFail = ss.filter((x) => x.searches.filter((s2) => s2.results === 0).length >= 2).map((x) => ({ s: x.s.slice(0, 8), queries: x.searches.filter((s2) => s2.results === 0).map((s2) => s2.q) }));
    const goodTerms = list.filter((x) => x.zero < x.searches).map((x) => x.term);
    const misspell = list.filter((x) => x.zero > 0 && x.zero === x.searches).map((x) => ({ term: x.term, suggestion: goodTerms.find((g) => g !== x.term && x.term.length >= 4 && lev(x.term, g) <= 2) || null, searches: x.searches })).filter((x) => x.suggestion);
    const seenNorm = new Set(all.map((s2) => norm(s2.q)));
    const suggestions = KNOWN.map((g) => ({ name: g[0], terms: g.filter((t2) => seenNorm.has(norm(t2))) })).filter((g) => g.terms.length >= 1 && !synonyms.some((s2) => norm(s2.name) === norm(g.name)));
    for (const x of list) if (!x.grouped && x.term.length >= 5) { const near = list.filter((y) => y !== x && !y.grouped && lev(x.term, y.term) === 1 && y.searches <= x.searches).map((y) => y.term); if (near.length && !suggestions.some((g) => g.name === x.term)) suggestions.push({ name: x.term, terms: [x.term, ...near] }); }
    const langs = tally(all, (s2) => langOf(s2.q), 4);
    const recs = [];
    const z = list.filter((x) => x.zero >= 2).slice(0, 5);
    if (z.length) recs.push(`Searches with no results: ${z.map((x) => `“${x.term}” (${x.zero}×)`).join(', ')}. Add those products if you sell them, or add a synonym / spelling so the search finds the right products.`);
    if (misspell.length) recs.push(`Possible misspellings: ${misspell.slice(0, 4).map((x) => `“${x.term}” → “${x.suggestion}”`).join(', ')}. Add them as spelling corrections.`);
    const lowCtr = list.filter((x) => x.searches >= 5 && x.zero === 0 && (x.ctr ?? 0) < 20).slice(0, 3);
    if (lowCtr.length) recs.push(`People search but rarely click a result: ${lowCtr.map((x) => `“${x.term}” (${x.ctr ?? 0}% clicked)`).join(', ')} — the best-matching products may not be shown first.`);
    if (langs.find((l) => l.name === 'Bangla')?.share >= 10) recs.push('Many searches are written in Bangla — make sure product names or tags include Bangla words.');
    return {
      range: { from: r.from, to: r.to }, totals: { searches: all.length, visitors: new Set(all.map((s2) => s2.v)).size, zero: known.filter((s2) => s2.results === 0).length, zeroRate: pct(known.filter((s2) => s2.results === 0).length, known.length), lowRate: pct(known.filter((s2) => s2.results > 0 && s2.results < 3).length, known.length), ctr: pct(all.filter((s2) => s2.clicked).length, all.length), success: pct(known.filter((s2) => s2.results > 0 && (s2.clicked || s2.productAfter)).length, known.length), abandon: pct(all.filter((s2) => !s2.clicked && !s2.productAfter).length, all.length), toCart: pct(all.filter((s2) => s2.cartAfter).length, all.length), msAvg: (() => { const m = all.map((s2) => s2.ms).filter((x) => x != null); return m.length ? Math.round(m.reduce((a, b) => a + b, 0) / m.length) : null; })(), prevSearches: prevAll.length },
      terms: list.slice(0, 200), trending: list.filter((x) => x.searches >= 3 && (x.growth === null ? x.prev === 0 : x.growth >= 50)).sort((a, b) => (b.searches - b.prev) - (a.searches - a.prev)).slice(0, 15),
      zero: list.filter((x) => x.zero > 0).sort((a, b) => b.zero - a.zero).slice(0, 50), low: list.filter((x) => x.low > 0).slice(0, 30), reformulations: reform.slice(-40).reverse(), repeatedFail: repeatedFail.slice(0, 30), misspell, languages: langs,
      synonyms, suggestions: suggestions.slice(0, 20), recommendations: recs,
    };
  }
  function saveSynonyms(list) {
    if (!Array.isArray(list)) return { error: 'bad list' };
    const clean2 = list.slice(0, 300).map((g) => ({ name: norm(g.name).slice(0, 60), terms: [...new Set((Array.isArray(g.terms) ? g.terms : []).map((x) => String(x).trim().slice(0, 60)).filter(Boolean))].slice(0, 30), kind: g.kind === 'spelling' ? 'spelling' : 'synonym' })).filter((g) => g.name && g.terms.length);
    synonyms = clean2; fs.writeFileSync(SYN, JSON.stringify(synonyms, null, 1));
    for (const [k, c] of cache) if (c) c.sum = null; // regroup
    return { ok: true, synonyms };
  }

  // ---------- product engagement ----------
  function products(q) {
    const r = range(q); const ss = sessionsIn(r.list); const names = namesIn(r.list);
    const m = {};
    const P = (slug) => (m[slug] ||= { slug, name: names[slug] || slug, views: 0, viewers: new Set(), repeatViewers: 0, active: [], adds: 0, exits: 0, clicksFromList: 0, sessionsWithView: 0, addSessions: 0 });
    for (const x of ss) {
      const seenHere = {};
      for (const pg of x.pages) if (pg.tpl === 'product' && pg.product) { const p = P(pg.product); p.views++; p.viewers.add(x.v); seenHere[pg.product] = (seenHere[pg.product] || 0) + 1; if (pg.active) p.active.push(pg.active); }
      for (const [slug, n] of Object.entries(seenHere)) { const p = P(slug); p.sessionsWithView++; if (n > 1) p.repeatViewers++; }
      for (const slug of x.addSlugs || []) if (slug) { P(slug).adds++; }
      const ex = x.exit && x.exit.startsWith('/products/') ? x.exit.split('/')[2] : null; if (ex) P(ex).exits++;
    }
    return { range: { from: r.from, to: r.to }, products: Object.values(m).map((p) => ({ slug: p.slug, name: p.name, views: p.views, viewers: p.viewers.size, repeatViewers: p.repeatViewers, avgActiveS: p.active.length ? Math.round(p.active.reduce((a, b) => a + b, 0) / p.active.length) : null, adds: p.adds, viewToCart: pct(p.adds, p.sessionsWithView), exits: p.exits, exitRate: pct(p.exits, p.sessionsWithView) })).sort((a, b) => b.views - a.views).slice(0, 300) };
  }

  // ---------- data quality ----------
  function quality(q) {
    const r = range(q); const t = now();
    const daysQ = r.list.map((k) => ({ day: k, ...dqDay(k) }));
    const tot = daysQ.reduce((a, d) => { for (const k of ['received', 'accepted', 'invalid', 'duplicate', 'bot', 'internal', 'rateLimited', 'missing', 'late']) a[k] = (a[k] || 0) + d[k]; return a; }, {});
    const reasons = {}; for (const d of daysQ) for (const [k, v] of Object.entries(d.reasons || {})) reasons[k] = (reasons[k] || 0) + v;
    const todayRows = rawDay(dayKey(t));
    const last = todayRows.length ? todayRows[todayRows.length - 1].t : null;
    const hours = Array.from({ length: 24 }, (_, h) => ({ h, n: 0 })); for (const x of todayRows) hours[new Date(x.t + tz * 60000).getUTCHours()].n++;
    const rows = r.list.flatMap(rawDay).filter((x) => !x.int);
    const coverage = {}; for (const x of rows) { const c = (coverage[x.tpl] ||= { tpl: x.tpl, views: 0, engagement: 0 }); if (x.n === 'page_view') c.views++; if (x.n === 'page_engagement') c.engagement++; }
    const legacyToday = legacyDay(dayKey(t)).length;
    return {
      range: { from: r.from, to: r.to }, totals: tot, reasons, perDay: daysQ.map(({ reasons: _r, ...d }) => d), todayPerHour: hours,
      freshness: { lastEventAt: last, ageS: last ? Math.round((t - last) / 1000) : null, eventsToday: todayRows.length, shopEventsToday: legacyToday },
      coverage: Object.values(coverage).map((c) => ({ ...c, engagementCoverage: pct(c.engagement, c.views) })).sort((a, b) => b.views - a.views),
      status: !todayRows.length && !legacyToday ? 'no-data' : !todayRows.length ? 'ghi-missing' : (last && t - last > 2 * H) ? 'stale' : 'ok',
      debug: debug.slice(-60).reverse(),
    };
  }

  // ---------- Phase 2: website experience reports ----------
  const detailIn = (list) => { const out = { clicks: [], perf: [], layout: [], invalid: [], errors: [], lists: [], rage: [] }; for (const k of list) { const d = daySummary(k).detail || {}; for (const key of Object.keys(out)) if (d[key]) out[key].push(...d[key]); } return out; };
  const exp = createExperience({ range, sessionsIn, detailIn, namesIn, pct, avg, change, tally, now, dayKey });

  const getSynonyms = () => synonyms.map((g) => ({ name: g.name, terms: [...new Set([g.name, ...g.terms])] }));
  return { collect, overview, realtime, searches, saveSynonyms, getSynonyms, products, quality, daySummary, range, ...exp };
}

module.exports = { createGhi, NAMES, SCHEMA };
