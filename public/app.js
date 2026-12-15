'use strict';
const $view = document.getElementById('view');
const $range = document.getElementById('range');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tk = (n) => `৳${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const n0 = (n) => (Number(n) || 0).toLocaleString('en-IN');
const when = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
const EV = { PageView: 'Page view', ViewContent: 'Viewed product', AddToCart: 'Added to cart', InitiateCheckout: 'Proceeded to checkout', Purchase: 'Placed order', Search: 'Searched', AddToWishlist: 'Wishlisted', CompleteRegistration: 'Signed up', Contact: 'Chat' };
const evPill = (e) => `<span class="pill ${e === 'Purchase' ? 'ok' : e === 'AddToCart' || e === 'InitiateCheckout' ? 'warn' : 'blue'}">${esc(EV[e] || e)}</span>`;

async function api(p) {
  const r = await fetch(`/api/${p}${p.includes('?') ? '&' : '?'}range=${$range.value}`);
  if (r.status === 401) { location.reload(); throw new Error('login'); }
  return r.json();
}
const table = (heads, rows) => rows.length
  ? `<div class="box scroll"><table><thead><tr>${heads.map((h) => `<th class="${h.startsWith('#') ? 'r' : ''}">${esc(h.replace(/^#/, ''))}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
  : '<div class="box empty">Nothing yet for this period.</div>';

const views = {
  async overview() {
    const s = await api('summary'); const t = s.totals;
    const max = Math.max(1, ...s.days.map((d) => d.visitors));
    const top = s.funnel[0].sessions || 1;
    const dev = Object.entries(s.devices); const devTotal = dev.reduce((a, [, v]) => a + v, 0) || 1;
    return `<div class="cards">
      <div class="card hi"><small>Revenue</small><b>${tk(t.revenue)}</b></div>
      <div class="card hi"><small>Orders</small><b>${n0(t.orders)}</b></div>
      <div class="card"><small>Visitors</small><b>${n0(t.visitors)}</b></div>
      <div class="card"><small>Visits</small><b>${n0(t.sessions)}</b></div>
      <div class="card"><small>Page views</small><b>${n0(t.views)}</b></div>
      <div class="card"><small>Conversion</small><b>${t.conversion}%</b></div>
      <div class="card"><small>Avg. order</small><b>${tk(t.aov)}</b></div>
      <div class="card"><small>Sign-ups</small><b>${n0(t.signups)}</b></div>
    </div>
    <h2>Visitors per day</h2>
    <div class="box"><div class="chart">${s.days.map((d) => `<div class="bar" style="height:${(d.visitors / max) * 100}%" data-tip="${esc(d.day)}: ${d.visitors} visitors · ${d.orders} orders · ${tk(d.revenue)}"><span>${s.days.length > 10 ? '' : esc(d.day.slice(5))}</span></div>`).join('')}</div></div>
    <h2>Shopping funnel <small class="muted">(visits that reached each step)</small></h2>
    <div class="box funnel">${s.funnel.map((f, i) => `${i ? `<div class="drop">${s.funnel[i - 1].sessions ? `−${Math.round((1 - f.sessions / s.funnel[i - 1].sessions) * 100)}% dropped` : ''}</div>` : ''}
      <div class="fstep"><b>${esc(f.label)}</b><div class="fbar"><i style="width:${(f.sessions / top) * 100}%"></i></div><b class="r">${n0(f.sessions)}</b></div>`).join('')}</div>
    <h2>Devices</h2>
    <div class="cards">${dev.length ? dev.map(([k, v]) => `<div class="card"><small>${esc(k)}</small><b>${Math.round((v / devTotal) * 100)}%</b></div>`).join('') : '<div class="card muted">No data yet</div>'}</div>`;
  },
  async live() {
    const l = await api('live');
    return `<div class="cards"><div class="card hi"><small><span class="dot"></span>On the site now</small><b>${l.active.length}</b></div><div class="card"><small>Events, last 30 min</small><b>${n0(l.last30)}</b></div></div>
    <h2>Visitors right now <small class="muted">(active in the last 5 minutes)</small></h2>
    ${table(['Page', 'Doing', 'From', 'Device', 'Customer', 'When'], l.active.map((a) => `<tr><td><code>${esc(a.p)}</code></td><td>${evPill(a.e)}</td><td>${esc(a.src)}</td><td>${esc(a.d)}</td><td>${esc(a.u || '—')}</td><td>${ago(a.t)}</td></tr>`))}
    <h2>Latest activity</h2>
    ${table(['When', 'Event', 'Detail', 'Page', 'Customer'], l.recent.map((r) => `<tr><td>${ago(r.t)}</td><td>${evPill(r.e)}</td><td>${esc(r.name || (r.q ? `“${r.q}”` : '') || '')}${r.value ? ` · <b>${tk(r.value)}</b>` : ''}</td><td><code>${esc(r.p)}</code></td><td>${esc(r.u || '—')}</td></tr>`))}
    <p class="muted small">Refreshes every 15 seconds.</p>`;
  },
  async alerts() {
    const st = new URLSearchParams(location.hash.split('?')[1] || '').get('status') || 'new';
    const d = await api(`alerts?status=${st}`);
    abadge(d.counts.new);
    const SEV = { high: ['bad', 'High'], medium: ['warn', 'Medium'], low: ['blue', 'Low'] };
    const chip = (k, label, n) => `<a class="chip ${st === k ? 'on' : ''}" href="#alerts?status=${k}">${label}${n != null ? ` <b>${n}</b>` : ''}</a>`;
    return `<p class="muted small">Possible fraud, fake orders, spam, copy / phishing sites and hacking attempts, found automatically. Check each one; ban the IP if it is clearly abuse.</p>
    <div class="chips">${chip('new', 'New', d.counts.new)}${chip('seen', 'Seen', d.counts.seen)}${chip('dismissed', 'Dismissed', d.counts.dismissed)}${chip('all', 'All')}${st === 'new' && d.counts.new ? '<button class="mini" id="allseen" style="margin-left:auto">Mark all as seen</button>' : ''}</div>
    ${d.alerts.length ? d.alerts.map((a) => `<div class="acard ${a.severity}">
      <div class="ohead"><div><span class="pill ${SEV[a.severity][0]}">${SEV[a.severity][1]}</span> <b>${esc(a.title)}</b>${a.count > 1 ? ` <span class="muted small">×${a.count}</span>` : ''}<br><small class="muted">${when(a.at)}${a.count > 1 ? ` · last ${ago(a.lastAt)}` : ` · ${ago(a.at)}`}</small></div></div>
      <p class="adetail">${esc(a.detail)}</p>
      <div class="oacts">
        ${a.ip ? `<code>${esc(a.ip)}</code> ${a.banned ? '<span class="pill bad">Banned</span>' : `<button class="mini bad" data-ban="${esc(a.ip)}" data-who="${esc(a.title)}">Ban IP</button>`} <a class="mini" href="#visitors?q=${encodeURIComponent(a.ip)}">Visitor</a>` : ''}
        ${a.phone ? `<a class="mini" href="tel:${esc(a.phone)}">📞 ${esc(a.phone)}</a>` : ''}
        ${a.order ? `<a class="mini" href="#orders?status=all">Order ${esc(a.order)}</a>` : ''}
        <span style="flex:1"></span>
        ${a.status !== 'seen' ? `<button class="mini" data-ast="seen" data-id="${esc(a.id)}">✓ Seen</button>` : ''}${a.status !== 'dismissed' ? `<button class="mini" data-ast="dismissed" data-id="${esc(a.id)}">Dismiss</button>` : ''}${a.status !== 'new' ? `<button class="mini" data-ast="new" data-id="${esc(a.id)}">Back to new</button>` : ''}
      </div></div>`).join('') : `<div class="box empty">${st === 'new' ? '✓ No new alerts.' : 'Nothing here.'}</div>`}`;
  },
  async orders() {
    const st = new URLSearchParams(location.hash.split('?')[1] || '').get('status') || 'new';
    const d = await api(`orders?status=${st === 'all' ? '' : st}`);
    badge(d.counts.new);
    const L = { new: 'New', confirmed: 'Confirmed', entered: 'Entered in billing', cancelled: 'Cancelled' };
    const P = { new: 'warn', confirmed: 'blue', entered: 'ok', cancelled: 'bad' };
    const chip = (k, label, n) => `<a class="chip ${st === k ? 'on' : ''}" href="#orders?status=${k}">${label}${n != null ? ` <b>${n}</b>` : ''}</a>`;
    const btn = (o, k, label, cls = '') => (o.status === k ? '' : `<button class="mini ${cls}" data-ost="${esc(k)}" data-no="${esc(o.no)}">${label}</button>`);
    return `<p class="muted small">Orders from customers who are not signed in. Prices and total were re-checked with the shop's own prices and discounts. Call to confirm, then enter it in billing.</p>
    <div class="chips">${chip('new', 'New', d.counts.new)}${chip('confirmed', 'Confirmed', d.counts.confirmed)}${chip('entered', 'Entered in billing', d.counts.entered)}${chip('cancelled', 'Cancelled', d.counts.cancelled)}${chip('all', 'All')}</div>
    ${d.orders.length ? d.orders.map((o) => `<div class="ocard ${o.status}">
      <div class="ohead"><div><b class="ono">${esc(o.no)}</b> <span class="pill ${P[o.status]}">${L[o.status]}</span><br><small class="muted">${when(o.at)} · ${ago(o.at)}</small></div><div class="r"><b class="ototal">${tk(o.total)}</b><br><small class="muted">${esc(o.payment.label)}</small></div></div>
      <div class="ogrid">
        <div><small class="muted">Customer</small><br><b>${esc(o.customer.name)}</b><br><a href="tel:${esc(o.customer.phone)}">${esc(o.customer.phone)}</a></div>
        <div><small class="muted">Address · ${esc(o.address.shippingLabel)}</small><br>${esc(o.address.area)}, ${esc(o.address.thana)}, ${esc(o.address.district)}${o.address.landmark ? `<br><small>Landmark: ${esc(o.address.landmark)}</small>` : ''}</div>
        ${o.payment.method !== 'cod' ? `<div><small class="muted">Payment</small><br>From <b>${esc(o.payment.sender)}</b><br>TrxID <code>${esc(o.payment.txid)}</code>${o.payment.file ? `<br><a href="/api/orders/${esc(o.no)}/file" target="_blank" rel="noopener">View screenshot ↗</a>` : '<br><small class="muted">no screenshot</small>'}</div>` : ''}
      </div>
      <div class="olines">${o.items.map((i) => `<div class="ci">${i.image ? `<img src="${esc(i.image)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'noimg'}))">` : '<span class="noimg"></span>'}<div style="flex:1"><b>${esc(i.name)}</b><br><small class="muted">id ${esc(i.productId)}${[i.shade, i.size].filter(Boolean).map((x) => ` · ${esc(x)}`).join('')}</small></div><div class="r">${i.quantity} × ${tk(i.unitPrice)}${i.discount ? `<br><small class="muted">−${tk(i.discount)}</small>` : ''}</div></div>`).join('')}</div>
      <div class="osum"><span>Subtotal ${tk(o.subtotal)}</span>${o.discount ? `<span>Discount −${tk(o.discount)}${o.discounts.length ? ` (${esc(o.discounts.join(', '))})` : ''}</span>` : ''}<span>Delivery ${tk(o.shipping)}</span><b>Total ${tk(o.total)}</b></div>
      <div class="oacts">${btn(o, 'confirmed', '✓ Confirmed')}${btn(o, 'entered', 'Entered in billing')}${btn(o, 'cancelled', 'Cancel', 'bad')}${btn(o, 'new', 'Back to new')}
        <input class="onote" data-note="${esc(o.no)}" placeholder="Note (saved when you leave the box)" value="${esc(o.note || '')}"></div>
    </div>`).join('') : '<div class="box empty">No orders here.</div>'}`;
  },
  async incomplete() {
    const st = new URLSearchParams(location.hash.split('?')[1] || '').get('status') || 'new';
    const d = await api(`incomplete?status=${st === 'all' ? '' : st}`);
    ibadge(d.counts.waiting);
    const L = { new: 'Not ordered', called: 'Called', closed: 'Closed', ordered: 'Ordered' };
    const P = { new: 'warn', called: 'blue', closed: 'bad', ordered: 'ok' };
    const chip = (k, label, n) => `<a class="chip ${st === k ? 'on' : ''}" href="#incomplete?status=${k}">${label}${n != null ? ` <b>${n}</b>` : ''}</a>`;
    const btn = (x, k, label, cls = '') => (x.status === k || x.status === 'ordered' ? '' : `<button class="mini ${cls}" data-ist="${esc(k)}" data-id="${esc(x.id)}">${label}</button>`);
    const who = (x) => x.f.name || x.u?.name || '';
    const ph = (x) => x.f.phone || x.u?.phone || '';
    return `<p class="muted small">Customers who started filling in the checkout but did not place the order (a box left empty, or they left the page). Call them to finish the order. Prices are what their screen showed — check them when you enter the order.</p>
    <div class="chips">${chip('new', 'Not ordered', d.counts.new)}${chip('called', 'Called', d.counts.called)}${chip('closed', 'Closed', d.counts.closed)}${chip('ordered', 'Ordered later', d.counts.ordered)}${chip('all', 'All')}</div>
    ${d.drafts.length ? d.drafts.map((x) => `<div class="ocard ${x.status === 'new' ? '' : x.status === 'called' ? 'confirmed' : x.status === 'ordered' ? 'entered' : 'cancelled'}">
      <div class="ohead"><div>${x.filling ? '<span class="pill blue">● Still filling in</span>' : `<span class="pill ${P[x.status]}">${L[x.status]}</span>`}${x.order ? ` <a href="#orders?status=all"><b>${esc(x.order)}</b></a>` : ''}${x.u ? ' <span class="pill blue">Signed in</span>' : ' <span class="pill">Guest</span>'}<br><small class="muted">started ${when(x.at)} · last change ${ago(x.updated)}</small></div><div class="r">${x.total ? `<b class="ototal">~${tk(x.total)}</b><br>` : ''}<small class="muted">${esc(x.paymentLabel)}</small></div></div>
      ${x.missing.length && x.status !== 'ordered' ? `<div class="small" style="margin:6px 0">Missing: ${x.missing.map((m) => `<span class="pill bad">${esc(m)}</span>`).join(' ')}</div>` : ''}
      <div class="ogrid">
        <div><small class="muted">Customer</small><br>${who(x) ? `<b>${esc(who(x))}</b>` : '<span class="muted">(no name)</span>'}<br>${ph(x) ? `<a href="tel:${esc(ph(x))}">${esc(ph(x))}</a>` : '<span class="muted">(no phone)</span>'}</div>
        <div><small class="muted">Address${x.shippingLabel ? ` · ${esc(x.shippingLabel)}` : ''}</small><br>${x.f.address ? esc(x.f.address) : '<span class="muted">(empty)</span>'}${x.f.landmark ? `<br><small>Landmark: ${esc(x.f.landmark)}</small>` : ''}</div>
        ${x.f.sender || x.f.txid ? `<div><small class="muted">Payment</small><br>${x.f.sender ? `From <b>${esc(x.f.sender)}</b><br>` : ''}${x.f.txid ? `TrxID <code>${esc(x.f.txid)}</code>` : ''}</div>` : ''}
        <div><small class="muted">IP</small><br><code>${esc(x.ip || '')}</code>${x.f.coupon ? `<br><small>Coupon: ${esc(x.f.coupon)}</small>` : ''}</div>
      </div>
      <div class="olines">${x.items.map((i) => `<div class="ci">${i.image ? `<img src="${esc(i.image)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'noimg'}))">` : '<span class="noimg"></span>'}<div style="flex:1"><b>${esc(i.name || `#${i.productId}`)}</b><br><small class="muted">id ${esc(i.productId)}${[i.shade, i.size].filter(Boolean).map((v) => ` · ${esc(v)}`).join('')}</small></div><div class="r">${i.quantity} × ${tk(i.price)}</div></div>`).join('')}</div>
      <div class="oacts">${btn(x, 'called', '📞 Called')}${btn(x, 'closed', 'Close', 'bad')}${btn(x, 'new', 'Back to not ordered')}
        <input class="onote" data-inote="${esc(x.id)}" placeholder="Note (saved when you leave the box)" value="${esc(x.note || '')}"></div>
    </div>`).join('') : '<div class="box empty">Nothing here.</div>'}`;
  },
  async visitors() {
    const q = new URLSearchParams(location.hash.split('?')[1] || '').get('q') || '';
    const d = await api(`visitors?q=${encodeURIComponent(q)}`);
    const ipCell = (x) => x.ips.map((i) => `<div class="ipline"><code>${esc(i.ip)}</code>${i.ip === d.you ? ' <span class="pill blue">you</span>' : ''} ${i.banned
      ? `<span class="pill bad">Banned</span>`
      : `<button class="mini bad" data-ban="${esc(i.ip)}" data-who="${esc(x.u?.name || x.u?.phone || 'Guest')}">Ban</button>`}</div>`).join('') || '<span class="muted">—</span>';
    return `<div class="cards"><div class="card"><small>Visitors</small><b>${n0(d.total)}</b></div><div class="card"><small>Signed in</small><b>${n0(d.signedIn)}</b></div><div class="card"><small>Guests (not signed up)</small><b>${n0(d.guests)}</b></div><div class="card hi"><small>Banned IPs</small><b>${d.bans.length}</b></div></div>
    <h2>Banned IPs <small class="muted">(cannot open garnishhunt.com from any browser)</small></h2>
    <form class="filters" id="banf"><input name="ip" placeholder="IP to ban, e.g. 103.1.2.3" required><input name="note" placeholder="Reason (optional)"><button class="btn" style="width:auto">Ban IP</button></form>
    ${d.bans.length ? table(['IP', 'Who / reason', 'Banned', ''], d.bans.slice().reverse().map((b) => `<tr><td><code>${esc(b.ip)}</code></td><td>${esc(b.who || '')}${b.who && b.note ? ' · ' : ''}${esc(b.note || '')}</td><td>${when(b.at)}</td><td class="r"><button class="mini" data-unban="${esc(b.ip)}">Unban</button></td></tr>`)) : '<div class="box empty">No banned IPs.</div>'}
    <h2>All visitors <small class="muted">(signed-in customers and guests, newest first)</small></h2>
    <form class="filters" id="vf"><input name="q" placeholder="Search name, phone or IP" value="${esc(q)}"><button class="btn" style="width:auto">Search</button></form>
    <p class="muted small">Your own IP right now: <code>${esc(d.you)}</code></p>
    ${table(['Visitor', 'IP', 'Device', '#Pages', 'Cart / orders', 'From', 'Last page', 'Last seen'], d.rows.map((x) => `<tr class="${x.banned ? 'banned' : ''}"><td>${x.u ? `<b>${esc(x.u.name || '')}</b>${x.u.phone ? `<br><a href="tel:${esc(x.u.phone)}"><small>${esc(x.u.phone)}</small></a>` : ''}` : `<span class="muted">Guest</span><br><small class="muted">${esc(x.v.slice(0, 8))}</small>`}</td>
      <td>${ipCell(x)}</td><td>${esc(x.d)}</td><td class="r">${n0(x.views)}</td><td>${x.orders ? `<span class="pill ok">${x.orders} order${x.orders > 1 ? 's' : ''} · ${tk(x.revenue)}</span>` : x.adds ? `<span class="pill warn">${x.adds} added</span>` : '<span class="muted">—</span>'}</td><td>${esc(x.src)}</td><td><code>${esc(x.page)}</code></td><td>${ago(x.last)}</td></tr>`))}
    ${d.total > 500 ? '<p class="muted small">Showing the newest 500 — search to find others.</p>' : ''}`;
  },
  async signups() {
    const d = await api('signups'); const t = d.totals;
    const C = { ad: ['ok', 'Ad'], social: ['blue', 'Facebook / Instagram'], search: ['blue', 'Search'], direct: ['warn', 'Direct'], other: ['blue', 'Other'] };
    return `<div class="cards">
      <div class="card hi"><small>New sign-ups</small><b>${n0(t.total)}</b></div>
      <div class="card"><small>From ads</small><b>${n0(t.ad)}</b></div>
      <div class="card"><small>Facebook / Instagram</small><b>${n0(t.social)}</b></div>
      <div class="card"><small>Direct</small><b>${n0(t.direct)}</b></div>
      <div class="card"><small>Search &amp; other</small><b>${n0(t.search + t.other)}</b></div>
      <div class="card"><small>Ordered after signing up</small><b>${n0(t.ordered)}</b></div>
    </div>
    <h2>Where sign-ups came from</h2>
    ${table(['Source', '#Sign-ups', '#Ordered', '#Revenue'], d.bySource.map((x) => `<tr><td><span class="pill ${C[x.channel][0]}">${esc(C[x.channel][1])}</span> <b>${esc(x.source)}</b></td><td class="r">${n0(x.n)}</td><td class="r">${n0(x.ordered)}</td><td class="r">${tk(x.revenue)}</td></tr>`))}
    <h2>New customers <small class="muted">(newest first)</small></h2>
    ${table(['When', 'Customer', 'Came from', 'First page', 'Device', 'Ordered'], d.list.map((x) => `<tr><td>${when(x.t)}</td><td>${x.name ? `<b>${esc(x.name)}</b>` : '<span class="muted">(name not seen yet)</span>'}${x.phone ? `<br><a href="tel:${esc(x.phone)}"><small>${esc(x.phone)}</small></a>` : ''}</td>
      <td><span class="pill ${C[x.channel][0]}">${esc(C[x.channel][1])}</span><br><small>${esc(x.source)}${x.detail ? ` · ${esc(x.detail)}` : ''}</small></td><td>${x.landing ? `<code>${esc(x.landing)}</code>` : '—'}</td><td>${esc(x.device)}</td>
      <td>${x.orders ? `<span class="pill ok">${x.orders} · ${tk(x.revenue)}</span>` : '<span class="muted">not yet</span>'}</td></tr>`))}
    <p class="muted small">"Ad" needs the UTM link on your ads (Sources &amp; ads tab has the text to paste). Facebook adds its own code to every link, so without UTM an ad and a normal post both show as "Facebook / Instagram".</p>`;
  },
  async products() {
    const p = await api('products');
    return `<h2>Products</h2>${table(['Product', '#Views', '#Added', '#Checkout', '#Orders', '#Qty sold', '#Revenue', '#Add rate'], p.map((x) => `<tr><td>${esc(x.name)}<br><small class="muted">id ${esc(x.id)}</small></td><td class="r">${n0(x.views)}</td><td class="r">${n0(x.adds)}</td><td class="r">${n0(x.checkouts)}</td><td class="r">${n0(x.bought)}</td><td class="r">${n0(x.qty)}</td><td class="r"><b>${tk(x.revenue)}</b></td><td class="r">${x.views ? `${Math.round((x.adds / x.views) * 100)}%` : '—'}</td></tr>`))}`;
  },
  async sources() {
    const s = await api('sources');
    const row = (x) => `<tr><td><b>${esc(x.name)}</b></td><td class="r">${n0(x.sessions)}</td><td class="r">${n0(x.adds)}</td><td class="r">${n0(x.orders)}</td><td class="r"><b>${tk(x.revenue)}</b></td><td class="r">${x.sessions ? `${Math.round((x.orders / x.sessions) * 1000) / 10}%` : '—'}</td></tr>`;
    return `<h2>Where visitors came from</h2>${table(['Source', '#Visits', '#Add to cart', '#Orders', '#Revenue', '#Conversion'], s.sources.map(row))}
    <h2>Ad campaigns <small class="muted">(from utm_campaign · utm_content in ad links)</small></h2>${table(['Campaign · ad', '#Visits', '#Add to cart', '#Orders', '#Revenue', '#Conversion'], s.campaigns.map(row))}
    <p class="muted small">Tip: in Meta Ads → Ad → Tracking → URL parameters, add <code>utm_source=facebook&amp;utm_medium=paid&amp;utm_campaign={{campaign.name}}&amp;utm_content={{ad.name}}</code> so every ad shows up here by name.</p>
    <h2>Top pages</h2>${table(['Page', '#Views'], s.pages.map((x) => `<tr><td><code>${esc(x.p)}</code></td><td class="r">${n0(x.n)}</td></tr>`))}`;
  },
  async carts() {
    const c = await api('carts');
    const counts = { active: 0, abandoned: 0, ordered: 0 }; c.forEach((x) => counts[x.status]++);
    const label = { active: '<span class="pill blue">Shopping now</span>', abandoned: '<span class="pill bad">Abandoned</span>', ordered: '<span class="pill ok">Ordered</span>' };
    return `<div class="cards"><div class="card"><small>Shopping now</small><b>${counts.active}</b></div><div class="card hi"><small>Abandoned carts</small><b>${counts.abandoned}</b></div><div class="card"><small>Ordered</small><b>${counts.ordered}</b></div>
      <div class="card"><small>Value in abandoned carts</small><b>${tk(c.filter((x) => x.status === 'abandoned').reduce((s, x) => s + x.value, 0))}</b></div></div>
    <h2>Where carts come from <small class="muted">(guests and signed-in customers)</small></h2>
    ${(() => { // carts grouped by source: direct, ads, Google, Facebook / Instagram …
      const by = new Map();
      for (const x of c) {
        const k = x.source ? x.source.label : 'Unknown';
        const g = by.get(k) || { k, carts: 0, guests: 0, users: 0, value: 0, ordered: 0 };
        g.carts++; g[x.u ? 'users' : 'guests']++; g.value += x.value; if (x.status === 'ordered') g.ordered++;
        by.set(k, g);
      }
      const rows = [...by.values()].sort((a, b) => b.carts - a.carts);
      return table(['Source', '#Carts', '#Guests', '#Signed in', '#Ordered', '#Value'], rows.map((g) => `<tr><td><b>${esc(g.k)}</b></td><td class="r">${n0(g.carts)}</td><td class="r">${n0(g.guests)}</td><td class="r">${n0(g.users)}</td><td class="r">${n0(g.ordered)}</td><td class="r">${tk(g.value)}</td></tr>`));
    })()}
    <h2>Customers' carts <small class="muted">(signed-in customers and guests; abandoned = untouched for 1 hour)</small></h2>
    ${c.length ? c.map((x) => `<div class="cartcard ${x.status}"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><div><b>${esc(x.u?.name || 'Guest')}</b> ${x.u ? '' : '<span class="pill blue">guest</span>'} ${x.u?.phone ? `· <a href="tel:${esc(x.u.phone)}">${esc(x.u.phone)}</a>` : ''}<br><small class="muted">updated ${ago(x.updated)}</small>
      <div class="cart-meta">${x.ip ? `<span>🌐 IP <b>${esc(x.ip)}</b></span>` : ''}${!x.u && x.g ? `<span class="guest-id">👤 Guest${x.g.name ? ` <b>${esc(x.g.name)}</b>` : ''}${x.g.phone ? ` · <a href="tel:${esc(x.g.phone)}"><b>${esc(x.g.phone)}</b></a>` : ''} <small class="muted">(from cookies)</small></span>` : ''}<span>📍 Source <b>${esc(x.source ? x.source.label : 'Unknown')}</b>${x.source?.detail ? ` · ${esc(x.source.detail)}` : ''}</span>${x.d ? `<span>📱 ${esc(x.d)}</span>` : ''}</div></div><div class="r">${label[x.status]}<br><b>${tk(x.value)}</b></div></div>
      ${x.items.map((i) => `<div class="ci">${i.image ? `<img src="${esc(i.image)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'noimg'}))">` : '<span class="noimg"></span>'}<div style="flex:1"><b>${esc(i.name || `#${i.id}`)}</b><br><small class="muted">${[i.shade, i.size].filter(Boolean).map(esc).join(' · ')}</small></div><div class="r">${i.qty} × ${tk(i.price)}</div></div>`).join('')}</div>`).join('') : '<div class="box empty">No carts yet. Carts appear here when customers or guests add products.</div>'}`;
  },
  async searches() {
    const s = await api('searches');
    const person = (u) => (u ? `${esc(u.name || '')}${u.phone ? `${u.name ? '<br>' : ''}<a href="tel:${esc(u.phone)}"><small>${esc(u.phone)}</small></a>` : ''}` : '<span class="muted">Guest</span>');
    const then = (t) => (t === 'ordered' ? '<span class="pill ok">Ordered</span>' : t ? '<span class="pill warn">Added to cart</span>' : '<span class="muted">—</span>');
    const nf = s.notFound || { total: 0, top: [], recent: [] };
    return `<h2>🚫 Not found searches <small class="muted">(searches that showed no products · kept for good)</small></h2>
    <p class="nf-bar"><b>${n0(nf.total)}</b> search${nf.total === 1 ? '' : 'es'} found nothing in this period
      <a class="btn sm" href="/api/searches-notfound.csv?range=${encodeURIComponent($range.value)}" download>⬇ Export CSV</a>
      <a class="btn sm ghost" href="/api/searches-notfound.csv?range=all" download>⬇ Export all</a></p>
    ${table(['Search', '#Times', '#Visitors', 'Last'], nf.top.map((x) => `<tr><td><b>${esc(x.q)}</b></td><td class="r">${n0(x.n)}</td><td class="r">${n0(x.visitors)}</td><td>${ago(x.last)}</td></tr>`))}
    <details class="nf-all"><summary>Every not found search (newest first)</summary>
    ${table(['When', 'Search', 'Customer', 'Device', 'From', 'IP'], nf.recent.map((r) => `<tr><td>${when(r.t)}</td><td><b>${esc(r.q)}</b></td><td>${person(r.u)}</td><td>${esc(r.dev || '')}</td><td>${esc(r.from)}</td><td><small>${esc(r.ip || '')}</small></td></tr>`))}</details>
    <h2>Who searched what <small class="muted">(newest first)</small></h2>
    ${table(['When', 'Search', 'Customer', 'After searching', 'Device', 'From'], s.recent.map((r) => `<tr><td>${when(r.t)}</td><td><b>${esc(r.q)}</b></td><td>${person(r.u)}</td><td>${then(r.then)}</td><td>${esc(r.d)}</td><td>${esc(r.src)}</td></tr>`))}
    <h2>Most searched</h2>
    ${table(['Search', '#Times', 'Customers', 'Last'], s.top.map((x) => `<tr><td><b>${esc(x.q)}</b></td><td class="r">${n0(x.n)}</td><td>${x.people.map((u) => esc(u.name || u.phone)).join(', ')}${x.guests ? `${x.people.length ? ' + ' : ''}<span class="muted">${x.guests} guest${x.guests > 1 ? 's' : ''}</span>` : ''}</td><td>${ago(x.last)}</td></tr>`))}`;
  },
  async events() {
    const q = new URLSearchParams(location.hash.split('?')[1] || '');
    const day = q.get('day') || new Date(Date.now() + 6 * 3600000).toISOString().slice(0, 10);
    const d = await api(`events?day=${encodeURIComponent(day)}&e=${encodeURIComponent(q.get('e') || '')}&q=${encodeURIComponent(q.get('q') || '')}`);
    return `<h2>Event log</h2>
    <form class="filters" id="ef"><input type="date" name="day" value="${esc(d.day)}"><select name="e"><option value="">All events</option>${Object.keys(EV).map((k) => `<option value="${k}" ${q.get('e') === k ? 'selected' : ''}>${EV[k]}</option>`).join('')}</select><input name="q" placeholder="Search (phone, product, page…)" value="${esc(q.get('q') || '')}"><button class="btn" style="width:auto">Show</button></form>
    <p class="muted small">${n0(d.total)} events${d.total > 300 ? ' · showing newest 300' : ''}</p>
    ${table(['Time', 'Event', 'Detail', 'Page', 'Source', 'Device', 'Customer'], d.rows.map((r) => `<tr><td>${when(r.t)}</td><td>${evPill(r.e)}</td><td>${esc(r.params?.content_name || (r.params?.search_string ? `“${r.params.search_string}”` : '') || (r.params?.order_id ? `order ${r.params.order_id}` : ''))}${r.params?.value ? ` · <b>${tk(r.params.value)}</b>` : ''}</td><td><code>${esc(r.p)}</code></td><td>${esc(r.src?.utm_source || (r.src?.fbclid ? 'facebook ad' : '') || r.r || 'direct')}</td><td>${esc(r.d)}</td><td>${esc(r.u?.name || '')}${r.u?.phone ? `<br><small>${esc(r.u.phone)}</small>` : ''}</td></tr>`))}`;
  },
};

function badge(n) { const b = document.getElementById('obadge'); if (!b) return; b.hidden = !n; b.textContent = n || ''; }
async function pollOrders() { try { const r = await fetch('/api/orders?status=new'); if (r.ok) badge((await r.json()).counts.new); } catch { /* ignore */ } }
function abadge(n) { const b = document.getElementById('abadge'); if (!b) return; b.hidden = !n; b.textContent = n || ''; }
async function pollAlerts() { try { const r = await fetch('/api/alerts?status=new'); if (r.ok) abadge((await r.json()).counts.new); } catch { /* ignore */ } }
pollAlerts(); setInterval(pollAlerts, 60000);
pollOrders(); setInterval(pollOrders, 60000);
function ibadge(n) { const b = document.getElementById('ibadge'); if (!b) return; b.hidden = !n; b.textContent = n || ''; }
async function pollIncomplete() { try { const r = await fetch('/api/incomplete?status=new'); if (r.ok) ibadge((await r.json()).counts.waiting); } catch { /* ignore */ } }
pollIncomplete(); setInterval(pollIncomplete, 60000);
let timer;
async function render() {
  clearTimeout(timer);
  const tab = (location.hash.slice(1).split('?')[0]) || 'overview';
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('on', a.dataset.t === tab));
  $range.disabled = ['live', 'carts', 'events', 'incomplete'].includes(tab);
  try { $view.innerHTML = await (views[tab] || views.overview)(); } catch (e) { if (e.message !== 'login') $view.innerHTML = '<p class="pad">Could not load — try again.</p>'; }
  if (tab === 'visitors' || tab === 'alerts') wireVisitors();
  if (tab === 'alerts') {
    const setA = (id, status) => fetch(`/api/alerts/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GH': '1' }, body: JSON.stringify({ status }) });
    $view.querySelectorAll('[data-ast]').forEach((b) => b.addEventListener('click', async () => { await setA(b.dataset.id, b.dataset.ast); render(); }));
    document.getElementById('allseen')?.addEventListener('click', async () => { await setA('all-new', 'seen'); render(); });
  }
  if (tab === 'orders') {
    $view.querySelectorAll('[data-ost]').forEach((b) => b.addEventListener('click', async () => {
      if (b.dataset.ost === 'cancelled' && !confirm(`Cancel order ${b.dataset.no}?`)) return;
      const r = await fetch(`/api/orders/${b.dataset.no}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GH': '1' }, body: JSON.stringify({ status: b.dataset.ost }) });
      if (r.ok) render(); else alert('Not saved');
    }));
    $view.querySelectorAll('[data-note]').forEach((i) => i.addEventListener('change', () => fetch(`/api/orders/${i.dataset.note}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GH': '1' }, body: JSON.stringify({ note: i.value }) })));
  }
  if (tab === 'incomplete') {
    $view.querySelectorAll('[data-ist]').forEach((b) => b.addEventListener('click', async () => {
      const r = await fetch(`/api/incomplete/${b.dataset.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GH': '1' }, body: JSON.stringify({ status: b.dataset.ist }) });
      if (r.ok) render(); else alert('Not saved');
    }));
    $view.querySelectorAll('[data-inote]').forEach((i) => i.addEventListener('change', () => fetch(`/api/incomplete/${i.dataset.inote}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GH': '1' }, body: JSON.stringify({ note: i.value }) })));
  }
  if (tab === 'events') document.getElementById('ef')?.addEventListener('submit', (ev) => { ev.preventDefault(); location.hash = `events?${new URLSearchParams(new FormData(ev.target))}`; });
  if (tab === 'live' || tab === 'carts') timer = setTimeout(render, 15000);
  if (((tab === 'orders' || tab === 'incomplete') && !document.querySelector('.onote:focus')) || tab === 'alerts') timer = setTimeout(render, 60000);
}
async function banCall(body) {
  const r = await fetch('/api/bans', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GH': '1' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 409 && confirm(`${d.error}\n\nBan it anyway?`)) return banCall({ ...body, confirmSelf: true });
  if (!r.ok) { alert(d.error || 'Failed'); return false; }
  return true;
}
function wireVisitors() {
  document.getElementById('vf')?.addEventListener('submit', (e) => { e.preventDefault(); location.hash = `visitors?${new URLSearchParams(new FormData(e.target))}`; });
  document.getElementById('banf')?.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    if (!confirm(`Ban ${f.get('ip')}? Nobody on that IP will be able to open garnishhunt.com.`)) return;
    if (await banCall({ ip: f.get('ip'), note: f.get('note') })) render();
  });
  $view.querySelectorAll('[data-ban]').forEach((b) => b.addEventListener('click', async () => {
    const note = prompt(`Ban ${b.dataset.ban} (${b.dataset.who})?\nNobody on this IP will be able to open garnishhunt.com.\n\nReason (optional):`, '');
    if (note === null) return;
    if (await banCall({ ip: b.dataset.ban, note, who: b.dataset.who })) render();
  }));
  $view.querySelectorAll('[data-unban]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(`Unban ${b.dataset.unban}?`)) return;
    if (await banCall({ ip: b.dataset.unban, action: 'unban' })) render();
  }));
}
window.addEventListener('hashchange', render);
$range.addEventListener('change', render);
render();
