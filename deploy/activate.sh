#!/bin/sh
set -eu
cd /opt/simulator
test -s index.next
site=/etc/nginx/conf.d/idm.chimera3d.top.conf
backup="$site.before-simulator.$(date +%Y%m%d%H%M%S)"
if ! grep -q 'location = /simulator {' "$site"; then
  test "$(grep -c '^    location / {' "$site")" = 1
  cp -p "$site" "$backup"
  sed -i '/^    location \/ {/i\    location = /simulator { return 301 /simulator/; }\n    location /simulator/ {\n        alias /opt/simulator/public/;\n        index index.html;\n        add_header Cache-Control "no-cache";\n    }\n' "$site"
  if ! nginx -t; then
    cp -p "$backup" "$site"
    exit 1
  fi
fi
mkdir -p public
if test -f public/index.html; then cp -p public/index.html index.previous; fi
chmod 644 index.next
mv index.next public/index.html
if test -f "$backup"; then
  if ! systemctl reload nginx; then
    cp -p "$backup" "$site"
    exit 1
  fi
fi
sha256sum public/index.html
