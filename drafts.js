// Incomplete orders: the customer pressed "Place order" but a box was empty (name, phone, address, payment number,
// TrxID, screenshot…), so the order did not go through. The website sends what was filled in; if they fix it and the
// order goes through, it is marked "ordered". Shown under Guest orders → Incomplete.
// Prices here are what the customer's browser showed — only an estimate (a placed order is re-checked with the backend).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const STATUSES = ['new', 'called', 'closed', 'ordered'];
const KEEP_MS = 45 * 86400000;
const MAX = 3000;
const SHIP = { dhaka_city: 'Dhaka City', dhaka_suburban: 'Dhaka sub-urban', outside_dhaka: 'Outside Dhaka' };
const PAY = { cod: 'Cash on delivery', bkash: 'bKash', nagad: 'Nagad' };

function createDrafts({ dataDir, now = () => Date.now() }) {
  const FILE = path.join(dataDir, 'incomplete-orders.json');
  let drafts = [];
  try { drafts = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { drafts = []; }
  let pending = null;
  const flush = () => { pending = null; fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(drafts)); fs.renameSync(`${FILE}.tmp`, FILE); };
  const save = () => { if (!pending) { pending = setTimeout(flush, 1500); pending.unref?.(); } };
  const s = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
  const okId = (d) => typeof d === 'string' && /^[\w-]{8,64}$/.test(d);
  const tidyPhone = (v) => {
    let p = s(v, 40).replace(/[০-৯]/g, (c) => String('০১২৩৪৫৬৭৮৯'.indexOf(c))).replace(/[^\d+]/g, '');
    if (p.startsWith('+880')) p = `0${p.slice(4)}`; else if (p.startsWith('880')) p = `0${p.slice(3)}`;
    return p;
  };

  function prune() {
    const t = now();
    drafts = drafts.filter((x) => t - x.updated < KEEP_MS);
    if (drafts.length > MAX) drafts = drafts.slice(-MAX);
  }

  /** Save the checkout boxes. Returns { ok } or { error, status }. */
  function upsert(b, meta) {
    if (!b || typeof b !== 'object' || !okId(b.d)) return { error: 'bad draft', status: 400 };
    let x = drafts.find((o) => o.id === b.d);
    if (b.done) { // order placed (signed-in customers; guest orders are marked by /order)
      if (x) markOrdered(b.d, s(b.orderId, 40));
      return { ok: true };
    }
    if (x && x.status === 'ordered') return { ok: true };
    if (!b.tried) return { ok: true, skipped: true }; // only when "Place order" was pressed
    const f = {
      name: s(b.fullName, 80), phone: tidyPhone(b.phone), address: s(b.address, 300), landmark: s(b.landmark, 160),
      district: s(b.district, 60), thana: s(b.thanaUpazila, 80), area: s(b.areaRoadVillage, 200),
      shipping: SHIP[b.shippingArea] ? b.shippingArea : '', payment: PAY[b.paymentMethod] ? b.paymentMethod : '',
      sender: tidyPhone(b.senderNumber), txid: s(b.transactionId, 40), coupon: s(b.couponCode, 40),
    };
    const items = (Array.isArray(b.items) ? b.items.slice(0, 30) : []).map((i) => ({
      productId: Number(i.productId) || null, name: s(i.name, 160), quantity: Math.min(99, Math.max(1, Math.floor(Number(i.quantity) || 1))),
      price: Math.max(0, Number(i.price) || 0), shade: s(i.shade, 60) || undefined, size: s(i.size, 60) || undefined,
      image: /^https:\/\//.test(i.image || '') ? s(i.image, 400) : undefined,
    }));
    const u = b.u && typeof b.u === 'object' ? { id: s(b.u.id, 40), name: s(b.u.name, 80), phone: tidyPhone(b.u.phone) } : null;
    const t = now();
    if (!x) { x = { id: b.d, at: t, status: 'new', note: '', tries: 0 }; drafts.push(x); }
    if (x.status === 'closed') x.status = 'new'; // tried again
    x.tries = (x.tries || 0) + 1;
    Object.assign(x, { updated: t, f, items, screenshot: Boolean(b.screenshot), confirmed: Boolean(b.confirmSent), error: s(b.error, 200), total: Math.max(0, Number(b.total) || 0), u: u && (u.id || u.name || u.phone) ? u : null, v: s(b.v || meta.v, 64), ip: meta.ip });
    prune(); save();
    return { ok: true };
  }

  function markOrdered(id, orderNo) {
    const x = drafts.find((o) => o.id === id); if (!x) return null;
    x.status = 'ordered'; x.order = s(orderNo, 40) || x.order || null; x.orderedAt = now(); save();
    return x;
  }

  /** Which boxes are still empty (what the customer did not fill in). */
  function missing(x) {
    const m = [];
    if (!x.f.name) m.push('Name');
    if (!x.f.phone) m.push('Phone');
    if (!x.f.address && !(x.f.district && x.f.area)) m.push('Address');
    if (x.f.payment && x.f.payment !== 'cod') {
      if (!x.f.sender) m.push('Payment number'); if (!x.f.txid) m.push('Transaction ID');
      if (!x.screenshot) m.push('Screenshot'); if (!x.confirmed) m.push('"I have sent" tick');
    }
    return m;
  }
  const view = (x) => ({ ...x, missing: missing(x), shippingLabel: SHIP[x.f.shipping] || '', paymentLabel: PAY[x.f.payment] || '' });

  function list(status) {
    return drafts.filter((x) => !status || x.status === status).slice().sort((a, b) => b.updated - a.updated).slice(0, 500).map(view);
  }
  function update(id, { status, note }) {
    const x = drafts.find((o) => o.id === id); if (!x) return null;
    if (status && STATUSES.includes(status) && status !== 'ordered') x.status = status;
    if (typeof note === 'string') x.note = s(note, 500);
    save(); return view(x);
  }
  const counts = () => {
    return Object.fromEntries(STATUSES.map((k) => [k, drafts.filter((x) => x.status === k).length]));
  };
  return { upsert, markOrdered, list, update, counts, flush: () => { clearTimeout(pending); flush(); }, all: () => drafts };
}

module.exports = { createDrafts, STATUSES };
