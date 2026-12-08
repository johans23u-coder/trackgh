#!/usr/bin/env bash
# One-time setup on the Contabo server (run as root). Safe to run again.
set -euo pipefail
DOMAIN=xyzxyz.track.garnishhunt.com
APP=/var/www/gh-tracking
DATA=/var/www/gh-tracking-data

mkdir -p "$DATA"
cd "$APP"

# settings file (only created the first time)
if [ ! -f .env ]; then
  cp .env.example .env
  PASS=$(openssl rand -base64 18 | tr -d '/+=')
  SECRET=$(openssl rand -hex 32)
  sed -i "s|^ADMIN_PASSWORD=.*|ADMIN_PASSWORD=$PASS|; s|^SESSION_SECRET=.*|SESSION_SECRET=$SECRET|" .env
  echo "================================================="
  echo " Dashboard login:  admin  /  $PASS"
  echo " (saved in $APP/.env — change it there any time)"
  echo "================================================="
fi

# run it with pm2 (same as the website)
pm2 describe gh-tracking >/dev/null 2>&1 && pm2 restart gh-tracking --update-env || pm2 start server.js --name gh-tracking --cwd "$APP"
pm2 save

# nginx site for the subdomain
cp deploy/nginx-$DOMAIN.conf /etc/nginx/sites-available/$DOMAIN
ln -sf /etc/nginx/sites-available/$DOMAIN /etc/nginx/sites-enabled/$DOMAIN
nginx -t && systemctl reload nginx

# free HTTPS certificate (needs the DNS record to point here first)
if command -v certbot >/dev/null; then
  certbot --nginx -d $DOMAIN --non-interactive --agree-tos --register-unsafely-without-email --redirect || echo "certbot failed — check the DNS record, then run: certbot --nginx -d $DOMAIN"
else
  echo "certbot is not installed: apt install -y certbot python3-certbot-nginx && certbot --nginx -d $DOMAIN"
fi
curl -s http://127.0.0.1:4500/health && echo "  ← gh-tracking is running"
