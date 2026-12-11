#!/usr/bin/env bash
#
# Make THIS unpacked xeplr-slack-notifier bundle the one that is serving. What
# .github/workflows/deploy.yml runs on the server after copying the zip over;
# just as good by hand.
#
#   <root>/releases/<bundle>/activate.sh                   install, switch, health-check
#   <root>/releases/<bundle>/activate.sh --instance xeplr-slack-notifier-dev
#                                                          a second copy on this server
#   <root>/releases/<bundle>/activate.sh --api-port 19400 --auth-port 19401
#                                                          the ports, written into the settings
#
# THE PORTS. --api-port / --auth-port (the workflow passes its API_PORT /
# AUTH_PORT variables, API_DEV_PORT / AUTH_DEV_PORT for the dev copy) are
# written into shared/production.env. Not given: the settings keep the ports
# they have; none there: the default — the ports this app was generated with
# (api/production.env.example), +10 for a second copy.
#
# THE INSTANCE NAME is what the services are called: xeplr-slack-notifier-api,
# xeplr-slack-notifier-auth and the xeplr-slack-notifier-logs command. A second copy on the same
# server (say develop's, in its own <root>) needs its own — xeplr-slack-notifier-dev-api
# and so on — or deploying it would restart the first copy's services with
# the second copy's code. Given once, it is kept in <root>/shared/INSTANCE.
# Nothing given and nothing kept: xeplr-slack-notifier.
#
# Layout it expects (and creates), <root> being two levels up from here:
#
#   <root>/shared/production.env   the one settings file, kept across releases
#   <root>/shared/data/            XEPLR_DATA_DIR, LOG_DIR and UPLOAD_DIR
#   <root>/shared/logs/            (sign-in's profile pictures), unless the
#   <root>/shared/uploads/         settings name other folders
#   <root>/shared/SETUP_CODE       while settings are missing: the setup page's
#                                  one-time code (0600)
#   <root>/shared/FIRST_LOGIN      only from apps generated before the setup page
#                                  asked for the password: kept from its release
#   <root>/shared/ACTIVE           the release serving
#   <root>/shared/INSTANCE         the instance name, see above
#   <root>/releases/<bundle>/      one folder per release, never edited in place
#   <root>/current                 -> the release serving; point your web server
#                                  at <root>/current/ui (nginx is not touched)
#
# A SETTING NEVER FAILS A DEPLOY. A first deploy with settings missing comes
# up as the setup page (https://<domain>/setup, the code in shared/SETUP_CODE
# and in the GitHub run's summary)
# and that counts as healthy. A release that needs a setting the serving one
# did not is switched back to the serving one, and this names what to fill in.
#
# Needs passwordless sudo for systemctl and /etc/systemd/system, and curl. If
# the new release does not come up, the previous one is put back and this
# exits non-zero: a failed deploy leaves the old version serving, not nothing.
#
set -euo pipefail

# -P: the real folder, so <root>/current/activate.sh (current is a link to a
# release) runs as the release it points at.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
RELEASES="$(dirname "$HERE")"
ROOT="$(dirname "$RELEASES")"
SHARED="$ROOT/shared"
NAME="$(basename "$HERE")"
KEEP_RELEASES="${KEEP_RELEASES:-5}"
APP="xeplr-slack-notifier"
PORT_KEY="XEPLR_SLACK_NOTIFIER_PORT"

ASKED_INSTANCE=""
GIVEN_API_PORT=""
GIVEN_AUTH_PORT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --instance) ASKED_INSTANCE="${2:-}"; shift ;;
    --api-port) GIVEN_API_PORT="${2:-}"; shift ;;
    --auth-port) GIVEN_AUTH_PORT="${2:-}"; shift ;;
    -h|--help) sed -n '2,50p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "activate: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done

say()  { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }
die()  { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
warn() { printf '\033[33m⚠ %s\033[0m\n' "$*"; }

[ "$(basename "$RELEASES")" = releases ] \
  || die "unpack the bundle into <root>/releases/ first (this is $HERE)"
command -v curl >/dev/null || die "curl is not installed — the health check needs it"
sudo -n true 2>/dev/null \
  || die "$(id -un) needs passwordless sudo (systemctl, /etc/systemd/system)"
RUN_AS="$(id -un)"

# ── instance ─────────────────────────────────────────────────────────────

mkdir -p "$SHARED"
KEPT_INSTANCE="$(cat "$SHARED/INSTANCE" 2>/dev/null || true)"
if [ -n "$ASKED_INSTANCE" ] && [ -n "$KEPT_INSTANCE" ] && [ "$ASKED_INSTANCE" != "$KEPT_INSTANCE" ]; then
  die "$ROOT is the instance $KEPT_INSTANCE (shared/INSTANCE), not $ASKED_INSTANCE"
fi
INSTANCE="${KEPT_INSTANCE:-${ASKED_INSTANCE:-$APP}}"
[[ "$INSTANCE" =~ ^[a-z][a-z0-9-]*$ ]] || die "instance name '$INSTANCE': lower-case letters, digits and - only"
# Its services belong to one root. Already installed from another one means
# this would take over the other copy's services — refused, naming both.
OWNER="$(systemctl show -p WorkingDirectory --value "$INSTANCE-api" 2>/dev/null || true)"
case "$OWNER" in
  ""|"$RELEASES"/*) ;;
  *) die "the services $INSTANCE-* run from $OWNER, not from $ROOT. Give this copy its own: --instance <name>" ;;
esac
echo "$INSTANCE" > "$SHARED/INSTANCE"

# ── install ──────────────────────────────────────────────────────────────

say "install $NAME"
XEPLR_INSTANCE="$INSTANCE" "$HERE/install.sh"

# One value from an env file, read the way the app reads it.
envof() { ( cd "$HERE/api" && node -e 'var f=process.argv[1];var v=require("fs").existsSync(f)?require("dotenv").parse(require("fs").readFileSync(f))[process.argv[2]]:"";process.stdout.write(v||"")' "$1" "$2" ); }
# One KEY=value in an env file: replaced if there, else added.
setenv() {
  local tmp
  if grep -q "^$2=" "$1"; then
    tmp="$(mktemp)"; sed "s|^$2=.*|$2=$3|" "$1" > "$tmp" && cat "$tmp" > "$1" && rm -f "$tmp"
  else
    printf '\n%s=%s\n' "$2" "$3" >> "$1"
  fi
}

# ── settings ─────────────────────────────────────────────────────────────
#
# ONE settings file for every release, so a deploy never asks again. The
# first deploy makes it from api/production.env.example, with the data and
# log folders beside it in shared/ (so the data outlives every release). A
# second copy on this server gets its own database names, Redis prefix and
# ports in it, so it can never touch the first copy's. Everything else blank
# is asked on the setup page — never here.

ENV_SHARED="$SHARED/production.env"
if [ ! -f "$ENV_SHARED" ]; then
  say "settings (new: $ENV_SHARED)"
  cp "$HERE/api/production.env.example" "$ENV_SHARED"
  chmod 600 "$ENV_SHARED"
  setenv "$ENV_SHARED" LOG_DIR "$SHARED/logs"
  setenv "$ENV_SHARED" XEPLR_DATA_DIR "$SHARED/data"
  if [ "$INSTANCE" != "$APP" ]; then
    suffix="$(printf '%s' "${INSTANCE#"$APP"-}" | tr -c 'a-z0-9\n' '_')"
    for key in DB_API AUTH_DB_NAME DB_WORKFLOW DB_JOBS; do
      base="$(envof "$ENV_SHARED" "$key")"
      [ -z "$base" ] || setenv "$ENV_SHARED" "$key" "${base}_$suffix"
    done
    setenv "$ENV_SHARED" REDIS_PREFIX "$INSTANCE:"
    api_port="$(envof "$ENV_SHARED" "$PORT_KEY")"; auth_port="$(envof "$ENV_SHARED" AUTH_PORT)"
    [ -z "$api_port" ]  || setenv "$ENV_SHARED" "$PORT_KEY" "$((api_port + 10))"
    [ -z "$auth_port" ] || { setenv "$ENV_SHARED" AUTH_PORT "$((auth_port + 10))"; setenv "$ENV_SHARED" AUTH_URL "http://127.0.0.1:$((auth_port + 10))"; }
    echo "  a second copy: database names end in _$suffix, Redis prefix $INSTANCE:, ports +10"
  fi
  echo "  made from api/production.env.example — what is blank is asked on the setup page"
fi

# As it was before this deploy: a rollback puts it back, so ports changed for
# this release do not stay changed for the release put back.
cp -p "$ENV_SHARED" "$SHARED/production.env.before-deploy"

# Sign-in's profile pictures (@xeplr/auth reads UPLOAD_DIR, else ./uploads):
# a relative folder would be inside one release, gone at the next switch.
case "$(envof "$ENV_SHARED" UPLOAD_DIR)" in
  /*) ;;
  *) setenv "$ENV_SHARED" UPLOAD_DIR "$SHARED/uploads"; echo "  UPLOAD_DIR -> $SHARED/uploads" ;;
esac

# ── ports ────────────────────────────────────────────────────────────────
#
# Given (the workflow's variables) → written. Not given → the settings keep
# theirs. None there → the default: the generated port, +10 for a second copy.

say "ports"
port_ok() { [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]; }
set_port() {
  local key="$1" given="$2" variable="$3" have dflt
  have="$(envof "$ENV_SHARED" "$key")"
  if [ -n "$given" ]; then
    port_ok "$given" || die "$variable is \"$given\" — a port is a number from 1 to 65535"
    [ "$have" = "$given" ] || setenv "$ENV_SHARED" "$key" "$given"
    echo "  $key=$given (given: $variable, the deploy's port variable)"
  elif [ -n "$have" ]; then
    echo "  $key=$have (kept)"
  else
    dflt="$(envof "$HERE/api/production.env.example" "$key")"
    [ -n "$dflt" ] || die "no $key: give $variable, or set it in $ENV_SHARED"
    [ "$INSTANCE" = "$APP" ] || dflt="$((dflt + 10))"
    setenv "$ENV_SHARED" "$key" "$dflt"
    echo "  $key=$dflt (the default)"
  fi
}
set_port "$PORT_KEY" "$GIVEN_API_PORT" "--api-port"
set_port AUTH_PORT "$GIVEN_AUTH_PORT" "--auth-port"
# Where this server reaches sign-in: follows AUTH_PORT.
AUTH_URL_WANT="http://127.0.0.1:$(envof "$ENV_SHARED" AUTH_PORT)"
[ "$(envof "$ENV_SHARED" AUTH_URL)" = "$AUTH_URL_WANT" ] || setenv "$ENV_SHARED" AUTH_URL "$AUTH_URL_WANT"
[ "$(envof "$ENV_SHARED" "$PORT_KEY")" != "$(envof "$ENV_SHARED" AUTH_PORT)" ] || die "the API and sign-in cannot share a port"

cp "$ENV_SHARED" "$HERE/api/production.env"
chmod 600 "$HERE/api/production.env"

envval() { envof "$HERE/api/production.env" "$1"; }
API_PORT="$(envval "$PORT_KEY")"
AUTH_PORT="$(envval AUTH_PORT)"
[ -n "$API_PORT" ] && [ -n "$AUTH_PORT" ] \
  || die "$PORT_KEY and AUTH_PORT must be set in $ENV_SHARED — the setup page is served on $PORT_KEY"

# Storage the settings name somewhere this user cannot create (/var/lib…):
# made here and handed over.
for var in LOG_DIR XEPLR_DATA_DIR UPLOAD_DIR; do
  dir="$(envval "$var")"
  case "$dir" in /*) sudo mkdir -p "$dir" && sudo chown "$RUN_AS" "$dir" ;; esac
done

# ── not another copy's ───────────────────────────────────────────────────
#
# BEFORE anything starts: a copy whose settings still hold another copy's
# database names would run its migrations on that copy's data. Every other
# app on this server (an *-api unit not ours) is compared on what must never
# be shared, and the first clash stops this deploy, naming both files.

for unit in /etc/systemd/system/*-api.service; do
  [ -f "$unit" ] || continue
  [ "$(basename "$unit")" = "$INSTANCE-api.service" ] && continue
  other_env="$(sed -n 's/^WorkingDirectory=//p' "$unit" | tail -1)/production.env"
  [ -f "$other_env" ] || continue
  other="$(basename "$unit" -api.service)"
  for key in DB_API AUTH_DB_NAME DB_WORKFLOW DB_JOBS REDIS_PREFIX; do
    mine="$(envval "$key")"; theirs="$(envof "$other_env" "$key")"
    [ -n "$mine" ] && [ "$mine" = "$theirs" ] || continue
    case "$key" in DB_*|*_DB_NAME) [ "$(envval DB_HOST)" = "$(envof "$other_env" DB_HOST)" ] || continue ;; esac
    die "$key=$mine is also what $other uses ($other_env). Give $INSTANCE its own in $ENV_SHARED"
  done
  for port in "$API_PORT" "$AUTH_PORT"; do
    if grep -qE "^[A-Z0-9_]*PORT=['\"]?$port['\"]?\$" "$other_env"; then
      die "port $port is also $other's ($other_env). Give $INSTANCE its own $PORT_KEY / AUTH_PORT in $ENV_SHARED"
    fi
  done
done

# The health check asks these ports. On a first deploy nothing of this copy's
# is running yet, so anything answering is SOMEBODY ELSE, and the check would
# pass on its answers.
PREVIOUS="$(cat "$SHARED/ACTIVE" 2>/dev/null || true)"
[ -n "$PREVIOUS" ] && [ -d "$RELEASES/$PREVIOUS" ] || PREVIOUS=""
[ "$PREVIOUS" != "$NAME" ] || PREVIOUS=""
if [ -z "$PREVIOUS" ] && ! systemctl is-active --quiet "$INSTANCE-api"; then
  for port in "$API_PORT" "$AUTH_PORT"; do
    [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/" || true)" = 000 ] \
      || die "port $port already answers, before $INSTANCE has started — give $PORT_KEY and AUTH_PORT in $ENV_SHARED ports nothing else uses"
  done
fi

# An app generated before the setup page asked for the password wrote a
# generated one into the release that was set up. Kept in shared/ so the next
# release does not take it away unread.
if [ -n "$PREVIOUS" ] && [ -f "$RELEASES/$PREVIOUS/api/FIRST_LOGIN" ] && [ ! -f "$SHARED/FIRST_LOGIN" ]; then
  mv "$RELEASES/$PREVIOUS/api/FIRST_LOGIN" "$SHARED/FIRST_LOGIN"
  chmod 600 "$SHARED/FIRST_LOGIN"
  echo "  kept $SHARED/FIRST_LOGIN (the first sign-in — delete it once used)"
fi

# ── switch ───────────────────────────────────────────────────────────────
#
# Units are copied, not linked: each release rendered its own with its own
# paths, so switching is "copy that release's units into place and restart",
# and so is rolling back.
#
# NGINX IS NOT TOUCHED. Point it at <root>/current/ui and route the paths
# (deploy/nginx.conf.example); <root>/current follows the release serving.

switch_to() {
  local dir="$RELEASES/$1"
  sudo cp "$dir/deploy/auth.rendered.service" "/etc/systemd/system/$INSTANCE-auth.service"
  sudo cp "$dir/deploy/api.rendered.service"  "/etc/systemd/system/$INSTANCE-api.service"
  sudo systemctl daemon-reload
  sudo systemctl enable --quiet "$INSTANCE-auth" "$INSTANCE-api"
  sudo systemctl restart "$INSTANCE-auth"
  sudo systemctl restart "$INSTANCE-api"
  ln -sfn "$dir" "$ROOT/current"
}

# What the API says about itself: "running", "setup" (a setting missing — the
# setup page is up), or nothing yet.
api_mode() {
  curl -s "http://127.0.0.1:$API_PORT/setup/status" 2>/dev/null \
    | node -e 'var s="";process.stdin.on("data",function(d){s+=d}).on("end",function(){try{process.stdout.write(JSON.parse(s).mode||"")}catch(e){}})'
}
PREVIOUS_RUNNING=0
if [ -n "$PREVIOUS" ] && [ "$(api_mode)" = running ]; then PREVIOUS_RUNNING=1; fi

# Healthy = the API is running and sign-in answers (401 to an anonymous /me),
# OR the API is serving the setup page and sign-in is waiting for it.
STATE=""
check() {
  case "$(api_mode)" in
    running) [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$AUTH_PORT/auth/api/me" || true)" = 401 ] && STATE=running ;;
    setup)   systemctl is-active --quiet "$INSTANCE-auth" && STATE=setup ;;
    *) return 1 ;;
  esac
  [ -n "$STATE" ]
}
wait_healthy() {
  STATE=""
  for _ in $(seq 1 60); do
    if check; then return 0; fi
    sleep 3
  done
  return 1
}
rollback() {
  say "rolling back to $PREVIOUS"
  # Its settings as they were, and the ports it answers on.
  cp -p "$SHARED/production.env.before-deploy" "$ENV_SHARED"
  API_PORT="$(envof "$RELEASES/$PREVIOUS/api/production.env" "$PORT_KEY")"
  AUTH_PORT="$(envof "$RELEASES/$PREVIOUS/api/production.env" AUTH_PORT)"
  switch_to "$PREVIOUS"
  wait_healthy || die "$1, and $PREVIOUS did not come up either after rolling back — $INSTANCE-logs api"
}

say "switch to $NAME${PREVIOUS:+ (from $PREVIOUS)}"
switch_to "$NAME"

say "health check"
if ! wait_healthy; then
  sudo journalctl -u "$INSTANCE-auth" -u "$INSTANCE-api" -n 60 --no-pager || true
  [ -n "$PREVIOUS" ] || die "$NAME did not come up healthy, and there is no previous release to go back to"
  rollback "$NAME did not come up healthy"
  die "$NAME did not come up healthy; $PREVIOUS is serving again"
fi

if [ "$STATE" = setup ] && [ "$PREVIOUS_RUNNING" -eq 1 ]; then
  # Never take a working app down into the setup page for everybody.
  missing="$(curl -s "http://127.0.0.1:$API_PORT/setup/status" | node -e 'var s="";process.stdin.on("data",function(d){s+=d}).on("end",function(){try{var j=JSON.parse(s);process.stdout.write((j.core||[]).join(", "))}catch(e){}})')"
  rollback "$NAME needs settings"
  printf '\n\033[33m▸ %s is serving again: %s needs settings it does not have\033[0m\n' "$PREVIOUS" "$NAME"
  echo "  missing: ${missing:-see $INSTANCE-logs api}"
  echo "  fill them in $ENV_SHARED, then run $HERE/activate.sh (or deploy again)"
  exit 0
fi

if [ "$STATE" = setup ]; then
  SERVER_NAME="$(envval SERVER_NAME)"
  case "$SERVER_NAME" in ""|_) SETUP_URL="http://<this server>/setup (or, over an ssh tunnel, http://127.0.0.1:$API_PORT/setup)" ;;
    *) SETUP_URL="https://$SERVER_NAME/setup" ;; esac
  printf '\n\033[33m▸ waiting for its settings — open %s\033[0m\n' "$SETUP_URL"
  echo "  the setup code is in $SHARED/SETUP_CODE on this server, and in the GitHub run's summary (never in a log)"
  echo "  the services restart into the app by themselves once the page is saved"
else
  echo "  sign-in :$AUTH_PORT and api :$API_PORT answering"
fi
echo "$NAME" > "$SHARED/ACTIVE"

# ── logs command ─────────────────────────────────────────────────────────

sed -e "s|@@ROOT@@|$ROOT|g" -e "s|@@INSTANCE@@|$INSTANCE|g" "$HERE/deploy/logs.sh" | sudo tee "/usr/local/bin/$INSTANCE-logs" >/dev/null
sudo chmod 755 "/usr/local/bin/$INSTANCE-logs"
echo "  logs: $INSTANCE-logs   ($INSTANCE-logs --help)"

# ── prune ────────────────────────────────────────────────────────────────
#
# Keep the newest few, never the one serving. Release names start with a UTC
# timestamp, so name order is age order.

ALL=()
for d in "$RELEASES"/"$APP"-*/; do [ -d "$d" ] && ALL+=("$(basename "$d")"); done
mapfile -t OLD < <(printf '%s\n' ${ALL[@]+"${ALL[@]}"} | sort -r | tail -n +"$((KEEP_RELEASES + 1))")
for r in ${OLD[@]+"${OLD[@]}"}; do
  [ -n "$r" ] && [ "$r" != "$NAME" ] || continue
  rm -rf "${RELEASES:?}/$r" "${RELEASES:?}/$r.zip"
  echo "  pruned $r"
done

printf '\n\033[32m✔ %s is serving (%s)\033[0m\n' "$NAME" "$INSTANCE"
