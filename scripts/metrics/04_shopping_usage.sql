-- 04 采购清单使用率：发生过 check/edit 的聚餐数 ÷ 已生成清单的聚餐数（按 mealId 去重）
WITH generated AS (
  SELECT DISTINCT props->>'mealId' AS meal_id
  FROM analytics_events
  WHERE event = 'shopping_generate'
    AND created_at >= /*START*/'2026-12-24T00:00:00+08:00'/*END*/
    AND created_at <  /*START*/'2026-12-31T00:00:00+08:00'/*END*/
),
used AS (
  SELECT DISTINCT props->>'mealId' AS meal_id
  FROM analytics_events
  WHERE event IN ('shopping_check', 'shopping_edit')
    AND created_at >= /*START*/'2026-12-24T00:00:00+08:00'/*END*/
    AND created_at <  /*START*/'2026-12-31T00:00:00+08:00'/*END*/
)
SELECT
  count(*) AS generated_meals,
  count(g.meal_id) FILTER (WHERE u.meal_id IS NOT NULL) AS used_meals,
  round(
    count(g.meal_id) FILTER (WHERE u.meal_id IS NOT NULL)::numeric
    / nullif(count(*), 0), 4
  ) AS shopping_usage_rate
FROM generated g
LEFT JOIN used u ON u.meal_id = g.meal_id;
