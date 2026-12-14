// Vendor names from the first three bytes of a MAC (IEEE registry, built by
// scripts/build-oui.mjs). Loaded once, on first use, from the AP itself.
let table: Map<string, string> | null = null;
let loading: Promise<Map<string, string>> | null = null;

async function fetchTable(): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  try {
    const res = await fetch('oui.txt.gz');
    if (!res.ok) return m;
    let buf = await res.arrayBuffer();
    const head = new Uint8Array(buf, 0, 2);
    // Some servers already undo the gzip (Content-Encoding); only inflate when it is still gzip.
    if (head[0] === 0x1f && head[1] === 0x8b && 'DecompressionStream' in window) {
      const ds = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
      buf = await new Response(ds).arrayBuffer();
    }
    for (const line of new TextDecoder().decode(buf).split('\n')) {
      const tab = line.indexOf('\t');
      if (tab < 0) continue;
      const name = line.slice(0, tab);
      for (const p of line.slice(tab + 1).split(',')) m.set(p, name);
    }
  } catch { /* no vendor names, nothing else breaks */ }
  return m;
}

export function loadOui(): Promise<Map<string, string>> {
  if (table) return Promise.resolve(table);
  loading ??= fetchTable().then((m) => (table = m));
  return loading;
}

/** Vendor for a MAC, '' when unknown. Needs loadOui() to have resolved. */
export function vendorOf(mac: string): string {
  if (!table) return '';
  // Locally administered (randomised) addresses carry no vendor.
  if ((parseInt(mac.slice(0, 2), 16) & 0x02) === 0x02) return '';
  return table.get(mac.replace(/[:-]/g, '').slice(0, 6).toUpperCase()) ?? '';
}
