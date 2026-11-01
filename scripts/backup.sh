#!/usr/bin/env bash
# Backup lógico diário do banco, criptografado, com retenção e cópia externa.
# Agendar no cron da VPS:  15 3 * * * /opt/alta-decants/scripts/backup.sh >> /var/log/alta-backup.log 2>&1
set -euo pipefail

: "${DATABASE_URL:?Defina DATABASE_URL}"
: "${BACKUP_PASSPHRASE:?Defina BACKUP_PASSPHRASE}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/alta-decants}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
PG_IMAGE="${PG_IMAGE:-postgres:15-alpine}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
FILE="$BACKUP_DIR/alta-$STAMP.dump.gpg"

docker run --rm "$PG_IMAGE" pg_dump "$DATABASE_URL" --format=custom --no-owner --schema=public --schema=auth --schema=storage \
  | gpg --batch --yes --passphrase "$BACKUP_PASSPHRASE" --symmetric --cipher-algo AES256 -o "$FILE"

test -s "$FILE"
find "$BACKUP_DIR" -name 'alta-*.dump.gpg' -mtime "+$RETENTION_DAYS" -delete

# Cópia fora da VPS (configure o rclone com um destino próprio).
if [ -n "${RCLONE_REMOTE:-}" ]; then
  rclone copy "$FILE" "$RCLONE_REMOTE"
fi
echo "$(date -Is) backup concluído: $FILE ($(du -h "$FILE" | cut -f1))"
