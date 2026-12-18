#!/usr/bin/env bash
set -e

cd "$(dirname "$0")"

export PKG_CONFIG_PATH="/usr/lib/x86_64-linux-gnu/pkgconfig:/usr/share/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"

exec corepack yarn tauri dev
