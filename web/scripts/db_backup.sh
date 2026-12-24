#!/bin/bash
# 旧入口保留兼容：统一委托 backup_db.py（同一备份目录 data/backups、同一保留策略），
# 不再维护第二套目录/保留天数/硬编码部署路径。
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -x "$ROOT/venv/bin/python" ]; then
  exec "$ROOT/venv/bin/python" "$ROOT/scripts/backup_db.py" "$@"
else
  exec python3 "$ROOT/scripts/backup_db.py" "$@"
fi
