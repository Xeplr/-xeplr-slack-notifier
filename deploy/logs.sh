#!/usr/bin/env bash
#
# <instance>-logs — the services' logs, live. Installed by activate.sh as
# /usr/local/bin/<instance>-logs (xeplr-slack-notifier-logs, or xeplr-slack-notifier-dev-logs for a
# second copy on the same server).
#
#   xeplr-slack-notifier-logs                 both services, live (the journal)
#   xeplr-slack-notifier-logs api             one: api | auth
#   xeplr-slack-notifier-logs api -n 200      the last 200 lines, then live
#   xeplr-slack-notifier-logs --since 1h      from an hour ago, then live
#   xeplr-slack-notifier-logs --file          the app's own log files in LOG_DIR, live
#
# The JOURNAL has everything a service prints, a crash before the app's
# logger started included. The FILES in LOG_DIR have what the app's logger
# writes; that is where to look for a request from last week.
#
set -euo pipefail

ROOT="@@ROOT@@"
INSTANCE="@@INSTANCE@@"
UNITS=()
ARGS=(-f -n 100)
FILE=0

while [ $# -gt 0 ]; do
  case "$1" in
    api|auth)  UNITS+=(-u "$INSTANCE-$1") ;;
    --file)    FILE=1 ;;
    -n)        ARGS=(-f -n "${2:?-n needs a number}"); shift ;;
    --since)   ARGS=(-f --since "${2:?--since needs a time, e.g. 1h}"); shift ;;
    -h|--help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "$INSTANCE-logs: unknown '$1' (try --help)" >&2; exit 2 ;;
  esac
  shift
done

if [ "$FILE" -eq 1 ]; then
  LOG_DIR="$(sed -n 's/^LOG_DIR=//p' "$ROOT/shared/production.env" | tail -1 | sed "s/^['\"]//; s/['\"]$//")"
  case "$LOG_DIR" in /*) ;; *) LOG_DIR="$ROOT/current/api/${LOG_DIR:-logs}" ;; esac
  [ -d "$LOG_DIR" ] || { echo "$INSTANCE-logs: no log folder at $LOG_DIR yet" >&2; exit 1; }
  newest=()
  while IFS= read -r f; do newest+=("$f"); done < <(ls -1t "$LOG_DIR"/* 2>/dev/null | head -3)
  [ "${#newest[@]}" -gt 0 ] || { echo "  no log files yet in $LOG_DIR"; exit 0; }
  exec tail -F -n 50 "${newest[@]}"
fi

[ "${#UNITS[@]}" -gt 0 ] || UNITS=(-u "$INSTANCE-auth" -u "$INSTANCE-api")
# Without sudo when this user is in the systemd-journal (or adm) group.
if journalctl -n 0 "${UNITS[@]}" >/dev/null 2>&1; then
  exec journalctl "${UNITS[@]}" "${ARGS[@]}" -o short-iso
fi
exec sudo journalctl "${UNITS[@]}" "${ARGS[@]}" -o short-iso
