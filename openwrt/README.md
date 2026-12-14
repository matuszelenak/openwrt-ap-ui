# Packaging

The interface ships as one architecture-independent apk, `openwrt-ap-ui`, defined in
[`ap/Makefile`](ap/Makefile) and built by `.github/workflows/package.yml` in the OpenWrt SDK. Its
dependencies (rpcd modules, ucode, udhcpsnoop, lldpd, iw, …) come from the official feeds, so
`apk add openwrt-ap-ui` is the whole install.

| Directory | What it holds |
|---|---|
| `files/` | the rpcd ACL (`usr/share/rpcd/acl.d/openwrt-ap-ui.json`), the redirect page used by "make this the default page" (`www/openwrt-ap-ui-home.html`) and `etc/uci-defaults/90-openwrt-ap-ui`, which turns on uhttpd's `/ubus` endpoint |
| `files-ap/` | the `clientnames` and `apmon` services, the empty client-name config `/etc/config/apui`, the uci-defaults that set up DHCP snooping, and the sysupgrade keep list |
| `ap/` | the package Makefile |

CI copies `files/`, `files-ap/` and the built UI (`dist/` as `files/www/openwrt-ap-ui/`) into a
local feed next to the Makefile, compiles it, and signs the feed index with the key described in
[`../keys/README.md`](../keys/README.md).

## Permissions

The ACL defines two groups. `openwrt-ap-ui` grants unrestricted UCI (it is an admin interface)
but only the file reads and commands the UI actually runs, each by exact path.
`openwrt-ap-ui-readonly` covers dashboards and logs, with no file access and UCI limited to
`system`. The stock root login (`list read '*'`, `list write '*'`) already has both; another login
gets them in `/etc/config/rpcd`:

```
config login
	option username 'admin'
	option password '$p$admin'
	list read  'openwrt-ap-ui'
	list write 'openwrt-ap-ui'
```
