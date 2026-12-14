# OpenWrt package for OpenWRT-AP-UI.
#
# One architecture-independent package: the prebuilt UI, the rpcd ACL, and the
# two ucode services the UI reads from (clientnames, apmon). Its dependencies
# pull in everything else, so on a stock image `apk add openwrt-ap-ui` (from
# the release feed) is the whole install.
#
# CI (.github/workflows/package.yml) assembles the feed directory this Makefile
# expects:
#     Makefile                  this file
#     files/                    ../files (ACL, default-page stub, uci-defaults)
#                               plus the built UI under files/www/openwrt-ap-ui/
#     files-ap/                 ../files-ap (services, their defaults)
include $(TOPDIR)/rules.mk

PKG_NAME:=openwrt-ap-ui
PKG_VERSION:=0.2.1
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-or-later
PKG_MAINTAINER:=matuszelenak

include $(INCLUDE_DIR)/package.mk

define Package/openwrt-ap-ui
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=Web Servers/Proxies
  TITLE:=Web interface for an OpenWrt access point
  URL:=https://github.com/matuszelenak/openwrt-ap-ui
  # uhttpd + rpcd and its modules: serving the UI, /ubus, sessions, file ops,
  #   Wi-Fi status/scan (iwinfo), package list + sysupgrade (rpcsys).
  # cgi-io: firmware and backup upload/download. px5g: self-signed HTTPS cert.
  # ucode + modules: the clientnames and apmon services.
  # udhcpsnoop: DHCP mirror clientnames learns hostnames from.
  # lldpd: which switch port the AP is plugged into. iw: channel/DFS state.
  DEPENDS:=+uhttpd +uhttpd-mod-ubus +rpcd +rpcd-mod-file +rpcd-mod-luci \
	+rpcd-mod-iwinfo +rpcd-mod-rpcsys +cgi-io +px5g \
	+ucode +ucode-mod-ubus +ucode-mod-uloop +ucode-mod-fs +ucode-mod-uci \
	+udhcpsnoop +lldpd +iw
  PKGARCH:=all
endef

define Package/openwrt-ap-ui/description
  A web interface for an OpenWrt device used as a plain access point: SSIDs
  and their VLANs, clients with history, radios, channel scan, events, the
  management address. Served by uhttpd at /openwrt-ap-ui/ next to LuCI.

  Band steering is optional and needs 'usteer' plus a full wpad build
  (wpad-basic lacks 802.11v); the Radios page says what is missing.
endef

# Client names: an upgrade must not reset them.
define Package/openwrt-ap-ui/conffiles
/etc/config/apui
endef

# The UI is prebuilt with Vite; nothing to compile in the buildroot.
define Build/Compile
endef

define Package/openwrt-ap-ui/install
	$(INSTALL_DIR) $(1)/www/openwrt-ap-ui
	$(CP) ./files/www/openwrt-ap-ui/. $(1)/www/openwrt-ap-ui/
	$(INSTALL_DATA) ./files/www/openwrt-ap-ui-home.html $(1)/www/openwrt-ap-ui-home.html
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) ./files/usr/share/rpcd/acl.d/openwrt-ap-ui.json $(1)/usr/share/rpcd/acl.d/openwrt-ap-ui.json
	$(INSTALL_DIR) $(1)/usr/sbin
	$(INSTALL_BIN) ./files-ap/usr/sbin/clientnames $(1)/usr/sbin/clientnames
	$(INSTALL_BIN) ./files-ap/usr/sbin/apmon $(1)/usr/sbin/apmon
	$(INSTALL_DIR) $(1)/etc/init.d
	$(INSTALL_BIN) ./files-ap/etc/init.d/clientnames $(1)/etc/init.d/clientnames
	$(INSTALL_BIN) ./files-ap/etc/init.d/apmon $(1)/etc/init.d/apmon
	$(INSTALL_DIR) $(1)/etc/uci-defaults
	$(INSTALL_BIN) ./files/etc/uci-defaults/90-openwrt-ap-ui $(1)/etc/uci-defaults/90-openwrt-ap-ui
	$(INSTALL_BIN) ./files-ap/etc/uci-defaults/92-openwrt-ap-ui $(1)/etc/uci-defaults/92-openwrt-ap-ui
	$(INSTALL_DIR) $(1)/etc/config
	$(INSTALL_CONF) ./files-ap/etc/config/apui $(1)/etc/config/apui
	$(INSTALL_DIR) $(1)/lib/upgrade/keep.d
	$(INSTALL_DATA) ./files-ap/lib/upgrade/keep.d/openwrt-ap-ui $(1)/lib/upgrade/keep.d/openwrt-ap-ui
endef

$(eval $(call BuildPackage,openwrt-ap-ui))
