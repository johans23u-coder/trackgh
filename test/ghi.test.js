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

  // save a synonym group → searches are grouped
  const save = await fetch(`${base}/api/ghi/synonyms`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-GH': '1' }, body: JSON.stringify({ synonyms: [{ name: 'Sunscreen', terms: ['sunblock', 'সানস্ক্রিন', 'sunscren'] }] }) });
  assert.equal(save.status, 200);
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
