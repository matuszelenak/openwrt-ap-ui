# Package-signing key

`openwrt-ap-ui.pem` is the public half of the EC (prime256v1) key that CI signs the
`openwrt-ap-ui` feed index (`packages.adb`) with. Copy it to `/etc/apk/keys/` on a device so `apk`
trusts the feed:

```sh
wget -O /etc/apk/keys/openwrt-ap-ui.pem https://raw.githubusercontent.com/matuszelenak/openwrt-ap-ui/main/keys/openwrt-ap-ui.pem
```

OpenWrt 25.12 signs only the feed index, never a single `.apk` file, so a package installed from a
downloaded file still needs `apk add --allow-untrusted`.

## The private half

It is never committed. It lives only in the repository secret `APK_KEY`
(Settings → Secrets and variables → Actions), which `.github/workflows/package.yml` writes to a
temporary directory inside the build container when it signs the index. Without the secret the
workflow still builds, but the index is unsigned.

To make a new key pair (it must be EC prime256v1; the OpenWrt tools reject ed25519 and RSA):

```sh
openssl ecparam -name prime256v1 -genkey -noout -out openwrt-ap-ui.key.pem
openssl ec -in openwrt-ap-ui.key.pem -pubout -out keys/openwrt-ap-ui.pem
```

Put the contents of `openwrt-ap-ui.key.pem` in the `APK_KEY` secret, commit only
`keys/openwrt-ap-ui.pem`, and keep the private file somewhere safe. CI checks that the index is
signed by the committed public key and fails if the two stop matching. Devices that trusted the old
key need the new one copied to `/etc/apk/keys/`.
