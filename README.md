<div align="center">

<img src="public/openwrt-logo.svg" alt="" width="72">

# OpenWRT-AP-UI

**A web interface for an OpenWrt access point, modelled on the UniFi Network application.**

<img src="docs/screenshots/ap/overview.png" alt="Overview: device, radios, SSIDs and top clients" width="860">

</div>

---

OpenWRT-AP-UI is for an OpenWrt device used as a plain **access point**. Such a device bridges
several VLANs/SSIDs to a router and has no WAN, DHCP server or firewall of its own. The interface
shows only what matters there: SSIDs, clients, radios and channels, plus the management address.

It is a personal fork of [UnTangled](https://github.com/bidhata/untangled) by Krish Paul (a
friendly OpenWrt *router* UI), turned into an AP UI and restyled after UniFi. It runs next to LuCI at
`/untangled/` and talks to the stock backend (UCI, ubus, rpcd, uhttpd). Every change goes through
rpcd's apply-with-rollback, so a setting that cuts you off reverts by itself.

Developed and used on a **Ubiquiti UniFi 6 Lite** (MT7621, MT7603E + MT7915E) running
**OpenWrt 25.12**. Other mt76/ath boards should work, because the options come from what the driver
reports, but they have not been tried.

## Features

**Access point**

- **Overview**
  - The model, management IP, gateway, uplink speed, uptime, firmware, and CPU and memory use.
  - Which switch and port the AP is plugged into (from LLDP).
  - Activity graphs for the last 1, 6 or 24 hours: clients per band, throughput on the uplink, and how
    busy the air was.
  - Per radio: channel, TX power, clients, and the channel widths the hardware can and cannot do.
  - The SSIDs table and the top clients by traffic.
- **Clients**
  - *Connected*: live stations per SSID, refreshed every 5 seconds, with band, signal, link rate, PHY
    (width, MCS, streams), connected time and traffic. Disconnect and block buttons.
  - *All devices*: every device the AP has seen or that you have named, with when and where it was
    last seen. Forget the ones you no longer own.
  - Click a device for its detail panel: manufacturer (from the MAC address), retries, graphs of
    signal, link rate and traffic for the last 4 hours, and its recent connects and disconnects.
  - Click a name to rename the device. Names you give are kept in `/etc/config/untangled`
    (`config alias`). Without a name, the page shows the hostname the device announced over DHCP,
    learned on the AP the way UniFi does it (`udhcpsnoop` plus the `clientnames` service).
  - Private (randomised) MACs are flagged.
- **Events**: a timeline of connects, disconnects, moves between bands, wrong passwords (WPA2), radar
  detections and channel changes. Click a device to open its details.

**Wi-Fi**

- **SSIDs**: every SSID on every band, grouped by name + network.
  - Add, edit and delete them, with bands, VLAN, security (WPA2/WPA3/mixed/open), PMF, hidden and
    client isolation.
  - A QR code phones can scan to join, drawn in the browser.
  - Multicast-to-unicast and proxy ARP.
  - A per-SSID MAC allow/block list.
  - On WPA2, extra passwords that each lead to a different VLAN (`wifi-station` + `wifi-vlan`, i.e.
    hostapd's per-key `vlanid`).
- **Radios**: channel, width, country and TX power.
  - The channel list comes from the kernel's regulatory data, with radar (DFS) channels marked and a
    warning about the radar check before you pick one.
  - Widths come from the driver, with board quirks filtered out. For example, 160 MHz is hidden on
    the U6 Lite, whose MT7915E drops to one spatial stream there.
  - Minimum data rate (`cell_density`) and 802.11b rates.
  - Band steering to 5 GHz with `usteer`. This needs the full `wpad` build; the page says what is
    missing and how to install it.
- **Channels**: live air-busy % on the channel in use, and an on-demand scan, which shows:
  - An interference graph. Each neighbour is drawn over the channels it occupies, at the signal
    level it is heard at.
  - Busy % per channel and a neighbour table.
  - A 1/6/11 suggestion on 2.4 GHz, with a button to switch to it.

**Network**

- **Networks**: the VLANs the AP bridges, which SSIDs use each one, and the uplink port. Add or remove
  a VLAN (a `bridge-vlan` tagged on the uplink plus an address-less interface).
- **Management IP**
  - Static or DHCP. Changing the address you are on carries your session to the new address, where
    you confirm before the rollback timer fires.
  - IGMP/MLD snooping and querier on the bridge.

**System**

- **Administration**: hostname, time zone, password, status LED on/off and "blink to find this AP",
  SSH keys and password login, scheduled reboot, make this UI the default page.
- **Firmware**: check for a newer OpenWrt release, and have OpenWrt's build server make the image
  with the packages installed on the AP. Upload, verify and flash; backup and restore.
- **Software**, **System Log**, and **Diagnostics** (ping, traceroute, DNS lookup from the AP).

**Layout**

- Light and dark themes.
- The sidebar is full width with labels, or collapses to an icon rail; the choice is remembered.
- Phone layout with a drawer.
- A ⌘K command palette and a `?` help bubble beside each setting.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/ap/clients.png" alt="Clients"><br><b>Clients.</b> Live stations per SSID with rates, PHY and traffic; rename, disconnect or block.</td>
    <td width="50%"><img src="docs/screenshots/ap/client-detail.png" alt="Client details"><br><b>Device details.</b> Manufacturer, link quality, and 4 hours of signal, rate and traffic.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/ap/clients-all.png" alt="All devices"><br><b>All devices.</b> Everything the AP has seen or you have named, online or not.</td>
    <td width="50%"><img src="docs/screenshots/ap/events.png" alt="Events"><br><b>Events.</b> Connects, disconnects, band changes, wrong passwords, radar.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/ap/channels.png" alt="Channels"><br><b>Channels.</b> Interference graph of a scan, busy % per channel, and the neighbour table.</td>
    <td width="50%"><img src="docs/screenshots/ap/radios.png" alt="Radios"><br><b>Radios.</b> Channel, width, country and power, with radar-channel warnings.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/ap/ssids.png" alt="SSIDs"><br><b>SSIDs.</b> Every SSID with its VLAN, bands and security.</td>
    <td width="50%"><img src="docs/screenshots/ap/ssid-qr.png" alt="Wi-Fi QR code"><br><b>Join by QR code.</b> Drawn in the browser.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/ap/ssid-editor.png" alt="SSID editor"><br><b>SSID editor.</b> Security, PMF, isolation, multicast, MAC filter, per-password VLANs.</td>
    <td width="50%"><img src="docs/screenshots/ap/networks.png" alt="Networks"><br><b>Networks.</b> VLANs on the uplink, who uses them, and the switch port.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/ap/management.png" alt="Management IP"><br><b>Management IP.</b> The AP's own address, applied with rollback; IGMP snooping.</td>
    <td width="50%"><img src="docs/screenshots/ap/overview-dark.png" alt="Overview, dark theme"><br><b>Dark theme.</b></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/ap/clients-dark-collapsed.png" alt="Clients, collapsed sidebar"><br><b>Collapsed sidebar.</b> Icon rail with tooltips.</td>
    <td width="50%"></td>
  </tr>
</table>

<sub>The screenshots are of a real AP. Wi-Fi names, device names, manufacturers, MAC and IP addresses
are made up, and the scan results are sample data.</sub>

## Install

### From a release

On the access point (OpenWrt 25.12 or newer, any board):

```sh
# once: the key the feed is signed with, and the feed itself
wget -O /etc/apk/keys/openwrt-ap-ui.pem https://raw.githubusercontent.com/matuszelenak/untangled/main/keys/openwrt-ap-ui.pem
echo 'https://github.com/matuszelenak/untangled/releases/latest/download/packages.adb' > /etc/apk/repositories.d/openwrt-ap-ui.list

apk update
apk add openwrt-ap-ui
```

`apk` checks the feed against that key, pulls in what the package depends on from the official
OpenWrt feeds, and starts its two services. To upgrade later:

```sh
apk update && apk add --upgrade openwrt-ap-ui
```

Then open `https://<ap-address>/untangled/` and sign in with the AP's root account. LuCI keeps
working at `/`.

To install a downloaded file instead, use `apk add --allow-untrusted ./openwrt-ap-ui.apk`. OpenWrt
25.12 signs the feed index and not the package files, so a lone file cannot be verified; its
dependencies still are.

If upstream's `untangled` package is installed, remove it first (`apk del untangled-full untangled`):
both own `/www/untangled`.

The package is built by [`.github/workflows/package.yml`](.github/workflows/package.yml) from
[`openwrt/ap/Makefile`](openwrt/ap/Makefile). Every push to `main` produces a development build as a
workflow artifact; a `v*` tag publishes a release, whose assets are the feed.

### From source

You need Node.js on your computer and SSH access to the AP as root.

```sh
npm install
scripts/deploy-ap.sh <ssh-host>     # e.g. scripts/deploy-ap.sh root@192.168.1.2
```

The script builds the UI and copies it to `/www/untangled` on the AP, keeping the previous copy as
`/www/untangled.prev`. It also:

- installs the rpcd ACL and reloads rpcd. Sign in again to pick up new permissions.
- installs two small ucode services from `openwrt/files-ap`:
  - `clientnames`, with the `udhcpsnoop` package, so the Clients page can show DHCP hostnames. An
    existing `/etc/config/dhcpsnoop` is left alone.
  - `apmon`, which keeps what rpcd cannot: 24 hours of history, per-device samples, the list of
    devices ever seen, and events read from the log. It also switches the LED and reads LLDP and
    radar-channel state. History lives in RAM; known devices and the latest events are written to
    flash at most every 6 hours.
- installs `lldpd`, so the UI can name the switch port the AP is plugged into.

Without the two services the UI still works; the pages that need them say so.

Then open `https://<ap-address>/untangled/` and sign in with the AP's root account. LuCI keeps
working at `/`. To make this UI the default page, use **Administration**.

Unlike the package, the script does not install dependencies other than `udhcpsnoop` and `lldpd`.
The AP needs `uhttpd-mod-ubus`, `rpcd-mod-file`, `rpcd-mod-luci`, `rpcd-mod-iwinfo` and
`rpcd-mod-rpcsys`, which are part of a standard image with LuCI.

### What gets installed

Either way, the AP ends up with the UI in `/www/untangled`, the rpcd ACL, and the two services
described above. On top of what upstream allows, the
ACL grants the `apmon` and `clientnames` calls, `iwinfo freqlist`/`survey`, `hostapd.* del_client`,
`rpc-sys packagelist`, reading and writing `/etc/dropbear/authorized_keys`, and running `traceroute`
and `nslookup`.

**What leaves your network:** nothing, unless you press **Check for updates** on the Firmware page.
That check is a request from your browser to `sysupgrade.openwrt.org`. Asking it to build an image
sends the AP's model and the list of installed packages.

## Develop

```sh
npm install
ROUTER=192.168.1.2 VITE_MOCK=false npm run dev   # http://localhost:5173, /ubus proxied to the AP
npm run check                                     # svelte-check / TypeScript
npm run build                                     # -> dist/
```

**Stack:** Svelte 5 + Vite + TypeScript. The AP data layer is `src/lib/ap.ts` (radios, SSIDs, clients,
survey and scan), `src/lib/mgmt.ts` (management address, VLANs, bridge multicast), `src/lib/apmon.ts`
(history, events, known devices), `src/lib/steering.ts` and `src/lib/asu.ts` (update check). Screens are in
`src/screens/`, and the design tokens are in `src/app.css`.

The manufacturer lookup is `public/oui.txt.gz`, built from the IEEE registry with
`node scripts/build-oui.mjs [oui.txt]`.

The upstream router screens and packaging (`openwrt/Makefile`, `site/`, `ui-prototype/`,
`scripts/test/`) are still in the tree and hidden from navigation. Upstream's architecture and plugin
notes in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`docs/PLUGINS.md`](docs/PLUGINS.md)
still apply.

## Credits & license

Based on **[UnTangled](https://github.com/bidhata/untangled)** by **Krish Paul**
(<https://bidhata.github.io/untangled/>), licensed **GPL-2.0-or-later**. This fork is under the same
license.

The OpenWrt logo is a trademark of the OpenWrt project and is used here to mark the firmware the UI is
for. The UniFi look is recreated with this project's own CSS, and no Ubiquiti assets are included.
