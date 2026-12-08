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
    <h2>Customers' carts <small class="muted">(signed-in customers; abandoned = untouched for 1 hour)</small></h2>
    ${c.length ? c.map((x) => `<div class="cartcard ${x.status}"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><div><b>${esc(x.u?.name || 'Guest')}</b> ${x.u?.phone ? `· <a href="tel:${esc(x.u.phone)}">${esc(x.u.phone)}</a>` : ''}<br><small class="muted">updated ${ago(x.updated)}</small></div><div class="r">${label[x.status]}<br><b>${tk(x.value)}</b></div></div>
      ${x.items.map((i) => `<div class="ci">${i.image ? `<img src="${esc(i.image)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'noimg'}))">` : '<span class="noimg"></span>'}<div style="flex:1"><b>${esc(i.name || `#${i.id}`)}</b><br><small class="muted">${[i.shade, i.size].filter(Boolean).map(esc).join(' · ')}</small></div><div class="r">${i.qty} × ${tk(i.price)}</div></div>`).join('')}</div>`).join('') : '<div class="box empty">No carts yet. Carts appear here when signed-in customers add products.</div>'}`;
  },
  async searches() {
    const s = await api('searches');
    const person = (u) => (u ? `${esc(u.name || '')}${u.phone ? `${u.name ? '<br>' : ''}<a href="tel:${esc(u.phone)}"><small>${esc(u.phone)}</small></a>` : ''}` : '<span class="muted">Guest</span>');
    const then = (t) => (t === 'ordered' ? '<span class="pill ok">Ordered</span>' : t ? '<span class="pill warn">Added to cart</span>' : '<span class="muted">—</span>');
    return `<h2>Who searched what <small class="muted">(newest first)</small></h2>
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

let timer;
async function render() {
  clearTimeout(timer);
  const tab = (location.hash.slice(1).split('?')[0]) || 'overview';
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('on', a.dataset.t === tab));
  $range.disabled = ['live', 'carts', 'events'].includes(tab);
  try { $view.innerHTML = await (views[tab] || views.overview)(); } catch (e) { if (e.message !== 'login') $view.innerHTML = '<p class="pad">Could not load — try again.</p>'; }
  if (tab === 'events') document.getElementById('ef')?.addEventListener('submit', (ev) => { ev.preventDefault(); location.hash = `events?${new URLSearchParams(new FormData(ev.target))}`; });
  if (tab === 'live' || tab === 'carts') timer = setTimeout(render, 15000);
}
window.addEventListener('hashchange', render);
$range.addEventListener('change', render);
render();
