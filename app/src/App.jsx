import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { getObstacles, buildRoute, sendReport, load, save, driverId } from './api.js';

const MAP_STYLES = {
  dark: import.meta.env.VITE_MAP_STYLE_DARK || 'https://tiles.openfreemap.org/styles/dark',
  light: import.meta.env.VITE_MAP_STYLE_LIGHT || 'https://tiles.openfreemap.org/styles/positron',
};

function initialTheme() {
  const saved = load('theme', null);
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}
const MIN_ZOOM_OBSTACLES = 11;

const FIT_COLORS = ['match', ['coalesce', ['get', 'fit'], 'none'],
  'blocked', '#ff3b30', 'tight', '#ff9500', 'unknown', '#8e8e93', 'ok', '#34c759', '#ffe600'];

const KIND = { bridge: 'Міст', tunnel: 'Тунель', height_restrictor: 'Обмежувач', other: 'Обмеження' };
const FIT = { blocked: 'Не проїде', tight: 'Впритул', unknown: 'Висота невідома', ok: 'Проїде' };

const DEFAULT_VEHICLE = { height: 4.0, weight: 40, length: 16.5, width: 2.55 };

export default function App() {
  const mapEl = useRef(null);
  const map = useRef(null);
  const [tab, setTab] = useState('map');
  const [theme, setTheme] = useState(initialTheme);
  const routeData = useRef(null);
  const [vehicle, setVehicle] = useState(() => load('vehicle', DEFAULT_VEHICLE));
  const [pickMode, setPickMode] = useState(null); // 'start' | 'end' | 'report'
  const [start, setStart] = useState(null);
  const [end, setEnd] = useState(null);
  const [reportPoint, setReportPoint] = useState(null);
  const [routeInfo, setRouteInfo] = useState(null);
  const [selected, setSelected] = useState(null);
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [zoomHint, setZoomHint] = useState(true);
  const pickRef = useRef(pickMode);
  pickRef.current = pickMode;
  const vehicleRef = useRef(vehicle);
  vehicleRef.current = vehicle;

  const notify = (text) => {
    setToast(text);
    setTimeout(() => setToast(null), 3500);
  };

  // Ініціалізація карти
  useEffect(() => {
    const m = new maplibregl.Map({ container: mapEl.current, style: MAP_STYLES[theme], center: [30.52, 50.45], zoom: 6, attributionControl: { compact: true } });
    map.current = m;
    m.__theme = theme;
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    m.addControl(new maplibregl.GeolocateControl({ trackUserLocation: true, positionOptions: { enableHighAccuracy: true } }), 'top-right');

    // style.load спрацьовує і при старті, і після зміни теми: тоді шари треба додати заново
    m.on('style.load', () => {
      m.addSource('route', { type: 'geojson', data: routeData.current || empty() });
      m.addLayer({ id: 'route-casing', type: 'line', source: 'route', paint: { 'line-color': '#000', 'line-width': 9 } });
      m.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': '#ffe600', 'line-width': 5 } });

      m.addSource('obstacles', { type: 'geojson', data: empty() });
      m.addLayer({
        id: 'obstacles', type: 'circle', source: 'obstacles',
        paint: { 'circle-radius': 8, 'circle-color': FIT_COLORS, 'circle-stroke-color': '#0f0f10', 'circle-stroke-width': 2 },
      });
      m.addLayer({
        id: 'obstacles-label', type: 'symbol', source: 'obstacles', minzoom: 13,
        layout: { 'text-field': ['coalesce', ['to-string', ['get', 'height_m']], '?'], 'text-size': 12, 'text-offset': [0, 1.4], 'text-font': ['Noto Sans Bold'] },
        paint: { 'text-color': '#111', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
      });
      m.addSource('points', { type: 'geojson', data: empty() });
      m.addLayer({ id: 'points', type: 'circle', source: 'points', paint: { 'circle-radius': 9, 'circle-color': '#ffe600', 'circle-stroke-color': '#000', 'circle-stroke-width': 3 } });
      refreshObstacles();
      redrawPoints();
    });

    m.on('moveend', refreshObstacles);
    m.on('click', 'obstacles', (e) => {
      if (pickRef.current) return;
      setSelected(e.features[0].properties);
    });
    m.on('click', (e) => {
      const p = [e.lngLat.lng, e.lngLat.lat];
      const mode = pickRef.current;
      if (mode === 'start') setStart(p);
      else if (mode === 'end') setEnd(p);
      else if (mode === 'report') setReportPoint(p);
      if (mode) setPickMode(null);
    });
    return () => m.remove();
  }, []);

  function refreshObstacles() {
    const m = map.current;
    if (!m?.getSource('obstacles')) return;
    const enough = m.getZoom() >= MIN_ZOOM_OBSTACLES;
    setZoomHint(!enough);
    if (!enough) return m.getSource('obstacles').setData(empty());
    getObstacles(m.getBounds(), vehicleRef.current.height)
      .then((fc) => m.getSource('obstacles')?.setData(fc))
      .catch(() => {});
  }

  useEffect(() => {
    save('vehicle', vehicle);
    refreshObstacles();
  }, [vehicle]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'light' ? '#ffffff' : '#0f0f10');
    save('theme', theme);
    const m = map.current;
    if (m && m.__theme !== theme) {
      m.__theme = theme;
      m.setStyle(MAP_STYLES[theme], { diff: false });
    }
  }, [theme]);

  const pointsRef = useRef([]);
  function redrawPoints() {
    const feats = pointsRef.current.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c } }));
    map.current?.getSource('points')?.setData({ type: 'FeatureCollection', features: feats });
  }

  useEffect(() => {
    pointsRef.current = [start, end, reportPoint].filter(Boolean);
    redrawPoints();
  }, [start, end, reportPoint]);

  async function onRoute() {
    if (!start || !end) return notify('Обери точки «Звідки» і «Куди» на карті');
    setBusy(true);
    try {
      const res = await buildRoute(start, end, vehicle);
      routeData.current = res.route;
      map.current.getSource('route').setData(res.route);
      const s = res.route.features[0].properties.summary;
      setRouteInfo({ km: (s.distance / 1000).toFixed(0), min: Math.round(s.duration / 60), warnings: res.warnings });
      const coords = res.route.features[0].geometry.coordinates;
      const b = coords.reduce((acc, c) => acc.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
      map.current.fitBounds(b, { padding: 60 });
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function onReport(height) {
    if (!reportPoint) return notify('Познач місце на карті');
    setBusy(true);
    try {
      await sendReport({ driver_id: driverId(), lon: reportPoint[0], lat: reportPoint[1], measured_height_m: height, obstacle_id: selected?.id ?? null });
      notify('Дякуємо! Висоту буде підтверджено після ще одного водія');
      setReportPoint(null);
      setSelected(null);
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">T</span>Tracker</div>
        <div className="top-actions">
          <button className="chip" onClick={() => setTab('vehicle')}>
            <span className="chip-label">Висота</span> {Number(vehicle.height).toFixed(2)} м
          </button>
          <button
            className="theme-toggle"
            role="switch"
            aria-checked={theme === 'light'}
            aria-label={theme === 'light' ? 'Увімкнути темну тему' : 'Увімкнути світлу тему'}
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
          >
            <span className="theme-knob">{theme === 'light' ? '☀' : '☾'}</span>
          </button>
        </div>
      </header>

      <div className="map" ref={mapEl} />
      {zoomHint && <div className="hint">Наблизь карту, щоб побачити мости й тунелі</div>}
      {pickMode && <div className="hint hint-accent">Торкнись карти: {pickMode === 'start' ? 'звідки' : pickMode === 'end' ? 'куди' : 'місце знака'}</div>}

      {selected && tab === 'map' && (
        <div className="sheet">
          <div className="sheet-row">
            <div>
              <div className="muted">{KIND[selected.kind] || 'Перешкода'}{selected.road_name ? ` · ${selected.road_name}` : ''}</div>
              <div className="big">{selected.height_m ? `${Number(selected.height_m).toFixed(2)} м` : 'Висота невідома'}</div>
            </div>
            <span className={`badge badge-${selected.fit || 'none'}`}>{FIT[selected.fit] || '—'}</span>
          </div>
          <div className="muted small">Джерело: {statusText(selected.status)}. Завжди перевіряй дорожній знак.</div>
          <div className="row">
            <button className="btn btn-ghost" onClick={() => setSelected(null)}>Закрити</button>
            <button className="btn" onClick={() => { setTab('report'); setPickMode('report'); }}>Уточнити висоту</button>
          </div>
        </div>
      )}

      {tab === 'route' && (
        <div className="sheet">
          <h2>Маршрут</h2>
          <div className="row">
            <button className={`btn btn-ghost ${start ? 'done' : ''}`} onClick={() => setPickMode('start')}>{start ? 'Звідки ✓' : 'Звідки'}</button>
            <button className={`btn btn-ghost ${end ? 'done' : ''}`} onClick={() => setPickMode('end')}>{end ? 'Куди ✓' : 'Куди'}</button>
          </div>
          <button className="btn btn-wide" disabled={busy} onClick={onRoute}>{busy ? 'Будую…' : `Побудувати для ${vehicle.height} м`}</button>
          {routeInfo && (
            <div className="route-info">
              <div className="stats"><div><b>{routeInfo.km}</b> км</div><div><b>{Math.floor(routeInfo.min / 60)}</b> год <b>{routeInfo.min % 60}</b> хв</div></div>
              {routeInfo.warnings.length === 0
                ? <div className="ok-line">Низьких перешкод на маршруті не знайдено</div>
                : routeInfo.warnings.map((w) => (
                  <div className="warn" key={w.id}>
                    <span className={`dot dot-${w.fit}`} />
                    {KIND[w.kind]} {w.road_name || ''} — {w.height_m ? `${w.height_m} м` : 'висота невідома'}
                  </div>
                ))}
            </div>
          )}
        </div>
      )}

      {tab === 'vehicle' && <VehicleForm vehicle={vehicle} onSave={(v) => { setVehicle(v); setTab('map'); notify('Параметри збережено'); }} />}

      {tab === 'report' && <ReportForm point={reportPoint} busy={busy} onPick={() => setPickMode('report')} onSend={onReport} />}

      {toast && <div className="toast">{toast}</div>}

      <nav className="tabbar">
        {[['map', 'Карта', '◉'], ['route', 'Маршрут', '➜'], ['vehicle', 'Машина', '▣'], ['report', 'Звіт', '✎']].map(([id, label, icon]) => (
          <button key={id} className={tab === id ? 'active' : ''} onClick={() => { setTab(id); setPickMode(null); }}>
            <span className="tab-icon">{icon}</span>{label}
          </button>
        ))}
      </nav>
    </div>
  );
}

function VehicleForm({ vehicle, onSave }) {
  const [v, setV] = useState(vehicle);
  const field = (key, label, unit, step) => (
    <label className="field">
      <span>{label}</span>
      <div className="input-wrap">
        <input type="number" inputMode="decimal" step={step} value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} />
        <em>{unit}</em>
      </div>
    </label>
  );
  return (
    <div className="sheet">
      <h2>Моя машина</h2>
      <div className="grid">
        {field('height', 'Висота', 'м', 0.05)}
        {field('width', 'Ширина', 'м', 0.05)}
        {field('length', 'Довжина', 'м', 0.5)}
        {field('weight', 'Вага', 'т', 1)}
      </div>
      <button className="btn btn-wide" onClick={() => onSave(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x)])))}>Зберегти</button>
    </div>
  );
}

function ReportForm({ point, busy, onPick, onSend }) {
  const [h, setH] = useState('');
  return (
    <div className="sheet">
      <h2>Повідомити висоту</h2>
      <p className="muted small">Вкажи висоту зі знака. Позначка стане підтвердженою, коли її підтвердять мінімум двоє водіїв.</p>
      <button className={`btn btn-ghost btn-wide ${point ? 'done' : ''}`} onClick={onPick}>{point ? 'Місце обрано ✓' : 'Обрати місце на карті'}</button>
      <label className="field">
        <span>Висота на знаку</span>
        <div className="input-wrap"><input type="number" inputMode="decimal" step="0.1" value={h} onChange={(e) => setH(e.target.value)} placeholder="3.8" /><em>м</em></div>
      </label>
      <button className="btn btn-wide" disabled={busy || !h} onClick={() => onSend(Number(h))}>Надіслати</button>
    </div>
  );
}

function statusText(s) {
  return { confirmed: 'підтверджено водіями', disputed_or_pending: 'очікує підтвердження', osm: 'OpenStreetMap', unknown: 'немає даних' }[s] || s;
}

function empty() {
  return { type: 'FeatureCollection', features: [] };
}
