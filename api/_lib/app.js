import express from 'express';
import cors from 'cors';
import pg from 'pg';
import { parseVehicle, classify, SAFETY_MARGIN_M } from './vehicle.js';

// ORS_URL: публічний https://api.openrouteservice.org (потрібен ORS_API_KEY) або свій сервер, напр. http://localhost:8082/ors
const { DATABASE_URL, ORS_URL = 'https://api.openrouteservice.org', ORS_API_KEY, CORS_ORIGIN = '*' } = process.env;

// Serverless: одне зʼєднання на екземпляр функції. Для Neon бери pooled-рядок підключення.
const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1, ssl: DATABASE_URL?.includes('localhost') ? false : { rejectUnauthorized: false } });
const app = express();
const r = express.Router();
app.use(cors({ origin: CORS_ORIGIN }));
app.use(express.json({ limit: '100kb' }));
// На Vercel запити приходять як /api/..., локально можна і без префікса
app.use('/api', r);
app.use('/', r);

const wrap = (fn) => (req, res) =>
  fn(req, res).catch((err) => {
    const status = err.status || (err.message?.startsWith('vehicle.') ? 400 : 500);
    if (status === 500) console.error(err);
    res.status(status).json({ error: err.message });
  });

function badRequest(msg) {
  const e = new Error(msg);
  e.status = 400;
  return e;
}

function parseLonLat(p, name) {
  if (!Array.isArray(p) || p.length !== 2) throw badRequest(`${name}: очікую [lon, lat]`);
  const [lon, lat] = p.map(Number);
  if (!(lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90)) throw badRequest(`${name}: некоректні координати`);
  return [lon, lat];
}

r.get('/health', wrap(async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
}));

// Перешкоди в межах екрана карти. ?bbox=minLon,minLat,maxLon,maxLat[&height=4]
r.get('/obstacles', wrap(async (req, res) => {
  const bbox = String(req.query.bbox || '').split(',').map(Number);
  if (bbox.length !== 4 || bbox.some((n) => !Number.isFinite(n))) throw badRequest('bbox: minLon,minLat,maxLon,maxLat');
  const [minLon, minLat, maxLon, maxLat] = bbox;
  if ((maxLon - minLon) * (maxLat - minLat) > 4) throw badRequest('Занадто велика область, наблизь карту');
  const height = req.query.height ? Number(req.query.height) : null;

  const { rows } = await pool.query(
    `SELECT id, kind, road_name, height_m, status, n_drivers,
            ST_AsGeoJSON(ST_PointOnSurface(geom))::json AS geometry
       FROM obstacles_effective
      WHERE geom && ST_MakeEnvelope($1, $2, $3, $4, 4326)
      LIMIT 5000`,
    [minLon, minLat, maxLon, maxLat],
  );
  res.json({
    type: 'FeatureCollection',
    features: rows.map(({ geometry, ...p }) => ({
      type: 'Feature',
      geometry,
      properties: { ...p, height_m: p.height_m === null ? null : Number(p.height_m), fit: height ? classify(p.height_m, height) : null },
    })),
  });
}));

// Маршрут для вантажівки. Body: { start:[lon,lat], end:[lon,lat], vehicle:{height, weight, length, width} }
r.post('/route', wrap(async (req, res) => {
  const start = parseLonLat(req.body.start, 'start');
  const end = parseLonLat(req.body.end, 'end');
  const vehicle = parseVehicle(req.body.vehicle);

  const restrictions = { ...vehicle, height: vehicle.height + SAFETY_MARGIN_M };
  const headers = { 'Content-Type': 'application/json' };
  if (ORS_API_KEY) headers.Authorization = ORS_API_KEY; // для публічного api.openrouteservice.org

  const orsRes = await fetch(`${ORS_URL}/v2/directions/driving-hgv/geojson`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      coordinates: [start, end],
      instructions: true,
      language: 'en',
      options: { vehicle_type: 'hgv', profile_params: { restrictions } },
    }),
  });
  const route = await orsRes.json();
  if (!orsRes.ok) {
    const e = new Error(route?.error?.message || 'Маршрут не побудовано');
    e.status = 502;
    throw e;
  }

  // Перешкоди вздовж маршруту (до 15 м від лінії), які маршрутизатор міг не врахувати:
  // невідома висота, або водії повідомили нижчу висоту, ніж в OSM.
  const line = route.features?.[0]?.geometry;
  const { rows } = await pool.query(
    `SELECT id, kind, road_name, height_m, status,
            ST_AsGeoJSON(ST_PointOnSurface(geom))::json AS geometry
       FROM obstacles_effective
      WHERE ST_DWithin(geom::geography, ST_GeomFromGeoJSON($1)::geography, 15)`,
    [JSON.stringify(line)],
  );
  const warnings = rows
    .map((r) => ({ ...r, height_m: r.height_m === null ? null : Number(r.height_m), fit: classify(r.height_m, vehicle.height) }))
    .filter((r) => r.fit !== 'ok');

  res.json({ route, warnings, vehicle, disclaimer: 'Висоти наведено за даними OSM і водіїв. Завжди перевіряйте дорожній знак.' });
}));

// Звіт водія: підтвердження чи нова висота. Body: { driver_id, lon, lat, measured_height_m, obstacle_id?, photo_url?, comment? }
r.post('/reports', wrap(async (req, res) => {
  const { driver_id, obstacle_id = null, photo_url = null, comment = null } = req.body;
  if (typeof driver_id !== 'string' || driver_id.length < 8 || driver_id.length > 64) throw badRequest('driver_id');
  const [lon, lat] = parseLonLat([req.body.lon, req.body.lat], 'lon/lat');
  const h = Number(req.body.measured_height_m);
  if (!(h >= 1.5 && h <= 8)) throw badRequest('measured_height_m: від 1.5 до 8');

  const { rows } = await pool.query(
    `INSERT INTO reports (obstacle_id, driver_id, measured_height_m, photo_url, comment, geom)
     VALUES ($1, $2, $3, $4, $5, ST_SetSRID(ST_MakePoint($6, $7), 4326))
     ON CONFLICT (obstacle_id, driver_id) WHERE obstacle_id IS NOT NULL
     DO UPDATE SET measured_height_m = EXCLUDED.measured_height_m, photo_url = EXCLUDED.photo_url,
                   comment = EXCLUDED.comment, created_at = now()
     RETURNING id`,
    [obstacle_id, driver_id, h, photo_url, comment?.slice(0, 500) ?? null, lon, lat],
  );
  res.status(201).json({ id: rows[0].id });
}));

export default app;
