#!/usr/bin/env bash
# Завантажує OSM-вигрузки країн старту з Geofabrik і склеює їх в один файл для ORS.
# Потрібно: curl, osmium-tool (sudo apt install osmium-tool).
set -euo pipefail

cd "$(dirname "$0")"
mkdir -p pbf

# код країни -> шлях на Geofabrik
declare -A COUNTRIES=(
  [UA]=europe/ukraine
  [MD]=europe/moldova
  [PL]=europe/poland
  [SK]=europe/slovakia
  [HU]=europe/hungary
  [AT]=europe/austria
  [DE]=europe/germany
)

for code in "${!COUNTRIES[@]}"; do
  path=${COUNTRIES[$code]}
  out="pbf/${code}.osm.pbf"
  echo ">> ${code}: ${path}"
  # -z: качаємо лише якщо на сервері новіша версія
  curl -fSL -z "$out" -o "$out" "https://download.geofabrik.de/${path}-latest.osm.pbf"
done

echo ">> склеюю в pbf/region.osm.pbf для ORS"
osmium merge pbf/[A-Z][A-Z].osm.pbf -o pbf/region.osm.pbf --overwrite
echo "готово"
