'use strict';
// Garnish Hunt Intelligence dashboard (/int). Every number comes from /api/ghi/* (real collected data).
const $ = (id) => document.getElementById(id);
const $view = $('view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = (n) => (n == null ? '—' : Number(n).toLocaleString('en-IN'));
const tk = (n) => `৳${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const pc = (n) => (n == null ? '—' : `${n}%`);
const secs = (s) => (s == null ? '—' : s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`; };
const tip = (t) => `<span class="tip" tabindex="0" data-tip="${esc(t)}">?</span>`;

// ---- navigation (spec section 33); phase 1 sections are live, the rest are marked with their phase ----
const NAV = [
  ['Visitor Analytics', [['overview', 'Overview', 1], ['realtime', 'Real-Time Visitors', 1], ['audience', 'Audience Intelligence', 1], ['journeys', 'Visitor Journey Explorer', 2], ['intent', 'Visitor Intent', 3], ['returning', 'Returning Visitors', 3], ['segments', 'Visitor Segments', 4]]],
  ['Product & Discovery', [['search', 'Search Intelligence', 1], ['demand', 'Unmet Demand', 3], ['skincare', 'Skincare Trends', 3], ['products', 'Product Engagement', 1], ['hesitation', 'Product Hesitation', 3], ['filters', 'Filter Intelligence', 2], ['recs', 'Product Recommendations', 3]]],
  ['Website Experience', [['confusion', 'Customer Confusion Detector', 2], ['friction', 'Website Friction', 2], ['heatmaps', 'Heatmaps', 2], ['replay', 'Session Replay', 4], ['navigation', 'Navigation Intelligence', 2], ['features', 'Feature Adoption', 2], ['mobile', 'Mobile Experience', 2], ['performance', 'Website Performance', 2], ['feedback', 'Visitor Feedback', 3]]],
  ['Growth & Optimization', [['traffic', 'Traffic Quality', 3], ['content', 'Content Intelligence', 3], ['ab', 'A/B Testing', 4], ['opportunities', 'Website Opportunity Center', 4], ['insights', 'Automated Insights', 4], ['smartalerts', 'Smart Alerts', 4]]],
  ['Administration', [['reports', 'Custom Reports', 4], ['builder', 'Dashboard Builder', 4], ['quality', 'Data Quality', 1], ['tracking', 'Tracking Settings', 1], ['privacy', 'Privacy Settings', 1], ['access', 'Access Management', 4]]],
];
const PLANNED = {
  journeys: 'Every visit from landing page to exit: pages, active time per page, products, searches, cart steps; session timelines, path diagrams, common successful / unsuccessful journeys, loops and friction points.',
  intent: 'Behaviour-based visit types (casual browser, product researcher, brand-focused, price comparison, ingredient-focused, offer-focused, …) with confidence and the reason for each.',
  returning: 'Return visits, return intervals, revisited products and categories, retention cohorts, new vs returning behaviour.',
  segments: 'Saved visitor segments (device, source, behaviour, period) usable in every report.',
  demand: 'Products, brands, categories, ingredients, sizes and price ranges people look for but cannot find, with a Demand Opportunity Score and the evidence behind it.',
  skincare: 'Interest in skin types, concerns (acne, pigmentation, barrier, hydration, anti-aging, sun protection), ingredients, textures, fragrance-free, routines, mini vs full size and price ranges — aggregate only, never per person.',
  hesitation: 'Signals of purchase hesitation (repeat visits, switching between similar products, add/remove from cart, repeated ingredient / review checks) with a Product Hesitation Score and evidence.',
  filters: 'Most / least used filters, values, combinations, order, removals and resets, zero-result filter combinations, filter-to-product discovery, mobile filter use.',
  recs: 'Impressions, clicks, discovery and cart rate of related / recently viewed / similar product blocks, ignored recommendations and placement effectiveness.',
  confusion: 'Repeated failed searches, loops, backtracking, rage clicks, dead clicks, repeated refreshes, failed interactions, form validation failures; Customer Confusion Score with affected pages, devices and suggested fixes.',
  friction: 'Website Friction Score by page and component, with severity, frequency and evidence.',
  heatmaps: 'Click / tap, scroll-depth, section-visibility, dead-click and rage-click heatmaps by page, device, screen size, source and visitor type (normalized coordinates; no form inputs).',
  replay: 'Masked session replays (mouse, taps, scrolling, navigation, errors). Never records typed text, passwords, OTPs, addresses or payment details; checkout and account pages excluded.',
  navigation: 'Menu, mobile menu, homepage section, category, breadcrumb and footer use; navigation depth; time to first product; Product Findability Score.',
  features: 'Adoption of wishlist, search, filters, reviews, share, chat, related products and other features: eligible visitors, users, frequency, repeat use, errors.',
  mobile: 'Mobile engagement, tap failures, small tap targets, horizontal overflow, screen-size issues, mobile speed and browser compatibility.',
  performance: 'Real-user Core Web Vitals (LCP, INP, CLS, FCP, TTFB), page load, slow resources, JS / network / image errors, percentiles and regressions after deployments.',
  feedback: 'Optional contextual questions (“Did you find what you were looking for?”) with ratings, categories, missing information and feature requests.',
  traffic: 'Facebook / Instagram / Google organic and paid, direct, influencer and referral traffic quality, landing pages and a Traffic Quality Score.',
  content: 'Article and guide reading time, progress, FAQ use, banner impressions and clicks, content-to-product discovery and content gaps.',
  ab: 'Experiments with traffic split, sticky assignment, exposure, success and guardrail metrics, confidence intervals and rollback.',
  opportunities: 'Automatically generated improvement opportunities with evidence, affected visitors, priority, owner, status (New → Resolved) and before / after comparison.',
  insights: 'Rule-based and statistical insights in plain language with evidence, confidence and links; daily / weekly / monthly summaries.',
  smartalerts: 'Configurable alerts (errors, search failures, rage clicks, engagement drops, slow pages, abnormal traffic) with thresholds, cooldowns and recipients.',
  reports: 'Build and save custom reports: metrics, dimensions, filters, AND/OR conditions, grouping, charts, CSV / Excel export.',
  builder: 'Arrange your own dashboard widgets and templates.',
  access: 'Staff accounts with roles (owner, manager, marketing, support) and an audit log of who viewed or changed what.',
};

let current = 'overview'; let timer; let lastSuggestions = [];
function nav() {
  $('side').innerHTML = NAV.map(([g, items]) => `<details open><summary>${esc(g)}</summary>${items.map(([id, label, ph]) => `<a href="#${id}" data-id="${id}" class="${ph > 1 ? 'soon' : ''} ${id === current ? 'on' : ''}">${esc(label)}${ph > 1 ? `<span class="ph">Phase ${ph}</span>` : ''}</a>`).join('')}</details>`).join('');
}
function qs() {
  const r = $('range').value;
  if (r === 'custom' && $('from').value && $('to').value) return `from=${$('from').value}&to=${$('to').value}`;
  return `range=${r === 'custom' ? '7d' : r}`;
}
async function api(p) {
  const r = await fetch(`/api/ghi/${p}${p.includes('?') ? '&' : '?'}${qs()}`);
  if (r.status === 401) { location.reload(); throw new Error('login'); }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
const chg = (v, inverse) => (v == null ? '<span class="chg flat">no earlier data</span>' : `<span class="chg ${v === 0 ? 'flat' : (v > 0) !== !!inverse ? 'up' : 'down'}">${v > 0 ? '▲' : v < 0 ? '▼' : '•'} ${Math.abs(v)}% vs previous</span>`);
const kpi = (label, value, change, help, inverse) => `<div class="kpi"><small>${esc(label)} ${help ? tip(help) : ''}</small><b>${value}</b>${change !== undefined ? chg(change, inverse) : ''}</div>`;
const bars = (list, fmt = (x) => `${x.share}%`) => (list?.length ? `<div class="bars">${list.map((x) => `<div class="brow"><span title="${esc(x.name)}">${esc(x.name)}</span><span class="bt"><i style="width:${Math.max(2, x.share)}%"></i></span><span class="r">${fmt(x)}</span></div>`).join('')}</div>` : '<p class="muted small">No data yet for this period.</p>');
function lineChart(pts) {
  if (!pts?.length) return '<p class="muted small">No data yet.</p>';
  const W = 600; const Hh = 170; const max = Math.max(1, ...pts.map((p) => p.value)); const step = pts.length > 1 ? W / (pts.length - 1) : W;
  const xy = pts.map((p, i) => [pts.length > 1 ? i * step : W / 2, Hh - 22 - (p.value / max) * (Hh - 40)]);
  const every = Math.ceil(pts.length / 8);
  return `<div class="line"><svg viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none" role="img" aria-label="trend">
    <polyline fill="none" stroke="#c2185b" stroke-width="2.5" points="${xy.map((p) => p.join(',')).join(' ')}"/>
    <polygon fill="rgba(194,24,91,.08)" points="${xy[0][0]},${Hh - 22} ${xy.map((p) => p.join(',')).join(' ')} ${xy[xy.length - 1][0]},${Hh - 22}"/>
    ${xy.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="#c2185b"><title>${esc(pts[i].label)}: ${pts[i].value}</title></circle>`).join('')}
    ${pts.map((p, i) => (i % every === 0 ? `<text x="${xy[i][0]}" y="${Hh - 6}" font-size="11" text-anchor="middle" fill="#7a7276">${esc(p.label)}</text>` : '')).join('')}
  </svg></div>`;
}
const table = (heads, rows, empty = 'No data yet for this period.') => (rows.length ? `<div class="box scroll"><table><thead><tr>${heads.map((h) => `<th class="${h.startsWith('#') ? 'r' : ''}">${h.replace(/^#/, '')}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<div class="box empty">${empty}</div>`);
const header = (title, question) => `<h1>${esc(title)}</h1><p class="q">${esc(question)}</p>`;
const noData = (d) => (d.empty ? '<div class="notice info">No visits recorded for this period yet. Numbers appear as soon as visitors arrive (the website tracker must be live). This is <b>no activity recorded</b>, not missing data.</div>' : '');

const views = {
  async overview() {
    const d = await api('overview'); const c = d.cur; const ch = d.changes;
    return `${header('Overview', 'How many people visit, how engaged are they, and do they find products?')}
    <p class="fresh">${esc(d.range.from)} → ${esc(d.range.to)} · compared with ${esc(d.range.prevFrom)} → ${esc(d.range.prevTo)}</p>${noData(d)}
    <div class="kpis">
      ${kpi('Unique visitors', n0(c.visitors), ch.visitors, 'Different browsers (anonymous visitor id) with at least one visit.')}
      ${kpi('Sessions', n0(c.sessions), ch.sessions, 'Visits. A visit ends after 30 minutes without activity or when a new ad link is opened.')}
      ${kpi('New visitors', n0(c.newVisitors), ch.newVisitors, 'Visitors whose browser had never visited before.')}
      ${kpi('Returning visitors', n0(c.returningVisitors), ch.returningVisitors, 'Visitors who had visited before.')}
      ${kpi('Avg. active time / visit', secs(c.avgEngagementS), ch.avgEngagementS, 'Time the tab was visible AND the visitor scrolled, tapped or typed in the last 30 seconds — not just time the tab was open.')}
      ${kpi('Pages / visit', c.pagesPerSession ?? '—', ch.pagesPerSession, 'Page views ÷ sessions.')}
      ${kpi('Engagement rate', pc(c.engagementRate), ch.engagementRate, 'Visits with 10s+ active time, or 2+ pages, or a search, product view or add to cart ÷ all visits.')}
      ${kpi('Retention rate', pc(d.retentionRate), undefined, `Visitors of the previous period (${d.prevVisitors}) who came back in this period (${d.retained}).`)}
      ${kpi('Return frequency', c.returnFrequency ?? '—', ch.returnFrequency, 'Average visit number of returning visitors (e.g. 3 = on average their 3rd visit).')}
      ${kpi('Product discovery rate', pc(c.productDiscoveryRate), ch.productDiscoveryRate, 'Visits that opened at least one product page ÷ all visits.')}
      ${kpi('Search success rate', pc(c.searchSuccessRate), ch.searchSuccessRate, 'Searches that returned results AND were followed by a product click / view ÷ searches with a known result count.')}
      ${kpi('Add-to-cart rate', pc(c.cartRate), ch.cartRate, 'Visits with an add to cart ÷ all visits.')}
      ${kpi('Visits with errors', pc(c.errorSessions), ch.errorSessions, 'Visits where the visitor hit a JavaScript or loading error.', true)}
      ${kpi('Orders (tracked)', n0(c.orders), ch.orders, 'Orders placed in these visits (from the shop tracking).')}
    </div>
    <div class="grid2" style="margin-top:14px">
      <div class="panel"><h3>${esc(d.trendKind)}</h3>${lineChart(d.trend)}</div>
      <div class="panel"><h3>Peak visiting hours ${tip('Visits started per hour of day (Dhaka time).')}</h3>${d.peakHours.length ? `<p><b>${d.peakHours.map(esc).join(' · ')}</b></p>` : ''}${lineChart(d.hours.map((h) => ({ label: `${h.h}`, value: h.sessions })))}</div>
    </div>
    <div class="grid2" style="margin-top:14px">
      <div class="panel"><h3>Traffic sources</h3>${bars(d.sources, (x) => `${n0(x.count)}`)}</div>
      <div class="panel"><h3>Devices</h3>${bars(d.devices)}</div>
      <div class="panel"><h3>Entry pages ${tip('First page of each visit.')}</h3>${bars(d.entryPages, (x) => n0(x.count))}</div>
      <div class="panel"><h3>Exit pages ${tip('Last page seen in each visit.')}</h3>${bars(d.exitPages, (x) => n0(x.count))}</div>
    </div>
    <div class="notice info">Website friction, visitor satisfaction, website experience score, emerging interests and top improvement opportunities arrive with Phases 2–4 (they need click, scroll, performance and feedback tracking).</div>`;
  },
  async audience() {
    const d = await api('overview');
    return `${header('Audience Intelligence', 'Who visits — new or returning, which devices, browsers and systems, from where?')}${noData(d)}
    <div class="kpis">${kpi('New visitors', n0(d.cur.newVisitors), d.changes.newVisitors)}${kpi('Returning visitors', n0(d.cur.returningVisitors), d.changes.returningVisitors)}${kpi('Retention rate', pc(d.retentionRate))}</div>
    <div class="grid3" style="margin-top:14px">
      <div class="panel"><h3>Devices</h3>${bars(d.devices)}</div><div class="panel"><h3>Browsers</h3>${bars(d.browsers)}</div><div class="panel"><h3>Operating systems</h3>${bars(d.os)}</div>
    </div>
    <div class="panel" style="margin-top:14px"><h3>Traffic sources</h3>${bars(d.sources, (x) => `${n0(x.count)} · ${x.share}%`)}</div>
    <div class="notice">Location (division / district / city) is not shown: it needs an IP-location database on the server, which is not installed yet. No location is guessed.</div>`;
  },
  async realtime() {
    const d = await api('realtime');
    return `${header('Real-Time Visitors', 'Who is on the site right now and what are they doing?')}
    <div class="kpis">${kpi('Active now', n0(d.active.length), undefined, 'Visitors with any activity in the last 5 minutes.')}${kpi('Events · last 30 min', n0(d.last30))}</div>
    <h2>Active visitors</h2>
    ${table(['Visitor · visit', 'Now on', 'Stage', 'Time on site', 'Pages', 'Searches · products · filters', 'Device', 'Source', 'Visitor', 'Errors'], d.active.map((x) => `<tr class="${x.errors ? 'err' : ''}"><td><code>${esc(x.v)}</code><br><small class="muted">${esc(x.s)}</small></td><td><code>${esc(x.current)}</code></td><td><span class="pill ${x.stage === 'Ordered' ? 'ok' : x.stage === 'Checkout' || x.stage === 'Cart' ? 'warn' : 'blue'}">${esc(x.stage)}</span></td><td>${secs(x.durationS)}</td><td class="small">${n0(x.pageCount)}<br>${x.pages.map((p) => `<code>${esc(p)}</code>`).join(' › ')}</td><td class="small">${x.searches.map((s) => `🔍 ${esc(s)}`).join('<br>')}${x.products.length ? `<br>👁 ${x.products.map(esc).join(', ')}` : ''}${x.filters.length ? `<br>⚙ ${x.filters.map(esc).join(', ')}` : ''}</td><td class="small">${esc(x.dev)}<br>${esc(x.br)} · ${esc(x.os)}</td><td class="small">${esc(x.source)}</td><td class="small">${esc(x.visitor)}</td><td class="r">${x.errors || ''}</td></tr>`), 'Nobody active in the last 5 minutes.')}
    <h2>Activity feed</h2>
    ${table(['When', 'Visitor', 'What', 'Detail', 'Page', 'Device'], d.feed.map((f) => `<tr class="${f.error ? 'err' : ''} feed"><td>${ago(f.t)}</td><td><code>${esc(f.v)}</code></td><td>${esc(f.what)}</td><td>${esc(f.detail)}</td><td><code>${esc(f.path)}</code></td><td>${esc(f.dev)}</td></tr>`), 'No activity in the last 30 minutes.')}
    <p class="muted small">Anonymous ids only. Refreshes every 10 seconds.</p>`;
  },
  async search() {
    const d = await api('search'); const t = d.totals; lastSuggestions = d.suggestions;
    const termRow = (x) => `<tr><td><b>${esc(x.term)}</b>${x.grouped ? ' <span class="pill blue">group</span>' : ''}${x.variants.length > 1 ? `<br>${x.variants.map((v) => `<span class="tag">${esc(v)}</span>`).join('')}` : ''}</td><td class="r">${n0(x.searches)}</td><td class="r">${n0(x.visitors)}</td><td class="r">${x.zero ? `<b class="dot-bad">${x.zero}</b>` : 0}</td><td class="r">${pc(x.ctr)}</td><td class="r">${x.avgPos ?? '—'}</td><td class="r">${pc(x.discovery)}</td><td class="r">${pc(x.toCart)}</td><td class="r">${x.growth == null ? (x.prev === 0 ? '<span class="pill ok">new</span>' : '—') : `${x.growth > 0 ? '+' : ''}${x.growth}%`}</td><td>${esc(x.lang)}</td></tr>`;
    const heads = ['Search (grouped)', '#Searches', '#Visitors', '#No results', `#Click-through ${tip('Searches followed by a click on a result ÷ searches.')}`, `#Avg. position ${tip('Average position of the clicked result (1 = first).')}`, `#Found a product ${tip('Searches followed by a product click or product page view.')}`, `#To cart ${tip('Searches followed by an add to cart in the same visit.')}`, '#vs previous', 'Language'];
    return `${header('Search Intelligence', 'What do customers search for, and do they find it?')}
    <div class="kpis">
      ${kpi('Searches', n0(t.searches), t.prevSearches ? Math.round(((t.searches - t.prevSearches) / t.prevSearches) * 1000) / 10 : null)}
      ${kpi('Search success rate', pc(t.success), undefined, 'Searches with results followed by a product click / view ÷ searches with a known result count.')}
      ${kpi('No-result rate', pc(t.zeroRate), undefined, 'Searches that returned 0 products.')}
      ${kpi('Too few results', pc(t.lowRate), undefined, 'Searches with only 1–2 products.')}
      ${kpi('Click-through rate', pc(t.ctr))}
      ${kpi('Abandonment', pc(t.abandon), undefined, 'Searches with no result click and no product view afterwards.')}
      ${kpi('Search → cart', pc(t.toCart))}
      ${kpi('Results shown in', t.msAvg == null ? '—' : `${(t.msAvg / 1000).toFixed(1)}s`, undefined, 'Average time from the search page opening to the results being visible.')}
    </div>
    ${d.recommendations.length ? `<div class="panel" style="margin-top:14px"><h3>What to do</h3><ul class="recs">${d.recommendations.map((r) => `<li>${esc(r)}</li>`).join('')}</ul><p class="muted small">Based on the searches in this period. Suggestions, not proof of cause.</p></div>` : ''}
    <h2>Top searches</h2>${table(heads, d.terms.slice(0, 50).map(termRow))}
    <div class="grid2" style="margin-top:14px">
      <div class="panel"><h3>Trending ${tip('3+ searches and at least +50% vs the previous period (or new).')}</h3>${table(['Search', '#Now', '#Before'], d.trending.map((x) => `<tr><td>${esc(x.term)}</td><td class="r">${x.searches}</td><td class="r">${x.prev}</td></tr>`), 'Nothing trending yet.')}</div>
      <div class="panel"><h3>Languages</h3>${bars(d.languages, (x) => `${x.count} · ${x.share}%`)}<p class="muted small">“Banglish” is a best guess from common romanized Bangla words.</p></div>
    </div>
    <h2>Searches with no results</h2>${table(['Search', '#Times', '#Visitors', 'Variants'], d.zero.map((x) => `<tr><td><b>${esc(x.term)}</b></td><td class="r">${x.zero}</td><td class="r">${x.visitors}</td><td>${x.variants.map((v) => `<span class="tag">${esc(v)}</span>`).join('')}</td></tr>`), 'No failed searches in this period.')}
    <div class="grid2" style="margin-top:14px">
      <div class="panel"><h3>Reformulations ${tip('A different search typed within 2 minutes in the same visit — the first one probably did not work.')}</h3>${table(['First search', 'Then', '#Results'], d.reformulations.map((x) => `<tr><td>${esc(x.from)} <small class="muted">(${x.fromResults ?? '?'})</small></td><td>${esc(x.to)}</td><td class="r">${x.toResults ?? '?'}</td></tr>`), 'None yet.')}</div>
      <div class="panel"><h3>Possible misspellings</h3>${table(['Typed', 'Probably meant', '#Times'], d.misspell.map((x) => `<tr><td>${esc(x.term)}</td><td><b>${esc(x.suggestion)}</b></td><td class="r">${x.searches}</td></tr>`), 'None found yet.')}<h3 style="margin-top:12px">Repeated failed searches in one visit</h3>${table(['Visit', 'Searches with no results'], d.repeatedFail.map((x) => `<tr><td><code>${esc(x.s)}</code></td><td>${x.queries.map((q) => `<span class="tag">${esc(q)}</span>`).join('')}</td></tr>`), 'None yet.')}</div>
    </div>
    <h2>Synonyms, aliases &amp; spelling corrections</h2>
    <p class="muted small">Groups merge related searches in these reports (e.g. sunscreen = sunblock = sun cream = সানস্ক্রিন). To make the website's own search use them too, the same words need to be added to the products in the admin panel (search itself is not changed from here).</p>
    <div class="panel" id="syn">${d.suggestions.length ? `<p><b>Suggested groups</b> (from real searches): ${d.suggestions.map((g, i) => `<button class="mini" data-sug="${i}">+ ${esc(g.name)}: ${g.terms.map(esc).join(', ')}</button>`).join(' ')}</p>` : ''}
      <div id="synrows">${(d.synonyms.length ? d.synonyms : []).map((g) => synRow(g)).join('')}</div>
      <div class="syn-row"><button class="mini" id="synadd">+ Add group</button><span style="flex:1"></span><button class="btn" style="width:auto" id="synsave">Save groups</button><span id="synmsg" class="small muted"></span></div>
    </div>`;
  },
  async products() {
    const d = await api('products');
    return `${header('Product Engagement', 'Which products get attention, how long do people look, and do they add them to cart?')}
    ${table(['Product', '#Views', '#Unique viewers', `#Repeat viewers ${tip('Viewers who opened the product more than once in the same visit.')}`, `#Avg. active time ${tip('Active time on the product page (visible + interacting).')}`, '#Added to cart', `#View → cart ${tip('Visits that added it ÷ visits that viewed it.')}`, `#Exits here ${tip('Visits that ended on this product page.')}`, '#Exit rate'], d.products.map((p) => `<tr><td><b>${esc(p.name)}</b><br><small class="muted">${esc(p.slug)}</small></td><td class="r">${n0(p.views)}</td><td class="r">${n0(p.viewers)}</td><td class="r">${n0(p.repeatViewers)}</td><td class="r">${secs(p.avgActiveS)}</td><td class="r">${n0(p.adds)}</td><td class="r">${pc(p.viewToCart)}</td><td class="r">${n0(p.exits)}</td><td class="r">${pc(p.exitRate)}</td></tr>`))}
    <div class="notice info">Section views (ingredients, how to use, reviews), image zoom, gallery and share clicks arrive with Phase 2 (section-visibility and click tracking).</div>`;
  },
  async quality() {
    const d = await api('quality'); const t = d.totals;
    const st = { ok: ['dot-ok', 'Collecting normally'], stale: ['dot-warn', 'No GHI events for over 2 hours'], 'ghi-missing': ['dot-warn', 'Shop events arrive today but no GHI events — is the website tracker deployed?'], 'no-data': ['dot-bad', 'No events today at all'] }[d.status];
    return `${header('Data Quality', 'Is tracking working, and can the numbers be trusted?')}
    <div class="notice ${d.status === 'ok' ? 'info' : ''}"><b class="${st[0]}">●</b> ${esc(st[1])} · last event ${d.freshness.lastEventAt ? ago(d.freshness.lastEventAt) : 'never'} · ${n0(d.freshness.eventsToday)} GHI events and ${n0(d.freshness.shopEventsToday)} shop events today</div>
    <div class="kpis">
      ${kpi('Received', n0(t.received))}${kpi('Accepted', n0(t.accepted))}${kpi('Invalid', n0(t.invalid), undefined, 'Rejected by validation (unknown event, schema version, bad ids). Reasons below.')}${kpi('Duplicates dropped', n0(t.duplicate))}${kpi('Bots filtered', n0(t.bot))}${kpi('Internal (staff)', n0(t.internal), undefined, 'Events from browsers marked as staff with ?ghi_internal=1 — stored but left out of reports.')}${kpi('Rate-limited', n0(t.rateLimited))}${kpi('Clock off >10 min', n0(t.late), undefined, 'Events whose device clock differs from the server by more than 10 minutes. Server time is used.')}
    </div>
    <div class="grid2" style="margin-top:14px">
      <div class="panel"><h3>Events per hour today</h3>${lineChart(d.todayPerHour.map((h) => ({ label: String(h.h), value: h.n })))}</div>
      <div class="panel"><h3>Invalid event reasons</h3>${Object.keys(d.reasons).length ? table(['Reason', '#Count'], Object.entries(d.reasons).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${v}</td></tr>`)) : '<p class="muted small">None.</p>'}</div>
    </div>
    <h2>Tracking coverage by page type ${tip('Pages viewed vs pages that also reported active time. Low coverage = visitors left before the page reported, or tracking is broken there.')}</h2>
    ${table(['Page type', '#Page views', '#Engagement reports', '#Coverage'], d.coverage.map((c) => `<tr><td>${esc(c.tpl)}</td><td class="r">${n0(c.views)}</td><td class="r">${n0(c.engagement)}</td><td class="r">${pc(c.engagementCoverage)}</td></tr>`))}
    <h2>Per day</h2>${table(['Day', '#Received', '#Accepted', '#Invalid', '#Duplicate', '#Bot', '#Internal', '#Rate-limited'], d.perDay.map((x) => `<tr><td>${esc(x.day)}</td><td class="r">${x.received}</td><td class="r">${x.accepted}</td><td class="r">${x.invalid}</td><td class="r">${x.duplicate}</td><td class="r">${x.bot}</td><td class="r">${x.internal}</td><td class="r">${x.rateLimited}</td></tr>`))}
    <h2>Event debugger <small class="muted">(latest events reaching the server)</small></h2>
    ${table(['When', 'OK', 'Event', 'Page', 'Visitor', 'Data'], d.debug.map((x) => `<tr class="${x.ok ? '' : 'err'}"><td>${ago(x.t)}</td><td>${x.ok ? '✓' : `✗ ${esc(x.why)}`}</td><td>${esc(x.n || '')}${x.int ? ' <span class="pill warn">staff</span>' : ''}</td><td><code>${esc(x.path || '')}</code></td><td><code>${esc(x.v || '')}</code></td><td><code>${esc(JSON.stringify(x.m || {}).slice(0, 160))}</code></td></tr>`), 'Nothing received since the server started.')}
    <p class="muted small">On the website, add <code>?ghi_debug=1</code> to any page to see each event in the browser console.</p>`;
  },
  async tracking() {
    return `${header('Tracking Settings', 'How the website tracker works and how to exclude staff.')}
    <div class="panel"><h3>Exclude your own visits</h3><p>Open <code>https://garnishhunt.com/?ghi_internal=1</code> once on each staff phone / computer. That browser is then marked as staff: its events are kept but left out of every report. Undo with <code>?ghi_internal=0</code>.</p></div>
    <div class="panel" style="margin-top:12px"><h3>Debugger</h3><p><code>?ghi_debug=1</code> on any website page prints every event in the browser console; <code>?ghi_debug=0</code> turns it off. The Data Quality page shows what reaches the server.</p></div>
    <div class="panel" style="margin-top:12px"><h3>What is collected (Phase 1)</h3><ul><li>Visit start (new / returning, visit number, landing page, source)</li><li>Page views with page type, device, browser, system, screen size</li><li>Active time per page (visible + interacting)</li><li>Searches with result counts and clicked result position</li><li>Product clicks from lists</li><li>JavaScript and loading errors</li></ul><p class="muted small">Joined with the shop's existing product-view, cart and order events by anonymous visit id.</p></div>`;
  },
  async privacy() {
    return `${header('Privacy Settings', 'What is never collected and how long data is kept.')}
    <div class="panel"><ul>
      <li>Anonymous ids only (the same random id the website already uses). No fingerprinting, no cross-device matching.</li>
      <li>Never collected: typed form text, passwords, OTPs, addresses, payment details, chat messages.</li>
      <li>Search text is cleaned: phone numbers and e-mail addresses are replaced before sending.</li>
      <li>No skin or health condition is inferred about any person; skincare interest reports (Phase 3) are aggregate only.</li>
      <li>Nothing from GHI is sent to Meta or other ad platforms.</li>
      <li>Data stays on your server. Raw events are kept for <b>KEEP_DAYS</b> (set in <code>.env</code>, default 180 days) like the rest of the tracker.</li>
      <li>Only signed-in dashboard users can open /int and its data.</li>
    </ul></div>
    <div class="notice">Bangladesh's Personal Data Protection Ordinance 2025 is opt-in for this kind of tracking. You chose not to show a consent banner — reconsider before adding session replay.</div>`;
  },
};
function planned(id) {
  const item = NAV.flatMap((g) => g[1]).find((x) => x[0] === id);
  return `${header(item[1], 'Planned')}<div class="planned"><p><span class="pill warn">Phase ${item[2]}</span> This section is part of Phase ${item[2]} and will show:</p><p>${esc(PLANNED[id] || '')}</p><p class="muted small">No placeholder or sample numbers are shown — it fills with real data once its tracking is built.</p></div>`;
}

// ---- synonyms editor ----
function synRow(g = { name: '', terms: [], kind: 'synonym' }) {
  return `<div class="syn-row"><input class="sname" placeholder="Group name (e.g. sunscreen)" value="${esc(g.name)}"><input class="terms" placeholder="Words, comma separated: sunblock, sun cream, সানস্ক্রিন" value="${esc((g.terms || []).join(', '))}"><select class="skind"><option value="synonym" ${g.kind !== 'spelling' ? 'selected' : ''}>Synonyms / aliases</option><option value="spelling" ${g.kind === 'spelling' ? 'selected' : ''}>Spelling corrections</option></select><button class="mini bad" data-del>Remove</button></div>`;
}
function wireSyn(sugs) {
  const rows = $('synrows'); if (!rows) return;
  $('synadd').onclick = () => rows.insertAdjacentHTML('beforeend', synRow());
  rows.onclick = (e) => { if (e.target.matches('[data-del]')) e.target.closest('.syn-row').remove(); };
  document.querySelectorAll('[data-sug]').forEach((b) => (b.onclick = () => { rows.insertAdjacentHTML('beforeend', synRow(sugs[b.dataset.sug])); b.remove(); }));
  $('synsave').onclick = async () => {
    const synonyms = [...rows.querySelectorAll('.syn-row')].map((r) => ({ name: r.querySelector('.sname').value, terms: r.querySelector('.terms').value.split(',').map((x) => x.trim()).filter(Boolean), kind: r.querySelector('.skind').value })).filter((g) => g.name && g.terms.length);
    const r = await fetch('/api/ghi/synonyms', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GH': '1' }, body: JSON.stringify({ synonyms }) });
    $('synmsg').textContent = r.ok ? '✓ Saved' : 'Not saved'; if (r.ok) setTimeout(render, 600);
  };
}

async function render() {
  clearTimeout(timer);
  current = location.hash.slice(1) || 'overview';
  nav(); $('side').classList.remove('open');
  const fn = views[current];
  $('dates').style.visibility = ['realtime', 'tracking', 'privacy'].includes(current) ? 'hidden' : 'visible';
  if (!fn) { $view.innerHTML = planned(current); return; }
  try {
    let sugs = [];
    if (current === 'search') { $view.innerHTML = await fn(); sugs = lastSuggestions; wireSyn(sugs); }
    else $view.innerHTML = await fn();
  } catch (e) { if (e.message !== 'login') $view.innerHTML = `<div class="notice">Could not load this report (${esc(e.message)}). This is a loading problem, not “no data”.</div>`; }
  if (current === 'realtime') timer = setTimeout(render, 10000);
}
$('menuBtn').onclick = () => { const o = $('side').classList.toggle('open'); $('menuBtn').setAttribute('aria-expanded', String(o)); };
$('range').onchange = () => { $('custom').hidden = $('range').value !== 'custom'; if ($('range').value !== 'custom') render(); };
$('apply').onclick = () => render();
window.addEventListener('hashchange', render);
render();
