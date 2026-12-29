#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(git rev-parse --show-toplevel)"
cd "$ROOT_DIR"

errors=0

echo "[check] 1. Checking for direct std::fs::canonicalize outside platform/..."
if grep -rn "std::fs::canonicalize\|fs::canonicalize" src-tauri/src/ crates/ --exclude-dir=platform; then
  echo "::error::Direct fs::canonicalize found outside src-tauri/src/platform/. Use platform::canonicalize_path instead."
  errors=$((errors + 1))
fi

echo "[check] 2. Checking for raw cmd /C start on Windows..."
if grep -rn 'Command::new("cmd")' src-tauri/src/ crates/ --exclude-dir=platform; then
  echo "::error::Raw cmd invocation found outside src-tauri/src/platform/. Use platform::open_external_url or platform helpers."
  errors=$((errors + 1))
fi

echo "[check] 3. Checking for private objc2 is_kind_of_class calls..."
if grep -rn "is_kind_of_class" src-tauri/src/; then
  echo "::error::Private objc2 method is_kind_of_class found in src-tauri/src/. Use ClassBuilder/object_getClass instead."
  errors=$((errors + 1))
fi

echo "[check] 4. Checking for stray member Cargo.lock files..."
if [ -f "crates/edgenote-core/Cargo.lock" ]; then
  echo "::error::Duplicate lockfile crates/edgenote-core/Cargo.lock exists. Use the workspace root Cargo.lock only."
  errors=$((errors + 1))
fi

echo "[check] 5. Checking tauri.conf.json and tauri.windows.conf.json cross-platform settings..."
python3 - << 'PY'
import json, pathlib, sys

with open("src-tauri/tauri.conf.json", "r", encoding="utf-8") as f:
    cfg = json.load(f)

csp = cfg.get("app", {}).get("security", {}).get("csp") or ""
for token in ("ipc:", "http://ipc.localhost", "asset:", "http://asset.localhost"):
    if token not in csp:
        print(f"::error::tauri.conf.json CSP missing cross-platform token: {token}", file=sys.stderr)
        sys.exit(1)

drawer_win = next((w for w in cfg.get("app", {}).get("windows", []) if w.get("label") == "drawer"), None)
if not drawer_win:
    print("::error::drawer window missing from src-tauri/tauri.conf.json", file=sys.stderr)
    sys.exit(1)

if drawer_win.get("dragDropEnabled") is not False:
    print("::error::drawer window in tauri.conf.json must set dragDropEnabled: false for HTML5 DnD on Windows", file=sys.stderr)
    sys.exit(1)

if drawer_win.get("visible") is not False:
    print("::error::drawer window in tauri.conf.json must set visible: false to prevent center-screen startup flicker", file=sys.stderr)
    sys.exit(1)

win_cfg_path = pathlib.Path("src-tauri/tauri.windows.conf.json")
if not win_cfg_path.is_file():
    print("::error::src-tauri/tauri.windows.conf.json is missing", file=sys.stderr)
    sys.exit(1)

with open(win_cfg_path, "r", encoding="utf-8") as f:
    win_cfg = json.load(f)

install_type = (
    win_cfg.get("bundle", {})
    .get("windows", {})
    .get("webviewInstallMode", {})
    .get("type")
)
if install_type != "embedBootstrapper":
    print("::error::tauri.windows.conf.json must set webviewInstallMode.type = embedBootstrapper", file=sys.stderr)
    sys.exit(1)
PY

echo "[check] 6. Checking CJK IME guard coverage in src/lib/ime.ts..."
python3 - << 'PY'
import pathlib, sys

ime_src = pathlib.Path("src/lib/ime.ts").read_text(encoding="utf-8")
for token in ("isComposing", "'Process'", "229"):
    if token not in ime_src:
        print(f"::error::src/lib/ime.ts missing mandatory CJK IME guard check: {token}", file=sys.stderr)
        sys.exit(1)
PY

if [ "$errors" -ne 0 ]; then
  exit 1
fi

echo "[check] All cross-platform static governance checks passed."
