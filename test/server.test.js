'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ght-'));
Object.assign(process.env, { BAN_FILE: path.join(dir, 'nginx', 'bans.conf'), BAN_RELOAD: '0', DATA_DIR: dir, ADMIN_USER: 'admin', ADMIN_PASSWORD: 'test-pass-123', SESSION_SECRET: 'x'.repeat(40), COOKIE_SECURE: '0', PORT: '0' });
const http = require('node:http');
const backendCalls = [];
const mockBackend = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
    const b = JSON.parse(body || '{}'); backendCalls.push(b);
    const price = { 36: 1700, 294: 899 };
    const lineItems = (b.items || []).filter((i) => price[i.productId]).map((i) => ({ productId: i.productId, variantId: null, title: i.productId === 36 ? 'VITAMIN C SERUM' : 'ROSE TONER', quantity: i.quantity, unitPrice: price[i.productId], originalSubtotal: price[i.productId] * i.quantity, discountAmount: i.productId === 36 ? 170 * i.quantity : 0, finalSubtotal: price[i.productId] * i.quantity - (i.productId === 36 ? 170 * i.quantity : 0) }));
    const sub = lineItems.reduce((x, l) => x + l.originalSubtotal, 0); const fin = lineItems.reduce((x, l) => x + l.finalSubtotal, 0);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ valid: true, appliedDiscounts: [{ title: '1212' }], lineItems, originalSubtotal: sub, totalDiscount: sub - fin, finalSubtotal: fin, finalShippingFee: b.shippingFee, finalTotal: fin + b.shippingFee }));
  });
});
const MOCK_PORT = 47000 + Math.floor(Math.random() * 2000);
mockBackend.listen(MOCK_PORT, '127.0.0.1');
process.env.BACKEND_API = `http://127.0.0.1:${MOCK_PORT}`;
const { server } = require('../server.js');
let base;
const ORIGIN = 'https://garnishhunt.com';
const send = (body, origin = ORIGIN) => fetch(`${base}/c`, { method: 'POST', headers: { 'Content-Type': 'text/plain', Origin: origin, 'User-Agent': 'Mozilla/5.0 (iPhone)' }, body: JSON.stringify(body) });
let cookie = '';
const get = (p) => fetch(base + p, { headers: { Cookie: cookie } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); mockBackend.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('only garnishhunt.com may send events; bots are ignored', async () => {
  assert.equal((await send({ e: 'PageView', v: 'a', s: 's' }, 'https://evil.com')).status, 403);
  const pre = await fetch(`${base}/c`, { method: 'OPTIONS', headers: { Origin: ORIGIN } });
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN);
});

test('dashboard needs the password', async () => {
  assert.match(await (await get('/')).text(), /Sign in/);
  assert.equal((await get('/api/summary')).status, 401);
  assert.equal((await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ user: 'admin', password: 'nope' }) })).status, 401);
  const r = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ user: 'admin', password: 'test-pass-123' }) });
  assert.equal(r.status, 200);
  cookie = r.headers.get('set-cookie').split(';')[0];
  assert.match(await (await get('/')).text(), /Event log/);
});

test('events flow into overview, funnel, products, sources, searches, carts, live and the log', async () => {
  const fb = { utm_source: 'facebook', utm_campaign: 'Winter Sale', utm_content: 'Serum video', fbclid: 'x1' };
  const u = { id: '77', name: 'Rina', phone: '01711000000' };
  assert.equal((await send([
    { e: 'PageView', v: 'v1', s: 's1', p: '/', src: fb },
    { e: 'Search', v: 'v1', s: 's1', p: '/', u, params: { search_string: 'Vitamin C' } },
    { e: 'ViewContent', v: 'v1', s: 's1', p: '/products/serum', params: { content_ids: ['36'], content_name: 'Vitamin C Serum', value: 1700 } },
    { e: 'AddToCart', v: 'v1', s: 's1', p: '/products/serum', u, params: { content_ids: ['36'], content_name: 'Vitamin C Serum', value: 1700, contents: [{ id: '36', quantity: 1, item_price: 1700 }] } },
    { e: 'CartSnapshot', v: 'v1', s: 's1', u, items: [{ id: '36', name: 'Vitamin C Serum', qty: 1, price: 1700, image: 'https://img.example.com/s.jpg' }] },
    { e: 'InitiateCheckout', v: 'v1', s: 's1', p: '/cart', u, params: { content_ids: ['36'], value: 1700 } },
    { e: 'Purchase', v: 'v1', s: 's1', p: '/checkout', u, params: { order_id: '901', value: 1760, contents: [{ id: '36', quantity: 1, item_price: 1700 }] } },
    { e: 'CartSnapshot', v: 'v1', s: 's1', u, items: [] },
    { e: 'PageView', v: 'v2', s: 's2', p: '/', r: 'www.google.com' },
    { e: 'Search', v: 'v2', s: 's2', p: '/', params: { search_string: 'Sunscreen' } },
    { e: 'Search', v: 'v2', s: 's2', p: '/', params: { search_string: 'sunscreen ' } },
    { e: 'CartSnapshot', v: 'v3', s: 's3', u: { id: '88', name: 'Tania', phone: '01811000000' }, items: [{ id: '294', name: 'Rose Toner', qty: 2, price: 899 }] },
  ])).status, 204);
  assert.equal((await fetch(`${base}/c`, { method: 'POST', headers: { Origin: ORIGIN, 'User-Agent': 'Googlebot' }, body: JSON.stringify({ e: 'PageView', v: 'bot', s: 'bot' }) })).status, 204);
  await sleep(300);

  const s = await (await get('/api/summary?range=today')).json();
  assert.equal(s.totals.visitors, 2, 'bot not counted');
  assert.equal(s.totals.orders, 1); assert.equal(s.totals.revenue, 1760); assert.equal(s.totals.conversion, 50);
  assert.deepEqual(s.funnel.map((f) => f.sessions), [1, 1, 1, 1]);
  assert.equal(s.devices.mobile, 2);

  const p = await (await get('/api/products?range=today')).json();
  assert.equal(p[0].name, 'Vitamin C Serum'); assert.equal(p[0].revenue, 1700); assert.equal(p[0].views, 1);

  const src = await (await get('/api/sources?range=today')).json();
  assert.equal(src.sources.find((x) => x.name === 'facebook').orders, 1);
  assert.ok(src.sources.find((x) => x.name === 'google'));
  assert.equal(src.campaigns[0].name, 'Winter Sale · Serum video'); assert.equal(src.campaigns[0].revenue, 1760);

  const q = await (await get('/api/searches?range=today')).json();
  assert.equal(q.top[0].q, 'sunscreen'); assert.equal(q.top[0].n, 2); assert.equal(q.top[0].guests, 1);
  const rs = q.recent.find((x) => x.q === 'Vitamin C');
  assert.equal(rs.u.name, 'Rina'); assert.equal(rs.u.phone, '01711000000'); assert.equal(rs.then, 'ordered', 'she searched, then ordered');
  assert.equal(q.recent.find((x) => x.q.trim() === 'sunscreen').u, null);

  const c = await (await get('/api/carts')).json();
  assert.equal(c.length, 2);
  assert.equal(c.find((x) => x.u.name === 'Rina').status, 'ordered');
  assert.equal(c.find((x) => x.u.name === 'Tania').status, 'active'); assert.equal(c.find((x) => x.u.name === 'Tania').value, 1798);
  // carts saved without a source get it from the visit log (Rina came from the Winter Sale ad); no visits = unknown
  assert.equal(c.find((x) => x.u.name === 'Rina').source.label, 'Facebook / Instagram ad');
  assert.equal(c.find((x) => x.u.name === 'Tania').source, null);

  // guest cart (not signed in): shown with IP, device and source; the first source stays
  await send({ e: 'CartSnapshot', v: 'g1', s: 'gs1', src: { utm_source: 'facebook', utm_medium: 'paid', utm_campaign: 'Winter Sale', landing: '/' }, items: [{ id: '294', name: 'Rose Toner', qty: 1, price: 899 }] });
  await send({ e: 'CartSnapshot', v: 'g1', s: 'gs2', src: { landing: '/cart' }, items: [{ id: '294', name: 'Rose Toner', qty: 2, price: 899 }] });
  await sleep(100);
  const g = (await (await get('/api/carts')).json()).find((x) => x.v === 'g1');
  assert.equal(g.u, undefined); assert.equal(g.value, 1798); assert.equal(g.ip, '127.0.0.1'); assert.equal(g.d, 'mobile');
  assert.equal(g.source.label, 'Facebook / Instagram ad'); assert.equal(g.source.detail, 'Winter Sale');
  // guest allowed cookies: name / phone remembered on the phone show with the cart (kept when a later snapshot has none)
  await send({ e: 'CartSnapshot', v: 'g2', s: 'gx1', g: { name: 'Shila', phone: '017 1234-5678' }, items: [{ id: '294', name: 'Rose Toner', qty: 1, price: 899 }] });
  await send({ e: 'CartSnapshot', v: 'g2', s: 'gx2', items: [{ id: '294', name: 'Rose Toner', qty: 2, price: 899 }] });
  await sleep(100);
  const g2 = (await (await get('/api/carts')).json()).find((x) => x.v === 'g2');
  assert.deepEqual(g2.g, { name: 'Shila', phone: '01712345678' }); assert.equal(g2.ip, '127.0.0.1');
  // the guest signs in: the guest cart becomes hers (same source and IP), not left behind as a guest cart
  await send({ e: 'CartSnapshot', v: 'g1', s: 'gs3', u: { id: '99', name: 'Mim', phone: '01911000000' }, items: [{ id: '294', name: 'Rose Toner', qty: 2, price: 899 }] });
  await sleep(100);
  const after = await (await get('/api/carts')).json();
  assert.ok(!after.some((x) => x.key === 'g1')); assert.equal(after.find((x) => x.key === '99').source.label, 'Facebook / Instagram ad');

  const l = await (await get('/api/live')).json();
  assert.equal(l.active.length, 2);

  const ev = await (await get('/api/events?e=Purchase')).json();
  assert.equal(ev.total, 1); assert.equal(ev.rows[0].params.order_id, '901'); assert.equal(ev.rows[0].u.phone, '01711000000');
});

test('Visitors: signed-in and guest visitors with their IPs; ban / unban writes the nginx deny file', async () => {
  await fetch(`${base}/c`, { method: 'POST', headers: { Origin: ORIGIN, 'User-Agent': 'Mozilla/5.0 (Android) Mobile', 'X-Forwarded-For': '203.0.113.9' }, body: JSON.stringify({ e: 'PageView', v: 'g9', s: 'gs9', p: '/sale' }) });
  await sleep(200);
  let v = await (await get('/api/visitors?range=today')).json();
  assert.ok(v.total >= 3); assert.ok(v.signedIn >= 1); assert.ok(v.guests >= 1);
  const guest = v.rows.find((x) => x.v === 'g9');
  assert.equal(guest.u, null); assert.equal(guest.ips[0].ip, '203.0.113.9'); assert.equal(guest.page, '/sale');
  assert.equal(v.rows.find((x) => x.v === 'v1').u.name, 'Rina');
  assert.equal((await (await get('/api/visitors?range=today&q=203.0.113')).json()).total, 1, 'search by IP');

  const ban = (body, h = { 'X-GH': '1' }) => fetch(`${base}/api/bans`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) });
  assert.equal((await ban({ ip: '203.0.113.9' }, {})).status, 403, 'only from the dashboard');
  assert.equal((await ban({ ip: 'not-an-ip' })).status, 400);
  assert.equal((await ban({ ip: '10.0.0.0/4' })).status, 400, 'no huge ranges');
  assert.equal((await ban({ ip: v.you })).status, 409, 'warns before banning yourself');
  assert.equal((await ban({ ip: '203.0.113.9', note: 'fake orders', who: 'Guest' })).status, 200);
  assert.equal((await ban({ ip: '2001:db8::/48' })).status, 200, 'IPv6 range');
  const file = fs.readFileSync(path.join(dir, 'nginx', 'bans.conf'), 'utf8');
  assert.match(file, /deny 203\.0\.113\.9;/); assert.match(file, /deny 2001:db8::\/48;/);
  v = await (await get('/api/visitors?range=today')).json();
  assert.equal(v.rows.find((x) => x.v === 'g9').banned, true); assert.equal(v.bans.length, 2); assert.equal(v.bans[0].note, 'fake orders');
  assert.equal((await ban({ ip: '203.0.113.9', action: 'unban' })).status, 200);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'nginx', 'bans.conf'), 'utf8'), /203\.0\.113\.9/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'bans.json'), 'utf8')).length, 1, 'saved');
  assert.equal((await fetch(`${base}/api/bans`, { method: 'POST', headers: { 'X-GH': '1' }, body: '{}' })).status, 401, 'needs login');
});

test('Guest orders: checked against the shop prices, stored, shown and updated in the dashboard', async () => {
  const order = (body, ip = '198.51.100.7') => fetch(`${base}/order`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'text/plain', 'X-Forwarded-For': ip }, body: JSON.stringify(body) });
  const good = { fullName: 'Nusrat Jahan', phone: '+8801712345678', district: 'Dhaka', thanaUpazila: 'Mirpur', areaRoadVillage: 'Road 5, House 10', landmark: '', shippingArea: 'dhaka_city', paymentMethod: 'cod',
    items: [{ productId: 36, quantity: 2, price: 1, name: 'cheap!' }, { productId: 294, quantity: 1, price: 1 }], v: 'gv1', s: 'gs1' };
  assert.equal((await fetch(`${base}/order`, { method: 'POST', headers: { Origin: 'https://evil.com' }, body: JSON.stringify(good) })).status, 403);
  let r = await order({ ...good, phone: '' }); assert.equal(r.status, 400); assert.match((await r.json()).error, /phone/);
  r = await order({ ...good, areaRoadVillage: '' }); assert.equal(r.status, 400);
  r = await order({ ...good, paymentMethod: 'bkash' }); assert.equal(r.status, 400, 'bKash needs sender + TrxID');
  r = await order({ ...good, items: [{ productId: 999, quantity: 1 }] }); assert.equal(r.status, 409, 'unknown product');

  r = await order(good); assert.equal(r.status, 200);
  const d = await r.json(); assert.equal(d.id, 'G-1001');
  assert.equal(d.total, 1700 * 2 - 340 + 899 + 80, 'total from the shop prices, not the browser');
  assert.equal(backendCalls.at(-1).shippingFee, 80); assert.equal(backendCalls.at(-1).phone, '01712345678');

  const png = 'data:image/png;base64,' + Buffer.from('fakepng').toString('base64');
  r = await order({ ...good, paymentMethod: 'bkash', senderNumber: '01812345678', transactionId: 'ABC123XYZ', confirmationChecked: true, screenshot: png, items: [{ productId: 294, quantity: 1 }] });
  assert.equal((await r.json()).id, 'G-1002');

  let o = await (await get('/api/orders?status=new')).json();
  assert.equal(o.counts.new, 2); assert.equal(o.orders[0].no, 'G-1002');
  const g1 = o.orders.find((x) => x.no === 'G-1001');
  assert.equal(g1.customer.phone, '01712345678'); assert.equal(g1.items[0].name, 'VITAMIN C SERUM'); assert.equal(g1.items[0].unitPrice, 1700); assert.equal(g1.ip, '198.51.100.7');
  const f = await get('/api/orders/G-1002/file'); assert.equal(f.status, 200); assert.equal(f.headers.get('content-type'), 'image/png'); assert.equal(await f.text(), 'fakepng');
  assert.equal((await fetch(`${base}/api/orders/G-1002/file`)).status, 401, 'screenshot needs login');

  const upd = (no, body, h = { 'X-GH': '1' }) => fetch(`${base}/api/orders/${no}`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) });
  assert.equal((await upd('G-1001', { status: 'confirmed' }, {})).status, 403);
  assert.equal((await upd('G-1001', { status: 'confirmed', note: 'called, ok' })).status, 200);
  o = await (await get('/api/orders?status=confirmed')).json();
  assert.equal(o.orders[0].note, 'called, ok'); assert.equal(o.counts.new, 1); assert.equal(o.orders[0].history.length, 2);

  // a banned IP cannot order
  await fetch(`${base}/api/bans`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-GH': '1' }, body: JSON.stringify({ ip: '192.0.2.50' }) });
  assert.equal((await order(good, '192.0.2.50')).status, 403);
  // any phone number is taken: Bangla digits, spaces, longer numbers (a Bangladeshi mobile is tidied)
  for (const [typed, saved] of [['০১৭১২-৩৪৫৬৭৮', '01712345678'], ['880 1712 345678', '01712345678'], ['017123456789', '017123456789'], ['+44 7700 900123', '+44 7700 900123'], ['১২৩৪৫', '12345']]) {
    const rr = await order({ ...good, phone: typed, v: `gp${typed}` }, `198.51.100.${10 + typed.length}`); assert.equal(rr.status, 200, typed);
    assert.equal(backendCalls.at(-1).phone, saved, typed);
  }
});

test('Alerts: reused TrxID, spam from one IP, copy/phishing site, password guessing, hacking search; seen/dismiss', async () => {
  const order = (body, ip) => fetch(`${base}/order`, { method: 'POST', headers: { Origin: ORIGIN, 'X-Forwarded-For': ip }, body: JSON.stringify(body) });
  const base1 = { fullName: 'Spam One', district: 'Dhaka', thanaUpazila: 'Uttara', areaRoadVillage: 'Sector 7', shippingArea: 'dhaka_city', items: [{ productId: 294, quantity: 1 }] };
  const bk = { paymentMethod: 'bkash', senderNumber: '01900000000', transactionId: 'TRX999AAA', confirmationChecked: true };
  assert.equal((await order({ ...base1, ...bk, phone: '01911111111' }, '203.0.113.77')).status, 200);
  assert.equal((await order({ ...base1, ...bk, fullName: 'Spam Two', phone: '01922222222' }, '203.0.113.77')).status, 200);
  assert.equal((await order({ ...base1, paymentMethod: 'cod', fullName: 'Spam Three', phone: '01933333333' }, '203.0.113.77')).status, 200);
  // a cloned site posting to the tracker
  assert.equal((await fetch(`${base}/c`, { method: 'POST', headers: { Origin: 'https://garnishhunt-offer.shop', 'X-Forwarded-For': '198.18.0.5' }, body: '{"e":"PageView"}' })).status, 403);
  // password guessing
  for (let i = 0; i < 5; i++) await fetch(`${base}/login`, { method: 'POST', headers: { 'X-Forwarded-For': '198.18.0.9' }, body: new URLSearchParams({ user: 'admin', password: `guess${i}` }) });
  // hacking attempt in search
  await send({ e: 'Search', v: 'hx', s: 'hs', p: '/', params: { search_string: "' OR 1=1 --" } });
  await sleep(300);

  let a = await (await get('/api/alerts')).json();
  const rule = (r) => a.alerts.find((x) => x.rule === r);
  assert.ok(rule('txid_reused'), 'reused TrxID'); assert.equal(rule('txid_reused').severity, 'high'); assert.match(rule('txid_reused').detail, /TRX999AAA/);
  assert.ok(rule('orders_per_ip')); assert.equal(rule('orders_per_ip').ip, '203.0.113.77');
  assert.ok(rule('phones_per_ip'), '3 phones from one IP');
  assert.ok(a.alerts.some((x) => x.rule === 'unknown_site' && /garnishhunt-offer\.shop/.test(x.title)));
  assert.equal(rule('login_fail').ip, '198.18.0.9');
  assert.ok(rule('probe_search'));
  assert.equal(a.counts.new, a.alerts.length);

  // same thing again is counted on the existing alert, not added twice
  await fetch(`${base}/c`, { method: 'POST', headers: { Origin: 'https://garnishhunt-offer.shop' }, body: '{}' });
  a = await (await get('/api/alerts')).json();
  const clone = a.alerts.filter((x) => x.rule === 'unknown_site' && /offer\.shop/.test(x.title));
  assert.equal(clone.length, 1); assert.equal(clone[0].count, 2);

  const set = (id, status, h = { 'X-GH': '1' }) => fetch(`${base}/api/alerts/${id}`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', ...h }, body: JSON.stringify({ status }) });
  assert.equal((await set(rule('probe_search').id, 'dismissed', {})).status, 403);
  assert.equal((await set(rule('probe_search').id, 'dismissed')).status, 200);
  assert.equal((await set('all-new', 'seen')).status, 200);
  a = await (await get('/api/alerts?status=all')).json();
  assert.equal(a.counts.new, 0); assert.equal(a.counts.dismissed, 1);
  assert.equal((await fetch(`${base}/api/alerts`)).status, 401, 'needs login');
});

test('Sign-ups: from an ad, from Facebook without UTM, direct — with the customer and whether they ordered', async () => {
  const ad = { utm_source: 'facebook', utm_medium: 'paid', utm_campaign: 'Winter Sale', utm_content: 'Serum video', fbclid: 'z', landing: '/products/serum' };
  await send([
    { e: 'CompleteRegistration', v: 'su1', s: 'ss1', p: '/products/serum', src: ad, params: { status: true } },
    { e: 'PageView', v: 'su1', s: 'ss1', p: '/cart', src: ad, u: { id: '501', name: 'Lamia', phone: '01755500000' } },
    { e: 'Purchase', v: 'su1', s: 'ss1', p: '/checkout', src: ad, u: { id: '501', name: 'Lamia', phone: '01755500000' }, params: { order_id: '777', value: 2000 } },
    { e: 'CompleteRegistration', v: 'su2', s: 'ss2', p: '/', src: { fbclid: 'q', ref: 'l.facebook.com', landing: '/' }, params: {} },
    { e: 'CompleteRegistration', v: 'su3', s: 'ss3', p: '/', params: {} },
    { e: 'CompleteRegistration', v: 'su3', s: 'ss3', p: '/', params: {} },
  ]);
  await sleep(300);
  const d = await (await get('/api/signups?range=today')).json();
  assert.equal(d.totals.total, 3, 'same visitor twice counts once');
  assert.equal(d.totals.ad, 1); assert.equal(d.totals.social, 1); assert.equal(d.totals.direct, 1); assert.equal(d.totals.ordered, 1);
  const l = d.list.find((x) => x.channel === 'ad');
  assert.equal(l.source, 'Facebook / Instagram ad'); assert.equal(l.detail, 'Winter Sale · Serum video');
  assert.equal(l.name, 'Lamia'); assert.equal(l.phone, '01755500000'); assert.equal(l.orders, 1); assert.equal(l.revenue, 2000); assert.equal(l.landing, '/products/serum');
  assert.equal(d.bySource.find((x) => x.source === 'Direct').n, 1);
});

test('Incomplete orders: "Place order" pressed with an empty box → shown under Guest orders → Incomplete; ordering later marks them ordered', async () => {
  const draft = (body, ip = '198.51.100.40', origin = ORIGIN) => fetch(`${base}/draft`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'text/plain', 'X-Forwarded-For': ip }, body: JSON.stringify(body) });
  const items = [{ productId: 36, name: 'VITAMIN C SERUM', quantity: 1, price: 1700, image: 'https://cdn.x/a.jpg' }];
  assert.equal((await draft({ d: 'draft-aaaa1111', tried: true, phone: '017' }, undefined, 'https://evil.com')).status, 403);
  assert.equal((await draft({ d: 'bad id!', tried: true })).status, 400);
  await draft({ d: 'draft-typing00', fullName: 'Only typing', items }); // not pressed → not stored
  // guest pressed Place order: bKash, no address, no TrxID, no screenshot
  assert.equal((await draft({ d: 'draft-aaaa1111', tried: true, fullName: 'Rima', phone: '+8801911111111', paymentMethod: 'bkash', senderNumber: '01911111111', shippingArea: 'outside_dhaka', items, total: 1850, v: 'vx' })).status, 204);
  await draft({ d: 'draft-aaaa1111', tried: true, fullName: 'Rima', phone: '+8801911111111', paymentMethod: 'bkash', senderNumber: '01911111111', shippingArea: 'outside_dhaka', items, total: 1850 });
  // signed-in customer: everything but the TrxID, then fixes it and orders
  await draft({ d: 'draft-bbbb2222', tried: true, fullName: 'Karim', phone: '01822222222', address: 'Road 1, Mirpur, Dhaka', paymentMethod: 'nagad', senderNumber: '01822222222', screenshot: true, confirmSent: true, items, u: { id: '7', name: 'Karim', phone: '01822222222' } });
  await draft({ d: 'draft-bbbb2222', done: true, orderId: '5512' });
  await draft({ d: 'draft-bbbb2222', tried: true, fullName: 'late update' }); // ignored after ordering
  // guest: empty phone, then places the order
  await draft({ d: 'draft-cccc3333', tried: true, fullName: 'Nila', items });
  const r = await fetch(`${base}/order`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'text/plain', 'X-Forwarded-For': '198.51.100.41' }, body: JSON.stringify({ d: 'draft-cccc3333', fullName: 'Nila', phone: '01733333333', district: 'Dhaka', thanaUpazila: 'Mirpur', areaRoadVillage: 'Road 2', shippingArea: 'dhaka_city', paymentMethod: 'cod', items: [{ productId: 36, quantity: 1 }] }) });
  const no = (await r.json()).id;

  assert.equal((await fetch(`${base}/api/incomplete`)).status, 401, 'needs login');
  let d = await (await get('/api/incomplete?status=new')).json();
  assert.equal(d.drafts.length, 1); assert.equal(d.counts.ordered, 2);
  const x = d.drafts[0];
  assert.equal(x.f.name, 'Rima'); assert.equal(x.f.phone, '01911111111'); assert.equal(x.ip, '198.51.100.40'); assert.equal(x.tries, 2);
  assert.deepEqual(x.missing, ['Address', 'Transaction ID', 'Screenshot', '"I have sent" tick']);
  assert.equal(x.items[0].name, 'VITAMIN C SERUM'); assert.equal(x.total, 1850);
  d = await (await get('/api/incomplete?status=ordered')).json();
  assert.equal(d.drafts.find((y) => y.id === 'draft-cccc3333').order, no);
  const k = d.drafts.find((y) => y.id === 'draft-bbbb2222'); assert.equal(k.order, '5512'); assert.equal(k.f.name, 'Karim'); assert.equal(k.u.id, '7');

  const post = (id, body, h = { 'X-GH': '1' }) => fetch(`${base}/api/incomplete/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, ...h }, body: JSON.stringify(body) });
  assert.equal((await post('draft-aaaa1111', { status: 'called' }, {})).status, 403, 'only the dashboard');
  assert.equal((await post('draft-aaaa1111', { status: 'called', note: 'will order tomorrow' })).status, 200);
  d = await (await get('/api/incomplete?status=called')).json();
  assert.equal(d.drafts[0].note, 'will order tomorrow');
});
