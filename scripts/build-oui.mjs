// Build public/oui.txt.gz, the vendor lookup the Clients page uses for devices
// without a name. Input is the IEEE registry in its classic text form:
//
//   node scripts/build-oui.mjs /usr/share/hwdata/oui.txt
//   node scripts/build-oui.mjs            # downloads https://standards-oui.ieee.org/oui/oui.txt
//
// Output: one line per vendor, "Name<TAB>AABBCC,DDEEFF,...", gzip-compressed.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const src = process.argv[2];
const text = src
  ? readFileSync(src, 'utf8')
  : await (await fetch('https://standards-oui.ieee.org/oui/oui.txt')).text();

// Legal suffixes say nothing about what the device is; dropping them keeps names short.
const tidy = (name) => {
  let n = name.replace(/\s+/g, ' ').trim();
  n = n.replace(/[,.]?\s*co\.?,?\s*ltd\.?$/i, '');
  for (let i = 0; i < 3; i++) {
    n = n.replace(/[,.]?\s+(inc|incorporated|corp|corporation|co|company|ltd|limited|llc|gmbh|ag|s\.?a|s\.?r\.?l|b\.?v|oy|ab|a\/s|pte|pty|plc|kg|co\.,? ?ltd|international|technologies|technology|electronics)\.?,?$/i, '');
  }
  n = n.replace(/[,.\s]+$/, '');
  // SHOUTED NAMES -> Shouted Names (leave short acronyms alone)
  if (n.length > 5 && n === n.toUpperCase()) n = n.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  return n.slice(0, 40);
};

const byVendor = new Map();
for (const line of text.split('\n')) {
  const m = line.match(/^([0-9A-F]{2})-([0-9A-F]{2})-([0-9A-F]{2})\s+\(hex\)\s+(.+)$/);
  if (!m) continue;
  const name = tidy(m[4]);
  if (!name || /^private$/i.test(name)) continue;
  if (!byVendor.has(name)) byVendor.set(name, []);
  byVendor.get(name).push(m[1] + m[2] + m[3]);
}
const out = [...byVendor.entries()]
  .sort((a, b) => a[0].localeCompare(b[0]))
  .map(([name, list]) => `${name}\t${list.sort().join(',')}`)
  .join('\n') + '\n';
const gz = gzipSync(out, { level: 9 });
writeFileSync(new URL('../public/oui.txt.gz', import.meta.url), gz);
const count = [...byVendor.values()].reduce((s, l) => s + l.length, 0);
console.log(`${count} prefixes, ${byVendor.size} vendors, ${(out.length / 1024).toFixed(0)} KB text, ${(gz.length / 1024).toFixed(0)} KB gzipped`);
