// Band steering: nudging dual-band devices from 2.4 GHz to 5 GHz. OpenWrt does
// this with the `usteer` daemon, which asks a device to move with an 802.11v
// "BSS transition" request. That needs a full hostapd build (wpad-basic lacks
// 802.11v) and the SSID to advertise 802.11k/v.
import { call, uciGet, uciSet, uciDelete, uciApplyRollback } from './ubus';

const INTERVAL = '120000';   // usteer's default: look at each device every 2 minutes

export interface Steering {
  usteer: boolean;                 // package installed (its config exists)
  wpad: string;                    // installed hostapd/wpad package name ('' = unknown)
  wpadFull: boolean;               // that build can send BSS transition requests
  wanted: string;                  // package to install instead when it cannot
  section: string | null;
  enabled: boolean;
  minSignal: number;               // dBm a device must hold on 5 GHz to be moved
  ssids: string[];                 // [] = every SSID
}

export async function loadSteering(): Promise<Steering> {
  const [pk, cfg] = await Promise.all([
    call<any>('rpc-sys', 'packagelist', { all: true }).catch(() => null),
    uciGet('usteer').catch(() => null)
  ]);
  const names = Object.keys(pk?.packages ?? {});
  const wpad = names.find((n) => /^(wpad|hostapd)(-|$)/.test(n) && n !== 'hostapd-common' && n !== 'hostapd-utils') ?? '';
  const basic = /-(basic|mini)(-|$)/.test(wpad);
  const vals: Record<string, any> = (cfg as any)?.values ?? {};
  const sec = Object.entries<any>(vals).find(([, s]) => s?.['.type'] === 'usteer');
  const s = sec?.[1] ?? {};
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);
  const min = parseInt(String(s.band_steering_min_snr ?? '-60'), 10);
  return {
    usteer: !!sec || names.includes('usteer'),
    wpad, wpadFull: !!wpad && !basic,
    wanted: wpad.replace(/-(basic|mini)/, ''),
    section: sec?.[0] ?? null,
    enabled: !!sec && String(s.band_steering_interval ?? INTERVAL) !== '0',
    minSignal: Number.isFinite(min) ? min : -60,
    ssids: list(s.ssid_list)
  };
}

export function steeringProblem(minSignal: number): string {
  return Number.isInteger(minSignal) && minSignal <= -30 && minSignal >= -90 ? '' : 'The signal threshold is a whole number between -90 and -30 dBm.';
}

/** Stage the usteer settings and make the steered SSIDs advertise 802.11k/v
 *  (which reloads Wi-Fi the first time). Applied with rollback. Returns true
 *  when wireless settings changed, i.e. Wi-Fi restarts. */
export async function saveSteering(st: Steering, next: { enabled: boolean; minSignal: number; ssids: string[] }): Promise<boolean> {
  if (!st.section) throw new Error('usteer has no configuration section');
  await uciSet('usteer', st.section, {
    band_steering_interval: next.enabled ? INTERVAL : '0',
    band_steering_min_snr: String(next.minSignal),
    local_mode: '1'              // one AP: nothing to coordinate with over the network
  });
  if (next.ssids.length) await uciSet('usteer', st.section, { ssid_list: next.ssids });
  else await uciDelete('usteer', st.section, 'ssid_list').catch(() => {});

  let wifiChanged = false;
  if (next.enabled) {
    const w: Record<string, any> = ((await uciGet('wireless')) as any)?.values ?? {};
    const on = (v: unknown) => v === '1' || v === 1 || v === true;
    for (const [id, s] of Object.entries<any>(w)) {
      if (s?.['.type'] !== 'wifi-iface' || String(s.mode ?? 'ap') !== 'ap') continue;
      if (next.ssids.length && !next.ssids.includes(String(s.ssid))) continue;
      if (on(s.bss_transition) && on(s.ieee80211k)) continue;
      await uciSet('wireless', id, { bss_transition: '1', ieee80211k: '1' });
      wifiChanged = true;
    }
  }
  await uciApplyRollback();
  return wifiChanged;
}
