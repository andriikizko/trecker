#!/usr/bin/env bash
# Щоденне оновлення (cron): завантаження свіжих вигрузок і імпорт у PostGIS.
# Граф ORS перебудовується окремо раз на тиждень (REBUILD_GRAPHS=True і перезапуск ors).
# Приклад cron: 30 3 * * * /opt/trecker/data/update.sh >> /var/log/trecker-update.log 2>&1
set -euo pipefail
cd "$(dirname "$0")"
: "${DATABASE_URL:?set DATABASE_URL}"

./download.sh
for f in pbf/[A-Z][A-Z].osm.pbf; do
  code=$(basename "$f" .osm.pbf)
  python3 import_osm.py --country "$code" --pbf "$f" --db "$DATABASE_URL"
done
psql "$DATABASE_URL" -f coverage.sql
