#!/usr/bin/env bash
#
# Build a deployable xeplr-slack-notifier bundle: the built UI, the API (its code, its
# migrations, its lockfile) and the files that install and serve it on a
# server. No node_modules — the server runs `npm ci` against the lockfile, so
# it installs exactly the versions tested here.
#
#   ./deploy/bundle.sh                build (tests first), zip into dist/
#   ./deploy/bundle.sh --skip-tests   skip the tests (CI already ran them)
#
# Then on the server (README in the zip, or deploy/README.md here):
#   unzip into <root>/releases/ and run <bundle>/activate.sh
# or let .github/workflows/deploy.yml do both.
#
# Needs ui/ and api/ installed (npm ci in each), git and zip.
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

SKIP_TESTS=0
while [ $# -gt 0 ]; do
  case "$1" in
    --skip-tests) SKIP_TESTS=1 ;;
    -h|--help)    sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "bundle: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done

say() { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }
die() { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

command -v git >/dev/null || die "git is not installed — the bundle takes the API's files from git"
command -v zip >/dev/null || die "zip is not installed"
git rev-parse --git-dir >/dev/null 2>&1 || die "$ROOT is not a git repository"
[ -d ui/node_modules ] || die "ui/ is not installed — run: cd ui && npm ci"
[ -f api/package-lock.json ] || die "api/package-lock.json is missing — the server installs from it (cd api && npm install, then commit it)"

# ── identity ─────────────────────────────────────────────────────────────
#
# A bundle has to answer "what is running on that server" months later, from
# the file alone: the name carries the commit, BUNDLE.json the rest —
# including whether the tree was dirty, because a bundle built from
# uncommitted work cannot be rebuilt from the sha it names.

SHA="$(git rev-parse --short=12 HEAD)"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
DIRTY=false
if [ -n "$(git status --porcelain)" ]; then DIRTY=true; fi
STAMP="$(date -u +%Y%m%d-%H%M%S)"
BUILT_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
NAME="xeplr-slack-notifier-${STAMP}-${SHA}"   # stamp first: activate.sh prunes by name order = age order

if [ "$DIRTY" = true ]; then
  echo "⚠ the working tree is dirty — the bundle records this, but $SHA will not reproduce it"
fi

OUT_DIR="$ROOT/dist"
STAGE="$OUT_DIR/$NAME"
ZIP="$OUT_DIR/$NAME.zip"

# ── gate ─────────────────────────────────────────────────────────────────
#
# The last cheap place to catch something; after this the next person to
# notice is somebody using the app.

if [ "$SKIP_TESTS" -eq 0 ]; then
  say "tests"
  ( cd api && npm test --if-present ) || die "api tests failed — fix them, or pass --skip-tests deliberately"
  ( cd ui && npm test --if-present )  || die "ui tests failed — fix them, or pass --skip-tests deliberately"
fi

# ── ui ───────────────────────────────────────────────────────────────────

say "ui build"
( cd ui && npm run build ) || die "the UI build failed"
[ -f ui/dist/index.html ] || die "ui/dist/index.html is missing after the build"

# ── stage ────────────────────────────────────────────────────────────────

say "stage $NAME"
rm -rf "$STAGE"
mkdir -p "$STAGE/ui" "$STAGE/api" "$STAGE/deploy"
cp -R ui/dist/. "$STAGE/ui/"

# The API's files as git sees them: committed, plus new files not ignored. So
# whatever .gitignore keeps out of the repository — the env files, SETUP_CODE,
# FIRST_LOGIN, data/, logs/, node_modules/ — stays out of the bundle too.
git ls-files -z --cached --others --exclude-standard -- api | node -e '
var fs = require("fs"), path = require("path");
var stage = process.argv[1], n = 0;
var list = fs.readFileSync(0, "utf8").split("\0").filter(Boolean);
list.forEach(function(rel) {
  if (!fs.existsSync(rel) || fs.statSync(rel).isDirectory()) return;   // deleted, not yet committed
  var dest = path.join(stage, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(rel, dest);
  fs.chmodSync(dest, fs.statSync(rel).mode & 0o777);
  n++;
});
console.log("  " + n + " api files");
' "$STAGE"

# Nothing secret and nothing machine-made, even if .gitignore was changed.
leaks="$(cd "$STAGE/api" && find . \( -name node_modules -o -path ./data -o -path ./logs -o -name SETUP_CODE -o -name FIRST_LOGIN -o \( -name '*.env' ! -name '*.env.example' \) \) -print | head -5)"
[ -z "$leaks" ] || die "these must never go to a server in a bundle — check api/.gitignore: $leaks"
[ -f "$STAGE/api/package-lock.json" ] || die "api/package-lock.json did not reach the bundle — is it in .gitignore?"

say "deploy files"
cp deploy/install.sh deploy/activate.sh "$STAGE/"
cp deploy/api.service deploy/auth.service deploy/logs.sh deploy/nginx.conf.example "$STAGE/deploy/"
cp deploy/README.md "$STAGE/README.md"
chmod +x "$STAGE/install.sh" "$STAGE/activate.sh"

node -e '
var fs = require("fs"), path = require("path"), cp = require("child_process");
var a = process.argv;
var api = JSON.parse(fs.readFileSync(path.join(a[1], "api/package.json"), "utf8"));
fs.writeFileSync(path.join(a[1], "BUNDLE.json"), JSON.stringify({
  app: "xeplr-slack-notifier",
  bundle: a[2],
  builtAt: a[3],
  git: { sha: a[4], branch: a[5], dirty: a[6] === "true" },
  builtWith: { node: process.version, npm: cp.execSync("npm -v").toString().trim() },
  contents: {
    ui: "the built UI (vite) — your web server serves <root>/current/ui, see deploy/nginx.conf.example",
    api: "the API source and its lockfile; node_modules NOT included — install.sh runs npm ci",
    dependencies: api.dependencies
  }
}, null, 2) + "\n");
' "$STAGE" "$NAME" "$BUILT_AT" "$SHA" "$BRANCH" "$DIRTY"

# ── zip ──────────────────────────────────────────────────────────────────

say "zip"
rm -f "$ZIP"
( cd "$OUT_DIR" && zip -qr "$NAME.zip" "$NAME" -x '*.DS_Store' ) || die "zip failed"
rm -rf "$STAGE"

printf '\n\033[32m✔ %s\033[0m  (%s)\n' "$ZIP" "$(du -h "$ZIP" | cut -f1 | tr -d ' ')"
