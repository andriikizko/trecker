// Перевірка параметрів машини, які надсилає клієнт.
const LIMITS = {
  height: [2, 5],      // м
  width: [1.5, 3],     // м
  length: [4, 25],     // м
  weight: [1, 60],     // т
  axleload: [1, 15],   // т
};

export function parseVehicle(input = {}) {
  const v = {};
  for (const [key, [min, max]] of Object.entries(LIMITS)) {
    if (input[key] === undefined || input[key] === null || input[key] === '') continue;
    const n = Number(input[key]);
    if (!Number.isFinite(n) || n < min || n > max) {
      throw new Error(`vehicle.${key} має бути від ${min} до ${max}`);
    }
    v[key] = n;
  }
  if (v.height === undefined) throw new Error('vehicle.height обовʼязкова');
  return v;
}

// Запас над дахом: водій вводить висоту машини, маршрут рахуємо з цим запасом.
export const SAFETY_MARGIN_M = 0.1;

// Класифікація перешкоди відносно машини.
export function classify(obstacleHeight, vehicleHeight) {
  if (obstacleHeight === null || obstacleHeight === undefined) return 'unknown';
  const h = Number(obstacleHeight);
  if (h < vehicleHeight + SAFETY_MARGIN_M) return 'blocked';
  if (h < vehicleHeight + 0.3) return 'tight';
  return 'ok';
}
