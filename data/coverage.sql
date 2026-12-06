-- Крок 2 плану: покриття висот по країнах.
-- psql "$DATABASE_URL" -f data/coverage.sql
SELECT
  country,
  COUNT(*)                                        AS obstacles_total,
  COUNT(*) FILTER (WHERE maxheight_m IS NOT NULL) AS with_height,
  COUNT(*) FILTER (WHERE maxheight_m IS NULL)     AS height_unknown,
  ROUND(100.0 * COUNT(*) FILTER (WHERE maxheight_m IS NOT NULL) / NULLIF(COUNT(*), 0), 1) AS pct_known,
  COUNT(*) FILTER (WHERE maxheight_m < 4.0)       AS lower_than_4m
FROM obstacles
GROUP BY country
ORDER BY pct_known DESC;
