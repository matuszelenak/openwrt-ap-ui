#!/bin/sh
# Build the AP fork and install it on an OpenWrt access point over SSH.
#
#   scripts/deploy-ap.sh <ssh-host>        e.g. scripts/deploy-ap.sh AP
#
# Replaces /www/openwrt-ap-ui (the previous copy is kept as
# /www/openwrt-ap-ui.prev), installs the rpcd ACL and reloads rpcd so new logins
# get it (open sessions keep their old permissions until you sign in again).
#
# Also sets up the two small services the UI reads from:
#  - clientnames: client hostnames learned from DHCP. Installs udhcpsnoop (apk)
#    if missing and a dhcpsnoop config watching the "lan" uplink (an existing
#    /etc/config/dhcpsnoop is left alone).
#  - apmon: history graphs, known devices, events, LED, DFS state. Installs
#    lldpd (apk) if missing, so the UI can name the switch port the AP is on.
set -eu
HOST="${1:?usage: $0 <ssh-host>}"
cd "$(dirname "$0")/.."

npm run build

tar -C dist -cf - . | ssh "$HOST" '
  set -e
  rm -rf /www/openwrt-ap-ui.new && mkdir -p /www/openwrt-ap-ui.new
  tar -C /www/openwrt-ap-ui.new -xf -
  rm -rf /www/openwrt-ap-ui.prev
  [ -d /www/openwrt-ap-ui ] && mv /www/openwrt-ap-ui /www/openwrt-ap-ui.prev
  mv /www/openwrt-ap-ui.new /www/openwrt-ap-ui
'
tar -C openwrt/files -cf - usr/share/rpcd/acl.d/openwrt-ap-ui.json www/openwrt-ap-ui-home.html \
  | ssh "$HOST" 'tar -C / -xf - && /etc/init.d/rpcd reload'

tar -C openwrt/files-ap -cf - usr/sbin/clientnames etc/init.d/clientnames usr/sbin/apmon etc/init.d/apmon | ssh "$HOST" 'tar -C / -xf -'
scp -O -q openwrt/files-ap/etc/config/dhcpsnoop "$HOST:/tmp/dhcpsnoop.ap"
ssh "$HOST" '
  set -e
  chmod +x /usr/sbin/clientnames /etc/init.d/clientnames /usr/sbin/apmon /etc/init.d/apmon
  apk info -e udhcpsnoop >/dev/null || apk add udhcpsnoop
  apk info -e lldpd >/dev/null || apk add lldpd || echo "lldpd not installed: the uplink switch will not be shown"
  /etc/init.d/apmon enable; /etc/init.d/apmon restart
  grep -q "^config device" /etc/config/dhcpsnoop 2>/dev/null || cp /tmp/dhcpsnoop.ap /etc/config/dhcpsnoop
  rm -f /tmp/dhcpsnoop.ap
  [ -f /etc/config/apui ] || printf "%s\n" "# Client names set in the web interface: config alias / option mac / option name." > /etc/config/apui
  /etc/init.d/dhcpsnoop enable; /etc/init.d/dhcpsnoop restart
  /etc/init.d/clientnames enable; /etc/init.d/clientnames restart
'

echo "Deployed to $HOST. Previous UI kept at /www/openwrt-ap-ui.prev."
