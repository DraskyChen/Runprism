#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
BACKUP_ROOT=${BACKUP_ROOT:-"$ROOT/backups"}
BACKUP_PREFIX=${RUNPRISM_BACKUP_PREFIX:-runprism}
KEEP_LATEST=${KEEP_LATEST:-14}

if [ "${CONFIRM_PRUNE:-}" != "yes" ]; then
  echo "Refusing to delete backups without CONFIRM_PRUNE=yes" >&2
  exit 1
fi
if ! printf '%s' "$KEEP_LATEST" | grep -Eq '^[1-9][0-9]*$'; then
  echo "KEEP_LATEST must be a positive integer" >&2
  exit 1
fi
if [ ! -d "$BACKUP_ROOT" ]; then
  echo "Backup directory not found: $BACKUP_ROOT" >&2
  exit 1
fi

list_snapshots() {
  find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d \
    -name "$BACKUP_PREFIX-*" -print | LC_ALL=C sort -r
}

snapshot_count=$(list_snapshots | wc -l | tr -d ' ')
if [ "$snapshot_count" -le "$KEEP_LATEST" ]; then
  echo "No backup pruning needed: $snapshot_count snapshot(s)"
  exit 0
fi

list_snapshots | tail -n "+$((KEEP_LATEST + 1))" | while IFS= read -r snapshot; do
  case "$snapshot" in
    "$BACKUP_ROOT/$BACKUP_PREFIX"-*) ;;
    *)
      echo "Refusing unexpected snapshot path: $snapshot" >&2
      exit 1
      ;;
  esac
  if [ -f "$snapshot/manifest.txt.sha256" ] &&
     [ -f "$snapshot/objects.sha256" ]; then
    echo "Pruning verified snapshot: $snapshot"
    rm -rf -- "$snapshot"
  else
    echo "Keeping incomplete snapshot: $snapshot" >&2
  fi
done
