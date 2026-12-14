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

- **Overview**
  - The model, management IP, gateway, uplink speed, uptime, firmware, and CPU and memory use.
  - Per radio: channel, TX power, clients, and the channel widths the hardware can and cannot do.
  - The SSIDs table and the top clients by traffic.
- **SSIDs**: every SSID on every band, grouped by name + network.
  - Add, edit and delete them, with bands, VLAN, security (WPA2/WPA3/mixed/open), PMF, hidden and
    client isolation.
  - Multicast-to-unicast and proxy ARP.
  - A per-SSID MAC allow/block list.
  - On WPA2, extra passwords that each lead to a different VLAN (`wifi-station` + `wifi-vlan`, i.e.
    hostapd's per-key `vlanid`).
- **Clients**: live stations per SSID, refreshed every 5 seconds.
  - Shows band, signal, link rate, PHY (width, MCS, streams), connected time and traffic.
  - Disconnect and block buttons.
  - Click a name to rename the device. Names you give are kept in `/etc/config/untangled`
    (`config alias`).
  - Without a name, it shows the hostname the device announced over DHCP. The AP learns these
    the way UniFi does: `udhcpsnoop` mirrors DHCP off the uplink, and a small ucode service
    (`clientnames`, in `openwrt/files-ap`) decodes it into a ubus table.
  - Private (randomised) MACs are flagged.
- **Radios**: channel, width, country and TX power.
  - The options come from the driver, with board quirks filtered out. For example, 160 MHz is hidden
    on the U6 Lite, whose MT7915E drops to one spatial stream there.
  - Minimum data rate (`cell_density`) and 802.11b rates.
- **Channels**: live air-busy % on the channel in use, and an on-demand scan, which shows:
  - An interference graph. Each neighbour is drawn over the channels it occupies, at the signal
    level it is heard at.
  - Busy % per channel.
  - A neighbour table.
  - A 1/6/11 suggestion on 2.4 GHz.
- **Management IP**
  - Static or DHCP. Changing the address you are on carries your session to the new address, where
    you confirm before the rollback timer fires.
  - IGMP/MLD snooping and querier on the bridge.
- **System**: administration (hostname, time, password, make this UI the default page), system log,
  firmware upgrade with backup/restore, installed packages.
- **Layout**
  - Light and dark themes.
  - The sidebar is full width with labels, or collapses to an icon rail; the choice is remembered.
  - Phone layout with a drawer.
  - A ⌘K command palette and a `?` help bubble beside each setting.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/ap/clients.png" alt="Clients"><br><b>Clients.</b> Live stations per SSID with rates, PHY and traffic; rename, disconnect or block.</td>
    <td width="50%"><img src="docs/screenshots/ap/channels.png" alt="Channels"><br><b>Channels.</b> Interference graph of a scan, busy % per channel, and the neighbour table.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/ap/ssids.png" alt="SSIDs"><br><b>SSIDs.</b> Every SSID with its VLAN, bands and security.</td>
    <td width="50%"><img src="docs/screenshots/ap/ssid-editor.png" alt="SSID editor"><br><b>SSID editor.</b> Security, PMF, isolation, multicast, MAC filter, per-password VLANs.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/ap/radios.png" alt="Radios"><br><b>Radios.</b> Channel, width, country, TX power and minimum data rate per band.</td>
    <td width="50%"><img src="docs/screenshots/ap/management.png" alt="Management IP"><br><b>Management IP.</b> The AP's own address, applied with rollback; IGMP snooping.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/ap/overview-dark.png" alt="Overview, dark theme"><br><b>Dark theme.</b></td>
    <td width="50%"><img src="docs/screenshots/ap/clients-dark-collapsed.png" alt="Clients, collapsed sidebar"><br><b>Collapsed sidebar.</b> Icon rail with tooltips.</td>
  </tr>
</table>

<sub>The screenshots are of a real AP. Wi-Fi names, device names, MAC and IP addresses are anonymised,
and the scan results are sample data.</sub>

## Install

You need Node.js on your computer and SSH access to the AP as root.

```sh
npm install
scripts/deploy-ap.sh <ssh-host>     # e.g. scripts/deploy-ap.sh root@192.168.1.2
```

The script builds the UI and copies it to `/www/untangled` on the AP, keeping the previous copy as
`/www/untangled.prev`. It also:

- installs the rpcd ACL and reloads rpcd. Sign in again to pick up new permissions.
- installs `udhcpsnoop` (with `apk`) and the `clientnames` service, so the Clients page can show
  DHCP hostnames. An existing `/etc/config/dhcpsnoop` is left alone. Without these, names you give
  still work.

Then open `https://<ap-address>/untangled/` and sign in with the AP's root account. LuCI keeps
working at `/`. To make this UI the default page, use **Administration**.

The AP needs `uhttpd-mod-ubus`, `rpcd-mod-file`, `rpcd-mod-luci` and `rpcd-mod-iwinfo`. These are part
of a standard image with LuCI. The ACL adds `iwinfo freqlist`/`survey`, `hostapd.* del_client`
and `clientnames dump` to what upstream allows.

## Develop

```sh
npm install
ROUTER=192.168.1.2 VITE_MOCK=false npm run dev   # http://localhost:5173, /ubus proxied to the AP
npm run check                                     # svelte-check / TypeScript
npm run build                                     # -> dist/
```

**Stack:** Svelte 5 + Vite + TypeScript. The AP data layer is `src/lib/ap.ts` (radios, SSIDs, clients,
survey and scan) and `src/lib/mgmt.ts` (management address, bridge multicast). Screens are in
`src/screens/`, and the design tokens are in `src/app.css`.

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
