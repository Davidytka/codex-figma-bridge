#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
app="$script_dir/Figma Bridge Control.app"
executable="$app/Contents/MacOS/LaunchScripter"

mkdir -p "$(dirname -- "$executable")"
xcrun swiftc -O "$script_dir/LaunchScripter.swift" -o "$executable"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
printf 'Built and verified %s\n' "$app"
