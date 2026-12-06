"""Імпорт перешкод по висоті з OSM-вигрузки країни в PostGIS.

Використання:
    pip install -r requirements.txt
    python import_osm.py --country UA --pbf pbf/UA.osm.pbf --db postgres://trecker:...@localhost:5432/trecker

Що імпортується:
  * точки з maxheight або barrier=height_restrictor;
  * дороги з maxheight (тунель або проїзд під мостом);
  * тунелі без maxheight (стан "висота невідома");
  * проїзди під мостами без maxheight: перетин дороги з мостом, теж "невідома".

Запускається щодня з GitHub Actions (.github/workflows/import-osm.yml).
"""
import argparse
import io

import osmium
import psycopg
from shapely import wkt as swkt
from shapely.strtree import STRtree

from maxheight import parse_maxheight

ROADS = {
    "motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link",
    "secondary", "secondary_link", "tertiary", "tertiary_link", "unclassified",
    "residential", "service",
}
TRUCK_ROADS = ROADS - {"service", "residential"}  # для пошуку проїздів під мостами
TUNNEL_VALUES = {"yes", "building_passage", "culvert"}


def layer(tags):
    try:
        return int(tags.get("layer", "0"))
    except ValueError:
        return 0


class Collector(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.obstacles = []   # (osm_type, osm_id, kind, height, raw, name, wkt)
        self.bridges = []     # (osm_id, layer, wkt)
        self.roads = []       # (osm_id, layer, name, wkt) — кандидати на проїзд під мостом
        self.wkt = osmium.geom.WKTFactory()

    def node(self, n):
        raw = n.tags.get("maxheight")
        if raw is None and n.tags.get("barrier") != "height_restrictor":
            return
        kind = "height_restrictor" if n.tags.get("barrier") == "height_restrictor" else "other"
        self.obstacles.append(("node", n.id, kind, parse_maxheight(raw), raw,
                               n.tags.get("name"), self.wkt.create_point(n)))

    def way(self, w):
        hw = w.tags.get("highway")
        is_bridge = w.tags.get("bridge", "no") != "no"
        try:
            geom = self.wkt.create_linestring(w)
        except Exception:  # пошкоджена геометрія на краю вигрузки
            return

        if is_bridge and (hw or w.tags.get("railway")):
            self.bridges.append((w.id, layer(w.tags), geom))

        if hw not in ROADS:
            return
        raw = w.tags.get("maxheight")
        is_tunnel = w.tags.get("tunnel") in TUNNEL_VALUES or w.tags.get("covered") == "yes"
        name = w.tags.get("name") or w.tags.get("ref")

        if raw is not None:
            kind = "tunnel" if is_tunnel else "bridge"
            self.obstacles.append(("way", w.id, kind, parse_maxheight(raw), raw, name, geom))
        elif is_tunnel and w.tags.get("tunnel") != "culvert":
            self.obstacles.append(("way", w.id, "tunnel", None, None, name, geom))
        elif not is_bridge and hw in TRUCK_ROADS:
            self.roads.append((w.id, layer(w.tags), name, geom))


def find_underpasses(roads, bridges):
    """Дороги, що проходять під мостом (міст на вищому layer), без maxheight.
    Рахуємо тут, а не в базі: безкоштовний Neon має лише 0.5 ГБ."""
    if not bridges or not roads:
        return []
    bgeoms = [swkt.loads(b[2]) for b in bridges]
    blayers = [b[1] for b in bridges]
    tree = STRtree(bgeoms)
    found = []
    for osm_id, road_layer, name, road_wkt in roads:
        road = swkt.loads(road_wkt)
        for i in tree.query(road, predicate="intersects"):
            if blayers[i] > road_layer:
                pt = road.intersection(bgeoms[i]).representative_point()
                found.append(("way", osm_id, "bridge", None, None, name, pt.wkt))
                break  # одна позначка на дорогу
    return found


def copy_rows(cur, sql, rows):
    with cur.copy(sql) as cp:
        for row in rows:
            cp.write_row(row)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--country", required=True, help="ISO-код, напр. UA")
    ap.add_argument("--pbf", required=True)
    ap.add_argument("--db", required=True)
    args = ap.parse_args()

    print(f">> читаю {args.pbf}")
    c = Collector()
    c.apply_file(args.pbf, locations=True, idx="flex_mem")
    print(f"   перешкод з тегами: {len(c.obstacles)}, мостів: {len(c.bridges)}, доріг-кандидатів: {len(c.roads)}")

    under = find_underpasses(c.roads, c.bridges)
    print(f"   проїздів під мостами без висоти: {len(under)}")
    rows = c.obstacles + under

    with psycopg.connect(args.db) as conn, conn.cursor() as cur:
        cur.execute("""CREATE TEMP TABLE stage_obs (osm_type text, osm_id bigint, kind text, h numeric,
                                                raw text, name text, wkt text)""")
        copy_rows(cur, "COPY stage_obs FROM STDIN", rows)
        cur.execute("""
            INSERT INTO obstacles (osm_type, osm_id, kind, maxheight_m, maxheight_raw, road_name, country, geom, updated_at)
            SELECT DISTINCT ON (osm_type, osm_id) osm_type, osm_id, kind, h, raw, name, %s, ST_GeomFromText(wkt, 4326), now()
            FROM stage_obs
            ON CONFLICT (osm_type, osm_id) DO UPDATE SET
              kind = EXCLUDED.kind, maxheight_m = EXCLUDED.maxheight_m,
              maxheight_raw = EXCLUDED.maxheight_raw, road_name = EXCLUDED.road_name,
              country = EXCLUDED.country, geom = EXCLUDED.geom, updated_at = now()
        """, (args.country,))
        print(f"   записано/оновлено: {cur.rowcount}")
        # перешкоди, яких більше немає в OSM (не оновлювались у цьому прогоні), видаляємо
        cur.execute("""DELETE FROM obstacles WHERE country = %s AND updated_at < now()
                         AND id NOT IN (SELECT obstacle_id FROM reports WHERE obstacle_id IS NOT NULL)""", (args.country,))
        print(f"   видалено застарілих: {cur.rowcount}")
    print("готово")


if __name__ == "__main__":
    main()
