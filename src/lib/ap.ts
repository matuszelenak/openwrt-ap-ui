// Access-point data layer: radios, SSIDs (grouped across bands), the networks
// (VLANs) an SSID can bridge into, and live client data.
//
// An AP has several wifi-iface sections per radio (one per SSID), each bridged
// into a network interface (often a VLAN with no IP). Upstream's screens assume
// one SSID per radio plus a guest network; this module models the AP layout.
import type { ChanInfo } from './apmon';
import { call, uciGet, uciSet, uciAdd, uciDelete, uciApplyRollback } from './ubus';
import { wirelessStatus } from './net';

export type Band = '24' | '5' | '6' | '?';
export const BAND_LABEL: Record<Band, string> = { '24': '2.4 GHz', '5': '5 GHz', '6': '6 GHz', '?': 'Wi-Fi' };
export const BAND_CLASS: Record<Band, string> = { '24': 'b24', '5': 'b5', '6': 'b6', '?': 'bunk' };

const truthy = (v: unknown) => v === '1' || v === 1 || v === true || v === 'true';
const str = (v: unknown): string => (v == null ? '' : String(Array.isArray(v) ? (v[0] ?? '') : v));
const values = (r: unknown): Record<string, any> => ((r as any)?.values ?? r ?? {}) as Record<string, any>;

function bandOf(dev: any): Band {
  const b = str(dev?.band).toLowerCase();
  if (b.includes('6')) return '6';
  if (b.includes('5')) return '5';
  if (b.includes('2')) return '24';
  const hw = str(dev?.hwmode).toLowerCase();
  if (hw.includes('a')) return '5';
  if (hw.includes('g') || hw.includes('b')) return '24';
  const ch = parseInt(str(dev?.channel), 10);
  if (ch >= 36) return '5';
  if (ch > 0) return '24';
  return '?';
}
const bandRank: Record<Band, number> = { '24': 0, '5': 1, '6': 2, '?': 3 };

// ---------------------------------------------------------------------------
// Snapshot of the wireless + network config and runtime state
// ---------------------------------------------------------------------------

export interface Radio {
  id: string;              // wifi-device section (radio0)
  band: Band;
  bandLabel: string;
  disabled: boolean;
  channel: string;         // 'auto' or a number
  htmode: string;
  country: string;
  txpower: string;         // '' = driver default/max
  cellDensity: '0' | '1' | '2' | '3'; // drop low basic rates (0 = off)
  legacyRates: boolean;    // allow 802.11b rates
  // runtime (from luci-rpc getWirelessDevices)
  up: boolean;
  hardware: string;        // chip name, e.g. "MediaTek MT7915E"
  htmodes: string[];       // widths the driver supports
  liveChannel: number | null;
  liveTxpower: number | null;
  ifnames: string[];       // running AP interfaces on this radio
}

export interface NetOption {
  id: string;              // network interface name (uci section)
  device: string;          // e.g. br-lan.100
  proto: string;
  vlan: number | null;     // VLAN id when the device is <bridge>.<vid>
  ports: string;           // bridge-vlan port spec, e.g. "lan:t"
  label: string;
}

export interface SsidMember {
  section: string;         // wifi-iface section
  device: string;          // radio id
  band: Band;
  ifname: string;          // runtime name, '' when not running
  disabled: boolean;
}

export interface Ssid {
  key: string;             // grouping key (ssid + network)
  ssid: string;
  network: string;
  encryption: string;
  psk: string;
  pmf: '' | '0' | '1' | '2'; // ieee80211w: '' = OpenWrt default
  hidden: boolean;
  isolate: boolean;
  enabled: boolean;
  radios: string[];        // radio ids this SSID is broadcast on
  members: SsidMember[];
  mixed: boolean;          // members disagree on a setting (saving unifies them)
  macfilter: '' | 'allow' | 'deny';
  maclist: string[];       // lower-case MACs for macfilter
  mcastToUnicast: boolean; // multicast_to_unicast
  proxyArp: boolean;       // proxy_arp
  extraKeys: ExtraKey[];   // more passwords, each leading to its own network
}

/** One extra password on an SSID (a wifi-station section). Devices that join
 *  with it land on `network` instead of the SSID's own network. */
export interface ExtraKey {
  key: string;
  network: string;         // target network id ('' = the SSID's own network)
  macs: string[];          // only these devices may use it ([] = any device)
}

/** Extra passwords work only when hostapd can try each PSK in turn: WPA2.
 *  With SAE in the mix, OpenWrt also writes them as wildcard SAE passwords,
 *  which can shadow the main password for WPA3 devices. */
export const extraKeysAllowed = (enc: string) => enc === 'psk2' || enc.startsWith('psk2+') || enc === 'psk-mixed' || enc.startsWith('psk-mixed+');

export interface OtherIface { section: string; device: string; mode: string; ssid: string; network: string; }

export interface ApSnapshot {
  radios: Radio[];
  ssids: Ssid[];
  others: OtherIface[];    // non-AP interfaces (client/mesh), shown read-only
  networks: NetOption[];
  sections: Set<string>;   // every wireless section name (for unique naming)
  stationSections: { section: string; ifaces: string[] }[];
  vlanSections: { section: string; ifaces: string[] }[];
}

function networkOptions(net: Record<string, any>): NetOption[] {
  // bridge-vlan entries tell which VLAN is tagged/untagged on which port.
  const vlanPorts = new Map<string, string>();
  for (const s of Object.values<any>(net)) {
    if (s?.['.type'] !== 'bridge-vlan') continue;
    const ports = Array.isArray(s.ports) ? s.ports.join(' ') : str(s.ports);
    vlanPorts.set(`${str(s.device)}.${str(s.vlan)}`, ports);
  }
  const out: NetOption[] = [];
  for (const [id, s] of Object.entries<any>(net)) {
    if (s?.['.type'] !== 'interface' || id === 'loopback') continue;
    const device = str(s.device) || str(s.ifname);
    const m = device.match(/^(.+)\.(\d+)$/);
    const vlan = m ? parseInt(m[2], 10) : null;
    const ports = vlanPorts.get(device) ?? '';
    // ports looks like "lan:u*" (untagged, primary) or "lan:t" (tagged)
    const tagging = /:u/.test(ports) ? ' (untagged)' : /:t/.test(ports) ? ' (tagged)' : '';
    const where = vlan != null ? `VLAN ${vlan}${tagging}` : device || 'no device';
    out.push({ id, device, proto: str(s.proto) || 'none', vlan, ports, label: `${id} — ${where}` });
  }
  return out.sort((a, b) => (a.vlan ?? -1) - (b.vlan ?? -1) || a.id.localeCompare(b.id));
}

export async function loadAp(): Promise<ApSnapshot> {
  const [wr, nr, status, board] = await Promise.all([
    uciGet('wireless'),
    uciGet('network').catch(() => ({})),
    // luci-rpc's copy carries per-interface iwinfo (chip, supported widths,
    // live channel); `network.wireless status` does not, so prefer it.
    call<Record<string, any>>('luci-rpc', 'getWirelessDevices')
      .catch(() => wirelessStatus())
      .catch(() => ({} as Record<string, any>)),
    call<any>('system', 'board').then((b) => str(b?.board_name)).catch(() => '')
  ]);
  const wl = values(wr);
  const net = values(nr);

  // runtime: section -> ifname, radio -> iwinfo
  const ifnameOf = new Map<string, string>();
  const radioRt = new Map<string, any>();
  for (const [rid, r] of Object.entries<any>(status ?? {})) {
    radioRt.set(rid, r);
    for (const i of r?.interfaces ?? []) if (i?.section && i?.ifname) ifnameOf.set(i.section, i.ifname);
  }

  const radios: Radio[] = [];
  const ifaces: [string, any][] = [];
  for (const [name, s] of Object.entries<any>(wl)) {
    if (s?.['.type'] === 'wifi-device') {
      const band = bandOf(s);
      const rt = radioRt.get(name);
      const ifs: any[] = rt?.interfaces ?? [];
      const iw = ifs.find((i) => i?.iwinfo)?.iwinfo ?? {};
      radios.push({
        id: name, band, bandLabel: BAND_LABEL[band],
        disabled: truthy(s.disabled),
        channel: str(s.channel) || 'auto',
        htmode: str(s.htmode),
        country: str(s.country),
        txpower: str(s.txpower),
        cellDensity: (['1', '2', '3'].includes(str(s.cell_density)) ? str(s.cell_density) : '0') as Radio['cellDensity'],
        legacyRates: truthy(s.legacy_rates),
        up: !!rt?.up,
        hardware: str(iw?.hardware?.name),
        htmodes: Array.isArray(iw?.htmodes) ? iw.htmodes.map(String) : [],
        liveChannel: typeof iw?.channel === 'number' ? iw.channel : null,
        liveTxpower: typeof iw?.txpower === 'number' ? iw.txpower : null,
        ifnames: ifs.map((i) => str(i?.ifname)).filter(Boolean)
      });
    } else if (s?.['.type'] === 'wifi-iface') {
      ifaces.push([name, s]);
    }
  }
  radios.sort((a, b) => bandRank[a.band] - bandRank[b.band] || a.id.localeCompare(b.id));

  // No iwinfo in the status (older luci-rpc, or the network.wireless fallback):
  // ask iwinfo directly for one running interface per radio.
  await Promise.all(radios.filter((r) => !r.hardware && r.ifnames[0]).map(async (r) => {
    try {
      const iw = await call<any>('iwinfo', 'info', { device: r.ifnames[0] });
      r.hardware = str(iw?.hardware?.name);
      r.htmodes = Array.isArray(iw?.htmodes) ? iw.htmodes.map(String) : [];
      r.liveChannel = typeof iw?.channel === 'number' ? iw.channel : null;
      r.liveTxpower = typeof iw?.txpower === 'number' ? iw.txpower : null;
    } catch { /* leave unknown */ }
  }));
  for (const r of radios) {
    const drop = WIDTH_QUIRKS[board]?.[r.band];
    if (drop) r.htmodes = r.htmodes.filter((h) => !drop.includes(h));
  }
  const radioBand = new Map(radios.map((r) => [r.id, r.band]));

  // wifi-station / wifi-vlan sections (extra passwords), keyed by the
  // wifi-iface sections they list in `iface`.
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v == null || v === '' ? [] : String(v).split(/\s+/));
  const stations: { section: string; ifaces: string[]; key: string; vid: string; macs: string[] }[] = [];
  const vlans: { section: string; ifaces: string[]; vid: string; network: string }[] = [];
  for (const [section, s] of Object.entries<any>(wl)) {
    if (s?.['.type'] === 'wifi-station') {
      stations.push({ section, ifaces: list(s.iface), key: str(s.key), vid: str(s.vid),
        macs: list(s.mac).map((m) => m.toLowerCase()).filter((m) => m && m !== '00:00:00:00:00:00') });
    } else if (s?.['.type'] === 'wifi-vlan') {
      vlans.push({ section, ifaces: list(s.iface), vid: str(s.vid), network: list(s.network)[0] ?? '' });
    }
  }

  const groups = new Map<string, Ssid>();
  const others: OtherIface[] = [];
  for (const [section, s] of ifaces) {
    const mode = str(s.mode) || 'ap';
    const network = str(s.network);
    if (mode !== 'ap') {
      others.push({ section, device: str(s.device), mode, ssid: str(s.ssid), network });
      continue;
    }
    const ssid = str(s.ssid);
    const key = `${ssid}\u0000${network}`;
    const member: SsidMember = {
      section, device: str(s.device), band: radioBand.get(str(s.device)) ?? '?',
      ifname: ifnameOf.get(section) ?? '', disabled: truthy(s.disabled)
    };
    const pmf = str(s.ieee80211w) as Ssid['pmf'];
    const fields = {
      encryption: str(s.encryption) || 'none', psk: str(s.key), pmf: (['0', '1', '2'].includes(pmf) ? pmf : '') as Ssid['pmf'],
      hidden: truthy(s.hidden), isolate: truthy(s.isolate),
      macfilter: (['allow', 'deny'].includes(str(s.macfilter)) ? str(s.macfilter) : '') as Ssid['macfilter'],
      maclist: list(s.maclist).map((m) => m.toLowerCase()),
      mcastToUnicast: truthy(s.multicast_to_unicast ?? s.multicast_to_unicast_all),
      proxyArp: truthy(s.proxy_arp)
    };
    const g = groups.get(key);
    if (!g) {
      groups.set(key, {
        key, ssid, network, ...fields, enabled: !member.disabled,
        radios: [member.device], members: [member], mixed: false, extraKeys: []
      });
    } else {
      if (g.encryption !== fields.encryption || g.psk !== fields.psk || g.pmf !== fields.pmf ||
          g.hidden !== fields.hidden || g.isolate !== fields.isolate || g.enabled === member.disabled ||
          g.macfilter !== fields.macfilter || g.maclist.join() !== fields.maclist.join() ||
          g.mcastToUnicast !== fields.mcastToUnicast || g.proxyArp !== fields.proxyArp) g.mixed = true;
      g.enabled = g.enabled || !member.disabled;
      g.members.push(member);
      g.radios.push(member.device);
    }
  }
  const ssids = [...groups.values()];
  for (const g of ssids) {
    g.members.sort((a, b) => bandRank[a.band] - bandRank[b.band]);
    g.radios = g.members.map((m) => m.device);
    const mine = new Set(g.members.map((m) => m.section));
    for (const st of stations) {
      if (!st.ifaces.some((i) => mine.has(i))) continue;
      const v = vlans.find((x) => x.vid === st.vid && x.ifaces.some((i) => mine.has(i)));
      g.extraKeys.push({ key: st.key, network: st.vid ? (v?.network ?? '') : '', macs: st.macs });
    }
  }

  return {
    radios, ssids, others,
    networks: networkOptions(net),
    sections: new Set(Object.keys(wl)),
    stationSections: stations.map((x) => ({ section: x.section, ifaces: x.ifaces })),
    vlanSections: vlans.map((x) => ({ section: x.section, ifaces: x.ifaces }))
  };
}

// ---------------------------------------------------------------------------
// SSIDs: validation + save/add/delete
// ---------------------------------------------------------------------------

export const ENC_OPTIONS: { v: string; label: string }[] = [
  { v: 'sae', label: 'WPA3-Personal (SAE)' },
  { v: 'sae-mixed', label: 'WPA2/WPA3-Personal' },
  { v: 'psk2', label: 'WPA2-Personal' },
  { v: 'psk2+ccmp', label: 'WPA2-Personal (CCMP)' },
  { v: 'psk-mixed', label: 'WPA/WPA2-Personal (legacy)' },
  { v: 'none', label: 'Open (no password)' }
];
export function encOptions(current: string) {
  return ENC_OPTIONS.some((o) => o.v === current) ? ENC_OPTIONS : [{ v: current, label: current }, ...ENC_OPTIONS];
}
export const PMF_OPTIONS: { v: Ssid['pmf']; label: string }[] = [
  { v: '', label: 'Default' },
  { v: '0', label: 'Off' },
  { v: '1', label: 'Optional' },
  { v: '2', label: 'Required' }
];

const isSae = (e: string) => e === 'sae' || e.startsWith('sae+');
export const MAC_RE = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/;

/** Why this SSID cannot be saved, or '' when it is fine. */
export function ssidProblem(s: Ssid, all: Ssid[], origKey: string | null): string {
  const n = new TextEncoder().encode(s.ssid).length;
  if (n < 1 || n > 32) return 'The network name must be 1–32 bytes long.';
  if (!s.network) return 'Pick the network (VLAN) this SSID belongs to.';
  if (!s.radios.length) return 'Pick at least one band to broadcast on.';
  if (s.encryption !== 'none') {
    if (s.psk.length < 8) return 'The password needs at least 8 characters.';
    if (s.psk.length > 63) return 'The password can be at most 63 characters.';
  }
  if (isSae(s.encryption) && (s.pmf === '0' || s.pmf === '1')) return 'WPA3-only networks require PMF (set it to Required or Default).';
  if (s.encryption === 'sae-mixed' && s.pmf === '0') return 'WPA2/WPA3 networks need PMF at least Optional.';
  for (const m of s.maclist) if (!MAC_RE.test(m)) return `“${m}” is not a MAC address (aa:bb:cc:dd:ee:ff).`;
  if (s.macfilter === 'allow' && !s.maclist.length) return 'An allow list with no devices would let nobody in. Add devices or turn the filter off.';
  if (s.extraKeys.length && !extraKeysAllowed(s.encryption)) return 'Extra passwords need WPA2-Personal security (see the note next to them).';
  const seen = new Set([s.psk]);
  for (const k of s.extraKeys) {
    if (k.key.length < 8 || k.key.length > 63) return 'Every extra password needs 8–63 characters.';
    if (seen.has(k.key)) return 'Each password must be different (including the main one).';
    seen.add(k.key);
    for (const m of k.macs) if (!MAC_RE.test(m)) return `“${m}” is not a MAC address (aa:bb:cc:dd:ee:ff).`;
  }
  for (const o of all) {
    if (o.key === origKey) continue;
    if (o.ssid === s.ssid && o.radios.some((r) => s.radios.includes(r))) {
      return `“${s.ssid}” is already broadcast on one of these bands (network ${o.network}).`;
    }
  }
  return '';
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20) || 'ssid';
}
function newSectionName(ssid: string, band: Band, taken: Set<string>): string {
  const base = `ap_${slug(ssid)}_${band === '24' ? '2g' : band === '5' ? '5g' : band === '6' ? '6g' : 'x'}`;
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}_${i}`;
  taken.add(name);
  return name;
}

async function stageIface(section: string, s: Ssid) {
  await uciSet('wireless', section, {
    ssid: s.ssid,
    network: s.network,
    encryption: s.encryption,
    hidden: s.hidden ? '1' : '0',
    isolate: s.isolate ? '1' : '0',
    disabled: s.enabled ? '0' : '1'
  });
  if (s.encryption === 'none') await uciDelete('wireless', section, 'key').catch(() => {});
  else await uciSet('wireless', section, { key: s.psk });
  if (s.pmf) await uciSet('wireless', section, { ieee80211w: s.pmf });
  else await uciDelete('wireless', section, 'ieee80211w').catch(() => {});
  if (s.macfilter) {
    await uciSet('wireless', section, { macfilter: s.macfilter });
    if (s.maclist.length) await uciSet('wireless', section, { maclist: s.maclist });
    else await uciDelete('wireless', section, 'maclist').catch(() => {});
  } else {
    await uciDelete('wireless', section, 'macfilter').catch(() => {});
    if (s.maclist.length) await uciSet('wireless', section, { maclist: s.maclist });  // keep the list for later
    else await uciDelete('wireless', section, 'maclist').catch(() => {});
  }
  for (const [opt, on] of [['multicast_to_unicast', s.mcastToUnicast], ['proxy_arp', s.proxyArp]] as const) {
    if (on) await uciSet('wireless', section, { [opt]: '1' });
    else await uciDelete('wireless', section, opt).catch(() => {});
  }
  await uciDelete('wireless', section, 'multicast_to_unicast_all').catch(() => {});
}

/** Rewrite the wifi-station/wifi-vlan sections of one SSID. hostapd names a
 *  VLAN interface "<ifname>-<vlan name>", which must fit in 15 characters, so
 *  VLAN names are short ("v200"). */
async function stageExtraKeys(s: Ssid, sections: string[], snap: ApSnapshot, taken: Set<string>, old: Set<string>) {
  for (const x of [...snap.stationSections, ...snap.vlanSections]) {
    if (x.ifaces.some((i) => old.has(i))) await uciDelete('wireless', x.section).catch(() => {});
  }
  if (!s.extraKeys.length || !sections.length) return;
  const vidOf = new Map<string, string>();
  let next = 4000;
  for (const k of s.extraKeys) {
    const target = k.network && k.network !== s.network ? k.network : '';
    if (target && !vidOf.has(target)) {
      const n = snap.networks.find((x) => x.id === target);
      const vid = String(n?.vlan ?? next++);
      vidOf.set(target, vid);
      const name = uniqueName(`vlan_${slug(s.ssid)}_${vid}`, taken);
      await uciAdd('wireless', 'wifi-vlan', name, { name: `v${vid}`, vid, network: [target], iface: sections });
    }
    const name = uniqueName(`ppsk_${slug(s.ssid)}`, taken);
    const v: Record<string, unknown> = { key: k.key, iface: sections, mac: k.macs.length ? k.macs : ['00:00:00:00:00:00'] };
    if (target) v.vid = vidOf.get(target);
    await uciAdd('wireless', 'wifi-station', name, v);
  }
}
function uniqueName(base: string, taken: Set<string>): string {
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}_${i}`;
  taken.add(name);
  return name;
}

/** Stage and apply (with rollback) an edited or new SSID. `orig` is null for a new one. */
export async function saveSsid(orig: Ssid | null, s: Ssid, snap: ApSnapshot): Promise<void> {
  const taken = new Set(snap.sections);
  const members = orig?.members ?? [];
  const kept: string[] = [];
  for (const m of members) {
    if (s.radios.includes(m.device)) { await stageIface(m.section, s); kept.push(m.section); }
    else await uciDelete('wireless', m.section);
  }
  for (const rid of s.radios) {
    if (members.some((m) => m.device === rid)) continue;
    const band = snap.radios.find((r) => r.id === rid)?.band ?? '?';
    const name = newSectionName(s.ssid, band, taken);
    await uciAdd('wireless', 'wifi-iface', name, { device: rid, mode: 'ap' });
    await stageIface(name, s);
    kept.push(name);
  }
  await stageExtraKeys(s, kept, snap, taken, new Set(members.map((m) => m.section)));
  await uciApplyRollback();
}

export async function deleteSsid(s: Ssid, snap: ApSnapshot): Promise<void> {
  const mine = new Set(s.members.map((m) => m.section));
  for (const x of [...snap.stationSections, ...snap.vlanSections]) {
    if (x.ifaces.some((i) => mine.has(i))) await uciDelete('wireless', x.section).catch(() => {});
  }
  for (const m of s.members) await uciDelete('wireless', m.section);
  await uciApplyRollback();
}

// ---------------------------------------------------------------------------
// Radios
// ---------------------------------------------------------------------------

export interface ChannelOpt { v: string; label: string; }

/** Channels the regulatory domain allows on this radio. `info` (the kernel's
 *  own list, from the apmon service) is preferred; without it this falls back
 *  to iwinfo's freqlist, then to a static list. */
export async function channelOptions(r: Radio, info?: ChanInfo[]): Promise<ChannelOpt[]> {
  const opts: ChannelOpt[] = [{ v: 'auto', label: 'Auto' }];
  if (info?.length) {
    for (const c of info) {
      if (c.no_ir) continue;
      const dfs = c.radar ? (c.state === 'unavailable' ? ' · DFS, blocked (radar seen)' : ' · DFS') : '';
      opts.push({ v: String(c.channel), label: `${c.channel} (${c.mhz} MHz)${dfs}` });
    }
  } else {
    try {
      const res = await call<any>('iwinfo', 'freqlist', { device: r.ifnames[0] || r.id });
      for (const f of res?.results ?? []) {
        if (f?.restricted) continue;
        const ch = Number(f?.channel);
        const dfs = r.band === '5' && ch >= 52 && ch <= 144;
        opts.push({ v: String(ch), label: `${ch} (${f?.mhz} MHz)${dfs ? ' · DFS' : ''}` });
      }
    } catch { /* freqlist not allowed or unsupported: fall back below */ }
  }
  if (opts.length === 1) {
    const base = r.band === '5' ? [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 149, 153, 157, 161]
      : r.band === '6' ? [1, 5, 9, 13, 17, 21, 25, 29, 33, 37]
        : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
    for (const c of base) opts.push({ v: String(c), label: String(c) });
  }
  if (r.channel && !opts.some((o) => o.v === r.channel)) opts.splice(1, 0, { v: r.channel, label: `${r.channel} (current)` });
  return opts;
}

/**
 * Widths the driver advertises but the board cannot use to any benefit, by
 * `system board` board_name and band. The U6 Lite's MT7915 is wired 2x2 and
 * does 160 MHz with one spatial stream only (HE MCS/NSS set 160 MHz: 1 stream),
 * so HE160 peaks at the same 1201 Mbit/s as HE80 x2 while using twice the
 * spectrum, all of it DFS. UniFi's own firmware does not offer it either.
 */
const WIDTH_QUIRKS: Record<string, Partial<Record<Band, string[]>>> = {
  'ubnt,unifi-6-lite': { '5': ['VHT160', 'HE160', 'EHT160'] }
};

/** Widths offered for this radio: what the driver reports, plus the configured one if it is not among them. */
export function htmodeOptions(r: Radio): string[] {
  const base = r.htmodes.length ? [...r.htmodes] : ['HT20', 'HT40', 'VHT20', 'VHT40', 'VHT80', 'VHT160', 'HE20', 'HE40', 'HE80', 'HE160'];
  if (r.htmode && !base.includes(r.htmode)) base.unshift(r.htmode);
  return base;
}
export const htmodeSupported = (r: Radio) => !r.htmode || !r.htmodes.length || r.htmodes.includes(r.htmode);

export async function saveRadio(r: Radio): Promise<void> {
  const v: Record<string, unknown> = {
    disabled: r.disabled ? '1' : '0', channel: r.channel, htmode: r.htmode,
    cell_density: r.cellDensity, legacy_rates: r.legacyRates ? '1' : '0'
  };
  if (r.country.trim()) v.country = r.country.trim().toUpperCase();
  await uciSet('wireless', r.id, v);
  if (r.txpower.trim()) await uciSet('wireless', r.id, { txpower: r.txpower.trim() });
  else await uciDelete('wireless', r.id, 'txpower').catch(() => {});
  await uciApplyRollback();
}

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

export interface ApClient {
  mac: string;
  ifname: string;
  ssid: string;
  network: string;
  band: Band;
  signal: number;          // dBm (0 = unknown)
  connectedSec: number | null;
  inactiveMs: number | null;
  rxKbps: number | null;   // AP <- client
  txKbps: number | null;   // AP -> client
  txMhz: number | null;
  txDesc: string;          // e.g. "HE-MCS 9 · 2SS"
  rxBytes: number;
  txBytes: number;
  txPackets: number;       // frames sent to the device since it connected
  txRetries: number;       // of those, how many needed a retry
  txFailed: number;        // and how many were given up on
  ip: string;              // from the AP's neighbour table, else learned from DHCP
  randomMac: boolean;      // locally administered address (phone privacy MACs)
  alias: string;           // name the user gave it ('' = none)
  aliasId: string | null;  // its `untangled` alias section
  hostname: string;        // name the device announced in DHCP ('' = unknown)
  vendor: string;          // DHCP vendor class, e.g. "android-dhcp-15"
  name: string;            // what to show: alias, else hostname, else ''
}

/** A device the AP knows about, connected or not (Clients page, detail panel). */
export interface KnownDevice {
  mac: string;               // upper case
  name: string; alias: string; aliasId: string | null;
  hostname: string; dhcpVendor: string; vendor: string; ip: string;
  random: boolean;
  online: ApClient | null;
  first?: number; last?: number; ssid?: string; band?: Band;
}

// ---------------------------------------------------------------------------
// Client names
//
// Aliases: `config alias` sections (mac, name) in /etc/config/untangled. Kept
// out of /etc/config/dhcp on purpose: names like "Emma's iPhone" are not valid
// hostnames and dnsmasq refuses to start on them.
// Learned names: the clientnames service (openwrt/files-ap) decodes DHCP that
// udhcpsnoop mirrors off the uplink, the way UniFi APs learn hostnames.
// ---------------------------------------------------------------------------

export interface Alias { id: string; mac: string; name: string; }
export interface Learned { hostname?: string; ip?: string; vendor?: string; seen?: number; }

export async function loadAliases(): Promise<Map<string, Alias>> {
  const cfg = values(await uciGet('untangled').catch(() => ({})));
  const out = new Map<string, Alias>();
  for (const [id, sct] of Object.entries<any>(cfg)) {
    if (sct?.['.type'] !== 'alias') continue;
    const mac = str(sct.mac).toLowerCase(), name = str(sct.name);
    if (mac && name) out.set(mac, { id, mac, name });
  }
  return out;
}

/** Hostnames/IPs learned from DHCP; empty when the service is not installed. */
export async function loadLearned(): Promise<Record<string, Learned>> {
  return await call<Record<string, Learned>>('clientnames', 'dump').catch((e) => {
    console.warn('clientnames dump failed; showing aliases only:', e);
    return {};
  });
}

/** Set, change or clear (empty name) the alias for a MAC. Takes effect at
 *  once: only `untangled` is committed and no service needs reloading. */
export async function setAlias(mac: string, name: string, existingId: string | null): Promise<void> {
  const n = name.trim();
  if (!n) {
    if (existingId) await uciDelete('untangled', existingId);
  } else if (existingId) {
    await uciSet('untangled', existingId, { name: n });
  } else {
    await uciAdd('untangled', 'alias', undefined, { mac: mac.toLowerCase(), name: n });
  }
  await call('uci', 'commit', { config: 'untangled' });
}

function rateDesc(t: any): string {
  if (!t) return '';
  const mode = t.eht ? 'EHT' : t.he ? 'HE' : t.vht ? 'VHT' : t.ht ? 'HT' : '';
  if (!mode) return 'legacy';
  const parts = [t.mcs != null ? `${mode}-MCS ${t.mcs}` : mode];
  if (t.nss) parts.push(`${t.nss}SS`);
  return parts.join(' · ');
}
const isRandomMac = (mac: string) => (parseInt(mac.slice(0, 2), 16) & 0x02) === 0x02;

/** Every station on every running AP interface, newest data from iwinfo
 *  (falls back to hostapd's get_clients where iwinfo is unavailable). */
export async function loadClients(snap: ApSnapshot): Promise<ApClient[]> {
  const [hints, aliases, learned] = await Promise.all([
    call<Record<string, any>>('luci-rpc', 'getHostHints').catch(() => ({} as Record<string, any>)),
    loadAliases(),
    loadLearned()
  ]);
  const ipOf = (mac: string) =>
    str(hints?.[mac]?.ipaddrs ?? hints?.[mac]?.ipv4) || str(learned[mac.toLowerCase()]?.ip);
  const names = (mac: string) => {
    const a = aliases.get(mac.toLowerCase());
    const l = learned[mac.toLowerCase()] ?? {};
    const hostname = str(l.hostname);
    return { alias: a?.name ?? '', aliasId: a?.id ?? null, hostname, vendor: str(l.vendor), name: a?.name || hostname };
  };

  const jobs: Promise<ApClient[]>[] = [];
  for (const g of snap.ssids) {
    for (const m of g.members) {
      if (!m.ifname) continue;
      const base = { ifname: m.ifname, ssid: g.ssid, network: g.network, band: m.band };
      jobs.push((async () => {
        try {
          const res = await call<any>('iwinfo', 'assoclist', { device: m.ifname });
          return (res?.results ?? []).map((c: any): ApClient => {
            const mac = str(c.mac).toUpperCase();
            return {
              ...base, mac,
              signal: Number(c.signal) || 0,
              connectedSec: typeof c.connected_time === 'number' ? c.connected_time : null,
              inactiveMs: typeof c.inactive === 'number' ? c.inactive : null,
              rxKbps: typeof c.rx?.rate === 'number' ? c.rx.rate : null,
              txKbps: typeof c.tx?.rate === 'number' ? c.tx.rate : null,
              txMhz: typeof c.tx?.mhz === 'number' ? c.tx.mhz : null,
              txDesc: rateDesc(c.tx),
              rxBytes: Number(c.rx?.bytes) || 0,
              txBytes: Number(c.tx?.bytes) || 0,
              txPackets: Number(c.tx?.packets) || 0,
              txRetries: Number(c.tx?.retries) || 0,
              txFailed: Number(c.tx?.failed) || 0,
              ip: ipOf(mac),
              randomMac: isRandomMac(mac),
              ...names(mac)
            };
          });
        } catch {
          const res = await call<any>(`hostapd.${m.ifname}`, 'get_clients').catch(() => null);
          return Object.entries<any>(res?.clients ?? {})
            .filter(([, c]) => c?.assoc !== false)
            .map(([mac, c]): ApClient => {
              const MAC = mac.toUpperCase();
              return {
                ...base, mac: MAC,
                signal: Number(c?.signal) || 0, connectedSec: null, inactiveMs: null,
                // hostapd reports rates in units of 10 bit/s
                rxKbps: c?.rate?.rx != null ? c.rate.rx / 100 : null,
                txKbps: c?.rate?.tx != null ? c.rate.tx / 100 : null,
                txMhz: null, txDesc: '',
                rxBytes: Number(c?.bytes?.rx) || 0, txBytes: Number(c?.bytes?.tx) || 0,
                txPackets: Number(c?.packets?.tx) || 0, txRetries: 0, txFailed: 0,
                ip: ipOf(MAC), randomMac: isRandomMac(MAC),
                ...names(MAC)
              };
            });
        }
      })());
    }
  }
  return (await Promise.all(jobs)).flat();
}

/** The SSID group a running interface belongs to. */
export function ssidOfIfname(snap: ApSnapshot, ifname: string): Ssid | undefined {
  return snap.ssids.find((g) => g.members.some((m) => m.ifname === ifname));
}

/** Keep a device off one SSID (all its bands): add it to the deny list, or
 *  take it off the allow list. Applied with rollback; the caller kicks it. */
export async function blockOnSsid(g: Ssid, mac: string): Promise<void> {
  const m = mac.toLowerCase();
  const next: Pick<Ssid, 'macfilter' | 'maclist'> = g.macfilter === 'allow'
    ? { macfilter: 'allow', maclist: g.maclist.filter((x) => x !== m) }
    : { macfilter: 'deny', maclist: g.macfilter === 'deny' ? [...new Set([...g.maclist, m])] : [m] };
  for (const mem of g.members) await uciSet('wireless', mem.section, next);
  await uciApplyRollback();
}

/** Kick a station off an AP interface. It may reconnect right away (no ban). */
export async function disconnectClient(ifname: string, mac: string): Promise<void> {
  await call(`hostapd.${ifname}`, 'del_client', { addr: mac.toLowerCase(), reason: 5, deauth: true, ban_time: 0 });
}

// ---------------------------------------------------------------------------
// Uplink port status (for the overview)
// ---------------------------------------------------------------------------

export interface PortStatus { name: string; up: boolean; speed: string; }

export async function loadUplinks(): Promise<PortStatus[]> {
  const net = values(await uciGet('network').catch(() => ({})));
  const ports = new Set<string>();
  for (const s of Object.values<any>(net)) {
    if (s?.['.type'] === 'device' && str(s.type) === 'bridge') {
      for (const p of Array.isArray(s.ports) ? s.ports : [s.ports]) if (p) ports.add(String(p));
    }
  }
  const out: PortStatus[] = [];
  for (const name of ports) {
    try {
      const st = await call<any>('network.device', 'status', { name });
      out.push({ name, up: !!st?.carrier, speed: str(st?.speed) });
    } catch { /* port may not exist on this board */ }
  }
  return out;
}

export function fmtRate(kbps: number | null): string {
  if (kbps == null) return '—';
  return kbps >= 1000 ? `${(kbps / 1000).toFixed(kbps >= 100000 ? 0 : 1)} Mbit/s` : `${kbps} kbit/s`;
}
export function fmtDuration(sec: number | null): string {
  if (sec == null) return '—';
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m` : `${sec}s`;
}
export function fmtBytes(n: number): string {
  return n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${(n / 1e3).toFixed(0)} KB` : `${n} B`;
}
export function signalBars(dbm: number): number {
  if (!dbm) return 0;
  return dbm >= -55 ? 4 : dbm >= -66 ? 3 : dbm >= -77 ? 2 : 1;
}

// ---------------------------------------------------------------------------
// Channel load + neighbour scan
// ---------------------------------------------------------------------------

export interface SurveyPoint { mhz: number; active: number; busy: number; noise: number; }

/** Raw survey counters (cumulative, in ms) for every frequency the radio
 *  has measured. Busy % needs two samples (see busyBetween). */
export async function survey(ifname: string): Promise<SurveyPoint[]> {
  const r = await call<any>('iwinfo', 'survey', { device: ifname });
  return (r?.results ?? []).map((x: any) => ({
    mhz: Number(x.mhz), active: Number(x.active_time) || 0, busy: Number(x.busy_time) || 0, noise: Number(x.noise) || 0
  }));
}

/** Busy % on one frequency between two samples, or null when the counters
 *  are unusable (some MT7915 firmware reports busy > active). */
export function busyBetween(a: SurveyPoint | undefined, b: SurveyPoint | undefined): number | null {
  if (!a || !b) return null;
  const act = b.active - a.active, busy = b.busy - a.busy;
  if (act <= 0 || busy < 0 || busy > act * 1.05) return null;
  return Math.min(100, Math.round((busy / act) * 100));
}

/** Busy % from a single dwell (what a scan leaves behind for channels the
 *  radio is not on), or null when it is not a short, plausible dwell. */
export function busyOfDwell(p: SurveyPoint): number | null {
  if (p.active <= 0 || p.active > 5000 || p.busy > p.active) return null;
  return Math.round((p.busy / p.active) * 100);
}

export const mhzToChannel = (mhz: number): number =>
  mhz === 2484 ? 14 : mhz < 2484 ? (mhz - 2407) / 5 : mhz >= 5955 ? (mhz - 5950) / 5 : (mhz - 5000) / 5;

export interface Neighbour {
  ssid: string; bssid: string; channel: number; mhz: number; signal: number;
  width: number; security: string;
  center: number;          // channel number at the middle of the occupied block
}

/** Width (MHz) and centre channel the radio itself is using right now. */
export async function radioSpan(ifname: string): Promise<{ center: number; width: number } | null> {
  try {
    const iw = await call<any>('iwinfo', 'info', { device: ifname });
    const ch = Number(iw?.channel);
    if (!ch) return null;
    const m = /(\d+)$/.exec(str(iw?.htmode));
    const width = m ? Number(m[1]) : 20;
    const c1 = Number(iw?.center_chan1);
    return { center: width > 20 && c1 ? c1 : ch, width };
  } catch { return null; }
}

/** Scan for other networks from one of the radio's AP interfaces. Takes the
 *  radio off its channel for a few seconds. */
export async function scan(ifname: string): Promise<Neighbour[]> {
  const r = await call<any>('iwinfo', 'scan', { device: ifname });
  return (r?.results ?? []).map((x: any): Neighbour => {
    const ht = x.ht_operation ?? {}, vht = x.vht_operation ?? {};
    const channel = Number(x.channel) || 0;
    let width = 20, center = channel;
    const off = str(ht.secondary_channel_offset);
    if (off === 'above' || off === 'below') { width = 40; center = channel + (off === 'above' ? 2 : -2); }
    const vw = Number(vht.channel_width), c1 = Number(vht.center_freq_1), c2 = Number(vht.center_freq_2);
    if (vw >= 80 && c1) {
      width = vw >= 160 ? 160 : 80; center = c1;
      // newer encoding: 80 MHz + a second centre 8 channels away = 160 MHz
      if (width === 80 && c2 && Math.abs(c2 - c1) === 8) { width = 160; center = c2; }
      if (vw >= 160 && c2 && Math.abs(c2 - c1) > 8) width = 80; // 80+80: draw the primary block
    }
    const e = x.encryption ?? {};
    let security = 'Open';
    if (e.enabled) {
      const a: string[] = e.authentication ?? [];
      const w: number[] = e.wpa ?? [];
      security = a.includes('sae') ? (a.includes('psk') ? 'WPA2/WPA3' : 'WPA3')
        : a.includes('802.1x') ? 'Enterprise' : w.includes(2) ? (w.includes(1) ? 'WPA/WPA2' : 'WPA2') : w.length ? 'WPA' : 'WEP';
    }
    return {
      ssid: str(x.ssid), bssid: str(x.bssid).toUpperCase(), channel, mhz: Number(x.mhz) || 0,
      signal: Number(x.signal) || 0, width, security, center
    };
  });
}
