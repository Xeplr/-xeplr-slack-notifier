#!/usr/bin/env bash
#
# Install THIS unpacked xeplr-slack-notifier bundle's dependencies and render its
# services. Safe to re-run. activate.sh runs it; on its own it only prepares,
# and prints how to start the services by hand.
#
#   ./install.sh
#
# There are no migrations to run and no settings to check here: the API makes
# its databases and runs its migrations when it starts, and with a setting
# missing it serves the setup page instead of exiting (api/setup.schema.js).
#
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
cd "$HERE"

for arg in "$@"; do
  case "$arg" in
    -h|--help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "install: unknown option $arg" >&2; exit 2 ;;
  esac
done

say() { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }
die() { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

# ── node ─────────────────────────────────────────────────────────────────

command -v node >/dev/null || die "node is not installed"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || die "node $NODE_MAJOR is too old — xeplr-slack-notifier needs 20 or newer"

# ── dependencies ─────────────────────────────────────────────────────────
#
# `npm ci`, not `npm install`: ci installs exactly the lockfile in the bundle.
# install would re-resolve the ^ ranges against whatever npm has today, so two
# servers installed a week apart would run different code from the same zip.
# Each release is a fresh folder, so node_modules present means installed
# from this bundle's own lockfile.

say "dependencies"
if [ -d api/node_modules ]; then
  echo "  already installed"
else
  ( cd api && npm ci --omit=dev --no-audit --no-fund ) || die "npm ci failed"
fi

# ── services ─────────────────────────────────────────────────────────────
#
# The instance name is what the services are called: xeplr-slack-notifier-api and
# xeplr-slack-notifier-auth, or xeplr-slack-notifier-dev-api and so on for a second copy on the same
# server. activate.sh passes it; on its own this is xeplr-slack-notifier.

say "services"
INSTANCE="${XEPLR_INSTANCE:-xeplr-slack-notifier}"
RUN_AS="${SUDO_USER:-${USER:-$(id -un)}}"
for unit in api auth; do
  sed -e "s|@@BUNDLE_DIR@@|$HERE|g" -e "s|@@USER@@|$RUN_AS|g" -e "s|@@INSTANCE@@|$INSTANCE|g" \
    "deploy/$unit.service" > "deploy/$unit.rendered.service"
  echo "  deploy/$unit.rendered.service → $INSTANCE-$unit (runs as $RUN_AS)"
done

printf '\n\033[32m✔ installed\033[0m  %s\n' "$(basename "$HERE")"
if [ -z "${XEPLR_INSTANCE:-}" ]; then
  echo "  activate.sh is the usual way on: it keeps the settings across releases and switches safely."
  echo "  by hand instead:"
  echo "    cp api/production.env.example api/production.env   (blanks are asked on the setup page)"
  echo "    sudo cp deploy/api.rendered.service /etc/systemd/system/$INSTANCE-api.service"
  echo "    sudo cp deploy/auth.rendered.service /etc/systemd/system/$INSTANCE-auth.service"
  echo "    sudo systemctl daemon-reload && sudo systemctl enable --now $INSTANCE-auth $INSTANCE-api"
fi
