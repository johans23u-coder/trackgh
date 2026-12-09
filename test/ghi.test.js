'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghi-'));
Object.assign(process.env, { DATA_DIR: dir, ADMIN_USER: 'admin', ADMIN_PASSWORD: 'pw-123456', SESSION_SECRET: 'y'.repeat(40), COOKIE_SECURE: '0', BAN_RELOAD: '0', BAN_FILE: path.join(dir, 'b.conf') });
const { server } = require('../server.js');
let base; let cookie = '';
const ORIGIN = 'https://garnishhunt.com';
const UA = 'Mozilla/5.0 (Linux; Android 14) Chrome/126 Mobile';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const ev = (name, v, s, extra = {}) => ({ id: `evt-${++n}-${Math.random().toString(36).slice(2, 8)}`, n: name, sv: 1, t: Date.now(), v, s, app: 'web-1', tpl: 'home', path: '/', dev: 'mobile', br: 'Chrome', os: 'Android', vw: 390, vh: 844, src: {}, m: {}, ...extra });
const g = (batch, h = {}) => fetch(`${base}/g`, { method: 'POST', headers: { Origin: ORIGIN, 'User-Agent': UA, ...h }, body: JSON.stringify(batch) });
const c = (batch) => fetch(`${base}/c`, { method: 'POST', headers: { Origin: ORIGIN, 'User-Agent': UA }, body: JSON.stringify(batch) });
const get = (p) => fetch(base + p, { headers: { Cookie: cookie } }).then((r) => r.json());

before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ user: 'admin', password: 'pw-123456' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('/int needs login; collector validates, de-duplicates, filters bots and staff', async () => {
  assert.match(await (await fetch(`${base}/int`)).text(), /Sign in/);
  assert.match(await (await fetch(`${base}/int`, { headers: { Cookie: cookie } })).text(), /Garnish Hunt Intelligence/);
  assert.equal((await fetch(`${base}/api/ghi/overview`)).status, 401);
  assert.equal((await g([ev('page_view', 'a', 'b')], { Origin: 'https://copy-site.shop' })).status, 403);
  const dup = ev('page_view', 'vX', 'sX', { int: 1 });
  assert.equal((await g([dup, dup, { ...ev('hack', 'v', 's') }, { ...ev('page_view', 'v', 's'), sv: 9 }, { ...ev('page_view', '', '') }])).status, 204);
  await g([ev('page_view', 'bot', 'bot')], { 'User-Agent': 'Googlebot/2.1' });
  await g([ev('session_start', 'staff', 'staffS', { int: 1, m: { new_visitor: true, visit_n: 1 } }), ev('page_view', 'staff', 'staffS', { int: 1 })]);
  await sleep(100);
  const q = await get('/api/ghi/quality?range=today');
  assert.equal(q.totals.duplicate, 1); assert.equal(q.totals.invalid, 3); assert.equal(q.totals.bot, 1); assert.equal(q.totals.internal, 3);
  assert.ok(q.reasons['unknown event name'] && q.reasons['unknown schema version'] && q.reasons['missing visitor/session id']);
  assert.ok(q.debug.some((x) => x.ok === false));
});

test('overview, search, products and real-time from real events (incl. the shop’s cart events)', async () => {
  const ad = { utm_source: 'facebook', utm_medium: 'paid', utm_campaign: 'Winter', landing: '/' };
  // visitor 1: new, from an ad, searches "sunblock" (results), clicks #2, views product, adds to cart
  await g([
    ev('session_start', 'v1', 's1', { src: ad, m: { new_visitor: true, visit_n: 1, landing: '/' } }),
    ev('page_view', 'v1', 's1', { src: ad }),
    ev('page_view', 'v1', 's1', { tpl: 'search', path: '/collections/all', src: ad, m: { q: 'sunblock' } }),
    ev('search_results', 'v1', 's1', { tpl: 'search', path: '/collections/all', src: ad, m: { q: 'sunblock', results: 7, ms: 900 } }),
    ev('search_click', 'v1', 's1', { tpl: 'search', path: '/collections/all', src: ad, m: { q: 'sunblock', product: 'sun-cream-50', pos: 2 } }),
    ev('page_view', 'v1', 's1', { tpl: 'product', path: '/products/sun-cream-50', src: ad, m: { product: 'sun-cream-50' } }),
    ev('page_engagement', 'v1', 's1', { tpl: 'product', path: '/products/sun-cream-50', src: ad, m: { path: '/products/sun-cream-50', active_s: 42 } }),
  ]);
  await c([
    { e: 'ViewContent', v: 'v1', s: 's1', p: '/products/sun-cream-50', params: { content_ids: ['55'], content_name: 'Sun Cream SPF50' } },
    { e: 'AddToCart', v: 'v1', s: 's1', p: '/products/sun-cream-50', params: { content_ids: ['55'], value: 900 } },
  ]);
  // visitor 2: returning, Bangla search with no results, then a reformulation that also fails, leaves
  await g([
    ev('session_start', 'v2', 's2', { dev: 'desktop', br: 'Edge', os: 'Windows', m: { new_visitor: false, visit_n: 3, landing: '/' } }),
    ev('page_view', 'v2', 's2', { dev: 'desktop' }),
    ev('search_results', 'v2', 's2', { tpl: 'search', dev: 'desktop', m: { q: 'সানস্ক্রিন', results: 0, ms: 600 } }),
    ev('search_results', 'v2', 's2', { tpl: 'search', dev: 'desktop', m: { q: 'sunscren', results: 0, ms: 500 } }),
    ev('js_error', 'v2', 's2', { dev: 'desktop', m: { msg: 'x is undefined' } }),
  ]);
  await sleep(150);

  const o = await get('/api/ghi/overview?range=today');
  assert.equal(o.cur.visitors, 2); assert.equal(o.cur.sessions, 2); assert.equal(o.cur.newVisitors, 1); assert.equal(o.cur.returningVisitors, 1);
  assert.equal(o.cur.productDiscoveryRate, 50); assert.equal(o.cur.cartRate, 50); assert.equal(o.cur.errorSessions, 50);
  assert.equal(o.cur.searchSuccessRate, 33.3, '1 of 3 searches with known results found a product');
  assert.equal(o.cur.avgEngagementS, 21); assert.equal(o.cur.engagementRate, 100);
  assert.ok(o.sources.find((x) => x.name === 'Facebook / Instagram ad')); assert.ok(o.devices.find((x) => x.name === 'desktop'));
  assert.equal(o.entryPages[0].name, '/'); assert.equal(o.trendKind, 'Sessions per hour');

  let s = await get('/api/ghi/search?range=today');
  assert.equal(s.totals.searches, 3); assert.equal(s.totals.zero, 2);
  assert.equal(s.terms.find((x) => x.term === 'sunblock').ctr, 100); assert.equal(s.terms.find((x) => x.term === 'sunblock').avgPos, 2);
  assert.ok(s.languages.find((x) => x.name === 'Bangla'));
  assert.equal(s.reformulations[0].from, 'সানস্ক্রিন'); assert.equal(s.repeatedFail.length, 1);
  assert.ok(s.suggestions.find((x) => x.name === 'sunscreen'), 'suggests the sunscreen group from real searches');
  assert.ok(s.recommendations.length);

  // 🚫 not found searches: on the Searches tab, kept in their own file, exportable as CSV
  const sr = await get('/api/searches?range=today');
  assert.equal(sr.notFound.total, 2); assert.deepEqual(sr.notFound.top.map((x) => x.q).sort(), ['sunscren', 'সানস্ক্রিন'].sort());
  assert.equal(sr.notFound.recent[0].q, 'sunscren'); assert.equal(sr.notFound.recent[0].dev, 'desktop');
  assert.ok(fs.readFileSync(path.join(dir, 'notfound-searches.ndjson'), 'utf8').includes('sunscren'), 'kept in its own file');
  const csv = await fetch(`${base}/api/searches-notfound.csv?range=all`, { headers: { Cookie: cookie } });
  assert.match(csv.headers.get('content-type'), /text\/csv/); assert.match(csv.headers.get('content-disposition'), /attachment; filename="not-found-searches-all-/);
  const lines = (await csv.text()).replace(/^\ufeff/, '').trim().split('\n');
  assert.equal(lines[0], 'date_time,search,customer,phone,device,source,ip,visitor_id'); assert.equal(lines.length, 3);
  assert.match(lines[1], /,sunscren,Guest,,desktop,Direct,/, 'newest first');
  assert.equal((await fetch(`${base}/api/searches-notfound.csv`)).status, 401, 'needs the password');

  // save a synonym group → searches are grouped
  const save = await fetch(`${base}/api/ghi/synonyms`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-GH': '1' }, body: JSON.stringify({ synonyms: [{ name: 'Sunscreen', terms: ['sunblock', 'সানস্ক্রিন', 'sunscren'] }] }) });
  assert.equal(save.status, 200);
  // the website reads the groups without logging in (search words only)
  const pub = await (await fetch(`${base}/search-synonyms`)).json();
  assert.deepEqual(pub.synonyms[0].terms.sort(), ['sunscreen', 'sunblock', 'সানস্ক্রিন', 'sunscren'].sort());
  s = await get('/api/ghi/search?range=today');
  const grp = s.terms.find((x) => x.term === 'sunscreen'); assert.equal(grp.searches, 3); assert.equal(grp.grouped, true); assert.equal(grp.zero, 2);
  assert.equal((await fetch(`${base}/api/ghi/synonyms`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{"synonyms":[]}' })).status, 403);

  const p = await get('/api/ghi/products?range=today');
  const pr = p.products.find((x) => x.slug === 'sun-cream-50');
  assert.equal(pr.name, 'Sun Cream SPF50'); assert.equal(pr.views, 1); assert.equal(pr.adds, 1); assert.equal(pr.viewToCart, 100); assert.equal(pr.avgActiveS, 42);

  const rt = await get('/api/ghi/realtime');
  assert.equal(rt.active.length, 2);
  const a1 = rt.active.find((x) => x.v === 'v1'); assert.equal(a1.stage, 'Cart'); assert.equal(a1.visitor, 'New'); assert.match(a1.searches[0], /sunblock \(7\)/); assert.deepEqual(a1.products, ['Sun Cream SPF50']);
  assert.equal(rt.active.find((x) => x.v === 'v2').errors, 1);
  assert.ok(rt.feed.some((f) => f.what === 'Added to cart'));
  assert.ok(!rt.active.some((x) => x.v === 'staff'), 'staff excluded');
});

test('previous-period comparison and custom dates', async () => {
  const o = await get('/api/ghi/overview?from=2026-01-01&to=2026-01-07');
  assert.equal(o.range.prevFrom, '2025-12-25'); assert.equal(o.range.prevTo, '2025-12-31'); assert.equal(o.empty, true); assert.equal(o.cur.visitors, 0);
});

test('Phase 2: clicks, rage/dead clicks, scroll, sections, speed, layout and forms feed the experience reports', async () => {
  const V = 'p2v'; const S = 'p2s'; const P = '/products/rice-toner';
  const pe = (name, m, extra = {}) => ev(name, V, S, { tpl: 'product', path: P, m, ...extra });
  await g([
    ev('session_start', V, S, { m: { new_visitor: true, visit_n: 1, landing: '/' } }),
    ev('page_view', V, S, { m: { nav: 'navigate' } }),
    ev('page_engagement', V, S, { m: { path: '/', active_s: 5, scroll: 40, sections: ['Best sellers'], sections_all: ['Best sellers', 'New arrivals'], clicks: 1 } }),
    pe('page_view', { product: 'rice-toner', nav: 'spa' }),
    pe('click', { path: P, comp: 'Add to cart', region: 'main', x: 0.5, y: 0.3, fold: 1, dead: 0, small: 0 }),
    pe('click', { path: P, comp: 'image', region: 'main', x: 0.4, y: 0.1, fold: 1, dead: 1, small: 0 }),
    pe('click', { path: P, comp: 'span', region: 'main', x: 0.2, y: 0.6, fold: 0, dead: 1, small: 0 }),
    pe('click', { path: P, comp: 'span', region: 'main', x: 0.2, y: 0.6, fold: 0, dead: 1, small: 0 }),
    pe('click', { path: P, comp: '+', region: 'main', x: 0.9, y: 0.35, fold: 1, dead: 0, small: 1 }),
    pe('rage_click', { path: P, comp: 'span', region: 'main' }),
    pe('form_invalid', { path: P, field: 'input:tel:phone', why: 'pattern' }),
    pe('layout_issue', { kind: 'wider_than_screen', by: 24, el: 'div.promo', path: P }),
    pe('perf', { path: P, tpl: 'product', lcp: 5200, cls: 0.31, inp: 260, fcp: 2100, ttfb: 900, load: 6000, slow: [{ u: '/_next/image/big.jpg', ms: 3100, k: 'img' }, 'junk'] }),
    pe('page_engagement', { path: P, active_s: 150, scroll: 80, sections: ['Description'], sections_all: ['Description', 'How to use', 'Reviews'], clicks: 5 }),
    ev('page_view', V, S, { tpl: 'collection', path: '/collections/all', m: { nav: 'back_forward', category: 'all', filters: { sort: 'price-asc', min: '500', max: '1500', page: null } } }),
    ev('list_results', V, S, { tpl: 'collection', path: '/collections/all', m: { category: 'all', filters: { sort: 'price-asc', min: '500', max: '1500' }, results: 0 } }),
    ev('page_view', V, S, { tpl: 'product', path: P, m: { product: 'rice-toner', nav: 'back_forward' } }),
    ev('page_view', V, S, { tpl: 'product', path: P, m: { product: 'rice-toner', nav: 'reload' } }),
  ]);
  await sleep(100);
  const j = await get('/api/ghi/journeys?range=today');
  assert.ok(j.topPaths.length && j.latest.some((x) => x.s === S.slice(0, 8)));
  assert.equal(j.loops.sessions, 1); // product page opened 3 times
  const one = await get(`/api/ghi/journeys?range=today&s=${S}`);
  assert.ok(one.timeline.some((e) => e.k === 'rage') && one.timeline.some((e) => e.k === 'form'));
  const cf = await get('/api/ghi/confusion?range=today');
  assert.ok(cf.score > 0); assert.ok(cf.signals.find((x) => x.key === 'rage').sessions >= 1); assert.equal(cf.pages[0].path, P);
  const fr = await get('/api/ghi/friction?range=today');
  const pg = fr.pages.find((x) => x.path === P);
  assert.ok(pg.friction > 15 && pg.rage === 1 && pg.form === 1 && pg.layout === 1 && pg.lcpP75 === 5200);
  const hm = await get(`/api/ghi/heatmaps?range=today&path=${encodeURIComponent(P)}`);
  assert.equal(hm.totals.clicks, 5); assert.equal(hm.totals.dead, 3); assert.equal(hm.dots.length, 5);
  assert.ok(hm.sections.find((x) => x.name === 'Description').seenRate === 100 && hm.sections.find((x) => x.name === 'Reviews').seenRate === 0);
  const nv = await get('/api/ghi/navigation?range=today');
  assert.ok(nv.findability != null && nv.avgPagesToProduct >= 1 && nv.regions.length > 0);
  const fl = await get('/api/ghi/filters?range=today');
  assert.equal(fl.zeroCount, 1); assert.ok(fl.sorts.find((x) => x.name === 'price-asc')); assert.ok(fl.priceBands[0].name.includes('500'));
  const ft = await get('/api/ghi/features?range=today');
  assert.ok(ft.features.find((x) => x.feature === 'Add to cart') && ft.features.find((x) => x.feature === 'Quantity') && ft.features.find((x) => x.feature === 'Product image / zoom'));
  const mb = await get('/api/ghi/mobile?range=today');
  assert.ok(mb.smallTargets.length === 1 && mb.layoutIssues[0].path === P);
  const pf = await get('/api/ghi/performance?range=today');
  assert.equal(pf.overall.lcp, 5200); assert.equal(pf.overall.lcpRating, 'poor'); assert.equal(pf.slowFiles[0].file, '/_next/image/big.jpg');
  // the realtime feed shows problems but not every click
  const rt = await get('/api/ghi/realtime');
  assert.ok(rt.feed.some((f) => f.what === 'Rage clicks') && !rt.feed.some((f) => f.what === 'click'));
});
