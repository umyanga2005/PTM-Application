#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ICON_PATH="${APP_DIR}/build/icon.png"
DESKTOP_DIR="${XDG_DESKTOP_DIR:-${HOME}/Desktop}"
APPS_DIR="${HOME}/.local/share/applications"

echo "Building Dragon DevDesk for local desktop (port 9999)..."
cd "${APP_DIR}"
npm run build

mkdir -p "${APPS_DIR}"
mkdir -p "${DESKTOP_DIR}"

LAUNCHER_CMD="bash -lc 'cd \"${APP_DIR}\" && node scripts/launch-desktop.mjs'"

cat > "${APPS_DIR}/dragon-devdesk.desktop" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=Dragon DevDesk
Comment=Local Task, Project & LKR Finance Workspace (localhost:9999)
Exec=${LAUNCHER_CMD}
Icon=${ICON_PATH}
Terminal=false
Categories=Office;Utility;
StartupWMClass=Dragon DevDesk
EOF

chmod +x "${APPS_DIR}/dragon-devdesk.desktop"
cp "${APPS_DIR}/dragon-devdesk.desktop" "${DESKTOP_DIR}/Dragon DevDesk.desktop"
chmod +x "${DESKTOP_DIR}/Dragon DevDesk.desktop"

if command -v gio >/dev/null 2>&1; then
  gio set "${DESKTOP_DIR}/Dragon DevDesk.desktop" metadata::trusted true 2>/dev/null || true
fi

echo ""
echo "Installed Dragon DevDesk desktop icon at:"
echo "  ${DESKTOP_DIR}/Dragon DevDesk.desktop"
echo "  ${APPS_DIR}/dragon-devdesk.desktop"
echo "Click the desktop icon anytime to launch Dragon DevDesk on http://localhost:9999."
