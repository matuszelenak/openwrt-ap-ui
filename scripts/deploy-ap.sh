#!/bin/sh
# Build the AP fork and install it on an OpenWrt access point over SSH.
#
#   scripts/deploy-ap.sh <ssh-host>        e.g. scripts/deploy-ap.sh AP
#
# Replaces /www/untangled (the previous copy is kept as /www/untangled.prev),
# installs the fork's rpcd ACL and reloads rpcd so new logins get it (open
# sessions keep their old permissions until you sign in again).
#
# Also sets up client-name learning: installs udhcpsnoop (apk) if missing,
# the clientnames service, and a dhcpsnoop config watching the "lan" uplink
# (an existing /etc/config/dhcpsnoop is left alone).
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

tar -C openwrt/files-ap -cf - usr/sbin/clientnames etc/init.d/clientnames | ssh "$HOST" 'tar -C / -xf -'
scp -O -q openwrt/files-ap/etc/config/dhcpsnoop "$HOST:/tmp/dhcpsnoop.ap"
ssh "$HOST" '
  set -e
  chmod +x /usr/sbin/clientnames /etc/init.d/clientnames
  apk info -e udhcpsnoop >/dev/null || apk add udhcpsnoop
  grep -q "^config device" /etc/config/dhcpsnoop 2>/dev/null || cp /tmp/dhcpsnoop.ap /etc/config/dhcpsnoop
  rm -f /tmp/dhcpsnoop.ap
  /etc/init.d/dhcpsnoop enable; /etc/init.d/dhcpsnoop restart
  /etc/init.d/clientnames enable; /etc/init.d/clientnames restart
'

echo "Deployed to $HOST. Previous UI kept at /www/untangled.prev."
