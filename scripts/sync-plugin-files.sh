#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

cp "$repo_root/shared/unified_code.js" "$repo_root/pixso_code.js"
cp "$repo_root/shared/unified_code.js" "$repo_root/figma_code.js"

cp "$repo_root/shared/unified_ui.html" "$repo_root/pixso_ui.html"
cp "$repo_root/shared/unified_ui.html" "$repo_root/figma_ui.html"

echo "Synced unified sources to platform files."
