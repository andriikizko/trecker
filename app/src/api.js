// На Vercel API живе на тому ж домені під /api
const API = import.meta.env.VITE_API_URL || '/api';

async function request(path, options) {
  const res = await fetch(API + path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Помилка ${res.status}`);
  return data;
}

export const getObstacles = (bounds, height) => {
  const bbox = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()].map((n) => n.toFixed(5)).join(',');
  return request(`/obstacles?bbox=${bbox}&height=${height || ''}`);
};

export const buildRoute = (start, end, vehicle) =>
  request('/route', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ start, end, vehicle }) });

export const sendReport = (report) =>
  request('/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report) });

// Локальне сховище може бути недоступним (приватний режим), тому все в try/catch.
export function load(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}
export function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ігноруємо */
  }
}

export function driverId() {
  let id = load('driver_id', null);
  if (!id) {
    id = crypto.randomUUID();
    save('driver_id', id);
  }
  return id;
}
