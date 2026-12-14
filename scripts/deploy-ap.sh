#!/bin/sh
# Build the AP fork and install it on an OpenWrt access point over SSH.
#
#   scripts/deploy-ap.sh <ssh-host>        e.g. scripts/deploy-ap.sh AP
#
# Replaces /www/untangled (the previous copy is kept as /www/untangled.prev),
# installs the fork's rpcd ACL (adds iwinfo freqlist + hostapd del_client) and
# reloads rpcd so new logins get it. Open sessions keep their old permissions
# until you sign in again.
set -eu
HOST="${1:?usage: $0 <ssh-host>}"
cd "$(dirname "$0")/.."

npm run build

tar -C dist -cf - . | ssh "$HOST" '
  set -e
  rm -rf /www/untangled.new && mkdir -p /www/untangled.new
  tar -C /www/untangled.new -xf -
  rm -rf /www/untangled.prev
  [ -d /www/untangled ] && mv /www/untangled /www/untangled.prev
  mv /www/untangled.new /www/untangled
'
ssh "$HOST" 'cat > /usr/share/rpcd/acl.d/untangled.json && /etc/init.d/rpcd reload' \
  < openwrt/files/usr/share/rpcd/acl.d/untangled.json

echo "Deployed to $HOST. Previous UI kept at /www/untangled.prev."
