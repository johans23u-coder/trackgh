// Guest orders: customers who are not signed in place their order here instead of the backend
// (the backend only takes orders from signed-in customers). Prices, discounts and the total are re-checked
// with the backend's public discount calculator, so a changed price in the browser cannot lower the total.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const SHIPPING = { dhaka_city: { label: 'Dhaka City', fee: 80 }, dhaka_suburban: { label: 'Dhaka sub-urban', fee: 120 }, outside_dhaka: { label: 'Outside Dhaka', fee: 150 } };
const PAY = { cod: 'Cash on delivery', bkash: 'bKash', nagad: 'Nagad' };
const STATUSES = ['new', 'confirmed', 'entered', 'cancelled'];

function createOrders({ dataDir, backend, fetchImpl = globalThis.fetch }) {
  const FILE = path.join(dataDir, 'guest-orders.json');
  const SHOTS = path.join(dataDir, 'guest-order-files');
  fs.mkdirSync(SHOTS, { recursive: true });
  let orders = [];
  try { orders = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { orders = []; }
  const save = () => { fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(orders, null, 1)); fs.renameSync(`${FILE}.tmp`, FILE); };
  const s = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

  /** Any number is taken (Bangla or English digits, any length); a Bangladeshi mobile is tidied to 01XXXXXXXXX. Empty → null. */
  function phone(v) {
    const raw = s(v, 40).replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
    let p = raw.replace(/[^\d+]/g, '');
    if (p.startsWith('+880')) p = `0${p.slice(4)}`; else if (p.startsWith('00880')) p = `0${p.slice(5)}`; else if (p.startsWith('880')) p = `0${p.slice(3)}`;
    if (/^01[3-9]\d{8}$/.test(p)) return p;
    return raw || null; // any other number, kept as typed
  }

  async function backendCheck(items, ship, b) {
    const res = await fetchImpl(`${backend}/discounts/evaluate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: b.couponCode || undefined, items: items.map((i) => ({ productId: i.productId, quantity: i.quantity, variantId: i.variantId, shade: i.shade, size: i.size })), shippingFee: ship.fee, shippingArea: b.shippingArea, shippingDistrict: b.district, phone: b.phone }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error(`price check failed (${res.status})`);
    return res.json();
  }

  /** Validate + price-check + store. Returns { order } or { error, status }. */
  async function place(b, meta) {
    if (!b || typeof b !== 'object') return { error: 'Bad order', status: 400 };
    const p = phone(b.phone);
    const f = { fullName: s(b.fullName, 80), district: s(b.district, 60), thanaUpazila: s(b.thanaUpazila, 80), areaRoadVillage: s(b.areaRoadVillage, 200), landmark: s(b.landmark, 160) };
    if (f.fullName.length < 2) return { error: 'Please enter your name', status: 400 };
    if (!p) return { error: 'Please enter your phone number', status: 400 };
    if (!f.district || !f.thanaUpazila || !f.areaRoadVillage) return { error: 'Please fill in your full address', status: 400 };
    const ship = SHIPPING[b.shippingArea]; if (!ship) return { error: 'Choose a delivery area', status: 400 };
    const pay = PAY[b.paymentMethod] ? b.paymentMethod : null; if (!pay) return { error: 'Choose a payment method', status: 400 };
    let sender = null; let txid = null;
    if (pay !== 'cod') {
      sender = phone(b.senderNumber); txid = s(b.transactionId, 40);
      if (!sender) return { error: 'Enter the number you sent the money from', status: 400 };
      if (txid.length < 6) return { error: 'Enter the Transaction ID', status: 400 };
      if (!b.confirmationChecked) return { error: 'Please confirm that you have sent the money', status: 400 };
    }
    if (!Array.isArray(b.items) || !b.items.length) return { error: 'Your cart is empty', status: 400 };
    if (b.items.length > 30) return { error: 'Too many items', status: 400 };
    const items = b.items.map((i) => ({
      productId: Number(i.productId), quantity: Math.min(20, Math.max(1, Math.floor(Number(i.quantity) || 1))),
      variantId: i.variantId ? Number(i.variantId) : undefined, shade: s(i.shade, 60) || undefined, size: s(i.size, 60) || undefined,
      name: s(i.name, 160), image: /^https:\/\//.test(i.image || '') ? s(i.image, 400) : undefined,
    }));
    if (items.some((i) => !Number.isInteger(i.productId) || i.productId <= 0)) return { error: 'Bad product in cart', status: 400 };

    // price check with the backend (the browser's prices are never trusted)
    let ev;
    try { ev = await backendCheck(items, ship, { ...b, phone: p }); } catch (e) { return { error: 'Could not confirm prices right now — please try again in a minute', status: 503 }; }
    const lines = Array.isArray(ev.lineItems) ? ev.lineItems : [];
    const priced = items.map((i) => {
      const l = lines.find((x) => Number(x.productId) === i.productId && (x.variantId ?? null) === (i.variantId ?? null)) || lines.find((x) => Number(x.productId) === i.productId);
      return { ...i, name: l?.title || i.name || `#${i.productId}`, unitPrice: Number(l?.unitPrice) || 0, lineTotal: Number(l?.finalSubtotal ?? (Number(l?.unitPrice) || 0) * i.quantity), discount: Number(l?.discountAmount) || 0 };
    });
    if (priced.some((i) => !i.unitPrice)) return { error: 'A product in your cart is no longer available', status: 409 };
    const subtotal = Number(ev.originalSubtotal ?? ev.originalItemsSubtotal) || priced.reduce((a, i) => a + i.unitPrice * i.quantity, 0);
    const shipping = Number(ev.finalShippingFee ?? ship.fee);
    const total = Number(ev.finalTotal) || Math.max(0, Number(ev.finalSubtotal ?? subtotal) + shipping);

    const no = `G-${1001 + orders.reduce((m, o) => Math.max(m, Number(String(o.no).slice(2)) - 1001 + 1), 0)}`;
    let file = null;
    if (pay !== 'cod' && typeof b.screenshot === 'string') {
      const m = b.screenshot.match(/^data:(image\/(jpeg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/);
      if (m && m[3].length <= 1_400_000) {
        const ext = m[1] === 'application/pdf' ? 'pdf' : m[2] === 'png' ? 'png' : m[2] === 'webp' ? 'webp' : 'jpg';
        file = `${no}.${ext}`; fs.writeFileSync(path.join(SHOTS, file), Buffer.from(m[3], 'base64'));
      }
    }
    const order = {
      no, at: Date.now(), status: 'new', customer: { name: f.fullName, phone: p }, address: { district: f.district, thana: f.thanaUpazila, area: f.areaRoadVillage, landmark: f.landmark, shipping: b.shippingArea, shippingLabel: ship.label },
      items: priced, subtotal, discount: Number(ev.totalDiscount) || 0, discounts: (ev.appliedDiscounts || []).map((d) => s(d.title, 80)).filter(Boolean), coupon: ev.valid && b.couponCode ? s(b.couponCode, 40) : null,
      shipping, total, payment: { method: pay, label: PAY[pay], sender, txid, file },
      ip: meta.ip, v: s(meta.v, 40), note: '', history: [{ at: Date.now(), status: 'new' }],
    };
    orders.push(order); save();
    return { order };
  }

  function list(status) {
    return orders.filter((o) => !status || o.status === status).slice().reverse();
  }
  function update(no, { status, note, by }) {
    const o = orders.find((x) => x.no === no); if (!o) return null;
    if (status && STATUSES.includes(status) && status !== o.status) { o.status = status; o.history.push({ at: Date.now(), status, by: by || '' }); }
    if (typeof note === 'string') o.note = s(note, 500);
    save(); return o;
  }
  const filePath = (no) => { const o = orders.find((x) => x.no === no); return o?.payment?.file ? path.join(SHOTS, o.payment.file) : null; };
  const counts = () => Object.fromEntries(STATUSES.map((k) => [k, orders.filter((o) => o.status === k).length]));
  return { place, list, update, filePath, counts, all: () => orders };
}

module.exports = { createOrders, SHIPPING, STATUSES };
