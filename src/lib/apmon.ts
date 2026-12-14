// Client for the apmon service on the AP (openwrt/files-ap/usr/sbin/apmon):
// history, known devices, events, and the LED / LLDP / DFS helpers. Every
// call degrades to "not available" when the service is not installed.
import { call } from './ubus';
import type { Band } from './ap';

export interface History {
  step: number;                      // seconds between samples
  now: number;                       // AP clock (epoch seconds)
  t: number[];
  cols: Record<string, (number | null)[]>;   // c_<band>, b_<band>, rx, tx
}
export async function loadHistory(): Promise<History | null> {
  try {
    const h = await call<History>('apmon', 'history');
    return h && Array.isArray(h.t) ? h : null;
  } catch { return null; }
}

export interface SeenDevice { first?: number; last?: number; ssid?: string; band?: Band; }
export async function loadSeen(): Promise<{ now: number; devices: Record<string, SeenDevice> } | null> {
  try { return await call('apmon', 'seen'); } catch { return null; }
}
export async function forgetDevice(mac: string): Promise<void> {
  await call('apmon', 'forget', { mac: mac.toLowerCase() });
}

export type EventType = 'connect' | 'disconnect' | 'badkey' | 'radar' | 'channel' | 'cac-start' | 'cac-done' | 'up' | 'down';
export interface ApEvent {
  t: number; type: EventType; ifname: string;
  mac?: string; ssid?: string; band?: Band; n?: number; mhz?: number; channel?: number;
}
export async function loadEvents(limit = 300): Promise<{ now: number; total: number; events: ApEvent[] } | null> {
  try { return await call('apmon', 'events', { limit }); } catch { return null; }
}

const BAND_NAME: Record<string, string> = { '24': '2.4 GHz', '5': '5 GHz', '6': '6 GHz' };
const chanOf = (mhz: number) => (mhz === 2484 ? 14 : mhz < 2484 ? (mhz - 2407) / 5 : mhz >= 5955 ? (mhz - 5950) / 5 : (mhz - 5000) / 5);

/** One line describing an event. Device events leave the device name to the caller. */
export function eventText(e: ApEvent): string {
  const band = e.band ? BAND_NAME[e.band] ?? '' : '';
  const where = e.ssid ? `“${e.ssid}”${band ? ` on ${band}` : ''}` : band || e.ifname;
  const times = e.n && e.n > 1 ? ` (${e.n} times)` : '';
  const ch = e.channel ?? (e.mhz ? chanOf(e.mhz) : null);
  switch (e.type) {
    case 'connect': return `Connected to ${where}`;
    case 'disconnect': return `Disconnected from ${where}`;
    case 'badkey': return `Wrong password for ${where}${times}`;
    case 'radar': return `Radar detected${ch ? ` on channel ${ch}` : ''}: the ${band || '5 GHz'} radio has to leave the channel`;
    case 'channel': return `${band || 'Radio'} moved${ch ? ` to channel ${ch}` : ' to another channel'}`;
    case 'cac-start': return `Radar check started${ch ? ` on channel ${ch}` : ''}: ${band || '5 GHz'} is silent until it passes`;
    case 'cac-done': return `Radar check finished${ch ? ` on channel ${ch}` : ''}`;
    case 'up': return `${band || 'Wi-Fi'} started${times ? ` (${e.n} networks)` : ''}`;
    case 'down': return `${band || 'Wi-Fi'} stopped${times ? ` (${e.n} networks)` : ''}`;
    default: return e.type;
  }
}
export const EVENT_KIND: Record<EventType, 'client' | 'security' | 'radio'> = {
  connect: 'client', disconnect: 'client', badkey: 'security',
  radar: 'radio', channel: 'radio', 'cac-start': 'radio', 'cac-done': 'radio', up: 'radio', down: 'radio'
};
export function clockTime(t: number, now: number): string {
  const d = new Date(t * 1000);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const sameDay = new Date(now * 1000).toDateString() === d.toDateString();
  return sameDay ? hm : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${hm}`;
}

export function dateTime(t: number): string {
  const d = new Date(t * 1000);
  return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export interface ClientSamples {
  t: number[];
  sig: (number | null)[];
  rxr: (number | null)[];            // kbit/s link rate, device -> AP
  txr: (number | null)[];            // kbit/s link rate, AP -> device
  rxb: (number | null)[];            // bytes/s from the device
  txb: (number | null)[];            // bytes/s to the device
}
export interface ClientHistory { step: number; now: number; seen: SeenDevice | null; samples: ClientSamples | null; events: ApEvent[]; }
export async function loadClientHistory(mac: string): Promise<ClientHistory | null> {
  try { return await call('apmon', 'client', { mac: mac.toLowerCase() }); } catch { return null; }
}

export interface LedState { on: boolean; locating: boolean; leds: { name: string; brightness: number }[]; }
export async function loadLed(): Promise<LedState | null> {
  try { return await call('apmon', 'led'); } catch { return null; }
}
export const setLed = (on: boolean) => call<LedState>('apmon', 'led_set', { on });
export const locate = (seconds: number) => call<LedState>('apmon', 'locate', { seconds });

export interface LldpNeighbor {
  local: string; via?: string; name: string | null; descr: string | null;
  mgmt_ip: string | null; port_id: string | null; port_descr: string | null;
}
export async function loadLldp(): Promise<{ installed: boolean; neighbors: LldpNeighbor[] } | null> {
  try { return await call('apmon', 'lldp'); } catch { return null; }
}

export interface ChanInfo {
  mhz: number; channel: number; radar: boolean; no_ir: boolean; txpower?: number;
  state?: 'usable' | 'available' | 'unavailable'; since?: number; cac?: number;
}
/** Usable channels per phy ("phy1") as the kernel sees them, {} when the service is missing. */
export async function loadChannels(): Promise<Record<string, ChanInfo[]>> {
  try { return (await call<Record<string, ChanInfo[]>>('apmon', 'channels')) ?? {}; } catch { return {}; }
}
/** "phy1-ap0" -> "phy1" */
export const phyOf = (ifname: string) => ifname.match(/^(phy\d+)/)?.[1] ?? '';

/** The phy behind a radio: from a running interface, else by the usual radioN = phyN pairing. */
export const phyOfRadio = (r: { id: string; ifnames: string[] }) => phyOf(r.ifnames[0] ?? '') || r.id.replace(/^radio/, 'phy');

// ---------------------------------------------------------------- helpers

export interface ChartSeries { name: string; slot: number; points: [number, number | null][]; }

/** Average consecutive samples into at most `max` buckets (nulls ignored). */
export function bucket(t: number[], v: (number | null)[], from: number, max = 240): [number, number | null][] {
  const pts: [number, number | null][] = [];
  for (let i = 0; i < t.length; i++) if (t[i] >= from) pts.push([t[i], v[i] ?? null]);
  if (pts.length <= max) return pts;
  const size = Math.ceil(pts.length / max);
  const out: [number, number | null][] = [];
  for (let i = 0; i < pts.length; i += size) {
    const chunk = pts.slice(i, i + size);
    const vals = chunk.map((p) => p[1]).filter((x): x is number => x != null);
    out.push([chunk[chunk.length - 1][0], vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null]);
  }
  return out;
}

export function ago(now: number, t: number | undefined): string {
  if (!t) return 'never';
  const s = Math.max(0, now - t);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
