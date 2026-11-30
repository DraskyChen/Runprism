#!/bin/sh
set -eu
umask 077

if [ "${CONFIRM_RESTORE:-}" != "yes" ]; then
  echo "Refusing to restore without CONFIRM_RESTORE=yes" >&2
  exit 1
fi

if [ "$#" -ne 1 ]; then
  echo "Usage: CONFIRM_RESTORE=yes $0 /path/to/backup-snapshot" >&2
  exit 1
fi

ROOT=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
COMPOSE_FILE=${COMPOSE_FILE:-"$ROOT/infra/docker-compose/compose.production.yaml"}
ENV_FILE=${ENV_FILE:-"$ROOT/.env.production"}
SNAPSHOT=$1
OBJECTS="$SNAPSHOT/objects"

if [ ! -f "$ENV_FILE" ]; then
  echo "Environment file not found: $ENV_FILE" >&2
  exit 1
fi
if [ ! -d "$OBJECTS" ]; then
  echo "Object backup directory not found: $OBJECTS" >&2
  exit 1
fi

read_env_value() {
  awk -F= -v key="$1" '
  $1 == key {
    sub(/^[^=]*=/, "")
    gsub(/^"|"$/, "")
    print
    exit
  }
' "$ENV_FILE"
}

ENV_S3_BUCKET=$(read_env_value S3_BUCKET)
S3_BUCKET_NAME=${S3_BUCKET:-${ENV_S3_BUCKET:-agent-ops-content}}
DATABASE_DUMP_NAME=${RUNPRISM_DATABASE_DUMP_NAME:-}
if [ -z "$DATABASE_DUMP_NAME" ]; then
  if [ -f "$SNAPSHOT/database/runprism.dump" ]; then
    DATABASE_DUMP_NAME=runprism.dump
  else
    DATABASE_DUMP_NAME=agent_ops.dump
  fi
fi
DUMP="$SNAPSHOT/database/$DATABASE_DUMP_NAME"
if [ ! -f "$DUMP" ]; then
  echo "Database dump not found: $DUMP" >&2
  exit 1
fi

compose() {
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

verify_checksum() {
  file=$1
  checksum=$2
  if [ ! -f "$checksum" ]; then
    echo "Checksum file not found: $checksum" >&2
    exit 1
  fi
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c "$checksum"
  else
    shasum -a 256 -c "$checksum"
  fi
}

verify_checksum \
  "$DUMP" "$DUMP.sha256"
if [ -f "$SNAPSHOT/objects.sha256" ]; then
  (
    cd "$OBJECTS"
    if command -v sha256sum >/dev/null 2>&1; then
      sha256sum -c "$SNAPSHOT/objects.sha256"
    else
      shasum -a 256 -c "$SNAPSHOT/objects.sha256"
    fi
  )
fi
compose exec -T postgres pg_restore -l < "$DUMP" > /dev/null

echo "Stopping application services"
compose stop web server worker

echo "Restoring PostgreSQL"
compose exec -T postgres sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" pg_restore \
    --clean --if-exists --no-owner --no-privileges \
    -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < "$DUMP"

echo "Restoring object store bucket $S3_BUCKET_NAME"
compose run --rm --no-deps \
  -v "$OBJECTS:/backup:ro" \
  -e S3_BUCKET="$S3_BUCKET_NAME" \
  --entrypoint sh minio -c '
    mc alias set backup http://minio:9000 \
      "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null
    mc mirror --overwrite --remove /backup "backup/$S3_BUCKET"
  '

echo "Reapplying forward migrations"
compose run --rm --no-deps migrate

echo "Starting application services"
compose up -d server worker web

echo "Restore complete. Run the production smoke test before reopening access."

