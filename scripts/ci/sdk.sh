#!/bin/bash
# Runs INSIDE the OpenWrt SDK container (ghcr.io/openwrt/sdk), in /builder,
# which the workflow mounts from the runner so it can be cached between runs.
#
#   sdk.sh prepare   once per SDK version / dependency list: download the SDK,
#                    fetch the feeds and compile everything the package depends
#                    on. The result is what the workflow caches.
#   sdk.sh build     every run: pack (and sign) the package from /feed and write
#                    the result to /artifacts. Needs no network.
#
# This is what openwrt/gh-action-sdk does, split in two so the slow part can be
# reused. The signing key never touches /builder: it is written to /tmp inside
# the container and used only to sign the index, so it cannot end up in the cache.
set -euo pipefail

PKG=openwrt-ap-ui
FEED=apui
JOBS="-j$(nproc)"

install_feed() {
	# /feed is a src-link feed: refresh its index so a changed Makefile is seen.
	./scripts/feeds update "$FEED"
	./scripts/feeds install -p "$FEED" -f "$PKG"
}

case "${1:-}" in
prepare)
	# Release images already contain the SDK. Snapshot images carry only
	# setup.sh, which downloads and verifies it.
	[ -d staging_dir/host ] || bash setup.sh
	sed \
		-e 's,https://git.openwrt.org/feed/,https://github.com/openwrt/,' \
		-e 's,https://git.openwrt.org/openwrt/,https://github.com/openwrt/,' \
		-e 's,https://git.openwrt.org/project/,https://github.com/openwrt/,' \
		feeds.conf.default > feeds.conf
	echo "src-link $FEED /feed/" >> feeds.conf
	./scripts/feeds update -a
	make defconfig
	install_feed
	# Building the package once compiles its whole dependency tree. Our own
	# output is thrown away again: only the dependencies are worth keeping.
	make "package/$PKG/compile" BUILD_LOG=1 CONFIG_AUTOREMOVE=y V="${V:-}" "$JOBS"
	make "package/$PKG/clean" V="${V:-}"
	find bin -name "$PKG*.apk" -delete
	# dl/ stays: a dependency whose source tarball is missing counts as stale
	# and would be rebuilt (and need the network) on every run.
	rm -rf logs
	du -sh . | sed 's/^/prepared SDK size: /'
	;;

build)
	install_feed
	make defconfig
	make "package/$PKG/clean" V="${V:-}"
	make "package/$PKG/compile" BUILD_LOG=1 CONFIG_AUTOREMOVE=y V="${V:-}" "$JOBS"

	out="$(find bin/packages -type d -name "$FEED" | head -n1)"
	[ -n "$out" ] && ls "$out"/"$PKG"*.apk > /dev/null || { echo "::error::no $PKG package was produced"; exit 1; }

	# The index (packages.adb) is what apk trusts: OpenWrt 25.12 signs it, not
	# the individual packages. This is the SDK's own `make package/index`
	# command, run here so that the key stays out of the build tree (in /tmp,
	# gone with the container) and cannot end up in the cached SDK.
	SIGN=()
	if [ -n "${PRIVATE_KEY:-}" ]; then
		mkdir -p /tmp/keys
		( umask 077; printf '%s\n' "$PRIVATE_KEY" > /tmp/keys/private-key.pem )
		./staging_dir/host/bin/openssl ec -in /tmp/keys/private-key.pem -noout 2> /dev/null \
			|| { echo "::error::APK_KEY is not a usable EC private key"; exit 1; }
		SIGN=(--sign /tmp/keys/private-key.pem)
	fi
	( cd "$out" && rm -f packages.adb && "$OLDPWD/staging_dir/host/bin/apk" mkndx \
		--root "$OLDPWD" --keys-dir "$OLDPWD" --allow-untrusted "${SIGN[@]}" \
		--output packages.adb ./*.apk )

	mkdir -p /artifacts/feed
	cp "$out"/"$PKG"*.apk "$out"/packages.adb /artifacts/feed/
	# Leave the tree as the cache has it.
	make "package/$PKG/clean" V="${V:-}" > /dev/null
	rm -rf "$out"
	;;

*)
	echo "usage: $0 prepare|build" >&2
	exit 2
	;;
esac
