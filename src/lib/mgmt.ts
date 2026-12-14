// Management address of the AP (the interface with an IP you reach the UI on).
//
// Changing the address the browser is using cannot be confirmed from the old
// address, and rpcd only accepts `uci confirm` from the session that applied.
// So the change is applied with a rollback timer and the browser is sent to the
// new address carrying the session in the URL fragment (see handoff.ts); the
// page there confirms. If it never arrives, the AP restores the old address.
import { call, uciGet, uciSet, uciDelete, uciApply, uciApplyRollback, getSession } from './ubus';
import { isIpv4, isNetmask } from './validate';

const str = (v: unknown): string => (v == null ? '' : String(Array.isArray(v) ? (v[0] ?? '') : v));
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v ? String(v).split(/\s+/) : []).filter(Boolean);

export interface MgmtCfg {
  iface: string;
  device: string;
  proto: 'static' | 'dhcp';
  ipaddr: string;
  netmask: string;
  gateway: string;
  dns: string;             // space/comma separated in the form
}
export interface MgmtLive { ip: string | null; prefix: number | null; gateway: string | null; dns: string[]; up: boolean; }
export interface MgmtIface { cfg: MgmtCfg; live: MgmtLive; }

function prefixToMask(p: number): string {
  const n = Math.min(32, Math.max(0, Math.trunc(p) || 0));
  const m = n === 0 ? 0 : (0xffffffff << (32 - n)) >>> 0;
  return [24, 16, 8, 0].map((s) => (m >>> s) & 255).join('.');
}
const ipNum = (ip: string) => ip.split('.').reduce((a, o) => ((a << 8) | (+o & 255)) >>> 0, 0);

/** Interfaces that carry an address (static or DHCP); the rest are VLAN bridges. */
export async function loadMgmtIfaces(): Promise<MgmtIface[]> {
  const [nr, dump] = await Promise.all([
    uciGet('network'),
    call<any>('network.interface', 'dump').catch(() => ({ interface: [] }))
  ]);
  const net = (nr as any)?.values ?? nr ?? {};
  const rt = new Map<string, any>((dump?.interface ?? []).map((i: any) => [i.interface, i]));
  const out: MgmtIface[] = [];
  for (const [id, s] of Object.entries<any>(net)) {
    if (s?.['.type'] !== 'interface' || id === 'loopback') continue;
    const proto = str(s.proto);
    if (proto !== 'static' && proto !== 'dhcp') continue;
    // OpenWrt 25.x may store `list ipaddr 'a.b.c.d/24'` instead of ipaddr+netmask.
    const [addr, pfx] = str(s.ipaddr).split('/');
    const r = rt.get(id);
    const a4 = r?.['ipv4-address']?.[0];
    out.push({
      cfg: {
        iface: id, device: str(s.device), proto,
        ipaddr: addr, netmask: pfx ? prefixToMask(+pfx) : str(s.netmask) || '255.255.255.0',
        gateway: str(s.gateway), dns: list(s.dns).join(' ')
      },
      live: {
        ip: a4?.address ?? null, prefix: a4?.mask ?? null,
        gateway: (r?.route ?? []).find((x: any) => x.target === '0.0.0.0')?.nexthop ?? null,
        dns: r?.['dns-server'] ?? [], up: !!r?.up
      }
    });
  }
  // The interface this browser is talking to first.
  return out.sort((a, b) => Number(b.live.ip === location.hostname) - Number(a.live.ip === location.hostname));
}

export function mgmtProblem(c: MgmtCfg): string {
  if (c.proto === 'dhcp') return '';
  if (!isIpv4(c.ipaddr)) return 'Enter a valid IPv4 address (e.g. 192.168.88.254).';
  if (!isNetmask(c.netmask)) return 'Enter a valid subnet mask (e.g. 255.255.255.0).';
  if (c.gateway) {
    if (!isIpv4(c.gateway)) return 'The gateway must be an IPv4 address.';
    const m = ipNum(c.netmask);
    if ((ipNum(c.gateway) & m) !== (ipNum(c.ipaddr) & m)) return 'The gateway must be inside the same subnet as the address.';
    if (c.gateway === c.ipaddr) return 'The gateway cannot be the AP itself.';
  }
  for (const d of c.dns.split(/[\s,]+/).filter(Boolean)) if (!isIpv4(d)) return `“${d}” is not an IPv4 DNS server.`;
  return '';
}

/** Ask the AP to ping an address; true when something answers (address taken). */
export async function addressAnswers(ip: string): Promise<boolean> {
  try {
    const r = await call<any>('file', 'exec', { command: 'ping', params: ['-c', '3', '-w', '5', ip] });
    return r?.code === 0;
  } catch {
    return false; // ping not permitted/available: cannot tell
  }
}

export const ROLLBACK_SECONDS = 240;

/** Stage the new settings. Returns after the apply starts. */
export async function applyMgmt(c: MgmtCfg, withRollback: boolean): Promise<void> {
  if (c.proto === 'dhcp') {
    await uciSet('network', c.iface, { proto: 'dhcp' });
    for (const o of ['ipaddr', 'netmask', 'gateway', 'dns']) await uciDelete('network', c.iface, o).catch(() => {});
  } else {
    // Drop both address shapes first so a CIDR list cannot linger next to ipaddr.
    await uciDelete('network', c.iface, 'ipaddr').catch(() => {});
    await uciDelete('network', c.iface, 'netmask').catch(() => {});
    await uciSet('network', c.iface, { proto: 'static', ipaddr: c.ipaddr, netmask: c.netmask });
    if (c.gateway) await uciSet('network', c.iface, { gateway: c.gateway });
    else await uciDelete('network', c.iface, 'gateway').catch(() => {});
    await uciDelete('network', c.iface, 'dns').catch(() => {});
    const dns = c.dns.split(/[\s,]+/).filter(Boolean);
    if (dns.length) await uciSet('network', c.iface, { dns });
  }
  if (withRollback) await uciApplyRollback(ROLLBACK_SECONDS);
  else await uciApply();
}

// ---- Session handoff to the new address ----------------------------------

const HANDOFF = 'ut-handoff';

export interface Handoff { deadline: number; oldHost: string; }

/** URL of this UI at `host`, carrying the session so the page there can confirm. */
export function handoffUrl(host: string, deadline: number): string {
  const port = location.port ? `:${location.port}` : '';
  const payload = [getSession(), String(deadline), encodeURIComponent(location.hostname)].join('.');
  return `${location.protocol}//${host}${port}${location.pathname}#${HANDOFF}=${payload}`;
}

/** If this page was opened by a handoff, take the session from the fragment and
 *  scrub it from the address bar/history. Call before the app mounts. */
export function consumeHandoff(setSession: (sid: string) => void): Handoff | null {
  const m = location.hash.match(new RegExp(`^#${HANDOFF}=([0-9a-f]{32})\\.(\\d+)\\.(.*)$`));
  if (!m) return null;
  history.replaceState(null, '', `${location.pathname}${location.search}#mgmt`);
  setSession(m[1]);
  return { deadline: +m[2], oldHost: decodeURIComponent(m[3]) };
}

// ---------------------------------------------------------------------------
// Bridge multicast (IGMP/MLD snooping)
// ---------------------------------------------------------------------------

export interface BridgeCfg { section: string; name: string; igmpSnooping: boolean; querier: boolean; }

/** Bridge devices (`config device` with type bridge) and their snooping options. */
export async function loadBridges(): Promise<BridgeCfg[]> {
  const net = ((await uciGet('network')) as any)?.values ?? {};
  const on = (v: unknown) => v === '1' || v === 1 || v === true;
  return Object.entries<any>(net)
    .filter(([, s]) => s?.['.type'] === 'device' && String(s.type) === 'bridge')
    .map(([section, s]) => ({ section, name: String(s.name ?? section), igmpSnooping: on(s.igmp_snooping), querier: on(s.multicast_querier) }));
}

/** Stage + apply with rollback; the caller runs the keep/revert dialog. */
export async function saveBridge(b: BridgeCfg): Promise<void> {
  await uciSet('network', b.section, { igmp_snooping: b.igmpSnooping ? '1' : '0', multicast_querier: b.querier ? '1' : '0' });
  await uciApplyRollback(120);
}
