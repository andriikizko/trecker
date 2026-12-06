# trecker

Навігатор для вантажівок і автобусів, що показує висоти мостів і тунелів та будує маршрут в обʼїзд низьких перешкод.
Країни старту: Україна, Молдова, Польща, Словаччина, Угорщина, Австрія, Німеччина.

> Висоти наводяться за даними OpenStreetMap і водіїв. Це не гарантія: водій завжди перевіряє дорожній знак.

## Структура

| Папка | Що там |
|---|---|
| `app/` | Клієнт: React + MapLibre, PWA. Карта, маршрут, профіль машини, звіти водіїв |
| `api/` | Бекенд Node.js: перешкоди в межах карти, маршрут через ORS, звіти водіїв. Схема бази в `api/db/schema.sql` |
| `data/` | Завантаження OSM з Geofabrik, імпорт перешкод у PostGIS, підрахунок покриття висот |
| `infra/` | Docker Compose: PostGIS, OpenRouteService (профіль `driving-hgv`), API |

## Запуск на сервері (VPS, від 16 ГБ RAM)

```bash
cp .env.example .env            # заповнити POSTGRES_PASSWORD
./data/download.sh              # вигрузки країн + склеєний region.osm.pbf для ORS
cd infra && docker compose --env-file ../.env up -d
# перший запуск ORS будує граф, це може тривати годину й більше

cd ../data && pip install -r requirements.txt
export DATABASE_URL=postgres://trecker:ПАРОЛЬ@localhost:5432/trecker
./update.sh                     # імпорт перешкод і таблиця покриття по країнах
```

## Клієнт локально

```bash
cd app && npm install
echo "VITE_API_URL=http://localhost:3000" > .env.local
npm run dev
```

Без власного сервера ORS можна тимчасово використати публічний ключ openrouteservice.org (2 000 маршрутів на день):
`ORS_URL=https://api.openrouteservice.org ORS_API_KEY=... npm start` у папці `api/`.

## Кольори на карті

- червоний: машина не проїде (запас 10 см);
- помаранчевий: впритул, менше 30 см запасу;
- сірий: висота невідома, перевір знак;
- зелений: проїде.

## Ліцензія даних

Дані © учасники OpenStreetMap, ODbL. Атрибуція на карті обовʼязкова. Похідна база перешкод, якщо її публікувати, має бути відкрита на тих самих умовах.
