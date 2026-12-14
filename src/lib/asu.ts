// OpenWrt update check and image build through the project's Attended
// Sysupgrade server (the service behind `owut` and LuCI's "Attended
// Sysupgrade"). The browser talks to it, so the AP itself needs no internet.
// Checking sends nothing about this device; asking for an image sends the
// model, target and the list of installed packages.
import { call } from './ubus';

declare const __APP_VERSION__: string;
export const ASU_URL = 'https://sysupgrade.openwrt.org';

export interface Release { version: string; revision: string; target: string; profile: string; fs: string; }

export async function currentRelease(): Promise<Release> {
  const b = await call<any>('system', 'board');
  return {
    version: String(b?.release?.version ?? ''),
    revision: String(b?.release?.revision ?? ''),
    target: String(b?.release?.target ?? ''),
    profile: String(b?.board_name ?? '').replace(/,/g, '_'),
    fs: String(b?.rootfs_type ?? 'squashfs')
  };
}

const parts = (v: string) => v.split('.').map((x) => parseInt(x, 10));
const isRelease = (v: string) => /^\d+\.\d+\.\d+$/.test(v);
function cmp(a: string, b: string): number {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}
const branchOf = (v: string) => v.split('.').slice(0, 2).join('.');

export interface UpdateCheck {
  current: string;
  comparable: boolean;        // false on snapshot / release-candidate builds
  update: string | null;      // newer release in the same series (safe to build here)
  nextSeries: string | null;  // newest release of a later series, for information
}

export async function checkUpdate(cur: Release): Promise<UpdateCheck> {
  const res = await fetch(`${ASU_URL}/json/v1/overview.json`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`the update server answered HTTP ${res.status}`);
  const o = await res.json();
  const out: UpdateCheck = { current: cur.version, comparable: isRelease(cur.version), update: null, nextSeries: null };
  if (!out.comparable) return out;
  const branch = branchOf(cur.version);
  const same: string[] = (o?.branches?.[branch]?.versions ?? []).filter(isRelease).sort(cmp);
  const newest = same[same.length - 1];
  if (newest && cmp(newest, cur.version) > 0) out.update = newest;
  const later: string[] = (o?.latest ?? []).filter(isRelease).filter((v: string) => cmp(branchOf(v) + '.0', branch + '.0') > 0).sort(cmp);
  out.nextSeries = later[later.length - 1] ?? null;
  return out;
}

export interface BuiltImage { url: string; name: string; sha256: string; version: string; }

/** Ask the server for a sysupgrade image of `version` with this AP's packages. Takes a few minutes when not cached. */
export async function buildImage(cur: Release, version: string, onStatus: (s: string) => void, signal?: AbortSignal): Promise<BuiltImage> {
  const list = await call<any>('rpc-sys', 'packagelist', { all: false });
  const packages = Object.keys(list?.packages ?? {});
  if (!packages.length) throw new Error('could not read the installed package list');
  const body = JSON.stringify({ profile: cur.profile, target: cur.target, version, packages, diff_packages: true, client: `openwrt-ap-ui/${__APP_VERSION__}` });
  let res = await fetch(`${ASU_URL}/api/v1/build`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal });
  for (let i = 0; i < 180; i++) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 200) {
      const imgs: any[] = data?.images ?? [];
      const img = imgs.find((x) => x?.type === 'sysupgrade' && x?.filesystem === cur.fs) ?? imgs.find((x) => x?.type === 'sysupgrade');
      if (!img) throw new Error('the server built no sysupgrade image for this model');
      return { url: `${ASU_URL}/store/${data.bin_dir}/${img.name}`, name: img.name, sha256: String(img.sha256 ?? ''), version };
    }
    if (res.status !== 202) throw new Error(String(data?.detail ?? data?.title ?? `HTTP ${res.status}`).slice(0, 300));
    const q = Number(data?.queue_position);
    onStatus(q > 0 ? `Waiting in the build queue (position ${q})…` : `Building the image${data?.imagebuilder_status ? ` (${String(data.imagebuilder_status).replace(/_/g, ' ')})` : ''}…`);
    await new Promise((r) => setTimeout(r, 5000));
    if (signal?.aborted) throw new Error('cancelled');
    res = await fetch(`${ASU_URL}/api/v1/build/${data.request_hash}`, { signal });
  }
  throw new Error('the build did not finish in time');
}

/** Download the built image and check it against the server's SHA-256. */
export async function fetchImage(img: BuiltImage, signal?: AbortSignal): Promise<File> {
  const res = await fetch(img.url, { signal });
  if (!res.ok) throw new Error(`download failed (HTTP ${res.status})`);
  const buf = await res.arrayBuffer();
  if (img.sha256 && globalThis.crypto?.subtle) {
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (hash !== img.sha256.toLowerCase()) throw new Error('the downloaded image does not match its checksum');
  }
  return new File([buf], img.name, { type: 'application/octet-stream' });
}
