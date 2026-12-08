#!/usr/bin/env bash
# One-time: make the garnishhunt.com nginx site use the ban list written by the dashboard (Visitors → Ban).
# Adds   include /etc/nginx/snippets/garnishhunt-bans.conf;   under each garnishhunt.com server_name line.
# Backs up every file it changes; if nginx rejects the result, everything is put back.
set -euo pipefail
SNIP=/etc/nginx/snippets/garnishhunt-bans.conf
LINE="include $SNIP;"
BACKUP=/root/nginx-backup-$(date +%Y%m%d-%H%M%S)

mkdir -p /etc/nginx/snippets
[ -f "$SNIP" ] || echo "# Managed by gh-tracking (Visitors → Ban)" > "$SNIP"

# real files (not symlinks) of sites that serve garnishhunt.com / www.garnishhunt.com (not the track subdomain)
mapfile -t FILES < <(grep -lE 'server_name[^;]*(^|[[:space:]])(www\.)?garnishhunt\.com' /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*.conf 2>/dev/null | xargs -r -n1 readlink -f | sort -u)
if [ ${#FILES[@]} -eq 0 ]; then echo "Could not find the garnishhunt.com nginx site. Add this line inside its server { } block(s) by hand:  $LINE"; exit 1; fi

mkdir -p "$BACKUP"
changed=0
for f in "${FILES[@]}"; do
  cp -a "$f" "$BACKUP/"
  if grep -qF "$SNIP" "$f"; then echo "already enabled: $f"; continue; fi
  # after every server_name line that names garnishhunt.com (and not *.track.garnishhunt.com)
  sed -i -E "/server_name[^;]*([[:space:]])(www\.)?garnishhunt\.com[[:space:];]/{ /track\.garnishhunt/! a\\    $LINE
}" "$f"
  echo "enabled in: $f"; changed=1
done

if nginx -t; then
  systemctl reload nginx
  echo "✓ IP bans are active for garnishhunt.com (backup of the old config: $BACKUP)"
else
  echo "nginx rejected the change — restoring the old config"
  for f in "${FILES[@]}"; do cp -a "$BACKUP/$(basename "$f")" "$f"; done
  nginx -t && systemctl reload nginx
  exit 1
fi
