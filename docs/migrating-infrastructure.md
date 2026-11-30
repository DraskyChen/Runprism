# Migrating infrastructure names to Runprism

Persistent resource names are not cosmetic. Renaming a Compose project,
database, volume, or bucket in place can make an existing deployment appear
empty. Runprism therefore separates new-install defaults from existing
deployment compatibility.

## New installations

Copy `.env.example` or `.env.production.example` and keep the Runprism values:

```text
COMPOSE_PROJECT_NAME=runprism
POSTGRES_DB=runprism
POSTGRES_USER=runprism
POSTGRES_VOLUME_NAME=runprism_postgres
MINIO_VOLUME_NAME=runprism_minio
S3_BUCKET=runprism-content
```

New installations create isolated Runprism-named resources.

## Older installations

Older releases used `agent-ops` project and volume names. The current code
creates Runprism names only. Do not rename old resources in place; that can make
PostgreSQL and MinIO attach to new empty volumes.

Use a copy-and-cutover migration:

1. Run `pnpm backup` and verify the generated checksums.
2. Prepare a new environment file with Runprism project, database, bucket, and
   volume names.
3. Keep the old stack volumes available for rollback.
4. Restore the verified backup into the new Runprism resources:

   ```bash
   ENV_FILE=.env.production.runprism \
   CONFIRM_RESTORE=yes pnpm restore /path/to/runprism-snapshot
   ```

5. Run the release smoke test and a representative trace-to-evaluation flow.
6. Reopen traffic only after the new stack is verified.
7. Retain the old volumes until the rollback window closes.

The restore command expects the Runprism `runprism.dump` snapshot format.

## Compatibility boundaries

- Browser sessions and OIDC state use Runprism cookies.
- Server configuration uses `RUNPRISM_*` environment variables.
- Existing storage data is never renamed implicitly.
