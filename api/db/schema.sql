-- Схема бази trecker. Виконується автоматично при першому старті контейнера db.
CREATE EXTENSION IF NOT EXISTS postgis;

-- Перешкоди з OSM: мости, тунелі, обмежувачі висоти.
CREATE TABLE IF NOT EXISTS obstacles (
  id            BIGSERIAL PRIMARY KEY,
  osm_type      TEXT NOT NULL CHECK (osm_type IN ('node', 'way')),
  osm_id        BIGINT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('bridge', 'tunnel', 'height_restrictor', 'other')),
  maxheight_m   NUMERIC(4,2),          -- NULL = висота невідома
  maxheight_raw TEXT,                  -- значення тегу як є
  road_name     TEXT,
  country       TEXT,
  geom          GEOMETRY(Geometry, 4326) NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (osm_type, osm_id)
);
CREATE INDEX IF NOT EXISTS obstacles_geom_idx ON obstacles USING GIST (geom);

-- Звіти водіїв: підтвердження, спростування, нові висоти.
CREATE TABLE IF NOT EXISTS reports (
  id                BIGSERIAL PRIMARY KEY,
  obstacle_id       BIGINT REFERENCES obstacles(id) ON DELETE CASCADE,
  driver_id         TEXT NOT NULL,
  measured_height_m NUMERIC(4,2) NOT NULL CHECK (measured_height_m BETWEEN 1.5 AND 8),
  photo_url         TEXT,
  comment           TEXT,
  geom              GEOMETRY(Point, 4326) NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reports_geom_idx ON reports USING GIST (geom);
CREATE INDEX IF NOT EXISTS reports_obstacle_idx ON reports (obstacle_id);
-- один водій = один голос на перешкоду
CREATE UNIQUE INDEX IF NOT EXISTS reports_one_vote ON reports (obstacle_id, driver_id) WHERE obstacle_id IS NOT NULL;

-- Підсумкова висота з урахуванням звітів.
-- confirmed: мінімум 2 різні водії назвали висоту в межах 10 см одне від одного.
CREATE OR REPLACE VIEW obstacles_effective AS
SELECT
  o.id, o.kind, o.road_name, o.country, o.geom,
  o.maxheight_m AS osm_height_m,
  r.min_h, r.max_h, r.n_drivers,
  CASE
    WHEN r.n_drivers >= 2 AND r.max_h - r.min_h <= 0.10 THEN r.min_h
    ELSE o.maxheight_m
  END AS height_m,
  CASE
    WHEN r.n_drivers >= 2 AND r.max_h - r.min_h <= 0.10 THEN 'confirmed'
    WHEN r.n_drivers >= 1 THEN 'disputed_or_pending'
    WHEN o.maxheight_m IS NOT NULL THEN 'osm'
    ELSE 'unknown'
  END AS status
FROM obstacles o
LEFT JOIN (
  SELECT obstacle_id,
         MIN(measured_height_m) AS min_h,
         MAX(measured_height_m) AS max_h,
         COUNT(DISTINCT driver_id) AS n_drivers
  FROM reports WHERE obstacle_id IS NOT NULL
  GROUP BY obstacle_id
) r ON r.obstacle_id = o.id;
