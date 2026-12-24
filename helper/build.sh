#!/bin/sh
# Builds the Keychain helper for both kinds of Mac into helper/bin, which the app ships.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=$here/bin
mkdir -p "$out"
clang -Os -Wall -Wextra -Werror -arch arm64 -arch x86_64 -mmacosx-version-min=14.0 \
  -framework CoreFoundation -framework Security -o "$out/pailful-keychain" "$here/keychain.c"
# The hardened runtime keeps other programs from loading code into it.
codesign --force --options runtime --identifier com.anhld.pailful.keychain --sign - "$out/pailful-keychain"
