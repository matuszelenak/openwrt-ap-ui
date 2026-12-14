// Package + firmware info.
//
// The Software screen is read-only: it lists installed packages by running the
// on-device package manager through a path-scoped `file.exec` grant
// (`opkg list-installed` on 23.05/24.10, `apk list --installed` on 25.12+ and
// snapshot). Installing and removing packages is left to
// opkg/apk on the command line.
import { call } from './ubus';

export interface FwInfo { firmware: string; kernel: string; target: string; }
export interface Pkg { name: string; version: string; installed: boolean; }

export async function getFirmware(): Promise<FwInfo> {
  const b = await call<any>('system', 'board');
  const rel = b?.release ?? {};
  return {
    firmware: rel.description || [rel.distribution, rel.version].filter(Boolean).join(' ') || 'OpenWRT',
    kernel: b?.kernel ?? '',
    target: rel.target ?? ''
  };
}

export interface SoftwareList {
  available: boolean;          // can we install/remove from here?
  managed: boolean;            // did we get a real installed list at all?
  packages: Pkg[];
  message?: string;
}

async function exec(command: string, params: string[]): Promise<string | null> {
  try {
    const r = await call<any>('file', 'exec', { command, params });
    if (r && typeof r.code === 'number' && r.code !== 0) return null;
    const out = String(r?.stdout ?? '');
    return out.trim() ? out : null;
  } catch {
    return null;
  }
}

// `apk list --installed` -> lines like: "tailscale-1.80.3-r1 x86_64 {tailscale} ..."
function parseApk(out: string): Pkg[] {
  const pkgs: Pkg[] = [];
  for (const line of out.split('\n')) {
    const m = line.trim().match(/^([a-z0-9][a-z0-9._+-]*?)-(\d[^ ]*)\s/i);
    if (!m) continue;
    pkgs.push({ name: m[1], version: m[2], installed: true });
  }
  return pkgs;
}

// `opkg list-installed` -> lines like: "tailscale - 1.80.3-1"
function parseOpkg(out: string): Pkg[] {
  const pkgs: Pkg[] = [];
  for (const line of out.split('\n')) {
    const m = line.trim().match(/^(\S+)\s+-\s+(\S+)/);
    if (!m) continue;
    pkgs.push({ name: m[1], version: m[2], installed: true });
  }
  return pkgs;
}

async function listViaExec(): Promise<Pkg[] | null> {
  // Try apk first (25.12+ and snapshot), then fall back to opkg (23.05 / 24.10).
  // apk's installed flag is `--installed` on some builds and `-I` on others, so
  // try both forms before giving up.
  for (const args of [['list', '--installed'], ['list', '-I']]) {
    const apk = await exec('apk', args);
    if (apk) {
      const pkgs = parseApk(apk);
      if (pkgs.length) return pkgs;
    }
  }
  const opkg = await exec('opkg', ['list-installed']);
  if (opkg) {
    const pkgs = parseOpkg(opkg);
    if (pkgs.length) return pkgs;
  }
  return null;
}

export async function listPackages(): Promise<SoftwareList> {
  const installed = await listViaExec();
  if (installed) {
    installed.sort((a, b) => a.name.localeCompare(b.name));
    return {
      available: false,
      managed: true,
      packages: installed,
      message: 'Packages installed on this device. Install or remove packages with apk on the device itself.'
    };
  }
  return {
    available: false,
    managed: false,
    packages: [],
    message:
      "Could not read the package list. The router's package manager (opkg/apk) " +
      'did not respond, or the rpcd ACL does not allow running it.'
  };
}

