#!/usr/bin/env python3
"""Check that an apk index (packages.adb) is signed with a given public key.

    check-index.py packages.adb keys/openwrt-ap-ui.pem

OpenWrt 25.12 signs the index, not the packages, so this is the signature a
device verifies. Exits 1 when the index is unsigned or signed with another key
(for instance when the APK_KEY secret and the committed public key drift apart).
"""
import hashlib
import struct
import subprocess
import sys
import zlib

index, pubkey = sys.argv[1], sys.argv[2]

raw = open(index, 'rb').read()
if raw[:4] == b'ADBd':                      # deflate-compressed container
    data = zlib.decompress(raw[4:], -15)
elif raw[:4] == b'ADB.':
    data = raw
else:
    sys.exit(f'{index}: not an apk v3 file (magic {raw[:4]!r})')

# After the 8-byte header come blocks: 30-bit size + 2-bit type, padded to 8.
# Type 1 is a signature: version, hash algorithm, 16-byte key id, signature.
ids = []
off = 8
while off + 4 <= len(data):
    word = struct.unpack_from('<I', data, off)[0]
    typ, size, hdr = word >> 30, word & 0x3fffffff, 4
    total = size
    if typ == 3:                            # extended header
        typ, size = size, struct.unpack_from('<Q', data, off + 8)[0]
        hdr, total = 16, 16 + size
    if typ == 1:
        ids.append(data[off + hdr + 2:off + hdr + 18].hex())
    off += (total + 7) & ~7

# apk's key id: the first 16 bytes of SHA-512 over the raw EC point.
der = subprocess.run(['openssl', 'pkey', '-pubin', '-in', pubkey, '-outform', 'DER'],
                     check=True, capture_output=True).stdout
want = hashlib.sha512(der[-65:]).digest()[:16].hex()

if not ids:
    sys.exit(f'{index} is not signed')
if want not in ids:
    sys.exit(f'{index} is signed with key {ids[0]}, but {pubkey} is {want}: '
             'the APK_KEY secret does not match the committed public key')
print(f'{index}: signed with {pubkey} (key id {want})')
