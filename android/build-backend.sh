#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ANDROID_NDK_HOME:?Set ANDROID_NDK_HOME}"
toolchain="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin"
out=android/app/src/main/jniLibs/arm64-v8a
mkdir -p "$out"
CGO_ENABLED=1 GOOS=android GOARCH=arm64 CC="$toolchain/aarch64-linux-android26-clang" go build -buildmode=pie -trimpath -o "$out/libpat.so" .
