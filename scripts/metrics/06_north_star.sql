-- 06 北极星：完成点单的聚餐数（业务表口径）
-- = 区间内新建、未软删的聚餐中，在册成员(removed_at IS NULL)去重≥3 且 orders 有≥1条订单的聚餐数
WITH meals_in_window AS (
  SELECT id FROM meals
  WHERE created_at >= /*START*/'2026-12-24T00:00:00+08:00'/*END*/
    AND created_at <  /*START*/'2026-12-31T00:00:00+08:00'/*END*/
    AND deleted_at IS NULL
),
member_counts AS (
  SELECT m.id AS meal_id, count(DISTINCT mm.user_id) AS member_count
  FROM meals_in_window m
  LEFT JOIN meal_members mm
    ON mm.meal_id = m.id AND mm.removed_at IS NULL
  GROUP BY m.id
),
order_counts AS (
  SELECT m.id AS meal_id, count(o.id) AS order_count
  FROM meals_in_window m
  LEFT JOIN orders o ON o.meal_id = m.id
  GROUP BY m.id
)
SELECT
  count(*) AS meals_in_window,
  count(*) FILTER (WHERE mc.member_count >= 3 AND oc.order_count >= 1) AS north_star_meals
FROM member_counts mc
JOIN order_counts oc USING (meal_id);
