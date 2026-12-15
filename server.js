// Garnish Hunt tracking — collects events from garnishhunt.com and shows them on a password-protected dashboard.
// No packages needed: plain Node.js (18+). Data is kept as one file per day in ./data (newline-delimited JSON).
//
//   POST /c            ← events from the website (navigator.sendBeacon / fetch keepalive)
//   GET  /              dashboard (login required)
//   GET  /api/...       dashboard data (login required)
//
// Settings come from environment variables or a .env file next to this one — see .env.example.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { execFile } = require('node:child_process');
const { createOrders } = require('./orders.js');
const { createDrafts } = require('./drafts.js');
const { createAlerts } = require('./alerts.js');
const { createGhi } = require('./ghi.js');

// ---------- settings ----------
function loadEnv(file) {
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  } catch { /* no .env file — fine */ }
}
loadEnv(path.join(__dirname, '.env'));
const CFG = {
  port: Number(process.env.PORT || 4500),
  host: process.env.HOST || '127.0.0.1',
  user: process.env.ADMIN_USER || 'admin',
  pass: process.env.ADMIN_PASSWORD || '',
  secret: process.env.SESSION_SECRET || '',
  origins: (process.env.ALLOWED_ORIGINS || 'https://garnishhunt.com,https://www.garnishhunt.com').split(',').map((s) => s.trim()).filter(Boolean),
  dataDir: path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data')),
  keepDays: Number(process.env.KEEP_DAYS || 180),
  tz: process.env.TZ_OFFSET_MIN !== undefined ? Number(process.env.TZ_OFFSET_MIN) : 360, // Asia/Dhaka = UTC+6
  secureCookie: process.env.COOKIE_SECURE !== '0',
  // IP bans: written as nginx `deny` lines into this file, which the garnishhunt.com nginx site includes
  banFile: process.env.BAN_FILE || '/etc/nginx/snippets/garnishhunt-bans.conf',
  banReload: process.env.BAN_RELOAD !== '0', // run `nginx -t` + `nginx -s reload` after a change
  backend: (process.env.BACKEND_API || 'https://gurnishhunt-chf5cmh7cbdfa9cn.centralindia-01.azurewebsites.net/api').replace(/\/$/, ''),
};
if (!CFG.secret) CFG.secret = crypto.createHash('sha256').update(`${CFG.pass}|gh-tracking`).digest('hex');
fs.mkdirSync(CFG.dataDir, { recursive: true });

// ---------- helpers ----------
const now = () => Date.now();
const dayKey = (t) => new Date(t + CFG.tz * 60000).toISOString().slice(0, 10); // local (Dhaka) date
const dayFile = (key) => path.join(CFG.dataDir, `events-${key}.ndjson`);
const CARTS = path.join(CFG.dataDir, 'carts.json');
const BANS = path.join(CFG.dataDir, 'bans.json');
const guestOrders = createOrders({ dataDir: CFG.dataDir, backend: CFG.backend });
const alerts = createAlerts({ dataDir: CFG.dataDir });
const drafts = createDrafts({ dataDir: CFG.dataDir });
let ghi = null; // Garnish Hunt Intelligence (created below, once the report helpers exist)
const clip = (v, n = 200) => (v == null ? undefined : String(v).slice(0, n));
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : undefined);
function send(res, status, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, { 'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}
function readBody(req, limit = 32 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim().replace(/^::ffff:/, '');

// simple per-IP limiter
const buckets = new Map();
function allow(key, perMin) {
  const t = now(); const b = buckets.get(key) || { n: 0, t };
  if (t - b.t > 60000) { b.n = 0; b.t = t; }
  b.n++; buckets.set(key, b);
  if (buckets.size > 20000) for (const [k, v] of buckets) if (t - v.t > 60000) buckets.delete(k);
  return b.n <= perMin;
}

// ---------- storage ----------
const cache = new Map(); // day → { size, rows }
function readDay(key) {
  const f = dayFile(key);
  let st; try { st = fs.statSync(f); } catch { return []; }
  const c = cache.get(key);
  if (c && c.size === st.size) return c.rows;
  const rows = [];
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) { if (line) try { rows.push(JSON.parse(line)); } catch { /* skip */ } }
  cache.set(key, { size: st.size, rows });
  return rows;
}
function rangeDays(range) {
  const n = range === 'today' ? 1 : range === 'yesterday' ? 2 : range === '30d' ? 30 : range === '90d' ? 90 : 7;
  const keys = [];
  for (let i = 0; i < n; i++) keys.push(dayKey(now() - i * 86400000));
  if (range === 'yesterday') keys.shift();
  return keys.reverse();
}
const rowsFor = (range) => rangeDays(range).flatMap(readDay);

let carts = {};
try { carts = JSON.parse(fs.readFileSync(CARTS, 'utf8')); } catch { carts = {}; }
let cartsDirty = false;
setInterval(() => { if (cartsDirty) { cartsDirty = false; fs.writeFile(CARTS, JSON.stringify(carts), () => {}); } }, 3000).unref();

// ---------- IP bans ----------
let bans = [];
try { bans = JSON.parse(fs.readFileSync(BANS, 'utf8')); } catch { bans = []; }
/** A single IPv4/IPv6 address, or a range like 1.2.3.0/24. Returns the clean form or null. */
function cleanIp(v) {
  const s = String(v || '').trim();
  const [addr, bits, extra] = s.split('/');
  if (extra !== undefined) return null;
  const kind = net.isIP(addr);
  if (!kind) return null;
  if (bits === undefined) return addr.toLowerCase();
  const b = Number(bits);
  if (!/^\d+$/.test(bits) || b < (kind === 4 ? 8 : 16) || b > (kind === 4 ? 32 : 128)) return null; // no huge ranges
  return `${addr.toLowerCase()}/${b}`;
}
function ipBanned(ip) {
  if (!ip) return false;
  const list = new net.BlockList();
  for (const b of bans) {
    const [a, bits] = b.ip.split('/'); const t = net.isIP(a) === 6 ? 'ipv6' : 'ipv4';
    try { if (bits) list.addSubnet(a, Number(bits), t); else list.addAddress(a, t); } catch { /* skip */ }
  }
  try { return list.check(ip, net.isIP(ip) === 6 ? 'ipv6' : 'ipv4'); } catch { return false; }
}
const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { timeout: 15000 }, (err, so, se) => resolve({ ok: !err, out: `${so || ''}${se || ''}`.trim() })));
/** Write the nginx deny file, check nginx accepts it, reload. On any problem the previous file is put back. */
async function applyBans() {
  const body = `# Managed by gh-tracking (Visitors → Ban). Do not edit by hand — changes are overwritten.\n${bans.map((b) => `deny ${b.ip};`).join('\n')}\n`;
  let old = null; try { old = fs.readFileSync(CFG.banFile, 'utf8'); } catch { /* first time */ }
  try {
    fs.mkdirSync(path.dirname(CFG.banFile), { recursive: true });
    fs.writeFileSync(`${CFG.banFile}.tmp`, body); fs.renameSync(`${CFG.banFile}.tmp`, CFG.banFile);
  } catch (e) { return { ok: false, error: `Could not write ${CFG.banFile}: ${e.message}` }; }
  if (!CFG.banReload) return { ok: true };
  const test = await run('nginx', ['-t']);
  if (!test.ok) { if (old !== null) fs.writeFileSync(CFG.banFile, old); return { ok: false, error: `nginx rejected the change, nothing applied: ${test.out.slice(-300)}` }; }
  const reload = await run('nginx', ['-s', 'reload']);
  return reload.ok ? { ok: true } : { ok: false, error: `nginx reload failed: ${reload.out.slice(-300)}` };
}
async function setBans(next) {
  const prev = bans; bans = next;
  const r = await applyBans();
  if (!r.ok) { bans = prev; return r; }
  fs.writeFileSync(BANS, JSON.stringify(bans, null, 1));
  return r;
}

function cleanup() {
  const cut = dayKey(now() - CFG.keepDays * 86400000);
  for (const f of fs.readdirSync(CFG.dataDir)) {
    const m = f.match(/^events-(\d{4}-\d{2}-\d{2})\.ndjson$/);
    if (m && m[1] < cut) fs.unlink(path.join(CFG.dataDir, f), () => {});
  }
}
cleanup(); setInterval(cleanup, 6 * 3600000).unref();

// ---------- collecting ----------
function device(ua = '') {
  if (/iPad|Tablet/i.test(ua)) return 'tablet';
  if (/Mobi|Android|iPhone/i.test(ua)) return 'mobile';
  return 'desktop';
}
const BOT = /bot|crawl|spider|slurp|facebookexternalhit|preview|headless|lighthouse/i;
function cleanParams(p) {
  if (!p || typeof p !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(p).slice(0, 25)) {
    if (k === 'contents' && Array.isArray(v)) out.contents = v.slice(0, 50).map((c) => ({ id: clip(c?.id, 60), quantity: num(c?.quantity), item_price: num(c?.item_price) }));
    else if (k === 'content_ids' && Array.isArray(v)) out.content_ids = v.slice(0, 50).map((x) => clip(x, 60));
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string') out[k] = clip(v, 300);
  }
  return out;
}
function cleanCart(items) {
  return (Array.isArray(items) ? items : []).slice(0, 60).map((i) => ({
    id: clip(i?.id, 60), name: clip(i?.name, 160), qty: num(i?.qty) || 1, price: num(i?.price) || 0,
    shade: clip(i?.shade, 60), size: clip(i?.size, 60), image: /^https?:\/\//.test(i?.image || '') ? clip(i.image, 400) : undefined,
  }));
}
function collect(ev, req) {
  const ua = String(req.headers['user-agent'] || '');
  if (BOT.test(ua)) return;
  const e = clip(ev.e, 60); if (!e || !/^[A-Za-z][\w]*$/.test(e)) return;
  const u = ev.u && typeof ev.u === 'object' ? { id: clip(ev.u.id, 40), name: clip(ev.u.name, 80), phone: clip(ev.u.phone, 20) } : undefined;
  const src = ev.src && typeof ev.src === 'object' ? Object.fromEntries(Object.entries(ev.src).filter(([k]) => /^(utm_(source|medium|campaign|content|term|id)|fbclid|gclid|ref|landing)$/.test(k)).map(([k, v]) => [k, clip(v, 200)])) : undefined;
  const row = {
    t: now(), e, v: clip(ev.v, 40), s: clip(ev.s, 40), u: u && (u.id || u.phone) ? u : undefined,
    p: clip(ev.p, 300), r: clip(ev.r, 200), src: src && Object.keys(src).length ? src : undefined,
    d: device(ua), ip: clip(clientIp(req), 45) || undefined, id: clip(ev.id, 80), params: cleanParams(ev.params),
  };
  if (e === 'CartSnapshot') {
    const key = row.u?.id || row.u?.phone || row.v; if (!key) return;
    const items = cleanCart(ev.items);
    const guest = row.u && row.v && carts[row.v] && !carts[row.v].u ? carts[row.v] : null; // signed in now: their guest cart becomes theirs
    if (guest) delete carts[row.v];
    const prev = carts[key] || guest || {};
    // guests too: keyed by visitor id; keep the IP, device and where the visitor came from (first known source stays)
    const src = prev.src && (prev.src.utm_source || prev.src.ref || prev.src.fbclid || prev.src.gclid) ? prev.src : row.src || prev.src;
    // guest who allowed cookies: name / phone the website remembered on this phone (from their last guest checkout)
    const gIn = !row.u && ev.g && typeof ev.g === 'object' ? { name: clip(ev.g.name, 80), phone: clip(String(ev.g.phone || '').replace(/[^\d+]/g, ''), 20) } : null;
    const g = gIn && (gIn.name || gIn.phone) ? gIn : row.u ? undefined : prev.g;
    if (items.length) carts[key] = { key, u: row.u, v: row.v, items, value: items.reduce((s, i) => s + i.price * i.qty, 0), updated: row.t, purchasedAt: prev.purchasedAt, ip: row.ip || prev.ip, d: row.d || prev.d, src, g };
    else if (carts[key] && !(carts[key].purchasedAt && row.t - carts[key].purchasedAt < 10 * 60000)) carts[key] = { ...carts[key], items: [], value: 0, updated: row.t }; // emptied (kept for 10 min after an order, so it shows as Ordered)
    cartsDirty = true;
    return; // cart snapshots are state, not events
  }
  if (e === 'Purchase') {
    const key = row.u?.id || row.u?.phone || row.v;
    if (key && carts[key]) { carts[key].purchasedAt = row.t; cartsDirty = true; }
  }
  try { alerts.onEvent(row); } catch { /* never block collecting */ }
  try { fs.appendFileSync(dayFile(dayKey(row.t)), `${JSON.stringify(row)}\n`); } catch { /* disk problem — skip this event */ } // in order: a visit's first event must stay first
}

// ---------- login ----------
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', CFG.secret).update(body).digest('base64url')}`;
}
function verify(tok) {
  const [body, mac] = String(tok || '').split('.');
  if (!body || !mac) return null;
  const want = crypto.createHmac('sha256', CFG.secret).update(body).digest('base64url');
  if (mac.length !== want.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(want))) return null;
  try { const p = JSON.parse(Buffer.from(body, 'base64url').toString()); return p.exp > now() ? p : null; } catch { return null; }
}
const cookieOf = (req, name) => (String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${name}=`)) || '').slice(name.length + 1);
const safeEq = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(); const y = crypto.createHash('sha256').update(String(b)).digest(); return crypto.timingSafeEqual(x, y); };
const authed = (req) => verify(cookieOf(req, 'ght'));

// ---------- reports ----------
const uniq = (arr) => new Set(arr.filter(Boolean)).size;
function sourceOf(r) {
  const s = r.src || {};
  if (s.utm_source) return s.utm_source.toLowerCase();
  if (s.fbclid) return 'facebook (ad click)';
  if (s.gclid) return 'google (ad click)';
  const ref = (s.ref || r.r || '').toLowerCase();
  if (!ref) return 'direct';
  if (/facebook|fb\.|instagram|messenger/.test(ref)) return 'facebook / instagram';
  if (/google\./.test(ref)) return 'google';
  if (/youtube/.test(ref)) return 'youtube';
  if (/tiktok/.test(ref)) return 'tiktok';
  return ref.replace(/^www\./, '');
}
/** Big-picture channel of a visit: an ad, Facebook/Instagram (post or ad without UTM), Google search, direct, other site. */
function channelOf(r) {
  const s = r.src || {};
  const src = String(s.utm_source || '').toLowerCase(); const med = String(s.utm_medium || '').toLowerCase();
  if (s.gclid) return { key: 'ad', label: 'Google ad', detail: s.utm_campaign || '' };
  if (/paid|cpc|ppc|ads?$|paid_social|sponsored/.test(med) || (src && s.utm_campaign)) {
    const where = /facebook|fb|instagram|ig|meta/.test(src) ? 'Facebook / Instagram ad' : /google/.test(src) ? 'Google ad' : /tiktok/.test(src) ? 'TikTok ad' : `${src || 'Paid'} ad`;
    return { key: 'ad', label: where, detail: [s.utm_campaign, s.utm_content].filter(Boolean).join(' · ') };
  }
  const ref = String(s.ref || r.r || '').toLowerCase();
  if (s.fbclid || /facebook|fb\.|instagram|messenger/.test(ref) || /facebook|instagram/.test(src)) return { key: 'social', label: 'Facebook / Instagram', detail: s.fbclid ? 'post or ad without UTM link' : '' };
  if (/google\.|bing\.|duckduckgo|yahoo\./.test(ref) || src === 'google') return { key: 'search', label: 'Google search', detail: '' };
  if (!ref && !src) return { key: 'direct', label: 'Direct', detail: 'typed the address, bookmark or app' };
  return { key: 'other', label: ref.replace(/^www\./, '') || src, detail: '' };
}
function signups(range) {
  const rows = rowsFor(range);
  const who = {}; // visitor → latest known customer (they are signed in right after signing up)
  for (const r of rows) if (r.v && r.u && (r.u.name || r.u.phone)) who[r.v] = r.u;
  for (const c of Object.values(carts)) if (c.v && c.u && !who[c.v]) who[c.v] = c.u;
  const bought = {}; for (const r of rows) if (r.e === 'Purchase') { const k = r.v; (bought[k] ||= { n: 0, value: 0 }); bought[k].n++; bought[k].value += r.params.value || 0; }
  const seen = new Set(); const list = [];
  for (const r of rows) {
    if (r.e !== 'CompleteRegistration' || seen.has(r.v || r.t)) continue;
    seen.add(r.v || r.t);
    const ch = channelOf(r); const u = r.u || who[r.v] || null;
    list.push({ t: r.t, name: u?.name || null, phone: u?.phone || null, channel: ch.key, source: ch.label, detail: ch.detail, landing: r.src?.landing || null, device: r.d, ip: r.ip || null, orders: bought[r.v]?.n || 0, revenue: bought[r.v]?.value || 0 });
  }
  const by = {}; for (const x of list) { const k = x.source; (by[k] ||= { source: k, channel: x.channel, n: 0, ordered: 0, revenue: 0 }); by[k].n++; if (x.orders) by[k].ordered++; by[k].revenue += x.revenue; }
  const count = (k) => list.filter((x) => x.channel === k).length;
  return {
    totals: { total: list.length, ad: count('ad'), social: count('social'), search: count('search'), direct: count('direct'), other: count('other'), ordered: list.filter((x) => x.orders).length },
    bySource: Object.values(by).sort((a, b) => b.n - a.n), list: list.reverse(),
  };
}
function productNames(rows) {
  const names = {};
  for (const r of rows) if (r.params?.content_ids?.length === 1 && r.params.content_name) names[r.params.content_ids[0]] = r.params.content_name;
  for (const c of Object.values(carts)) for (const i of c.items || []) if (i.id && i.name) names[i.id] = names[i.id] || i.name;
  return names;
}
function summary(range) {
  const rows = rowsFor(range);
  const by = (e) => rows.filter((r) => r.e === e);
  const purchases = by('Purchase');
  const revenue = purchases.reduce((s, r) => s + (r.params.value || 0), 0);
  const sessions = uniq(rows.map((r) => r.s));
  const days = rangeDays(range).map((k) => {
    const d = readDay(k);
    const p = d.filter((r) => r.e === 'Purchase');
    return { day: k, visitors: uniq(d.map((r) => r.v)), views: d.filter((r) => r.e === 'PageView').length, orders: p.length, revenue: p.reduce((s, r) => s + (r.params.value || 0), 0) };
  });
  const funnelSteps = [['ViewContent', 'Viewed a product'], ['AddToCart', 'Added to cart'], ['InitiateCheckout', 'Proceeded to checkout'], ['Purchase', 'Placed order']];
  const funnel = funnelSteps.map(([e, label]) => ({ e, label, sessions: uniq(by(e).map((r) => r.s)), count: by(e).length }));
  const dev = {}; for (const r of rows.filter((x) => x.e === 'PageView')) dev[r.d] = (dev[r.d] || 0) + 1;
  return {
    range, days,
    totals: { visitors: uniq(rows.map((r) => r.v)), sessions, views: by('PageView').length, orders: purchases.length, revenue, aov: purchases.length ? Math.round(revenue / purchases.length) : 0, conversion: sessions ? Math.round((uniq(purchases.map((r) => r.s)) / sessions) * 1000) / 10 : 0, signups: by('CompleteRegistration').length, chats: by('Contact').length },
    funnel, devices: dev,
  };
}
function live() {
  const t = now(); const rows = [...readDay(dayKey(t - 86400000)), ...readDay(dayKey(t))].filter((r) => t - r.t < 30 * 60000);
  const active = {}; for (const r of rows) if (t - r.t < 5 * 60000) active[r.v] = r;
  return {
    active: Object.values(active).sort((a, b) => b.t - a.t).map((r) => ({ t: r.t, p: r.p, d: r.d, src: sourceOf(r), u: r.u?.name || null, e: r.e })),
    last30: rows.length, recent: rows.slice(-40).reverse().map((r) => ({ t: r.t, e: r.e, p: r.p, d: r.d, u: r.u?.name || null, value: r.params?.value, name: r.params?.content_name, q: r.params?.search_string })),
  };
}
function products(range) {
  const rows = rowsFor(range); const names = productNames(rows); const m = {};
  const get = (id) => (m[id] ||= { id, name: names[id] || `#${id}`, views: 0, adds: 0, checkouts: 0, bought: 0, qty: 0, revenue: 0 });
  for (const r of rows) {
    const ids = r.params?.content_ids || [];
    if (r.e === 'ViewContent') ids.forEach((id) => get(id).views++);
    else if (r.e === 'AddToCart') ids.forEach((id) => get(id).adds++);
    else if (r.e === 'InitiateCheckout') ids.forEach((id) => get(id).checkouts++);
    else if (r.e === 'Purchase') for (const c of r.params.contents || []) { const x = get(c.id); x.bought++; x.qty += c.quantity || 1; x.revenue += (c.item_price || 0) * (c.quantity || 1); }
  }
  return Object.values(m).sort((a, b) => b.revenue - a.revenue || b.adds - a.adds || b.views - a.views).slice(0, 200);
}
function sources(range) {
  const rows = rowsFor(range); const first = {}; // session → first row (landing)
  for (const r of rows) if (r.s && !first[r.s]) first[r.s] = r;
  const m = {}; const camp = {};
  const bump = (o, k) => (o[k] ||= { name: k, sessions: 0, adds: 0, orders: 0, revenue: 0 });
  for (const r of Object.values(first)) { bump(m, sourceOf(r)).sessions++; if (r.src?.utm_campaign) bump(camp, `${r.src.utm_campaign}${r.src.utm_content ? ` · ${r.src.utm_content}` : ''}`).sessions++; }
  for (const r of rows) {
    if (!['AddToCart', 'Purchase'].includes(r.e)) continue;
    const f = first[r.s] || r; const keys = [[m, sourceOf(f)]]; if (f.src?.utm_campaign) keys.push([camp, `${f.src.utm_campaign}${f.src.utm_content ? ` · ${f.src.utm_content}` : ''}`]);
    for (const [o, k] of keys) { const x = bump(o, k); if (r.e === 'AddToCart') x.adds++; else { x.orders++; x.revenue += r.params.value || 0; } }
  }
  const pages = {}; for (const r of rows.filter((x) => x.e === 'PageView')) pages[r.p] = (pages[r.p] || 0) + 1;
  return {
    sources: Object.values(m).sort((a, b) => b.sessions - a.sessions),
    campaigns: Object.values(camp).sort((a, b) => b.revenue - a.revenue || b.sessions - a.sessions),
    pages: Object.entries(pages).sort((a, b) => b[1] - a[1]).slice(0, 50).map(([p, n]) => ({ p, n })),
  };
}
function searches(range) {
  const rows = rowsFor(range);
  const after = {}; // what each visit did after searching
  for (const r of rows) if (r.e === 'AddToCart' || r.e === 'Purchase') (after[r.s] ||= []).push(r);
  const who = (r) => (r.u && (r.u.name || r.u.phone) ? { name: r.u.name || null, phone: r.u.phone || null } : null);
  const m = {}; const recent = [];
  for (const r of rows) {
    if (r.e !== 'Search' || !r.params.search_string) continue;
    const k = r.params.search_string.trim().toLowerCase();
    const x = (m[k] ||= { q: k, n: 0, last: 0, people: {}, guests: new Set() });
    x.n++; x.last = Math.max(x.last, r.t);
    const u = who(r);
    if (u) x.people[u.phone || u.name] = u; else x.guests.add(r.v);
    const next = (after[r.s] || []).filter((a) => a.t >= r.t);
    recent.push({ t: r.t, q: r.params.search_string, u, d: r.d, src: sourceOf(r), then: next.some((a) => a.e === 'Purchase') ? 'ordered' : next.length ? 'added to cart' : null });
  }
  return {
    top: Object.values(m).sort((a, b) => b.n - a.n).slice(0, 200).map((x) => ({ q: x.q, n: x.n, last: x.last, people: Object.values(x.people), guests: x.guests.size })),
    recent: recent.reverse().slice(0, 300),
  };
}
function visitors(range, q) {
  const m = {};
  for (const r of rowsFor(range)) {
    if (!r.v) continue;
    const x = (m[r.v] ||= { v: r.v, u: null, ips: {}, d: r.d, first: r.t, last: r.t, views: 0, events: 0, adds: 0, orders: 0, revenue: 0, src: sourceOf(r), page: r.p });
    x.events++; x.last = Math.max(x.last, r.t); x.first = Math.min(x.first, r.t);
    if (r.t >= x.last) { x.page = r.p; x.d = r.d; }
    if (r.u && (r.u.name || r.u.phone)) x.u = { name: r.u.name || null, phone: r.u.phone || null };
    if (r.ip) x.ips[r.ip] = Math.max(x.ips[r.ip] || 0, r.t);
    if (r.e === 'PageView') x.views++; else if (r.e === 'AddToCart') x.adds++; else if (r.e === 'Purchase') { x.orders++; x.revenue += r.params.value || 0; }
  }
  let list = Object.values(m).map((x) => {
    const ips = Object.entries(x.ips).sort((a, b) => b[1] - a[1]).map(([ip]) => ({ ip, banned: ipBanned(ip) }));
    return { ...x, ips, banned: ips.some((i) => i.banned) };
  });
  const s = String(q || '').trim().toLowerCase();
  if (s) list = list.filter((x) => [x.u?.name, x.u?.phone, ...x.ips.map((i) => i.ip), x.v].some((f) => String(f || '').toLowerCase().includes(s)));
  list.sort((a, b) => b.last - a.last);
  return {
    total: list.length, signedIn: list.filter((x) => x.u).length, guests: list.filter((x) => !x.u).length,
    rows: list.slice(0, 500), bans,
  };
}
// where each visitor came from: their last ad / Facebook / Google / other visit in the last 14 days (else direct) — for carts saved without a source
let vsrcCache = { at: 0, map: new Map() };
function visitorSources() {
  if (now() - vsrcCache.at < 60000) return vsrcCache.map;
  const map = new Map();
  for (let i = 13; i >= 0; i--) {
    for (const r of readDay(dayKey(now() - i * 86400000))) {
      if (!r.v) continue;
      const ext = r.src && (r.src.utm_source || r.src.utm_campaign || r.src.fbclid || r.src.gclid || r.src.ref) || r.r;
      if (ext) map.set(r.v, { src: r.src, r: r.r });
      else if (!map.has(r.v)) map.set(r.v, { src: r.src || {} }); // seen, but only direct so far
    }
  }
  vsrcCache = { at: now(), map };
  return map;
}
function cartList() {
  const t = now();
  const vs = visitorSources();
  return Object.values(carts).filter((c) => c.items?.length).map((c) => ({
    ...c, status: c.purchasedAt && c.purchasedAt >= c.updated ? 'ordered' : t - c.updated > 60 * 60000 ? 'abandoned' : 'active',
    ...(() => { // saved source, else from the visit log, else unknown
      const ext = c.src && (c.src.utm_source || c.src.utm_campaign || c.src.fbclid || c.src.gclid || c.src.ref);
      const from = ext ? { src: c.src } : vs.get(c.v) || (c.src ? { src: c.src } : null);
      return { source: from ? channelOf(from) : null, sourceName: from ? sourceOf(from) : '' };
    })(),
  })).sort((a, b) => b.updated - a.updated);
}
function events(q) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(q.get('day') || '') ? q.get('day') : dayKey(now());
  let rows = readDay(day);
  const e = q.get('e'); if (e) rows = rows.filter((r) => r.e === e);
  const s = (q.get('q') || '').toLowerCase(); if (s) rows = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(s));
  return { day, total: rows.length, rows: rows.slice(-300).reverse() };
}

// ---------- searches that found nothing: kept for good in their own file (not cleaned up with the daily logs) ----------
const NOTFOUND = path.join(CFG.dataDir, 'notfound-searches.ndjson');
const nfRow = (r) => ({ t: r.t, q: String(r.m?.q || '').slice(0, 120), v: r.v, s: r.s, dev: r.dev, src: r.src, ip: r.ip });
const isNotFound = (r) => r && r.n === 'search_results' && r.m && r.m.results === 0 && r.m.q && !r.int;
function onGhiRow(r) { if (isNotFound(r)) fs.appendFileSync(NOTFOUND, `${JSON.stringify(nfRow(r))}\n`); }
if (!fs.existsSync(NOTFOUND)) { // first start: bring in the ones already in the visitor logs
  const old = [];
  for (const f of fs.readdirSync(CFG.dataDir).filter((x) => /^ghi-\d{4}-\d{2}-\d{2}\.ndjson$/.test(x)).sort()) {
    for (const line of fs.readFileSync(path.join(CFG.dataDir, f), 'utf8').split('\n')) { if (!line) continue; try { const r = JSON.parse(line); if (isNotFound(r)) old.push(JSON.stringify(nfRow(r))); } catch { /* skip */ } }
  }
  try { fs.writeFileSync(NOTFOUND, old.length ? `${old.join('\n')}\n` : ''); } catch { /* disk */ }
}
// who a visitor is, where we know: a signed-in customer seen with the same visitor id (carts + last 7 days), worked out at most once a minute
let namesCache = { at: 0, map: {} };
function visitorNames() {
  if (now() - namesCache.at < 60000) return namesCache.map;
  const map = {};
  for (const r of rowsFor('7d')) if (r.v && r.u && (r.u.name || r.u.phone)) map[r.v] = r.u;
  for (const c of Object.values(carts)) if (c.v && c.u) map[c.v] = c.u;
  namesCache = { at: now(), map };
  return map;
}
function notFoundRows(range) {
  let rows = [];
  try { rows = fs.readFileSync(NOTFOUND, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { /* none yet */ }
  if (range !== 'all') {
    const r = ghi.range(new URLSearchParams({ range }));
    rows = rows.filter((x) => { const k = dayKey(x.t); return k >= r.from && k <= r.to; });
  }
  const who = visitorNames();
  return rows.map((x) => ({ ...x, u: who[x.v] ? { name: who[x.v].name || null, phone: who[x.v].phone || null } : null, from: channelOf({ src: x.src || {} }).label }));
}
function notFound(range) {
  const rows = notFoundRows(range);
  const m = {};
  for (const r of rows) { const k = r.q.trim().toLowerCase(); const x = (m[k] ||= { q: k, n: 0, last: 0, visitors: new Set() }); x.n++; x.last = Math.max(x.last, r.t); x.visitors.add(r.v); }
  return {
    total: rows.length,
    top: Object.values(m).sort((a, b) => b.n - a.n || b.last - a.last).slice(0, 200).map((x) => ({ q: x.q, n: x.n, last: x.last, visitors: x.visitors.size })),
    recent: rows.slice(-300).reverse(),
  };
}
function notFoundCsv(range) {
  const cell = (v) => { const t = String(v ?? ''); return /^[=+\-@]/.test(t) ? `"'${t.replace(/"/g, '""')}"` : /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const local = (t) => new Date(t + CFG.tz * 60000).toISOString().slice(0, 16).replace('T', ' ');
  const lines = ['date_time,search,customer,phone,device,source,ip,visitor_id', ...notFoundRows(range).reverse().map((r) => [local(r.t), r.q, r.u?.name || 'Guest', r.u?.phone || '', r.dev || '', r.from, r.ip || '', r.v].map(cell).join(','))];
  return `\ufeff${lines.join('\n')}\n`; // BOM: Excel reads Bangla correctly
}

ghi = createGhi({ dataDir: CFG.dataDir, tz: CFG.tz, legacyDay: (k) => readDay(k), sourceOf, channelOf, onRow: onGhiRow });

// ---------- server ----------
const PUB = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
function serveFile(res, name) {
  const f = path.join(PUB, name);
  if (!f.startsWith(PUB)) return send(res, 404, 'Not found');
  fs.readFile(f, (err, buf) => {
    if (err) return send(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    // the website's search reads the synonym groups saved in Search Intelligence (search words only, no visitor data)
    if (p === '/search-synonyms' && req.method === 'GET') return send(res, 200, { synonyms: ghi.getSynonyms() }, { 'Cache-Control': 'public, max-age=60' });
    // collector (from the website)
    if (p === '/c') {
      const origin = req.headers.origin || '';
      const okOrigin = CFG.origins.includes(origin);
      const cors = okOrigin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {};
      if (req.method === 'OPTIONS') return send(res, 204, '', cors);
      if (req.method !== 'POST') return send(res, 405, 'POST only', cors);
      if (!okOrigin) { alerts.onUnknownOrigin(origin, clientIp(req), 'Tracking events'); return send(res, 403, 'origin not allowed'); }
      if (!allow(`c:${clientIp(req)}`, 240)) { alerts.onEventFlood(clientIp(req)); return send(res, 429, 'slow down', cors); }
      const body = await readBody(req);
      let data; try { data = JSON.parse(body); } catch { return send(res, 400, 'bad json', cors); }
      for (const ev of Array.isArray(data) ? data.slice(0, 20) : [data]) if (ev && typeof ev === 'object') collect(ev, req);
      return send(res, 204, '', cors);
    }
    // guest order (customer not signed in) from the website's checkout
    if (p === '/order') {
      const origin = req.headers.origin || '';
      const okOrigin = CFG.origins.includes(origin);
      const cors = okOrigin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {};
      if (req.method === 'OPTIONS') return send(res, 204, '', cors);
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' }, cors);
      if (!okOrigin) { alerts.onUnknownOrigin(origin, clientIp(req), 'An order'); return send(res, 403, { error: 'origin not allowed' }); }
      const ip = clientIp(req);
      if (ipBanned(ip)) return send(res, 403, { error: 'Not allowed' }, cors);
      if (!allow(`o:${ip}`, 10)) { alerts.onOrderFlood(ip); return send(res, 429, { error: 'Too many orders — please wait a minute' }, cors); }
      let b; try { b = JSON.parse(await readBody(req, 2 * 1024 * 1024)); } catch { return send(res, 400, { error: 'Bad order' }, cors); }
      const r = await guestOrders.place(b, { ip, v: b?.v });
      if (r.error) return send(res, r.status || 400, { error: r.error }, cors);
      try { alerts.onGuestOrder(r.order, guestOrders.all()); } catch { /* ignore */ }
      if (typeof b.d === 'string') drafts.markOrdered(b.d, r.order.no); // its incomplete-order draft is now an order
      return send(res, 200, { id: r.order.no, total: r.order.total }, cors);
    }
    // incomplete order: the checkout boxes, sent while the customer types (shown under "Incomplete orders")
    if (p === '/draft') {
      const origin = req.headers.origin || '';
      const okOrigin = CFG.origins.includes(origin);
      const cors = okOrigin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {};
      if (req.method === 'OPTIONS') return send(res, 204, '', cors);
      if (req.method !== 'POST') return send(res, 405, 'POST only', cors);
      if (!okOrigin) { alerts.onUnknownOrigin(origin, clientIp(req), 'A checkout draft'); return send(res, 403, 'origin not allowed'); }
      const ip = clientIp(req);
      if (ipBanned(ip)) return send(res, 403, 'Not allowed', cors);
      if (!allow(`d:${ip}`, 60)) return send(res, 429, 'slow down', cors);
      let b; try { b = JSON.parse(await readBody(req, 32 * 1024)); } catch { return send(res, 400, 'bad json', cors); }
      const r = drafts.upsert(b, { ip, v: b?.v });
      return send(res, r.error ? r.status : 204, '', cors);
    }
    // Garnish Hunt Intelligence events (website GHI tracker)
    if (p === '/g') {
      const origin = req.headers.origin || '';
      const okOrigin = CFG.origins.includes(origin);
      const cors = okOrigin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {};
      if (req.method === 'OPTIONS') return send(res, 204, '', cors);
      if (req.method !== 'POST') return send(res, 405, 'POST only', cors);
      if (!okOrigin) { alerts.onUnknownOrigin(origin, clientIp(req), 'Intelligence events'); return send(res, 403, 'origin not allowed'); }
      const ip = clientIp(req);
      const limited = !allow(`g:${ip}`, 120);
      let data; try { data = JSON.parse(await readBody(req, 64 * 1024)); } catch { return send(res, 400, 'bad json', cors); }
      ghi.collect(data, { ip, ua: String(req.headers['user-agent'] || ''), limited });
      return send(res, limited ? 429 : 204, '', cors);
    }
    if (p === '/int' || p === '/int/') return serveFile(res, authed(req) ? 'int.html' : 'login.html');
    if (p === '/health') return send(res, 200, { ok: true });

    // login
    if (p === '/login' && req.method === 'POST') {
      if (!allow(`l:${clientIp(req)}`, 10)) return send(res, 429, { error: 'Too many tries — wait a minute' });
      const b = new URLSearchParams(await readBody(req, 4096));
      if (!CFG.pass) return send(res, 500, { error: 'ADMIN_PASSWORD is not set on the server' });
      if (!safeEq(b.get('user') || '', CFG.user) || !safeEq(b.get('password') || '', CFG.pass)) { alerts.onLoginFail(clientIp(req)); return send(res, 401, { error: 'Wrong username or password' }); }
      const tok = sign({ u: CFG.user, exp: now() + 7 * 86400000 });
      return send(res, 200, { ok: true }, { 'Set-Cookie': `ght=${tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 86400}${CFG.secureCookie ? '; Secure' : ''}` });
    }
    if (p === '/logout') return send(res, 302, '', { Location: '/', 'Set-Cookie': `ght=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${CFG.secureCookie ? '; Secure' : ''}` });

    // dashboard
    if (p === '/' || p === '/index.html') return serveFile(res, authed(req) ? 'index.html' : 'login.html');
    if (/^\/[\w.-]+\.(css|js|svg|png|ico)$/.test(p)) return serveFile(res, p.slice(1));
    if (p.startsWith('/api/')) {
      if (!authed(req)) return send(res, 401, { error: 'login' });
      const range = url.searchParams.get('range') || '7d';
      if (p === '/api/summary') return send(res, 200, summary(range));
      if (p === '/api/live') return send(res, 200, live());
      if (p === '/api/products') return send(res, 200, products(range));
      if (p === '/api/sources') return send(res, 200, sources(range));
      if (p === '/api/searches') return send(res, 200, { ...searches(range), notFound: notFound(range) });
      if (p === '/api/searches-notfound.csv') {
        const r = url.searchParams.get('range') === 'all' ? 'all' : range;
        return send(res, 200, notFoundCsv(r), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="not-found-searches-${r}-${dayKey(now())}.csv"` });
      }
      if (p === '/api/signups') return send(res, 200, signups(range));
      if (p === '/api/carts') return send(res, 200, cartList());
      if (p === '/api/events') return send(res, 200, events(url.searchParams));
      if (p.startsWith('/api/ghi/')) {
        const q = url.searchParams;
        if (p === '/api/ghi/overview') return send(res, 200, ghi.overview(q));
        if (p === '/api/ghi/realtime') return send(res, 200, ghi.realtime());
        if (p === '/api/ghi/search') return send(res, 200, ghi.searches(q));
        if (p === '/api/ghi/products') return send(res, 200, ghi.products(q));
        if (p === '/api/ghi/quality') return send(res, 200, ghi.quality(q));
        const exp = { journeys: 'journeys', confusion: 'confusion', friction: 'friction', heatmaps: 'heatmaps', navigation: 'navigation', filters: 'filters', features: 'features', mobile: 'mobile', performance: 'performance' }[p.slice(9)];
        if (exp) return send(res, 200, ghi[exp](q));
        if (p === '/api/ghi/synonyms' && req.method === 'POST') {
          if (req.headers['x-gh'] !== '1') return send(res, 403, { error: 'bad request' });
          let b; try { b = JSON.parse(await readBody(req, 64 * 1024)); } catch { return send(res, 400, { error: 'bad json' }); }
          const r = ghi.saveSynonyms(b.synonyms); return r.error ? send(res, 400, r) : send(res, 200, r);
        }
        return send(res, 404, { error: 'not found' });
      }
      if (p === '/api/alerts' && req.method === 'GET') return send(res, 200, { alerts: alerts.list(url.searchParams.get('status') || 'new').map((a) => ({ ...a, banned: ipBanned(a.ip) })), counts: alerts.counts() });
      const am = p.match(/^\/api\/alerts\/([\w-]+)$/);
      if (am && req.method === 'POST') {
        if (req.headers['x-gh'] !== '1') return send(res, 403, { error: 'bad request' });
        let b; try { b = JSON.parse(await readBody(req, 2048)); } catch { return send(res, 400, { error: 'bad json' }); }
        const n = alerts.setStatus(am[1], b.status);
        return n === null ? send(res, 400, { error: 'bad status' }) : send(res, 200, { ok: true, changed: n });
      }
      if (p === '/api/incomplete' && req.method === 'GET') return send(res, 200, { drafts: drafts.list(url.searchParams.get('status') || ''), counts: drafts.counts() });
      const dm = p.match(/^\/api\/incomplete\/([\w-]{8,64})$/);
      if (dm && req.method === 'POST') {
        if (req.headers['x-gh'] !== '1') return send(res, 403, { error: 'bad request' });
        let b; try { b = JSON.parse(await readBody(req, 8192)); } catch { return send(res, 400, { error: 'bad json' }); }
        const x = drafts.update(dm[1], { status: b.status, note: b.note });
        return x ? send(res, 200, x) : send(res, 404, { error: 'not found' });
      }
      if (p === '/api/orders' && req.method === 'GET') return send(res, 200, { orders: guestOrders.list(url.searchParams.get('status') || ''), counts: guestOrders.counts() });
      const om = p.match(/^\/api\/orders\/(G-\d+)(\/file)?$/);
      if (om && om[2]) {
        const f = guestOrders.filePath(om[1]); if (!f) return send(res, 404, 'No file');
        const type = f.endsWith('.pdf') ? 'application/pdf' : f.endsWith('.png') ? 'image/png' : f.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
        return fs.readFile(f, (err, buf) => (err ? send(res, 404, 'No file') : send(res, 200, buf, { 'Content-Type': type, 'Content-Disposition': 'inline' })));
      }
      if (om && req.method === 'POST') {
        if (req.headers['x-gh'] !== '1') return send(res, 403, { error: 'bad request' });
        let b; try { b = JSON.parse(await readBody(req, 8192)); } catch { return send(res, 400, { error: 'bad json' }); }
        const o = guestOrders.update(om[1], { status: b.status, note: b.note, by: 'admin' });
        return o ? send(res, 200, o) : send(res, 404, { error: 'not found' });
      }
      if (p === '/api/visitors') return send(res, 200, { ...visitors(range, url.searchParams.get('q')), you: clientIp(req) });
      if (p === '/api/bans' && req.method === 'POST') {
        if (req.headers['x-gh'] !== '1') return send(res, 403, { error: 'bad request' }); // only the dashboard can ban
        let b; try { b = JSON.parse(await readBody(req, 4096)); } catch { return send(res, 400, { error: 'bad json' }); }
        const ip = cleanIp(b.ip);
        if (!ip) return send(res, 400, { error: 'Not a valid IP address' });
        if (b.action === 'unban') {
          if (!bans.some((x) => x.ip === ip)) return send(res, 200, { ok: true, bans });
          const r = await setBans(bans.filter((x) => x.ip !== ip));
          return r.ok ? send(res, 200, { ok: true, bans }) : send(res, 500, { error: r.error });
        }
        if (ipBanned(clientIp(req)) || (!ip.includes('/') && ip === clientIp(req)) || (ip.includes('/') && (() => { const l = new net.BlockList(); const [a, n] = ip.split('/'); try { l.addSubnet(a, Number(n), net.isIP(a) === 6 ? 'ipv6' : 'ipv4'); return l.check(clientIp(req), net.isIP(clientIp(req)) === 6 ? 'ipv6' : 'ipv4'); } catch { return false; } })())) {
          if (!b.confirmSelf) return send(res, 409, { error: 'That is your own IP — you would block yourself from garnishhunt.com.' });
        }
        if (bans.some((x) => x.ip === ip)) return send(res, 200, { ok: true, bans });
        const r = await setBans([...bans, { ip, note: clip(b.note, 200) || '', who: clip(b.who, 120) || '', at: now() }]);
        return r.ok ? send(res, 200, { ok: true, bans }) : send(res, 500, { error: r.error });
      }
      return send(res, 404, { error: 'not found' });
    }
    return send(res, 404, 'Not found');
  } catch (err) {
    if (!res.headersSent) send(res, err.message === 'too large' ? 413 : 500, 'error');
  }
});

if (require.main === module) {
  if (!CFG.pass) console.warn('⚠ ADMIN_PASSWORD is not set — nobody can log in until it is.');
  server.listen(CFG.port, CFG.host, () => console.log(`gh-tracking on http://${CFG.host}:${CFG.port} (data: ${CFG.dataDir})`));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { try { drafts.flush(); } catch { /* ignore */ } process.exit(0); }); // keep the last incomplete orders on restart
}
module.exports = { server, CFG, collect, drafts, flushCarts: () => fs.writeFileSync(CARTS, JSON.stringify(carts)) };
