// Fraud / spam / phishing alerts. Small rules that watch orders, incoming events, logins and searches,
// and add an alert (with the IP and phone involved) to the dashboard's Alerts tab.
// The same alert (same rule + same IP/phone/order) is not repeated within 6 hours.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const H = 3600000;
const PROBE = /<\s*script|javascript:|onerror\s*=|<\s*iframe|\.\.\/|union\s+select|select\s+.+\s+from|\bor\s+1\s*=\s*1|'\s*or\s*'|;\s*drop\s+table|\$\{|\{\{|<\?php|\/etc\/passwd|%3cscript/i;

function createAlerts({ dataDir, now = () => Date.now() }) {
  const FILE = path.join(dataDir, 'alerts.json');
  let alerts = [];
  try { alerts = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { alerts = []; }
  let dirty = false;
  const flush = () => { if (!dirty) return; dirty = false; fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(alerts.slice(-2000))); fs.renameSync(`${FILE}.tmp`, FILE); };
  setInterval(flush, 2000).unref();

  /** Add an alert unless the same one (rule + key) was raised in the last 6 hours. */
  function raise({ rule, key, severity = 'medium', title, detail = '', ip = null, phone = null, order = null }) {
    const t = now();
    const k = `${rule}|${key ?? ip ?? phone ?? order ?? ''}`;
    const dup = alerts.find((a) => a.k === k && t - a.at < 6 * H);
    if (dup) { dup.count = (dup.count || 1) + 1; dup.lastAt = t; dirty = true; return dup; }
    const a = { id: `A${t.toString(36)}${Math.random().toString(36).slice(2, 5)}`, k, rule, severity, title, detail, ip, phone, order, at: t, lastAt: t, count: 1, status: 'new' };
    alerts.push(a); dirty = true;
    return a;
  }

  // sliding-window counters for traffic rules
  const hits = new Map();
  function bump(name, ms) {
    const t = now(); const arr = (hits.get(name) || []).filter((x) => t - x < ms); arr.push(t); hits.set(name, arr);
    if (hits.size > 50000) for (const [k, v] of hits) if (!v.length || t - v[v.length - 1] > 24 * H) hits.delete(k);
    return arr.length;
  }

  // ---- rules ----
  /** After a guest order is saved. `all` = every guest order (oldest first). */
  function onGuestOrder(o, all) {
    const t = now(); const day = all.filter((x) => t - x.at < 24 * H);
    const byIp = day.filter((x) => x.ip && x.ip === o.ip);
    const byPhone = day.filter((x) => x.customer.phone === o.customer.phone);
    if (o.payment.txid) {
      const reused = all.filter((x) => x.no !== o.no && x.payment.txid && x.payment.txid.toUpperCase() === o.payment.txid.toUpperCase());
      if (reused.length) raise({ rule: 'txid_reused', key: o.payment.txid.toUpperCase(), severity: 'high', title: `Reused ${o.payment.label} Transaction ID`, detail: `${o.no} uses TrxID ${o.payment.txid}, already used on ${reused.map((x) => x.no).join(', ')}. Likely a fake payment — check before sending.`, ip: o.ip, phone: o.customer.phone, order: o.no });
    }
    if (byPhone.length >= 3) raise({ rule: 'orders_per_phone', key: o.customer.phone, severity: byPhone.length >= 5 ? 'high' : 'medium', title: `${byPhone.length} orders from one phone in 24 hours`, detail: `${o.customer.phone} (${o.customer.name}) placed ${byPhone.map((x) => x.no).join(', ')}.`, ip: o.ip, phone: o.customer.phone, order: o.no });
    if (byIp.length >= 3) raise({ rule: 'orders_per_ip', key: o.ip, severity: byIp.length >= 5 ? 'high' : 'medium', title: `${byIp.length} orders from one IP in 24 hours`, detail: `IP ${o.ip} placed ${byIp.map((x) => x.no).join(', ')}.`, ip: o.ip, order: o.no });
    const phones = new Set(byIp.map((x) => x.customer.phone));
    if (phones.size >= 3) raise({ rule: 'phones_per_ip', key: o.ip, severity: 'high', title: `${phones.size} different phone numbers from one IP`, detail: `IP ${o.ip} ordered as ${[...phones].join(', ')} in 24 hours — possible fake / spam orders.`, ip: o.ip, order: o.no });
    const names = new Set(all.filter((x) => x.customer.phone === o.customer.phone).map((x) => x.customer.name.toLowerCase()));
    if (names.size >= 3) raise({ rule: 'names_per_phone', key: o.customer.phone, severity: 'medium', title: `One phone used with ${names.size} different names`, detail: `${o.customer.phone}: ${[...names].join(', ')}.`, ip: o.ip, phone: o.customer.phone, order: o.no });
    const cancelled = all.filter((x) => x.no !== o.no && x.customer.phone === o.customer.phone && x.status === 'cancelled');
    if (cancelled.length >= 2) raise({ rule: 'cancel_history', key: `${o.customer.phone}|${o.no}`, severity: 'medium', title: 'New order from a customer who often cancels', detail: `${o.customer.phone} has ${cancelled.length} cancelled orders (${cancelled.map((x) => x.no).join(', ')}). New order ${o.no}.`, ip: o.ip, phone: o.customer.phone, order: o.no });
    if (o.total >= 15000) raise({ rule: 'big_guest_order', key: o.no, severity: 'low', title: `Large guest order ${o.no}`, detail: `৳${o.total.toLocaleString('en-IN')} from a customer who is not signed in — confirm by phone first.`, ip: o.ip, phone: o.customer.phone, order: o.no });
  }
  /** An order request was refused by the rate limit. */
  function onOrderFlood(ip) { raise({ rule: 'order_flood', key: ip, severity: 'high', title: 'Order spam: too many order attempts', detail: `IP ${ip} tried to place more than 10 orders in a minute.`, ip }); }
  /** Events or orders arrived from a website that is not garnishhunt.com (e.g. a cloned copy of the shop). */
  function onUnknownOrigin(origin, ip, what) {
    if (!origin || origin === 'null') return;
    if (/^https?:\/\/(localhost|127\.|\[::1\])/.test(origin)) return;
    raise({ rule: 'unknown_site', key: origin, severity: 'high', title: `Possible copy / phishing site: ${origin}`, detail: `${what} came from ${origin}, which is not garnishhunt.com. Someone may have copied the shop's page (with its tracking code) to trick customers. Check that site; report it to its host / Facebook if it uses your name.`, ip });
  }
  /** Too many events from one IP. */
  function onEventFlood(ip) { raise({ rule: 'event_flood', key: ip, severity: 'medium', title: 'Bot / flood: too many requests from one IP', detail: `IP ${ip} sent more than 240 events in a minute — likely a bot or a scraper.`, ip }); }
  /** Wrong dashboard password. */
  function onLoginFail(ip) {
    const n = bump(`login|${ip}`, 30 * 60000);
    if (n >= 5) raise({ rule: 'login_fail', key: ip, severity: 'high', title: 'Someone is guessing the dashboard password', detail: `${n} wrong passwords from IP ${ip} in 30 minutes.`, ip });
  }
  /** Every collected event (for search probes and very fast visitors). */
  function onEvent(row) {
    if (row.e === 'Search' && PROBE.test(row.params?.search_string || '')) raise({ rule: 'probe_search', key: row.ip || row.v, severity: 'high', title: 'Hacking attempt in the search box', detail: `Searched for: ${String(row.params.search_string).slice(0, 160)}`, ip: row.ip || null, phone: row.u?.phone || null });
    if (row.ip && row.e === 'PageView') {
      const n = bump(`pv|${row.ip}`, 5 * 60000);
      if (n >= 120) raise({ rule: 'scraper', key: row.ip, severity: 'medium', title: 'Very fast browsing (possible scraper)', detail: `IP ${row.ip} opened ${n} pages in 5 minutes.`, ip: row.ip });
    }
  }

  function list(status) { return alerts.filter((a) => (status === 'all' ? true : a.status === (status || 'new'))).slice().reverse().slice(0, 500); }
  function counts() { return { new: alerts.filter((a) => a.status === 'new').length, seen: alerts.filter((a) => a.status === 'seen').length, dismissed: alerts.filter((a) => a.status === 'dismissed').length }; }
  function setStatus(id, status) {
    if (!['new', 'seen', 'dismissed'].includes(status)) return null;
    const ids = id === 'all-new' ? alerts.filter((a) => a.status === 'new').map((a) => a.id) : [id];
    let n = 0; for (const a of alerts) if (ids.includes(a.id)) { a.status = status; n++; }
    dirty = true; flush(); return n;
  }
  return { raise, onGuestOrder, onOrderFlood, onUnknownOrigin, onEventFlood, onLoginFail, onEvent, list, counts, setStatus, flush };
}

module.exports = { createAlerts, PROBE };
