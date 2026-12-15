# Garnish Hunt Tracking

Your own tracking dashboard for **garnishhunt.com** at **https://xyzxyz.track.garnishhunt.com**.
The website sends every event (page views, product views, add to cart, checkout, orders, searches, sign-ups, chat) here as
well as to Meta, plus the cart of each signed-in customer.

**Dashboard:** Overview (revenue, orders, visitors, conversion, shopping funnel, devices) · Live (who is on the site now) ·
⚠ Alerts (reused TrxIDs, order spam, copy/phishing sites, bots, password guessing, hacking attempts — with Ban IP) · Guest orders (orders from customers who are not signed in, price-checked with the shop) · Incomplete orders (checkouts where a box was left empty or the customer left without ordering — name, phone, address, cart, what is missing; marked “Ordered” if they finish) · Visitors (every signed-in customer and guest with their IP; **Ban IP**) · Sign-ups (new customers from ads / Facebook / direct / search, and who ordered) · Products (views → cart → orders → revenue) · Sources & ads (Facebook / Google / Instagram / direct and each ad campaign) ·
Carts (each signed-in customer's cart; shopping now / abandoned / ordered, with phone number) · Searches · Event log.

Plain Node.js, no packages. Data: one file per day in `DATA_DIR` (kept `KEEP_DAYS` days).

## First-time setup (once)

**1. DNS** — at your domain provider for garnishhunt.com add:

| Type | Name | Value |
|---|---|---|
| A | `xyzxyz.track` | `213.199.38.186` |

**2. Server** (SSH into the Contabo server as root):

```bash
cd /var/www && git clone https://github.com/johans23u-coder/trackgh.git gh-tracking
cd /var/www/gh-tracking && bash deploy/setup-server.sh
```

The script creates `.env` with a random dashboard password (it prints it — write it down), starts the app with pm2 on
port 4500, adds the nginx site for the subdomain and gets a free HTTPS certificate.

The repo is public, so the clone needs no password. Passwords and data live only in `.env` and `DATA_DIR` on the server, never in GitHub.

## Garnish Hunt Intelligence (/int)

`https://xyzxyz.track.garnishhunt.com/int` (same login). Phase 1: Overview (visitors, sessions, new / returning,
active engagement time, pages per visit, engagement / retention / discovery / search-success rates, trends, peak hours,
entry / exit pages, devices, browsers, OS, sources — with previous-period comparison and custom dates), Real-Time
Visitors + activity feed, Audience, Search Intelligence (zero / low results, CTR, positions, reformulations, misspellings,
Bangla / English / Banglish, trending, synonym & spelling groups), Product Engagement, Data Quality (+ event debugger),
Tracking & Privacy settings. Later phases are listed in the menu and fill in as they are built.

Phase 2 (website experience, `ghi-experience.js`): Visitor Journey Explorer (paths, next steps, loops, buying vs
non-buying visits, one-visit timeline), Customer Confusion Detector (signals + Customer Confusion Score), Website
Friction (score per page), Heatmaps (click/tap dots, dead & rage clicks, scroll reach, sections seen), Navigation
(regions, menu/footer, time & pages to first product, Product Findability Score), Filter Intelligence, Feature
Adoption, Mobile Experience (device comparison, small tap targets, pages wider than the screen) and Website
Performance (Core Web Vitals p75 by page / device / network, slower-than-last-week pages, slow files, grouped errors).
Saved day summaries carry a version; older ones are rebuilt automatically from the raw events.

Data: website GHI tracker → `POST /g` → `DATA_DIR/ghi-YYYY-MM-DD.ndjson`; finished days are summarised to
`ghi-summary-*.json`; synonyms in `ghi-synonyms.json`; data-quality counters in `ghi-quality.json`.
Staff exclusion: open `https://garnishhunt.com/?ghi_internal=1` once per staff browser.

## IP bans (one time)

Visitors → **Ban** writes `deny <ip>;` lines to `/etc/nginx/snippets/garnishhunt-bans.conf` and reloads nginx, so that IP
gets "403 Forbidden" on garnishhunt.com in every browser. Turn it on once:

```bash
cd /var/www/gh-tracking && bash deploy/enable-ip-bans.sh
```

It adds `include /etc/nginx/snippets/garnishhunt-bans.conf;` to the garnishhunt.com nginx site (backs up the old config,
and puts it back if nginx rejects the change). Single IPs or ranges like `103.1.2.0/24` (IPv4 /8 or smaller, IPv6 /16 or smaller).

## Updating

Same shape as the billing app:

```bash
cd /var/www/gh-tracking && git pull && pm2 restart gh-tracking
```

**Automatic deploy (optional):** add the repo secret `CONTABO_SSH_KEY` (the same private key the website repo uses).
Then every merge to `main` copies the files and restarts the app (`.github/workflows/deploy-contabo.yml`).

## Settings (`/var/www/gh-tracking/.env`)

`ADMIN_USER`, `ADMIN_PASSWORD` (dashboard login) · `PORT` (4500) · `ALLOWED_ORIGINS` · `DATA_DIR` · `KEEP_DAYS` ·
`TZ_OFFSET_MIN` (360 = Dhaka). After a change: `pm2 restart gh-tracking --update-env`.

## Facebook ads by name

Meta Ads → each ad → Tracking → URL parameters:
`utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.name}}&utm_content={{ad.name}}`
Then "Sources & ads" shows visits, carts, orders and revenue per campaign and ad.

## Tests
`npm test`
